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

// What the user gets from Octave.  CI runs this with the fake and with real Octave, so it also shows that they agree.
// Use every statement of the fake in this suite, because the front tests rely on the fake alone.
const test = useStack();

const statements: [string, string][] = [
	["x = 5", "x = 5\n"],
	["x", "x = 5\n"],
	["y = -6;", ""],
	["y", "y = -6\n"],
	["disp(7)", "7\n"],
	["disp(\"text\")", "text\n"],
	["disp(repmat(\"x\", 1, 50000))", "x".repeat(50000) + "\n"],
	["pause(0.1)", ""]
];

test("statements print their results before the next prompt", async (stack) => {
	const { client } = await stack.session(testUser("printing_user", { payloadLimit: 100000 }));
	let expected = "";
	for (const [index, [statement, output]] of statements.entries()) {
		client.command(statement);
		await client.waitForPrompt(index + 2);
		expected += output;
		assert.strictEqual(client.output("stdout"), expected, statement);
	}
	assert.strictEqual(client.output("stderr"), "");
});

test("pasted lines run in order, including a loop and a comment", async (stack) => {
	const { client } = await stack.session();
	client.command("a = 1\n% note\n\nfor i = 1:2\ni\nend\na");
	await client.waitForPrompt(4);
	// Octave shows "> " when it needs the rest of a loop, which depends on timing
	assert.strictEqual(client.output("stdout").replace(/> /g, ""), "a = 1\ni = 1\ni = 2\na = 1\n");
});

test("an error message has the form that front passes on", async (stack) => {
	const { client } = await stack.session();
	client.command("error(\"boom\")");
	assert.deepStrictEqual(await client.waitFor("data"), { type: "stderr", data: "error: boom\n" });
	await client.waitForPrompt(2);
});

test("a plot has the form that front passes on", async (stack) => {
	const { client } = await stack.session();
	client.command("plot(1:3)");
	const { id, content } = await client.waitFor("plotd");
	assert.match(content, /<svg/);
	const md5 = createHash("md5").update(content, "utf-8").digest("hex");
	assert.deepStrictEqual(await client.waitFor("plote"), { id, md5, command_number: 2 });
	await client.waitForPrompt(2);
});

test("clc clears the screen", async (stack) => {
	const { client } = await stack.session();
	client.command("clc");
	assert.deepStrictEqual(await client.waitFor("ctrl"), { command: "clc" });
	await client.waitForPrompt(2);
});

test("a signal interrupts a running command", async (stack) => {
	const { client } = await stack.session();
	for (const [index, command] of ["while true; end", "pause(60)"].entries()) {
		client.command(command);
		client.send("signal");
		await client.waitForPrompt(index + 2);
	}
	client.command("disp(\"usable\")");
	await client.waitForOutput("stdout", "usable\n");
	assert.strictEqual(client.output("stderr"), "");
});

test("a saved script runs", async (stack) => {
	const { client } = await stack.session();
	client.send("save", { filename: "hello.m", content: "disp(\"hello\")\n% note\ny = 2\n" });
	await client.waitFor("saved");
	client.command("hello");
	await client.waitForPrompt(2);
	assert.strictEqual(client.output("stdout"), "hello\ny = 2\n");
});

test("edit creates a new file with the name it was given, and sends it to the client", async (stack) => {
	const user = testUser("editing_user");
	const { client } = await stack.session(user);
	client.command("edit script.m");
	const script = await client.waitFor("file-info");
	assert.strictEqual(script.filename, "script.m");
	assert.match(Buffer.from(script.content, "base64").toString("utf-8"), /^function .*\n/m);
	// Older clients would overwrite the new file if "file" were an absolute path.
	assert.deepStrictEqual(await client.waitFor("edit-file"), { file: "script.m", filename: "script.m" });
	client.command("mkdir(\"folder\");");
	client.command("cd(\"folder\")");
	client.command("edit inner.m");
	assert.strictEqual((await client.waitFor("file-info")).filename, "folder/inner.m");
	assert.deepStrictEqual(await client.waitFor("edit-file"), { file: "inner.m", filename: "folder/inner.m" });
	await client.waitForPrompt(5);
	assert.strictEqual(client.output("stderr"), "");

	// The file manager reads the list from disk
	client.send("list");
	const { files } = await client.waitFor("user");
	assert.deepStrictEqual(Object.keys(files).sort(), ["folder/inner.m", "script.m"]);
	client.send("commit", { comment: "test" });
	await client.waitFor("committed");
	assert.match(stack.git.show(user.parametrized, "script.m") || "", /^function /m);
});

test("edit sends the client a file that Octave wrote earlier, with its content first", async (stack) => {
	const { client } = await stack.session();
	client.command("dlmwrite(\"old.csv\", 5)");
	client.command("edit old.csv");
	const content = Buffer.from("5\n", "utf-8").toString("base64");
	assert.deepStrictEqual(await client.waitFor("file-info"), { filename: "old.csv", isText: true, content });
	const { file, filename } = await client.waitFor("edit-file");
	assert.strictEqual(filename, "old.csv");
	assert.match(file, /^\/.*\/old\.csv$/);
	// The client opens the file only if it knows it already.
	const names = client.events.map((e) => e.name);
	assert.ok(names.indexOf("file-info") < names.indexOf("edit-file"));
});

test("edit doesn't send the content of a file outside the user's directory", async (stack) => {
	const { client } = await stack.session();
	client.command("symlink(\"/etc/passwd\", \"link.txt\");");
	client.command("symlink(\"/etc\", \"folder\");");
	for (const name of ["link.txt", "folder/passwd"]) {
		client.command(`edit ${name}`);
		assert.strictEqual((await client.waitFor("edit-file")).filename, name);
	}
	client.command("edit /etc/passwd");
	assert.deepStrictEqual(await client.waitFor("edit-file"), { file: "/etc/passwd" });
	assert.ok(!client.events.some((e) => e.name === "file-info"));
});

test("a file that Octave writes is listed after a refresh, and committed", async (stack) => {
	const user = testUser("writing_user");
	const session = await stack.session(user);
	session.client.command("dlmwrite(\"out.csv\", 5)");
	await session.client.waitForPrompt(2);
	session.client.send("refresh");
	const { files } = await session.client.waitFor("user");
	assert.deepStrictEqual(files, { "out.csv": { isText: true, content: Buffer.from("5\n", "utf-8").toString("base64") } });

	session.client.send("commit", { comment: "test" });
	await session.client.waitFor("committed");
	assert.strictEqual(stack.git.show(user.parametrized, "out.csv"), "5\n");
});
