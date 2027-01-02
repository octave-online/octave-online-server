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

import { BackServer } from "../../../support/back";
import { Config, merge } from "../../../support/config";
import { GitServer } from "../../../support/git";
import { ROOT } from "../../../support/paths";
import { Proc } from "../../../support/processes";
import { getFreePort, Redis } from "../../../support/redis";
import { Client, connect } from "./client";
import { Mongo } from "./mongo";
import { cookieFrom, emailOf, signInLink, textFiles, TOKEN_SECRET } from "./users";

export interface Session {
	client: Client;
	sessCode: string;
}

export interface UserSession extends Session {
	// Sent with later connections, this makes them the same user's.
	cookie: string;
	// The user's files when the session started, from name to text
	files: Record<string, string>;
}

// A private front server and back server, with their Redis, MongoDB and Git server.  Only Octave is fake.
export class Stack {
	public url = "";
	public redis!: Redis;
	public mongo!: Mongo;
	public git!: GitServer;
	public back!: Proc;
	public front!: Proc;
	private backServer!: BackServer;
	private configPath = "";
	private dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-integration-front-"));
	private clients: Client[] = [];
	private failure: Error|null = null;
	private removeDir = () => fs.rmSync(this.dir, { recursive: true, force: true });

	private constructor() {
		process.on("exit", this.removeDir);
	}

	public static async start(config: Config = {}, port?: number): Promise<Stack> {
		const stack = new Stack();
		try {
			await stack.init(config, port);
			stack.throwIfFailed();
		} catch(err) {
			stack.dumpLogs();
			await stack.stop();
			throw err;
		}
		return stack;
	}

	private async init(config: Config, port?: number): Promise<void> {
		this.git = new GitServer(this.dir);
		// If one fails, let the others finish starting, so that stop() can stop them.
		const results = await Promise.allSettled([
			Redis.start(this.dir, this.onExit).then((redis) => this.redis = redis),
			Mongo.start(this.dir, this.onExit).then((mongo) => this.mongo = mongo),
			this.git.start(this.onExit)
		]);
		results.forEach((result) => {
			if (result.status === "rejected") throw result.reason;
		});

		this.backServer = await BackServer.create(this.dir, this.git);
		this.url = `http://localhost:${port || await getFreePort()}`;
		this.writeConfig(config);
		await Promise.all([this.startBack(), this.startFront()]);
	}

	private writeConfig(config: Config): void {
		this.configPath = path.join(this.dir, "config.json");
		// JSON is valid HJSON
		fs.writeFileSync(this.configPath, JSON.stringify(merge(merge(this.backServer.config(), {
			redis: { hostname: "localhost", port: this.redis.port },
			mongo: this.mongo.config,
			// Has the privacy.txt that front reads at startup, without building the client
			front: { static_path: "client/app" },
			auth: { easy: { secret: TOKEN_SECRET } },
			// Out of the way.  A test about a limit sets its own.
			session: {
				legalTime: { guest: 60000, user: 60000 },
				payloadLimit: { guest: 1e6, user: 1e6 }
			}
		}), config)));
	}

	private onExit = (proc: Proc) => {
		const err = new Error(`${proc.name} exited unexpectedly (${proc.exitStatus})`);
		this.failure = this.failure || err;
		this.clients.forEach((client) => client.fail(err));
	};

	// Nothing is saved, so the new server is empty.
	public async restartRedis(): Promise<void> {
		const { port } = this.redis;
		await this.redis.proc.stop();
		this.redis = await Redis.start(this.dir, this.onExit, { port });
	}

	// A test can call startBack and startFront again after it has killed the process.
	public async startBack(): Promise<void> {
		this.back = this.backServer.start(this.configPath, this.onExit);
		await this.backServer.waitUntilHealthy(this.back);
	}

	public async startFront(): Promise<void> {
		const app = path.join(ROOT, "front", "dist", "app.js");
		if (!fs.existsSync(app)) {
			throw new Error(`front is not built.  Run: (cd ${path.join(ROOT, "front")} && npm ci && npm run build)`);
		}
		this.front = new Proc("front", process.execPath, [app], {
			...process.env,
			// As in containers/oo-front/Dockerfile.  It turns on the cache for views, for example.
			NODE_ENV: "production",
			OO_CONFIG_PATH: this.configPath,
			DEBUG: "oo:*",
			DEBUG_COLORS: "no",
			PORT: new URL(this.url).port
		}, this.onExit);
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

	public connect(cookie = "", factory = connect): Client {
		const client = factory(this.url, cookie);
		this.clients.push(client);
		if (this.failure) client.fail(this.failure);
		return client;
	}

	// Connects and sends init, as the web client does
	public async open(initData: object = {}, cookie = "", factory = connect): Promise<Client> {
		const client = this.connect(cookie, factory);
		await client.waitFor("init");
		client.send("init", initData);
		return client;
	}

	// Waits until a new session is ready for commands
	public async ready(client: Client): Promise<Session> {
		const { sessCode } = await client.waitFor("sesscode");
		await client.waitFor("files-ready");
		await client.waitForPrompt(1);
		return { client, sessCode };
	}

	public async guest(factory = connect): Promise<Session> {
		return this.ready(await this.open({}, "", factory));
	}

	// Signs in with the link from an email.  The first time, this creates the account.
	public async signIn(name: string): Promise<string> {
		const res = await fetch(await signInLink(this.url, emailOf(name)), { redirect: "manual" });
		return cookieFrom(res);
	}

	// Opens a session for a signed-in user.  Pass initData to open something other than their own workspace.
	public async user(name: string, initData: object = {}): Promise<UserSession> {
		const cookie = await this.signIn(name);
		const session = await this.ready(await this.open(initData, cookie));
		return { ...session, cookie, files: textFiles(await session.client.waitFor("user")) };
	}

	// Waits until the back server has saved the files and ended the session.  Resolves with the reason.
	public async sessionEnded({ sessCode }: Session): Promise<string> {
		// The log of a session uses the name that it had in the pool.
		const pooled = new RegExp(`Upgraded pool session \\S+ (\\w+) ${sessCode}`).exec(this.back.output);
		if (!pooled) throw new Error(`No session ${sessCode} in the log of back-master`);
		const ended = new RegExp(`octave-session:${pooled[1]}:info .*Session successfully destroyed: (.*)`);
		await this.back.waitForOutput(ended);
		return ended.exec(this.back.output)![1];
	}

	// Closes the page.  Coming back sooner than this resolves can show old files (octave-online/private#21).
	public async leave(session: Session): Promise<void> {
		session.client.close();
		await this.sessionEnded(session);
	}

	public throwIfFailed(): void {
		if (this.failure) throw this.failure;
	}

	// Run after the last test.  A new session shows that the servers survived the earlier ones, including their disconnects.
	public async checkHealth(): Promise<void> {
		if (this.back.exitStatus === null) await this.guest();
		this.throwIfFailed();
	}

	public closeClients(): void {
		this.clients.forEach((client) => client.close());
		this.clients = [];
	}

	public dumpLogs(): void {
		[this.redis && this.redis.proc, this.mongo && this.mongo.proc, ...this.git.procs, this.back, this.front]
			.forEach((proc) => proc && proc.dumpLog());
	}

	public async stop(): Promise<void> {
		this.closeClients();
		// The servers first, so that they don't log errors about losing the others.
		// A clean exit of back-master takes over 5 s.
		await Promise.all([this.front && this.front.stop(), this.back && this.back.kill("SIGKILL")]);
		await Promise.all([this.git.stop(), this.mongo && this.mongo.stop(), this.redis && this.redis.proc.stop()]);
		this.removeDir();
		process.removeListener("exit", this.removeDir);
	}
}

// Starts one stack for the calling test file.  The returned function declares a test that uses it.
// The config replaces settings in Stack.writeConfig and config_defaults.hjson.
export function useStack(config?: Config) {
	let stack: Stack;
	before(async () => {
		stack = await Stack.start(config);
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
