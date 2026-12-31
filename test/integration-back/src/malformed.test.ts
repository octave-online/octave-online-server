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

import { testUser } from "./support/front";
import { useStack } from "./support/stack";

const test = useStack();

// Front drops most of these, but the back server must not rely on that: one exception ends everyone's sessions.
const MALFORMED: [string, any][] = [
	["save", { filename: 5, content: "x" }],
	["save", { filename: "a.m" }],
	["save", { filename: "a\0b", content: "x" }],
	["rename", { filename: 5, newname: "b.m" }],
	["rename", { filename: "a.m", newname: "a\0b" }],
	["delete", { filename: 5 }],
	["delete", { filename: "a\0b" }],
	["binary", { filename: {} }],
	["binary", { filename: "a\0b" }],
	["read-delete-binary", { filename: 5 }],
	["siofu_start", {}],
	["siofu_start", { name: 5 }],
	["siofu_progress", { id: 99 }],
	["siofu_start", { id: 1, name: "a.txt", mtime: 1, size: 1, encoding: "octet", meta: {} }],
	["siofu_progress", { id: 1, content: 1e12 }],
	["siofu_progress", { id: "__proto__", content: "eA==", base64: true, size: 1 }],
	["oo.create_bucket", { bucket_id: "malformed", filenames: [5] }],
	["save", null],
	["delete", null],
	["siofu_start", null],
	["user-info", null]
];

test("the back server survives malformed messages", async (stack) => {
	const { client } = await stack.session(testUser("malformed_user"));
	for (const [index, [name, data]] of MALFORMED.entries()) {
		client.send(name, data);
		client.command("disp(7)");
		await client.waitForPrompt(index + 2);
	}
	assert.strictEqual(client.output("stdout"), "7\n".repeat(MALFORMED.length));
});

test("a message without data does not hold up the next one", async (stack) => {
	const { client } = await stack.session();
	client.send("refresh", null as any);
	const start = Date.now();
	client.command("disp(7)");
	await client.waitForPrompt(2);
	// Much less than redis.expire.timeout, which is how long it used to take
	assert.ok(Date.now() - start < 8000, "the command had to wait");
});
