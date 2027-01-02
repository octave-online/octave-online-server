/*
 * Copyright © 2026, Octave Online LLC
 *
 * This file is part of Octave Online Server.
 *
 * Octave Online Server is free software: you can redistribute it and/or
 * modify it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the License,
 * or (at your option) any later version.
 *
 * Octave Online Server is distributed in the hope that it will be useful, but
 * WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
 * or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public
 * License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with Octave Online Server.  If not, see
 * <https://www.gnu.org/licenses/>.
 */

import "../../../support/preload";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { after, before, test } from "node:test";

import { BackServer } from "../../../support/back";
import { CGroupUnit, whyNoCGroups } from "../../../support/cgroup-unit";
import { Config, merge } from "../../../support/config";
import { GitServer } from "../../../support/git";
import { Proc } from "../../../support/processes";
import { Redis } from "../../../support/redis";
import { Bucket, Front, Session, User } from "./front";
import { Peers } from "./peers";
import { waitUntil, writeConfig } from "./redis-client";

// A private Redis, Git server and back server, with a fake Octave and a test client as the front server
export class Stack {
	public redis!: Redis;
	public git!: GitServer;
	public back!: Proc;
	public front!: Front;
	// Only with useCGroupStack
	public unit!: CGroupUnit;
	public peers!: Peers;
	private others: Proc[] = [];
	private config!: Config;
	private dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-integration-back-"));
	private removeDir = () => fs.rmSync(this.dir, { recursive: true, force: true });

	private constructor() {
		process.on("exit", this.removeDir);
	}

	public static async start(config: Config = {}, unitEnv?: NodeJS.ProcessEnv): Promise<Stack> {
		const stack = new Stack();
		if (unitEnv) stack.unit = new CGroupUnit(stack.dir, unitEnv);
		try {
			await stack.init(config);
		} catch(err) {
			stack.dumpLogs();
			await stack.stop();
			throw err;
		}
		return stack;
	}

	private async init(config: Config): Promise<void> {
		this.redis = await Redis.start(this.dir, this.onExit);
		this.git = new GitServer(this.dir);
		await this.git.start(this.onExit);

		const server = await BackServer.create(this.dir, this.git);
		this.config = merge({
			redis: { hostname: "localhost", port: this.redis.port },
			mongo: { hostname: "" },
			// Longer than any wait, so that the time limit can't stand in for an interrupt
			session: { legalTime: { guest: 60000 } }
		}, config);
		const configPath = writeConfig(this.dir, "config", merge(server.config(), this.config));
		process.env.OO_CONFIG_PATH = configPath;
		this.front = await Front.connect();
		this.peers = await Peers.join();

		this.back = this.unit ? server.startInUnit(this.unit, configPath, this.onExit) : server.start(configPath, this.onExit);
		await server.waitUntilHealthy(this.back);
	}

	private onExit = (proc: Proc) => {
		const err = new Error(`${proc.name} exited unexpectedly (${proc.exitStatus})`);
		if (this.front) this.front.fail(err);
		if (this.peers) this.peers.received.fail(err);
	};

	// Starts another back server with the same Redis and Git server.  Either one can take a session opened later.
	// The config replaces settings in the one that the stack was started with.
	public async startBack(config: Config): Promise<Proc> {
		const dir = fs.mkdtempSync(path.join(this.dir, "back-"));
		const server = await BackServer.create(dir, this.git);
		const configPath = writeConfig(dir, "config", merge(server.config(), merge(this.config, config)));
		const proc = server.start(configPath, this.onExit);
		this.others.push(proc);
		await server.waitUntilHealthy(proc);
		return proc;
	}

	// Resolves when this many clients, one of which is "peers", listen for maintenance requests.
	public waitForMaintenanceSubscribers(count: number): Promise<void> {
		const subscribers = () => this.redis.cli("PUBSUB", "NUMSUB", "oo:reboot-request").split("\n")[1];
		return waitUntil(() => subscribers() === String(count), `${count} subscribers to maintenance requests`);
	}

	// Opens a session and waits until it is ready for commands.  Pass null for a guest.
	public async session(user: User|null = null, bucket: Bucket|null = null): Promise<Session> {
		const session = this.front.open(user, bucket);
		await session.client.waitFor("files-ready");
		// Guests have no files
		if (user || bucket) await session.client.waitFor("user");
		await session.client.waitForPrompt(1);
		return session;
	}

	public dumpLogs(): void {
		[this.redis && this.redis.proc, ...(this.git ? this.git.procs : []), this.back, ...this.others].forEach((proc) => proc && proc.dumpLog());
	}

	public async stop(): Promise<void> {
		if (this.front) this.front.closeSessions();
		// A clean exit takes over 5 s.
		if (this.back) await this.back.kill("SIGKILL");
		if (this.unit) this.unit.stop();
		await Promise.all(this.others.map((proc) => proc.kill("SIGKILL")));
		if (this.front) this.front.stop();
		if (this.peers) this.peers.leave();
		if (this.git) await this.git.stop();
		if (this.redis) await this.redis.proc.stop();
		this.removeDir();
		process.removeListener("exit", this.removeDir);
	}
}

// Starts one stack for the calling test file.  The returned function declares a test that uses it.
// The config replaces settings in Stack.init and config_defaults.hjson.
export function useStack(config?: Config, unitEnv?: NodeJS.ProcessEnv) {
	let stack: Stack;
	before(async () => {
		stack = await Stack.start(config, unitEnv);
	});
	after(async () => {
		if (!stack) return;
		try {
			// Shows that back-master survived the last test, including its disconnects
			if (!stack.back.expectExit) await stack.session();
		} catch(err) {
			stack.dumpLogs();
			throw err;
		} finally {
			await stack.stop();
		}
	});

	return (name: string, fn: (stack: Stack) => Promise<void>) => {
		// Set here, because Node 18 has no --test-timeout
		test(name, { timeout: 60000 }, async () => {
			try {
				await fn(stack);
			} catch(err) {
				if (stack) stack.dumpLogs();
				throw err;
			} finally {
				if (stack) stack.front.closeSessions();
			}
		});
	};
}

// The same, but back-master runs with session.implementation "selinux" in a unit with control groups.  The tests are skipped where that is impossible.
// "env" is added to the environment of back-master.
export function useCGroupStack(config: Config = {}, env: NodeJS.ProcessEnv = {}): ReturnType<typeof useStack> {
	const reason = whyNoCGroups();
	if (reason) return (name) => { test(name, { skip: reason }, () => undefined); };
	return useStack(merge({
		session: { implementation: "selinux" },
		// back-selinux.js changes to this user.
		worker: { uid: process.getuid!() }
	}, config), env);
}
