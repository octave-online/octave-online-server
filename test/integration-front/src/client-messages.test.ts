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

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { test as plainTest } from "node:test";

import { ROOT } from "../../support/paths";
import { Client, connect, connectV2 } from "./support/client";
import { Stack, useStack } from "./support/stack";

const test = useStack();

const ID = "0123456789abcdef01234567";

// What the web client sends in its first message: client.js, socketListeners.init
const INITS = [
	{ action: "session", sessCode: null, skipCreate: false },
	{ action: "session", sessCode: ID, skipCreate: true },
	{ action: "workspace", info: "abc", skipCreate: false },
	{ action: "student", info: "abc", skipCreate: false },
	{ action: "bucket", info: "abc", sessCode: null, skipCreate: false },
	{ action: "project", info: "abc", sessCode: ID, skipCreate: false }
];

// Every other message that the web client sends, with the values that each field can have
const MESSAGES: [string, object][] = [
	// client.js, socket
	["signal", {}],
	["data", { data: "x = 1\ny = 2" }],
	// The stop button
	["data", { data: "" }],
	["save", { filename: "dir/a.m", content: "disp(\"héllo 😀\")\n" }],
	["save", { filename: "a.m", content: "" }],
	["save", { filename: "a.m", content: "x".repeat(500000) }],
	["rename", { filename: "a.m", newname: "b c.m" }],
	["binary", { filename: "b c.m" }],
	["delete", { filename: "b c.m" }],
	["enroll", { program: "default" }],
	["enroll", { program: "" }],
	["update_students", { program: "cs101" }],
	["oo.unenroll_student", { userId: ID }],
	["oo.reenroll_student", { userId: ID, program: "cs101" }],
	["refresh", {}],
	["oo.toggle_sharing", { enabled: true }],
	["oo.toggle_sharing", { enabled: false }],
	["oo.add_time", {}],
	["oo.acknowledge_payload", {}],
	["oo.set_password", { new_pwd: "secret" }],
	["oo.set_password", { new_pwd: "" }],
	["oo.create_bucket", { filenames: ["a.m", "dir/b.m"], main: "a.m", butype: "readonly", base_bucket_id: null, shortlink: "abcde123" }],
	["oo.create_bucket", { filenames: [], main: null, butype: "editable", base_bucket_id: "abc", shortlink: "" }],
	["oo.delete_bucket", { bucket_id: "abc" }],
	["oo.change_bucket_shortlink", { old_shortlink: "abcde123", new_shortlink: "ábcde" }],
	// A bucket from before there were shortlinks
	["oo.change_bucket_shortlink", { old_shortlink: undefined, new_shortlink: "abcde" }],
	["oo.generate_zip", {}],
	["oo.ping", { startTime: Date.now() }],
	// anal.js.  The entries are "arguments" objects.
	["oo.gtag_status", { gtagUrl: "https://www.googletagmanager.com/gtag/js?id=x", dataLayer: [{ 0: "js", 1: new Date() }, { 0: "event", 1: "width", 2: { event_category: "browser-size", event_label: 1000 } }] }],
	// ot-handler.js
	["ot.change", { docId: "prompt.abc", rev: 0, op: ["x"] }],
	["ot.change", { docId: "prompt.abc", rev: 12, op: [3, "x\n", -2, 1] }],
	["ot.change", { docId: "prompt.abc", rev: 13, op: [] }],
	["ot.cursor", { docId: "prompt.abc", cursor: { position: 0, selectionEnd: 4 } }],
	// socketio-file-upload
	["siofu_start", { name: "a b.txt", mtime: 1767225600000, meta: {}, size: 1, encoding: "octet", id: 0 }],
	["siofu_progress", { id: 0, size: 1, start: 0, end: 1, content: "eA==", base64: true }],
	["siofu_done", { id: 0 }],
	// An empty file, in a browser without File.lastModified
	["siofu_start", { name: "empty", mtime: undefined, meta: {}, size: 0, encoding: "octet", id: 1 }],
	["siofu_progress", { id: 1, size: 0, start: 0, end: 0, content: "", base64: true }],
	["siofu_done", { id: 1, interrupt: true }],
	// The restart button.  Last, because it can start another session.
	["oo.reconnect", {}]
];

// The names of the properties of an object in the source code of the web client.  Understands only the style
// that is used there, one "name: value" on each line, and throws an exception for anything else.
function fieldsInSource(body: string, indent: string): string[] {
	const fields: string[] = [];
	let nested = false;
	for (const line of body.split("\n")) {
		if (line.startsWith(indent + "\t")) {
			assert.ok(nested, `Could not read: ${line}`);
			continue;
		}
		if (nested && /^[})\]]+,?$/.test(line.slice(indent.length))) {
			nested = false;
			continue;
		}
		const match = /^(\w+): (.*)$/.exec(line.slice(indent.length));
		assert.ok(!nested && line.startsWith(indent) && match, `Could not read: ${line}`);
		fields.push(match[1]);
		nested = /[{([]$/.test(match[2]);
		// Another property on the same line
		assert.ok(nested || !/,\s*["'\w]+\s*(:|,|$)/.test(match[2]), `Could not read: ${line}`);
	}
	return fields;
}

// The names and fields of the messages in the source code of the web client
function messagesInSource(filename: string): [string, string[]][] {
	const source = fs.readFileSync(path.join(ROOT, "client/app/js", filename), "utf-8");
	const messages: [string, string[]][] = [];
	const pattern = /^(\t+)(?:return )?OctMethods\.socket\.(?:emit\("([^"]+)", |gtagStatus\()\{(?:\n([^]*?)\n\1)?\}\);$/gm;
	for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
		const [, indent, name, body] = match;
		messages.push([name || "oo.gtag_status", body ? fieldsInSource(body, indent + "\t") : []]);
	}
	// gtagStatus in client.js passes on the data that it gets from anal.js.
	const calls = source.match(/socket\.(emit\("(?!oo\.gtag_status")|gtagStatus\()/g) || [];
	assert.strictEqual(messages.length, calls.length, `Could not read every message in ${filename}`);
	return messages;
}

const shape = (name: string, fields: string[]) => `${name}(${fields.sort().join(", ")})`;

plainTest("the messages in this file are the ones in the web client's source code", () => {
	const known = new Set([...INITS.map((data): [string, object] => ["init", data]), ...MESSAGES].map(([name, data]) => shape(name, Object.keys(data))));
	const sent = ["client.js", "ot-handler.js", "anal.js"].flatMap(messagesInSource);
	assert.ok(sent.some(([name]) => name === "oo.gtag_status"));
	assert.deepStrictEqual(sent.map(([name, fields]) => shape(name, fields)).filter((message) => !known.has(message)), []);
});

let markers = 0;

// What front has logged about messages from clients, as [socket ID, text]
async function messageLog(stack: Stack): Promise<[string, string][]> {
	// Once the log has this message from another client, it has everything from before.
	const marker = `marker-${++markers}`;
	const client = stack.connect();
	await client.waitFor("init");
	client.send(marker);
	await stack.front.waitForOutput(new RegExp(`client: ${marker}\n`));
	return stack.front.output.split("\n")
		.map((line) => /oo:client-messages:(\S+):warn\s+(.*)$/.exec(line))
		.filter((match) => match && !match[2].includes("marker-"))
		.map((match) => [match![1], match![2]]);
}

async function waitUntilRead(client: Client): Promise<void> {
	const startTime = Date.now();
	client.send("oo.ping", { startTime });
	await client.waitFor("oo.pong", (d: any) => d.startTime === startTime);
}

// The log of one client, which is found by its session code as an administrator would.
async function logOf(stack: Stack, { client, sessCode }: { client: Client; sessCode: string }): Promise<string[]> {
	await waitUntilRead(client);
	const log = await messageLog(stack);
	const socketId = new RegExp(`oo:socker-handler:(\\S+):info\\s+SessCode ${sessCode}`).exec(stack.front.output)![1];
	return log.filter(([id]) => id === socketId).map(([, text]) => text);
}

[connect, connectV2].forEach((factory) => {
	test(`front keeps every field that the web client sends (${factory.name})`, async (stack) => {
		for (const init of INITS) {
			await waitUntilRead(await stack.open(init, "", factory as typeof connect));
		}
		const { client } = await stack.guest(factory as typeof connect);
		for (const [name, data] of MESSAGES) {
			client.send(name, data);
			await waitUntilRead(client);
		}
		assert.deepStrictEqual(await messageLog(stack), []);
	});
});

test("front logs the names of removed fields, once and without their values", async (stack) => {
	const session = await stack.guest();
	for (let i = 0; i < 50; i++) {
		session.client.send("save", { filename: "a.m", content: "private1", extra: "private2", other: { nested: "private3" } });
	}
	await session.client.waitFor("saved");
	session.client.send("save", { filename: "a.m", content: "private1", extra: "private2" });
	session.client.send("save", { filename: "a.m", contents: "private1" });
	assert.deepStrictEqual(await logOf(stack, session), [
		"Removing unknown fields from client message: save: extra, other",
		"Removing unknown fields from client message: save: extra",
		"Removing unknown fields from client message: save: contents",
		"Ignoring invalid message from client: save data must have required property 'content'"
	]);
});

test("front logs a repeated bad message once for each client", async (stack) => {
	const sessions = [await stack.guest(), await stack.guest()];
	for (const session of sessions) {
		for (let i = 0; i < 50; i++) {
			session.client.send("missing", { data: "private" });
			session.client.send("data", { data: 5 });
		}
		assert.deepStrictEqual(await logOf(stack, session), [
			"Ignoring unknown message from client: missing",
			"Ignoring invalid message from client: data data/data must be string"
		]);
	}
});

test("front logs hostile names on one short line", async (stack) => {
	const session = await stack.guest();
	const { client } = session;
	client.send("a\nb\r\u001b[31m\u2028%s");
	client.send("n".repeat(100000));
	client.send("signal", { "a\nb\r\u001b[31m\u2028%s": 1, ["f".repeat(100000)]: 1, "": 1 });
	client.send("signal", JSON.parse("{\"__proto__\": 1, \"constructor\": 1}"));
	const many: Record<string, number> = {};
	for (let i = 0; i < 5000; i++) many["k" + i] = i;
	client.send("signal", many);
	assert.deepStrictEqual(await logOf(stack, session), [
		"Ignoring unknown message from client: a?b???31m??s",
		`Ignoring unknown message from client: ${"n".repeat(40)}...`,
		`Removing unknown fields from client message: signal: a?b???31m??s, ${"f".repeat(40)}..., `,
		"Removing unknown fields from client message: signal: __proto__, constructor",
		"Removing unknown fields from client message: signal: k0, k1, k2, k3, k4, k5, k6, k7, k8, k9 and 4990 more"
	]);
});

test("one client cannot fill the log", async (stack) => {
	const session = await stack.guest();
	for (let i = 0; i < 200; i++) {
		session.client.send("unknown" + i);
		session.client.send("signal", { ["field" + i]: 1 });
	}
	const log = await logOf(stack, session);
	assert.strictEqual(log.length, 21);
	assert.strictEqual(log[20], "Not logging more problems with messages from this client");

	// Messages still work, and so does the log of other clients.
	session.client.command("disp(\"still here\")");
	await session.client.waitForOutput("stdout", "still here\n");
	const other = await stack.guest();
	other.client.send("missing");
	assert.deepStrictEqual(await logOf(stack, other), ["Ignoring unknown message from client: missing"]);
});
