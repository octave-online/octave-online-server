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
	assert.match(await client.waitForOutput("stderr"), /no such file missing\.m/);
});

test("deleting a missing file reports an error", async (stack) => {
	const { client } = await stack.guest();
	client.send("delete", { filename: "missing.m" });
	assert.match(await client.waitForOutput("stderr"), /missing\.m does not exist/);
});
