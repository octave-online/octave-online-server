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

// What the servers rely on from RedisMessenger, against a real Redis.  redis-connection.test.ts covers the connection.

import "../../support/preload";

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { setTimeout as sleep } from "timers/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";

import { Redis } from "../../support/redis";
import { call, loadShared, waitForSubscriptions, waitUntil, writeConfig } from "./support/redis-client";

const EXPIRE_TIMEOUT = 2000;
const SHORT_TIMEOUT = 1000;
const DOCUMENT_TIMEOUT = 30000;
const MAX_PAYLOAD = 100;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-redis-messenger-"));
const messengers: any[] = [];
let redis: Redis;
let shared: any;

function messenger(): any {
	const m = new shared.RedisMessenger();
	messengers.push(m);
	return m;
}

// The events that a subscriber emits, as arrays of their arguments
function record(emitter: any, event: string): any[][] {
	const events: any[][] = [];
	emitter.on(event, (...args: any[]) => events.push(args));
	return events;
}

function ttlIn(key: string, timeout: number): void {
	const ttl = Number(redis.cli("PTTL", key));
	assert.ok(ttl > timeout - 500 && ttl <= timeout, `${key} expires in ${ttl} ms, not ${timeout}`);
}

// Resolves when Redis has run the commands that "client" sent earlier.
async function flush(client: any): Promise<void> {
	await call(client, "isValid", "flush");
}

// How many pattern subscriptions the server has.  PUBSUB NUMPAT counts each pattern once, however many subscribe to it.
function patternSubscriptions(): number {
	const matches = redis.cli("CLIENT", "LIST").match(/ psub=\d+/g) || [];
	return matches.reduce((sum, match) => sum + Number(match.split("=")[1]), 0);
}

const exists = (...keys: string[]) => Number(redis.cli("EXISTS", ...keys));
const sessionKeys = (sessCode: string) => ["session", "input", "output"].map((type) => `oo:${type}:${sessCode}`);

before(async () => {
	redis = await Redis.start(dir, () => undefined);
	process.env.OO_CONFIG_PATH = writeConfig(dir, "config", {
		redis: {
			hostname: "localhost",
			port: redis.port,
			maxPayload: MAX_PAYLOAD,
			expire: { timeout: EXPIRE_TIMEOUT, timeoutShort: SHORT_TIMEOUT }
		},
		ot: { operation_expire: DOCUMENT_TIMEOUT, document_expire: { timeout: DOCUMENT_TIMEOUT } },
		worker: { token: "test-worker" }
	});
	shared = loadShared();
});

beforeEach(() => {
	redis.cli("FLUSHALL");
});

// So that no subscription outlives its test
afterEach(async () => {
	messengers.splice(0).forEach((m) => m.close());
	await waitUntil(() => redis.cli("PUBSUB", "NUMPAT") === "0" && redis.cli("PUBSUB", "CHANNELS") === "", "unsubscribing");
});

after(async () => {
	if (redis) await redis.proc.stop();
	fs.rmSync(dir, { recursive: true, force: true });
});

// Sends "data" from one side to the other, and returns what the subscribers got.
async function send(direction: "input"|"output", datas: unknown[], subscribers = 1): Promise<any[][]> {
	const before = patternSubscriptions();
	const received = Array.from({ length: subscribers }, (): any[] => []);
	received.forEach((list) => {
		const listener = messenger()[direction === "input" ? "subscribeToInput" : "subscribeToOutput"]();
		listener.on("message", (sessCode: string, name: string, getData: any) => {
			const entry: any[] = [sessCode, name];
			list.push(entry);
			getData((err: Error|null, data: unknown) => entry.push(err, data));
		});
	});
	await waitUntil(() => patternSubscriptions() === before + subscribers, "subscriptions");
	const sender = messenger();
	datas.forEach((data, i) => sender[direction]("abc", "name" + i, data));
	await waitUntil(() => received.every((list) => list.length === datas.length && list.every((e) => e.length === 4)), "messages");
	return received;
}

test("input and output arrive with their session, name and data", async () => {
	const datas = [{ a: [1, "ç → 😀"] }, null, "", 0, false];
	for (const direction of ["input", "output"] as const) {
		const [received] = await send(direction, datas);
		assert.deepStrictEqual(received, datas.map((data, i) => ["abc", "name" + i, null, data]));
	}
});

test("data too large for one message reaches every subscriber, and expires", async () => {
	const data = { text: "ç😀".repeat(100000) };
	const received = await send("output", [data], 3);
	received.forEach((list) => assert.deepStrictEqual(list, [["abc", "name0", null, data]]));
	const [key] = redis.cli("KEYS", "attachment:*").split("\n");
	ttlIn(key, EXPIRE_TIMEOUT);
});

test("an attachment that never arrives is null", async () => {
	const listener = messenger().subscribeToInput();
	const messages = record(listener, "message");
	await waitForSubscriptions(redis, 1, []);
	redis.cli("PUBLISH", "oo:input:abc", JSON.stringify({ name: "a", attachment: "missing" }));
	await waitUntil(() => messages.length === 1, "the message");
	assert.deepStrictEqual(await call({ get: messages[0][2] }, "get"), [null, null]);
});

// Sends a message with an over-long name, then a good one, and expects only the good one to arrive.
async function sendOverLong(sender: any, messages: any[][]): Promise<void> {
	// This may throw, and front catches it.
	try {
		sender.input("abc", "x".repeat(MAX_PAYLOAD + 1), {});
	} catch {
		// Nothing to send
	}
	sender.input("abc", "next", {});
	await waitUntil(() => messages.length > 0, "the message", 3000);
	assert.deepStrictEqual(messages.map((m) => m[1]), ["next"]);
}

test("a bad or over-long message does not stop later ones", async () => {
	const listener = messenger().subscribeToInput();
	const messages = record(listener, "message");
	await waitForSubscriptions(redis, 1, []);
	redis.cli("PUBLISH", "oo:input:abc", "not JSON");
	const sender = messenger();
	await flush(sender);
	await sendOverLong(sender, messages);
});

test("an over-long name does no harm before the sender has connected", { todo: "node-redis 3 throws later, where the caller cannot catch it" }, async () => {
	const listener = messenger().subscribeToInput();
	const messages = record(listener, "message");
	await waitForSubscriptions(redis, 1, []);
	await sendOverLong(messenger(), messages);
});

test("destroyD and destroyU remove the session and say why", async () => {
	const client = messenger();
	for (const [method, subscribe, event] of [["destroyD", "subscribeToDestroyD", "destroy-d"], ["destroyU", "subscribeToDestroyU", "destroy-u"]]) {
		const listener = messenger()[subscribe]();
		const events = record(listener, event);
		await waitForSubscriptions(redis, 0, [`oo:${event}`]);
		client.putSessCode("abc", 0, {});
		client[method]("abc", "Some Reason");
		await waitUntil(() => events.length === 1, event);
		assert.deepStrictEqual(events[0], ["abc", "Some Reason"]);
		assert.strictEqual(exists(...sessionKeys("abc")), 0);
		if (method === "destroyD") assert.strictEqual(exists("oo:needs-octave"), 0);
	}
});

test("the queue gives out sessions by boosted age, and skips ones that are gone", async () => {
	const client = messenger().enableSessCodeScriptsSync();
	const content = { user: { name: "ç😀" }, bucket: null };
	client.putSessCode("normal", 0, content);
	client.putSessCode("gone", 120000, content);
	client.putSessCode("boosted", 60000, content);
	client.putSessCodeFlavor("flavored", 0, "big", content);
	await flush(client);
	redis.cli("DEL", "oo:session:gone");

	assert.deepStrictEqual(await call(client, "getSessCode"), [null, "boosted", content]);
	assert.strictEqual(redis.cli("HGET", "oo:session:boosted", "worker"), "test-worker");
	await flush(client);
	ttlIn("oo:session:boosted", EXPIRE_TIMEOUT);
	ttlIn("oo:output:boosted", EXPIRE_TIMEOUT);
	assert.deepStrictEqual(await call(client, "getSessCode"), [null, "normal", content]);
	assert.deepStrictEqual(await call(client, "getSessCode"), [null, null, null]);
	assert.deepStrictEqual(await call(client, "getSessCodeFlavor", "small"), [null, null, null]);
	assert.deepStrictEqual(await call(client, "getSessCodeFlavor", "big"), [null, "flavored", content]);
});

test("many workers never get the same session", async () => {
	const workers = [0, 1, 2, 3].map(() => messenger().enableSessCodeScriptsSync());
	const client = messenger();
	const sessCodes = Array.from({ length: 100 }, (_, i) => "s" + i);
	sessCodes.forEach((sessCode) => client.putSessCode(sessCode, 0, {}));
	await flush(client);
	const results = await Promise.all(Array.from({ length: 120 }, (_, i) => call(workers[i % 4], "getSessCode")));
	assert.deepStrictEqual(results.map((r) => r[1]).filter(Boolean).sort(), sessCodes.sort());
});

test("isValid tells whether a session is unknown, loading or live", async () => {
	const client = messenger();
	assert.deepStrictEqual(await call(client, "isValid", "abc"), [null, null]);
	client.putSessCode("abc", 0, {});
	assert.deepStrictEqual(await call(client, "isValid", "abc"), [null, "false"]);
	client.setLive("abc");
	assert.deepStrictEqual(await call(client, "isValid", "abc"), [null, "true"]);
});

test("touching a session, workspace or document sets when it expires", async () => {
	const client = messenger();
	client.putSessCode("abc", 0, {});
	client.touchInput("abc", false);
	client.touchOutput("abc");
	await flush(client);
	sessionKeys("abc").forEach((key) => ttlIn(key, EXPIRE_TIMEOUT));
	client.touchInput("abc", true);
	await flush(client);
	ttlIn("oo:input:abc", SHORT_TIMEOUT);

	["oo:workspace:w:sess", "ot:d:cnt", "ot:d:doc"].forEach((key) => redis.cli("SET", key, "1"));
	client.touchWorkspace("w");
	client.touchOtDoc("d");
	await flush(client);
	ttlIn("oo:workspace:w:sess", EXPIRE_TIMEOUT);
	ttlIn("ot:d:cnt", DOCUMENT_TIMEOUT);
	ttlIn("ot:d:doc", DOCUMENT_TIMEOUT);
});

test("subscribeToExpired reports our keys that expire", async () => {
	const listener = messenger().subscribeToExpired();
	const events = record(listener, "expired");
	await waitForSubscriptions(redis, 0, ["__keyevent@0__:expired"]);
	redis.cli("SET", "attachment:abc", "1", "PX", "50");
	redis.cli("SET", "oo:session:abc", "1", "PX", "200");
	redis.cli("SET", "oo:input:def", "1", "PX", "400");
	await waitUntil(() => events.length === 2, "expiry events");
	assert.deepStrictEqual(events, [["abc", "oo:session:abc"], ["def", "oo:input:def"]]);
});

test("reboot requests and flavor statuses are exchanged", async () => {
	const client = messenger();
	for (const [subscribe, event, channel, request, reply] of [
		["subscribeToRebootRequests", "reboot-request", "oo:reboot-request", "requestReboot", "replyToRebootRequest"],
		["subscribeToFlavorStatus", "flavor-status", "oo:flavor-status-big", "requestFlavorStatus", "replyToFlavorStatus"]
	]) {
		const flavor = subscribe === "subscribeToFlavorStatus" ? ["big"] : [];
		const listener = messenger()[subscribe](...flavor);
		const events = record(listener, event);
		await waitForSubscriptions(redis, 0, [channel]);
		client[request](...flavor, "id1", 5);
		client[reply](...flavor, "id1", true);
		await waitUntil(() => events.length === 2, event);
		const common = { id: "id1", token: "test-worker", hostname: events[0][2].hostname };
		assert.deepStrictEqual(events, [
			["id1", true, { ...common, isRequest: true, priority: 5 }],
			["id1", false, { ...common, isRequest: false, response: true }]
		]);
	}
});

test("a shared workspace's session code is only replaced by someone who knows it", async () => {
	const client = messenger();
	assert.deepStrictEqual(await call(client, "getWorkspaceSessCode", "w"), [null, null]);
	assert.deepStrictEqual(await call(client, "setWorkspaceSessCode", "w", "first", null), [null, [1, "first"]]);
	assert.deepStrictEqual(await call(client, "setWorkspaceSessCode", "w", "second", null), [null, [null, "first"]]);
	assert.deepStrictEqual(await call(client, "setWorkspaceSessCode", "w", "second", "wrong"), [null, [null, "first"]]);
	assert.deepStrictEqual(await call(client, "setWorkspaceSessCode", "w", "second", "first"), [null, [1, "second"]]);
	assert.deepStrictEqual(await call(client, "getWorkspaceSessCode", "w"), [null, "second"]);
});

test("workspace and OT messages carry their workspace or document", async () => {
	const workspace = messenger().subscribeToWorkspaceMsgs();
	const documents = messenger().subscribeToOtMsgs();
	const workspaceEvents = record(workspace, "ws-sub");
	const documentEvents = record(documents, "ot-sub");
	await waitForSubscriptions(redis, 2, []);
	const client = messenger();
	client.workspaceMsg("w.1", "sesscode", "abc");
	client.otMsg("doc.w.1", { type: "cursor" });
	await waitUntil(() => workspaceEvents.length === 1 && documentEvents.length === 1, "messages");
	assert.deepStrictEqual(workspaceEvents, [["w.1", "sesscode", "abc"]]);
	assert.deepStrictEqual(documentEvents, [["doc.w.1", { type: "cursor" }]]);
});

test("concurrent OT operations are transformed, saved and published", async () => {
	const listener = messenger().subscribeToOtMsgs();
	const events = record(listener, "ot-sub");
	await waitForSubscriptions(redis, 1, []);
	const client = messenger().enableOtScriptsSync();
	assert.deepStrictEqual(await call(client, "loadOtDoc", "d"), [null, -1, ""]);
	client.setOtDocContent("d", "aç😀", { type: "operation" });
	assert.deepStrictEqual(await call(client, "loadOtDoc", "d"), [null, -1, "aç😀"]);
	// Only a document that does not exist can be set.
	client.setOtDocContent("d", "other", { type: "operation" });
	client.applyOtOperation("d", 0, { chgId: "1", ops: ["→", 3] });
	client.applyOtOperation("d", 0, { chgId: "2", ops: [3, "é"] });
	assert.deepStrictEqual(await call(client, "loadOtDoc", "d"), [null, 2, "→aç😀é"]);
	await waitUntil(() => events.length === 2, "operations");
	assert.deepStrictEqual(events.map(([, m]) => [m.chgId, m.ops]), [["1", ["→", 3]], ["2", [4, "é"]]]);
	ttlIn("ot:d:ops", DOCUMENT_TIMEOUT);
	ttlIn("ot:d:doc", DOCUMENT_TIMEOUT);

	// The operations that this one would have to be transformed against have expired.
	redis.cli("DEL", "ot:d:ops");
	client.applyOtOperation("d", 0, { chgId: "3", ops: ["x", 5] });
	assert.deepStrictEqual(await call(client, "loadOtDoc", "d"), [null, 2, "→aç😀é"]);
});

test("an OT document can be renamed and destroyed", async () => {
	const client = messenger();
	redis.cli("SET", "ot:old:doc", "text");
	redis.cli("SET", "ot:old:cnt", "3");
	// There are no operations or subscription keys, and the other keys are renamed anyway.
	client.changeOtDocId("old", "new");
	assert.deepStrictEqual(await call(client, "loadOtDoc", "new"), [null, 3, "text"]);
	assert.strictEqual(exists("ot:old:doc", "ot:old:cnt"), 0);
	client.destroyOtDoc("new");
	await flush(client);
	assert.strictEqual(exists("ot:new:doc", "ot:new:cnt"), 0);
});

test("the OT and queue scripts work after Redis forgets them", { todo: "redis-scripto2 does not send a script again after NOSCRIPT, until it reconnects" }, async () => {
	const client = messenger().enableOtScriptsSync();
	const worker = messenger().enableSessCodeScriptsSync();
	await flush(client);
	await flush(worker);
	redis.cli("SCRIPT", "FLUSH");
	client.setOtDocContent("d", "a", { type: "operation" });
	client.applyOtOperation("d", 0, { ops: [1, "b"] });
	// The scripts may be retried after commands that were sent later.
	await waitUntil(() => redis.cli("GET", "ot:d:doc") === "ab", "the operation", 3000);
	assert.deepStrictEqual(await call(client, "loadOtDoc", "d"), [null, 1, "ab"]);
	client.putSessCode("abc", 0, {});
	await flush(client);
	assert.deepStrictEqual(await call(worker, "getSessCode"), [null, "abc", {}]);
});

test("errors from Redis reach the callback, or are only logged", async () => {
	const client = messenger();
	redis.cli("SET", "oo:session:abc", "not a hash");
	const [err] = await call(client, "isValid", "abc");
	assert.match(err.message, /^WRONGTYPE/);

	redis.cli("CONFIG", "SET", "maxmemory", "1");
	try {
		const [casErr] = await call(client, "setWorkspaceSessCode", "w", "new", null);
		assert.match(casErr.message, /OOM/);
		client.putSessCode("def", 0, {});
		client.setLive("def");
		client.output("def", "name", "x".repeat(MAX_PAYLOAD + 1));
		await sleep(200);
	} finally {
		redis.cli("CONFIG", "SET", "maxmemory", "0");
	}
	assert.deepStrictEqual(await call(client, "setWorkspaceSessCode", "w", "new", null), [null, [1, "new"]]);
});
