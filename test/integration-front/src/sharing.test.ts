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
import * as path from "path";

import { ROOT } from "../../support/paths";
import { Client } from "./support/client";
import { Stack, useStack } from "./support/stack";
import { emailOf } from "./support/users";

// The copy that front uses.  The web client has its own.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { TextOperation } = require(path.join(ROOT, "front", "node_modules", "ot"));

const test = useStack();

// Turns on sharing, as its button does.  Returns the owner's new session and the key in the link that they can give out.
async function share(stack: Stack, name: string) {
	const before = await stack.user(name);
	before.client.send("oo.toggle_sharing", { enabled: true });
	await before.client.waitFor("reload");
	await stack.leave(before);
	const owner = await stack.user(name);
	const { share_key: key } = (await stack.mongo.db.collection("users").findOne({ email: emailOf(name) }))!;
	return { owner, key };
}

async function join(stack: Stack, key: string): Promise<Client> {
	const client = await stack.open({ action: "student", info: key });
	await client.waitFor("sesscode");
	await client.waitFor("files-ready");
	return client;
}

test("two people in a shared workspace see the same commands and output", async (stack) => {
	const { owner, key } = await share(stack, "sharer");
	const guest = await join(stack, key);

	owner.client.command("x = 5");
	assert.strictEqual(await guest.waitFor("ws.command"), "x = 5");
	await guest.waitForOutput("stdout", "x = 5\n");
	await owner.client.waitForPrompt(2);

	guest.command("x");
	assert.strictEqual(await owner.client.waitFor("ws.command"), "x");
	// Once for each command
	await owner.client.waitForOutput("stdout", "x = 5\n");
	await owner.client.waitForOutput("stdout", "x = 5\n");
});

test("two people edit the same file at the same time", async (stack) => {
	const { owner, key } = await share(stack, "editor");
	const guest = await join(stack, key);

	owner.client.send("save", { filename: "a.m", content: "abc" });
	assert.deepStrictEqual(await guest.waitFor("ws.save"), { filename: "a.m", content: "abc" });
	const isFile = (d: any) => d.filename === "a.m";
	const { docId } = await owner.client.waitFor("ws.doc", isFile);
	await guest.waitFor("ws.doc", isFile);

	// Both start from the same revision, so one of the edits has to be adjusted to the other.
	const isDoc = (d: any) => d.docId === docId;
	const { rev } = await guest.waitFor("ot.doc", isDoc);
	assert.strictEqual((await owner.client.waitFor("ot.doc", isDoc)).rev, rev);
	owner.client.send("ot.change", { docId, rev, op: new TextOperation().insert("1").retain(3).toJSON() });
	guest.send("ot.change", { docId, rev, op: new TextOperation().retain(3).insert("2").toJSON() });
	await owner.client.waitFor("ot.ack", isDoc);
	await guest.waitFor("ot.ack", isDoc);
	await owner.client.waitFor("ot.broadcast", isDoc);
	await guest.waitFor("ot.broadcast", isDoc);

	const late = await join(stack, key);
	late.send("list");
	assert.strictEqual((await late.waitFor("ot.doc", isDoc)).content, "1abc2");
});

test("people in a shared workspace see each other's cursor", async (stack) => {
	const { owner, key } = await share(stack, "pointer");
	const guest = await join(stack, key);

	owner.client.send("save", { filename: "a.m", content: "abc" });
	const { docId } = await owner.client.waitFor("ws.doc", (d: any) => d.filename === "a.m");
	const isDoc = (d: any) => d.docId === docId;
	await owner.client.waitFor("ot.doc", isDoc);
	await guest.waitFor("ot.doc", isDoc);

	// Only the fields that the web client sends are passed on.
	for (const cursor of ["x", [1], { position: "1", selectionEnd: 2 }, { position: 1, selectionEnd: {} }]) {
		owner.client.send("ot.cursor", { docId, cursor });
	}
	owner.client.send("ot.cursor", { docId, cursor: { position: 1, selectionEnd: 2, extra: "x" } });
	assert.deepStrictEqual((await guest.waitFor("ot.cursor", isDoc)).cursor, { position: 1, selectionEnd: 2 });
});

test("after sharing is turned off, the link stops working", async (stack) => {
	const { owner, key } = await share(stack, "unsharer");
	const guest = await join(stack, key);
	owner.client.send("oo.toggle_sharing", { enabled: false });
	await owner.client.waitFor("reload");
	assert.strictEqual(await guest.waitFor("destroy-u"), "Sharing Disabled");

	const late = await stack.open({ action: "student", info: key });
	assert.strictEqual(await late.waitFor("destroy-u"), "No Such Workspace");
});
