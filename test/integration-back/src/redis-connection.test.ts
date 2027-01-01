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

// The connection to Redis: restarts, the options in redis.options, and shutting down

import "../../support/preload";

import * as assert from "assert";
import { execFile, execFileSync } from "child_process";
import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import { setTimeout as sleep } from "timers/promises";
import { after, afterEach, before, test } from "node:test";

import { ROOT } from "../../support/paths";
import { getFreePort, Redis } from "../../support/redis";
import { call, loadShared, waitForSubscriptions, waitUntil, writeConfig } from "./support/redis-client";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-redis-connection-"));
const messengers: any[] = [];
const servers: Redis[] = [];
let port: number;
let shared: any;

async function startServer(options: { port?: number; args?: string[]; cliArgs?: string[] } = {}): Promise<Redis> {
	const redis = await Redis.start(dir, () => undefined, options);
	servers.push(redis);
	return redis;
}

function messenger(): any {
	const m = new shared.RedisMessenger();
	messengers.push(m);
	return m;
}

before(async () => {
	port = await getFreePort();
	process.env.OO_CONFIG_PATH = writeConfig(dir, "config", {
		redis: { hostname: "localhost", port, expire: { timeout: 30000 } }
	});
	shared = loadShared();
});

after(() => {
	fs.rmSync(dir, { recursive: true, force: true });
});

afterEach(async () => {
	messengers.splice(0).forEach((m) => m.close());
	await Promise.all(servers.splice(0).map((redis) => redis.proc.stop()));
});

// This must be the first test that uses "port".
test("commands and subscriptions made before Redis is up take effect when it is", async () => {
	const listener = messenger().subscribeToDestroyU();
	const events: unknown[] = [];
	listener.on("destroy-u", (sessCode: string) => events.push(sessCode));
	const answer = call(messenger(), "getWorkspaceSessCode", "w");
	await sleep(1000);
	const redis = await startServer({ port });
	assert.deepStrictEqual(await answer, [null, null]);
	await waitForSubscriptions(redis, 0, ["oo:destroy-u"]);
	messenger().destroyU("abc", "reason");
	await waitUntil(() => events.length === 1, "the message");
});

test("after Redis restarts, subscriptions and scripts work again, and waiting commands run", async () => {
	let redis = await startServer({ port });
	const input = messenger().subscribeToInput();
	const destroyD = messenger().subscribeToDestroyD();
	const expired = messenger().subscribeToExpired();
	const worker = messenger().enableSessCodeScriptsSync();
	const client = messenger().enableOtScriptsSync();
	const events: string[] = [];
	input.on("message", (sessCode: string) => events.push("input " + sessCode));
	destroyD.on("destroy-d", (sessCode: string) => events.push("destroy-d " + sessCode));
	expired.on("expired", (sessCode: string) => events.push("expired " + sessCode));
	const channels = ["oo:destroy-d", "__keyevent@0__:expired"];
	await waitForSubscriptions(redis, 1, channels);
	await call(worker, "getSessCode");
	await call(client, "isValid", "abc");

	await redis.proc.stop();
	// Until the clients have noticed, a command can be sent to the old server and fail.
	await sleep(500);
	let answered = false;
	const answer = call(client, "getWorkspaceSessCode", "w").then((result) => {
		answered = true;
		return result;
	});
	client.putSessCode("queued", 0, { a: 1 });
	// Longer than the time limit that node-redis has by default
	await sleep(6000);
	assert.strictEqual(answered, false);

	redis = await startServer({ port });
	assert.deepStrictEqual(await answer, [null, null]);
	await waitForSubscriptions(redis, 1, channels);
	assert.deepStrictEqual(await call(worker, "getSessCode"), [null, "queued", { a: 1 }]);
	client.setOtDocContent("d", "a", { type: "operation" });
	assert.deepStrictEqual(await call(client, "loadOtDoc", "d"), [null, -1, "a"]);
	client.applyOtOperation("d", 0, { ops: [1, "b"] });
	assert.deepStrictEqual(await call(client, "loadOtDoc", "d"), [null, 1, "ab"]);
	client.input("abc", "name", {});
	client.destroyD("def", "reason");
	redis.cli("SET", "oo:session:ghi", "1", "PX", "100");
	await waitUntil(() => events.length >= 3, "events");
	// Each one once
	await sleep(200);
	assert.deepStrictEqual(events.sort(), ["destroy-d def", "expired ghi", "input abc"]);

	// As when the network fails: the connections are lost, but Redis keeps running.
	redis.cli("CLIENT", "KILL", "TYPE", "pubsub");
	redis.cli("CLIENT", "KILL", "TYPE", "normal");
	await waitForSubscriptions(redis, 1, channels);
	client.destroyD("jkl", "reason");
	await waitUntil(() => events.includes("destroy-d jkl"), "the message");
});

test("scripts that are sent while Redis is down run in order when it is back", async () => {
	const first = await startServer({ port });
	const client = messenger().enableOtScriptsSync();
	await call(client, "isValid", "abc");
	await first.proc.stop();
	await sleep(500);
	client.setOtDocContent("d", "a", { type: "operation" });
	client.applyOtOperation("d", 0, { ops: [1, "b"] });
	const loaded = call(client, "loadOtDoc", "d");
	await startServer({ port });
	assert.deepStrictEqual(await loaded, [null, 1, "ab"]);
});

// Sends one command without a client library.  Resolves with the reply, or "" if there is no server.
function send(command: string): Promise<string> {
	return new Promise((resolve) => {
		const socket = net.connect(port, "localhost", () => socket.write(command + "\r\n"));
		const finish = (reply: string) => {
			socket.destroy();
			resolve(reply);
		};
		socket.once("data", (data) => finish(data.toString()));
		socket.once("error", () => finish(""));
		socket.once("close", () => finish(""));
		socket.setTimeout(10000, () => finish(""));
	});
}

test("commands wait while a restarted Redis loads its saved data", async () => {
	// Not "dir", so that the other tests' servers don't load what is saved here.
	const dataDir = fs.mkdtempSync(path.join(dir, "saved-"));
	const start = async (args: string[] = []) => {
		const redis = await Redis.start(dataDir, () => undefined, { port, args });
		servers.push(redis);
		return redis;
	};
	// Uncompressed, so that the file is big enough: Redis 6.2 answers clients only once for every 2 MB that it loads.
	const first = await start(["--rdbcompression", "no"]);
	const client = messenger().enableOtScriptsSync();
	assert.deepStrictEqual(await call(client, "setWorkspaceSessCode", "w", "saved", null), [null, [1, "saved"]]);
	first.cli("EVAL", "for i = 1, 2000 do redis.call('SET', 'filler' .. i, string.rep('x', 10000)) end", "0");
	first.cli("SAVE");
	await first.proc.stop();
	await sleep(500);

	// Makes loading take at least 4 seconds.
	let started = false;
	const starting = start(["--key-load-delay", "2000"]).finally(() => started = true);
	starting.catch(() => undefined);  // Awaited below
	// So that afterEach stops the server even if an assertion fails
	try {
		while (!started && !(await send("PING")).startsWith("-LOADING")) await sleep(20);
		// One client that was connected before the restart, and one that connects now
		const answers = Promise.all([client, messenger()].map((m) => call(m, "getWorkspaceSessCode", "w")));
		client.setOtDocContent("d", "a", { type: "operation" });
		assert.match(await send("GET oo:workspace:w:sess"), /^-LOADING/);

		assert.deepStrictEqual(await answers, [[null, "saved"], [null, "saved"]]);
		assert.deepStrictEqual(await call(client, "loadOtDoc", "d"), [null, -1, "a"]);
	} finally {
		await starting;
	}
});

// Runs "script" in a new process that loads @oo/shared with the given redis settings.  It must exit by itself.
// The script gets "shared" and "call", gives its result to "done", and must run to its end.
function run(name: string, redisConfig: object, script: string): Promise<any> {
	const configPath = writeConfig(dir, name, { redis: redisConfig });
	const prelude = `
		const shared = require(${JSON.stringify(path.join(ROOT, "shared"))});
		const call = (object, method, ...args) => new Promise((resolve, reject) => object[method](...args, (err, result) => err ? reject(err) : resolve(result)));
		// Loading shared can print other things first.
		let value = null;
		const done = (result) => value = result;
	`;
	// The logger swallows unhandled rejections, so a script that fails part way would otherwise look like it passed.
	const main = `(async () => { ${script}
		process.stdout.write("\\nRESULT " + JSON.stringify(value));
	})().catch((err) => { console.error(err); process.exit(1); });`;
	const args = ["--require", path.join(__dirname, "..", "..", "support", "preload.js"), "-e", prelude + main];
	return new Promise((resolve, reject) => {
		execFile(process.execPath, args, { env: { ...process.env, OO_CONFIG_PATH: configPath }, timeout: 15000 }, (err, stdout, stderr) => {
			const result = stdout.split("\nRESULT ")[1];
			if (err || result === undefined) reject(new Error(`The script did not finish: ${err}\n${stderr}`));
			else resolve(JSON.parse(result));
		});
	});
}

// Stores a value and reads it back, using a script, a subscription and an attachment.
const ROUND_TRIP = `
	const sub = new shared.RedisMessenger().subscribeToOutput();
	const received = new Promise((resolve) => sub.on("message", (sessCode, name, getData) => getData((err, data) => resolve(data.length))));
	const m = new shared.RedisMessenger().enableOtScriptsSync();
	await new Promise((resolve) => setTimeout(resolve, 500));
	m.setOtDocContent("d", "content", { type: "operation" });
	const loaded = await new Promise((resolve, reject) => m.loadOtDoc("d", (err, rev, content) => err ? reject(err) : resolve(content)));
	m.output("abc", "name", "x".repeat(20000));
	done([loaded, await received]);
	sub.close();
	m.close();
`;

const passwordOptions = [
	["auth_pass", { auth_pass: "secret" }],
	["password", { password: "secret" }]
] as const;

for (const [name, options] of passwordOptions) {
	test(`a password can be given as redis.options.${name}`, async () => {
		const redis = await startServer({ args: ["--requirepass", "secret"], cliArgs: ["--no-auth-warning", "-a", "secret"] });
		assert.deepStrictEqual(await run(name, { hostname: "localhost", port: redis.port, options }, ROUND_TRIP), ["content", 20000]);
		assert.strictEqual(redis.cli("GET", "ot:d:doc"), "content");
	});
}

test("a user name and password can be given", async () => {
	const redis = await startServer({ args: ["--user", "oo", "on", ">secret", "~*", "&*", "+@all", "--user", "default", "off"], cliArgs: ["--no-auth-warning", "--user", "oo", "--pass", "secret"] });
	for (const [name, options] of [["user", { user: "oo", password: "secret" }], ["auth_user", { auth_user: "oo", auth_pass: "secret" }]] as const) {
		redis.cli("FLUSHALL");
		assert.deepStrictEqual(await run(name, { hostname: "localhost", port: redis.port, options }, ROUND_TRIP), ["content", 20000]);
	}
});

test("a wrong password does not crash the server", async () => {
	const redis = await startServer({ args: ["--requirepass", "secret"], cliArgs: ["--no-auth-warning", "-a", "secret"] });
	const result = await run("wrong", { hostname: "localhost", port: redis.port, options: { auth_pass: "wrong" } }, `
		const m = new shared.RedisMessenger();
		let answer = "none";
		m.getWorkspaceSessCode("w", (err) => answer = err ? "error" : "success");
		await new Promise((resolve) => setTimeout(resolve, 2000));
		done(answer);
		m.close();
	`);
	assert.notStrictEqual(result, "success");
});

test("redis.options.db selects the database", async () => {
	const redis = await startServer();
	assert.deepStrictEqual(await run("db", { hostname: "localhost", port: redis.port, options: { db: 2 } }, ROUND_TRIP), ["content", 20000]);
	assert.strictEqual(redis.cli("-n", "2", "GET", "ot:d:doc"), "content");
	assert.strictEqual(redis.cli("-n", "0", "EXISTS", "ot:d:doc"), "0");
});

test("redis.options.tls connects with TLS", async () => {
	const key = path.join(dir, "tls.key");
	const cert = path.join(dir, "tls.crt");
	execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", key, "-out", cert], { stdio: "ignore" });
	const plainPort = await getFreePort();
	const tlsPort = await getFreePort();
	const redis = await startServer({ port: plainPort, args: ["--tls-port", String(tlsPort), "--tls-cert-file", cert, "--tls-key-file", key, "--tls-ca-cert-file", cert, "--tls-auth-clients", "no"] });
	const options = { tls: { ca: fs.readFileSync(cert, "utf8") } };
	assert.deepStrictEqual(await run("tls", { hostname: "localhost", port: tlsPort, options }, ROUND_TRIP), ["content", 20000]);
	assert.strictEqual(redis.cli("GET", "ot:d:doc"), "content");
});

test("a process exits after its clients are closed, even twice", async () => {
	const redis = await startServer();
	await run("close", { hostname: "localhost", port: redis.port }, `
		const all = [new shared.RedisMessenger().subscribeToInput(), new shared.RedisMessenger().subscribeToExpired(), new shared.RedisMessenger().enableSessCodeScriptsSync()];
		await call(all[2], "getSessCode");
		all.forEach((m) => m.close());
		all.forEach((m) => m.close());
	`);
});

test("a process exits after its clients are closed while Redis is down", async () => {
	await run("down", { hostname: "localhost", port: await getFreePort() }, `
		const all = [new shared.RedisMessenger().subscribeToInput(), new shared.RedisMessenger().enableSessCodeScriptsSync()];
		new shared.RedisMessenger().close();
		await new Promise((resolve) => setTimeout(resolve, 500));
		all.forEach((m) => m.close());
	`);
});

const DISABLED = `
	const m = new shared.RedisMessenger().enableSessCodeScriptsSync().enableOtScriptsSync();
`;

test("with no hostname, Redis is not used", async () => {
	await run("mock", { hostname: "" }, DISABLED + `
		new shared.RedisMessenger().subscribeToInput();
		new shared.RedisMessenger().subscribeToDestroyD();
		new shared.RedisMessenger().subscribeToExpired();
		m.input("abc", "name", {});
		m.output("abc", "name", {});
		m.putSessCode("abc", 0, {});
		m.getSessCode(() => {});
		m.destroyD("abc", "reason");
		m.destroyU("abc", "reason");
		m.setLive("abc");
		m.isValid("abc", () => {});
		m.touchInput("abc");
		m.touchWorkspace("w");
		m.touchOtDoc("d");
		m.requestReboot("id", 1);
		m.workspaceMsg("w", "type", {});
		m.otMsg("d", {});
		m.destroyOtDoc("e");
		m.applyOtOperation("d", 0, {});
		m.setOtDocContent("d", "content", {});
	`);
});

test("with no hostname, the other methods can be called too", { todo: "the mock client lacks some of the methods that RedisMessenger uses" }, async () => {
	await run("mock", { hostname: "" }, DISABLED + `
		m.output("abc", "name", "x".repeat(20000));
		m.getWorkspaceSessCode("w", () => {});
		m.setWorkspaceSessCode("w", "abc", null, () => {});
		m.changeOtDocId("d", "e");
		m.loadOtDoc("d", () => {});
		new shared.RedisMessenger().subscribeToInput().close();
		m.close();
	`);
});
