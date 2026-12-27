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
import { GitServer } from "../../../support/git";
import { Proc } from "../../../support/processes";
import { Redis } from "../../../support/redis";
import { Front, Session, User } from "./front";

// A private Redis, Git server and back server, with a fake Octave and a test client as the front server
export class Stack {
	public redis!: Redis;
	public git!: GitServer;
	public back!: Proc;
	public front!: Front;
	private dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-integration-back-"));
	private removeDir = () => fs.rmSync(this.dir, { recursive: true, force: true });

	private constructor() {
		process.on("exit", this.removeDir);
	}

	public static async start(): Promise<Stack> {
		const stack = new Stack();
		try {
			await stack.init();
		} catch(err) {
			stack.dumpLogs();
			await stack.stop();
			throw err;
		}
		return stack;
	}

	private async init(): Promise<void> {
		const onExit = (proc: Proc) => {
			if (this.front) this.front.fail(new Error(`${proc.name} exited unexpectedly (${proc.exitStatus})`));
		};
		this.redis = await Redis.start(this.dir, onExit);
		this.git = new GitServer(this.dir);
		await this.git.start(onExit);

		const server = await BackServer.create(this.dir, this.git);
		const config = server.config();
		const configPath = path.join(this.dir, "config.json");
		// JSON is valid HJSON
		fs.writeFileSync(configPath, JSON.stringify({
			...config,
			redis: { hostname: "localhost", port: this.redis.port },
			mongo: { hostname: "" },
			// Longer than any wait, so that the time limit can't stand in for an interrupt
			session: { ...config.session, legalTime: { guest: 60000 } }
		}));
		process.env.OO_CONFIG_PATH = configPath;
		this.front = await Front.connect();

		this.back = server.start(configPath, onExit);
		await server.waitUntilHealthy(this.back);
	}

	// Opens a session and waits until it is ready for commands.  Pass null for a guest.
	public async session(user: User|null = null): Promise<Session> {
		const session = this.front.open(user);
		await session.client.waitFor("files-ready");
		// Only signed-in users have files
		if (user) await session.client.waitFor("user");
		await session.client.waitForPrompt(1);
		return session;
	}

	public dumpLogs(): void {
		[this.redis && this.redis.proc, ...(this.git ? this.git.procs : []), this.back].forEach((proc) => proc && proc.dumpLog());
	}

	public async stop(): Promise<void> {
		if (this.front) this.front.closeSessions();
		if (this.back) await this.back.stop();
		if (this.front) this.front.stop();
		if (this.git) await this.git.stop();
		if (this.redis) await this.redis.proc.stop();
		this.removeDir();
		process.removeListener("exit", this.removeDir);
	}
}

// Starts one stack for the calling test file.  The returned function declares a test that uses it.
export function useStack() {
	let stack: Stack;
	before(async () => {
		stack = await Stack.start();
	});
	after(async () => {
		if (stack) await stack.stop();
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
