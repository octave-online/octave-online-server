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

import { Client } from "./support/client";
import { useStack } from "./support/stack";

const test = useStack();

const CONTENT = "disp(\"héllo\")\n";
const BASE64 = Buffer.from(CONTENT, "utf-8").toString("base64");

async function list(client: Client) {
	client.send("list");
	return (await client.waitFor("user")).files;
}

test("save, list, download, rename and delete a file", async (stack) => {
	const { client } = await stack.guest();

	client.send("save", { filename: "a.m", content: CONTENT });
	assert.strictEqual((await client.waitFor("saved")).filename, "a.m");
	assert.deepStrictEqual(await list(client), { "a.m": { isText: true, content: BASE64 } });

	client.send("binary", { filename: "a.m" });
	const binary = await client.waitFor("binary");
	assert.strictEqual(binary.filename, "a.m");
	assert.strictEqual(binary.base64data, BASE64);

	client.send("rename", { filename: "a.m", newname: "b.m" });
	const renamed = await client.waitFor("renamed");
	assert.deepStrictEqual([renamed.oldname, renamed.newname], ["a.m", "b.m"]);
	assert.deepStrictEqual(Object.keys(await list(client)), ["b.m"]);

	client.send("delete", { filename: "b.m" });
	assert.strictEqual((await client.waitFor("deleted")).filename, "b.m");
	assert.deepStrictEqual(await list(client), {});
});

test("renaming a missing file reports an error", async (stack) => {
	const { client } = await stack.guest();
	client.send("rename", { filename: "missing.m", newname: "b.m" });
	await client.waitForOutput("stderr", "no such file");
});

test("deleting a missing file reports an error", async (stack) => {
	const { client } = await stack.guest();
	client.send("delete", { filename: "missing.m" });
	await client.waitForOutput("stderr", "missing.m does not exist");
});

test("a file that edit creates is added to the file list", async (stack) => {
	const { client } = await stack.guest();
	client.command("edit script.m");
	const { filename, isText, content } = await client.waitFor("edit-file");
	assert.strictEqual(filename, "script.m");
	assert.deepStrictEqual(await list(client), { "script.m": { isText, content } });
});

test("an uploaded file is listed and can be read", async (stack) => {
	const { client } = await stack.guest();
	const content = Buffer.from("1,2,3\n", "utf-8");
	// What socketio-file-upload does in the web client
	client.send("siofu_start", { id: 0, name: "data.csv", size: content.length, mtime: new Date(), encoding: "octet", meta: {} });
	const { id } = await client.waitFor("siofu_ready");
	client.send("siofu_progress", { id, content: content.toString("base64"), base64: true, size: content.length, start: 0, end: content.length });
	client.send("siofu_done", { id });
	const added = await client.waitFor("fileadd");
	assert.strictEqual(added.filename, "data.csv");
	assert.strictEqual(added.content, content.toString("base64"));

	client.command("printf(\"%s\", fileread(\"data.csv\"))");
	await client.waitForOutput("stdout", "1,2,3\n");
});

test("a file uploaded in several chunks arrives whole", async (stack) => {
	const { client } = await stack.guest();
	const content = Buffer.from("x".repeat(25000), "utf-8");
	const chunkSize = 10000;
	client.send("siofu_start", { id: 0, name: "big.txt", size: content.length, mtime: new Date(), encoding: "octet", meta: {} });
	const { id } = await client.waitFor("siofu_ready");
	// Newer versions of the upload library send the next chunk only after the server has acknowledged the last one.
	for (let start = 0; start < content.length; start += chunkSize) {
		const chunk = content.subarray(start, start + chunkSize);
		client.send("siofu_progress", { id, content: chunk.toString("base64"), base64: true, size: content.length, start, end: start + chunk.length });
		assert.strictEqual((await client.waitFor("siofu_chunk")).id, id);
	}
	client.send("siofu_done", { id });
	const added = await client.waitFor("fileadd");
	assert.strictEqual(added.content, content.toString("base64"));
});

// The web client's version of the upload library doesn't wait, so the server's acknowledgements arrive in a burst.
test("many chunks sent without waiting don't end the session", async (stack) => {
	const { client } = await stack.guest();
	const content = Buffer.from("x".repeat(3000), "utf-8");
	const chunkSize = 10;
	client.send("siofu_start", { id: 0, name: "many.txt", size: content.length, mtime: new Date(), encoding: "octet", meta: {} });
	const { id } = await client.waitFor("siofu_ready");
	for (let start = 0; start < content.length; start += chunkSize) {
		const chunk = content.subarray(start, start + chunkSize);
		client.send("siofu_progress", { id, content: chunk.toString("base64"), base64: true, size: content.length, start, end: start + chunk.length });
	}
	client.send("siofu_done", { id });
	const added = await client.waitFor("fileadd");
	assert.strictEqual(added.content, content.toString("base64"));
	client.command("disp(1)");
	await client.waitForOutput("stdout", "1\n");
});
