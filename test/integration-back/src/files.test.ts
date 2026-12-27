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
import { createHash } from "crypto";

import { testUser } from "./support/front";
import { useStack } from "./support/stack";

const test = useStack();

const base64 = (text: string) => Buffer.from(text, "utf-8").toString("base64");

test("a saved file is committed and loaded into the next session", async (stack) => {
	const user = testUser("files_user");
	const first = await stack.session(user);
	first.client.send("save", { filename: "a.m", content: "disp(1)\n" });
	assert.strictEqual((await first.client.waitFor("saved")).success, true);
	first.client.close();
	await stack.back.waitForOutput(/Session successfully destroyed: Client Disconnect/);
	assert.strictEqual(stack.git.show(user.parametrized, "a.m"), "disp(1)\n");

	const { client, sessCode } = stack.front.open(user);
	const { files } = await client.waitFor("user");
	assert.strictEqual(Buffer.from(files["a.m"].content, "base64").toString("utf-8"), "disp(1)\n");
	await client.waitForPrompt(1);
	client.command("printf(\"%s\", fileread(\"a.m\"))");
	await client.waitForOutput("stdout", "disp(1)\n");
	assert.ok(sessCode !== first.sessCode);
});

test("each file operation is confirmed", async (stack) => {
	const { client } = await stack.session(testUser("operations_user"));
	const content = "héllo\n";
	client.send("save", { filename: "a.m", content });
	const md5sum = createHash("md5").update(content, "utf-8").digest("hex");
	assert.deepStrictEqual(await client.waitFor("saved"), { success: true, filename: "a.m", md5sum });

	client.send("rename", { filename: "a.m", newname: "b.m" });
	assert.deepStrictEqual(await client.waitFor("renamed"), { success: true, oldname: "a.m", newname: "b.m" });

	client.send("binary", { filename: "b.m" });
	const { filename, base64data } = await client.waitFor("binary");
	assert.deepStrictEqual([filename, base64data], ["b.m", base64(content)]);

	client.send("list");
	assert.deepStrictEqual((await client.waitFor("user")).files, { "b.m": { isText: true, content: base64(content) } });

	client.send("delete", { filename: "b.m" });
	assert.deepStrictEqual(await client.waitFor("deleted"), { success: true, filename: "b.m" });
	client.send("list");
	assert.deepStrictEqual((await client.waitFor("user")).files, {});
});

test("a failed file operation is reported as an error message", async (stack) => {
	const { client } = await stack.session();
	client.send("delete", { filename: "missing.m" });
	await client.waitForOutput("stderr", "missing.m does not exist");
	client.send("rename", { filename: "missing.m", newname: "b.m" });
	await client.waitForOutput("stderr", "no such file");
	assert.ok(!client.events.some((e) => e.name === "deleted" || e.name === "renamed"));
});

test("a file too large for one Redis message goes both ways", async (stack) => {
	const { client } = await stack.session();
	const content = "x".repeat(200000);
	client.send("save", { filename: "large.txt", content });
	await client.waitFor("saved");
	client.send("binary", { filename: "large.txt" });
	assert.strictEqual((await client.waitFor("binary")).base64data, base64(content));
});
