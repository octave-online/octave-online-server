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

import { useStack } from "./support/stack";
import { emailOf } from "./support/users";

const test = useStack();

// String conversion of this throws an exception
const NOT_A_STRING = { toString: 1, valueOf: 1 };
const BAD_VALUES = [undefined, null, 5, true, [], [5], {}, { $ne: null }, NOT_A_STRING, "a\0b", "__proto__"];

// Every message that the client can send, with all of its fields
const MESSAGES: Record<string, any> = {
	"init": { action: "session", info: null, sessCode: null, skipCreate: false, flavor: null },
	"enroll": { program: "default" },
	"update_students": { program: "cs101" },
	"oo.unenroll_student": { userId: "0".repeat(24) },
	"oo.reenroll_student": { userId: "0".repeat(24), program: "cs101" },
	"oo.ping": { startTime: 1 },
	"oo.toggle_sharing": { enabled: true },
	"oo.set_password": { new_pwd: "secret" },
	"oo.create_bucket": { filenames: ["a.m"], main: null, butype: "missing", base_bucket_id: null, shortlink: "malformed" },
	"oo.delete_bucket": { bucket_id: "missing" },
	"oo.change_bucket_shortlink": { old_shortlink: null, new_shortlink: "malformed2" },
	"oo.flavor_upgrade": { flavor: "missing" },
	"oo.generate_zip": {},
	"oo.gtag_status": { gtagUrl: "/gtag.js", dataLayer: [{ 0: "js", 1: "2026-12-29T00:00:00.000Z" }] },
	"ot.change": { docId: "missing", rev: 0, op: [1, "x", -1] },
	"ot.cursor": { docId: "missing", cursor: { position: 0, selectionEnd: 0 } },
	"signal": {},
	"data": { data: "" },
	"list": {},
	"refresh": {},
	"save": { filename: "a.m", content: "abc" },
	"rename": { filename: "a.m", newname: "a.m" },
	"delete": { filename: "missing.m" },
	"binary": { filename: "a.m" },
	"oo.add_time": {},
	"oo.acknowledge_payload": {},
	"siofu_start": { id: 1, name: "a.txt", mtime: 1, meta: {}, size: 1, encoding: "octet" },
	"siofu_progress": { id: 1, size: 1, start: 0, end: 1, content: "eA==", base64: true },
	"siofu_done": { id: 1, interrupt: false },
	"oo.reconnect": {}
};

// Each message with one bad field at a time, and with bad data as a whole
function malformedMessages(): [any, any][] {
	const result: [any, any][] = [
		[123, {}], ["error", {}], ["toString", {}], ["http://json-schema.org/draft-07/schema", {}], ["*", { data: [NOT_A_STRING, {}] }], ["*", undefined], ["*", {}], ["*", { data: 5 }], ["user-info", {}], ["missing", {}],
		["oo.create_bucket", { ...MESSAGES["oo.create_bucket"], filenames: ["a\0b"] }],
		["siofu_progress", { ...MESSAGES["siofu_progress"], content: 1e12 }]
	];
	Object.entries(MESSAGES).forEach(([name, data]) => {
		[undefined, null, 5, "x", []].forEach((bad) => result.push([name, bad]));
		Object.keys(data).forEach((field) => {
			BAD_VALUES.forEach((bad) => result.push([name, { ...data, [field]: bad }]));
		});
	});
	// These are valid with some of the values above, and then end the session.
	return result.filter(([name]) => name !== "oo.toggle_sharing" && name !== "oo.set_password").concat([
		["oo.toggle_sharing", { enabled: NOT_A_STRING }],
		["oo.set_password", { new_pwd: 5 }]
	]);
}

test("front accepts every message that the client sends", async (stack) => {
	const { client } = await stack.user("wellformed");
	for (const [index, [name, data]] of Object.entries(MESSAGES).entries()) {
		client.send(name, data);
		client.send("oo.ping", { startTime: index });
		await client.waitFor("oo.pong", (d: any) => d.startTime === index);
	}
	assert.doesNotMatch(stack.front.output, /Ignoring (unknown|invalid) message/);

	client.send("missing");
	client.send("save", { filename: "a.m" });
	await stack.front.waitForOutput(/Ignoring unknown message from client: missing/);
	await stack.front.waitForOutput(/Ignoring invalid message from client: save data must have required property 'content'/);
});

test("front and the back server survive malformed messages", async (stack) => {
	// A shared workspace, so that front reads the messages itself too
	const before = await stack.user("malformed");
	before.client.send("oo.toggle_sharing", { enabled: true });
	await before.client.waitFor("reload");
	await stack.leave(before);
	const session = await stack.user("malformed");
	const { client } = session;
	client.send("save", { filename: "a.m", content: "abc" });
	const { docId } = await client.waitFor("ws.doc", (d: any) => d.filename === "a.m");
	const { rev } = await client.waitFor("ot.doc", (d: any) => d.docId === docId);

	const messages = malformedMessages().concat([
		["ot.change", { docId, rev, op: [{}] }],
		["ot.change", { docId, rev, op: [null] }],
		["ot.change", { docId, rev, op: [0] }],
		["ot.change", { docId, rev: NOT_A_STRING, op: ["x"] }]
	]);
	for (const [index, [name, data]] of messages.entries()) {
		client.send(name, data);
		client.send("oo.ping", { startTime: index });
		await client.waitFor("oo.pong", (d: any) => d.startTime === index);
	}

	const user = await stack.mongo.db.collection("users").findOne({ email: emailOf("malformed") });
	assert.strictEqual(await stack.mongo.db.collection("buckets").countDocuments({ user_id: user!._id }), 0);
	client.command("disp(\"survived\")");
	await client.waitForOutput("stdout", "survived\n");
});

test("front survives a malformed init", async (stack) => {
	for (const field of Object.keys(MESSAGES["init"])) {
		for (const bad of BAD_VALUES) {
			await stack.open({ [field]: bad });
		}
		stack.closeClients();
	}
	await stack.guest();
});
