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
import { setTimeout as sleep } from "timers/promises";

import { Proc } from "../../../support/processes";
import { getFreePort, Redis } from "../../../support/redis";
import { Front, Session, User } from "./front";
import { GitServer } from "../../../support/git";
import { ROOT } from "../../../support/paths";

const SUPPORT = path.join(__dirname, "..", "..", "..", "support");

// A private Redis, Git server and back server, with a fake Octave and a test client as the front server
export class Stack {
	public redis!: Redis;
	public git!: GitServer;
	public back!: Proc;
	public front!: Front;
	private dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-integration-back-"));
	private healthPort = 0;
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
		this.healthPort = await getFreePort();

		const configPath = this.writeConfig();
		process.env.OO_CONFIG_PATH = configPath;
		this.front = await Front.connect();

		const tmpDir = path.join(this.dir, "tmp");
		fs.mkdirSync(tmpDir);
		// Not process.env: back-master writes its whole environment to its log.
		const env = {
			...this.git.env,
			TMPDIR: tmpDir,
			LANG: "C.UTF-8",
			OO_CONFIG_PATH: configPath,
			DEBUG: "oo:*",
			DEBUG_COLORS: "no"
		};
		const preload = path.join(SUPPORT, "preload.js");
		this.back = new Proc("back-master", process.execPath, ["--require", preload, path.join(ROOT, "back-master", "app.js")], env, onExit);
		await this.waitUntilHealthy();
	}

	private writeConfig(): string {
		const octaveHost = path.join(this.dir, "octave-host");
		const fakeHost = path.join(SUPPORT, "fake-octave-host.js");
		fs.writeFileSync(octaveHost, `#!/bin/sh\nexec "${process.execPath}" "${fakeHost}" "$@"\n`, { mode: 0o755 });

		const configPath = path.join(this.dir, "config.json");
		// JSON is valid HJSON
		fs.writeFileSync(configPath, JSON.stringify({
			redis: { hostname: "localhost", port: this.redis.port },
			mongo: { hostname: "" },
			worker: {
				logDir: path.join(this.dir, "logs"),
				sessionLogs: { depth: 1 },
				clockInterval: { min: 50, max: 100 }
			},
			session: {
				implementation: "unsafe",
				octaveHostPath: octaveHost,
				// Longer than any wait, so that the time limit can't stand in for an interrupt
				legalTime: { guest: 60000 }
			},
			sessionManager: { poolSize: 1, poolInterval: 100 },
			git: { hostname: "127.0.0.1", gitDaemonPort: this.git.daemonPort, createRepoPort: this.git.createRepoPort },
			gcp: { health_check_port: this.healthPort },
			// A personality file would select flavor mode
			rackspace: { personality_filename: path.join(this.dir, "no-personality.json") }
		}));
		return configPath;
	}

	private async waitUntilHealthy(): Promise<void> {
		const deadline = Date.now() + 20000;
		while (this.back.exitStatus === null && Date.now() < deadline) {
			try {
				const res = await fetch(`http://127.0.0.1:${this.healthPort}/`, { signal: AbortSignal.timeout(2000) });
				if (res.ok) return;
			} catch(err) {
				// Not listening yet
			}
			await sleep(50);
		}
		throw new Error("back-master did not become healthy");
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
