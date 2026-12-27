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

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "timers/promises";

import { Client, connect } from "./client";
import { Expire, writeConfig } from "./config";
import { ROOT } from "../../../support/paths";
import { Proc } from "../../../support/processes";
import { getFreePort, Redis } from "../../../support/redis";

export interface StackOptions {
	expire?: Expire;
}

export interface Session {
	client: Client;
	sessCode: string;
}

function requireBuilt(project: string, entry: string): string {
	const file = path.join(ROOT, project, entry);
	if (!fs.existsSync(file)) {
		throw new Error(`${project} is not built.  Run: (cd ${path.join(ROOT, project)} && npm ci && npm run build)`);
	}
	return file;
}

// A private Redis, back-mock and front server
export class Stack {
	public url = "";
	public redis!: Redis;
	public mock!: Proc;
	public front!: Proc;
	private dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-integration-"));
	private clients: Client[] = [];
	private failure: Error|null = null;
	private removeDir = () => fs.rmSync(this.dir, { recursive: true, force: true });

	private constructor() {
		process.on("exit", this.removeDir);
	}

	public static async start(options: StackOptions = {}): Promise<Stack> {
		const stack = new Stack();
		try {
			await stack.init(options);
			stack.throwIfFailed();
		} catch(err) {
			stack.dumpLogs();
			await stack.stop();
			throw err;
		}
		return stack;
	}

	private async init(options: StackOptions): Promise<void> {
		const mockApp = requireBuilt("back-mock", "dist/src/app.js");
		const frontApp = requireBuilt("front", "dist/app.js");

		const onExit = (proc: Proc) => {
			const err = new Error(`${proc.name} exited unexpectedly (${proc.exitStatus})`);
			this.failure = this.failure || err;
			this.clients.forEach((client) => client.fail(err));
		};
		this.redis = await Redis.start(this.dir, onExit);

		const env = {
			...process.env,
			OO_CONFIG_PATH: writeConfig(this.dir, this.redis.port, options.expire),
			DEBUG: "oo:*",
			DEBUG_COLORS: "no"
		};
		const port = await getFreePort();
		this.url = `http://localhost:${port}`;
		this.mock = new Proc("back-mock", process.execPath, [mockApp], env, onExit);
		this.front = new Proc("front", process.execPath, [frontApp], { ...env, PORT: String(port) }, onExit);

		await this.mock.waitForOutput(/Mock back server started/);
		// Before this, "/" can return 500
		await this.front.waitForOutput(/i18next initialized/);
		await this.waitForPing();
	}

	private async waitForPing(): Promise<void> {
		const deadline = Date.now() + 20000;
		while (this.front.exitStatus === null && Date.now() < deadline) {
			try {
				const res = await fetch(this.url + "/ping", { signal: AbortSignal.timeout(2000) });
				if (res.status === 204) return;
			} catch(err) {
				// Not listening yet
			}
			await sleep(50);
		}
		throw new Error("front did not answer /ping");
	}

	public connect(factory = connect): Client {
		const client = factory(this.url);
		this.clients.push(client);
		if (this.failure) client.fail(this.failure);
		return client;
	}

	// Connects and sends init, as the web client does
	public async open(initData: object = {}, factory = connect): Promise<Client> {
		const client = this.connect(factory);
		await client.waitFor("init");
		client.send("init", initData);
		return client;
	}

	// Opens a new guest session and waits until it is ready for commands
	public async guest(factory = connect): Promise<Session> {
		const client = await this.open({}, factory);
		const { sessCode } = await client.waitFor("sesscode");
		await client.waitFor("files-ready");
		await client.waitFor("user");
		await client.waitFor("prompt");
		return { client, sessCode };
	}

	public throwIfFailed(): void {
		if (this.failure) throw this.failure;
	}

	// Run after the last test.  A new session shows that the servers survived the earlier ones, including their disconnects.
	public async checkHealth(): Promise<void> {
		if (!this.mock.expectExit) await this.guest();
		this.throwIfFailed();
	}

	public closeClients(): void {
		this.clients.forEach((client) => client.close());
		this.clients = [];
	}

	public dumpLogs(): void {
		[this.redis && this.redis.proc, this.mock, this.front].forEach((proc) => proc && proc.dumpLog());
	}

	public async stop(): Promise<void> {
		this.closeClients();
		// Redis last, so that the servers don't log errors about losing it
		await Promise.all([this.front, this.mock].map((proc) => proc && proc.stop()));
		if (this.redis) await this.redis.proc.stop();
		this.removeDir();
		process.removeListener("exit", this.removeDir);
	}
}

// Starts one stack for the calling test file.  The returned function declares a test that uses it.
export function useStack(options?: StackOptions) {
	let stack: Stack;
	before(async () => {
		stack = await Stack.start(options);
	});
	after(async () => {
		if (!stack) return;
		try {
			await stack.checkHealth();
		} catch(err) {
			stack.dumpLogs();
			throw err;
		} finally {
			await stack.stop();
		}
	});

	return (name: string, fn: (stack: Stack) => Promise<void>) => {
		test(name, async () => {
			try {
				if (stack) stack.throwIfFailed();
				await fn(stack);
				stack.throwIfFailed();
			} catch(err) {
				if (stack) stack.dumpLogs();
				throw err;
			} finally {
				if (stack) stack.closeClients();
			}
		});
	};
}
