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
import { execFileSync } from "child_process";
import { createHash } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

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

test("a plot image is sent and deleted", async (stack) => {
	const { client } = await stack.session();
	client.send("save", { filename: "a.png", content: "image" });
	await client.waitFor("saved");
	client.send("read-delete-binary", { filename: "a.png" });
	assert.deepStrictEqual(await client.waitFor("deleted-binary"), { success: true, filename: "a.png", base64data: base64("image"), mime: "image/png" });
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

test("a Git repository inside the user's files is not saved, and its settings are ignored", async (stack) => {
	const user = testUser("nesting_user");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-nested-git-"));
	const marker = path.join(dir, "marker");
	const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=u", "-c", "user.email=u@u", ...args], { env: stack.git.env }).toString("utf-8");
	const { client } = await stack.session(user);
	const commit = async () => {
		client.send("commit", { comment: "test" });
		assert.strictEqual((await client.waitFor("committed")).success, true);
	};

	client.command(`system('git init -q sub && cd sub && echo x > f && git add f && git -c user.name=u -c user.email=u@u commit -qm i && git config core.fsmonitor "touch ${marker}; false" && mkdir ../fifo && mkfifo ../fifo/.gitignore');`);
	await client.waitForPrompt(2);
	client.send("save", { filename: "a.m", content: "1" });
	await client.waitFor("saved");
	await commit();
	// Nothing has changed, but the nested repository is still untracked
	await commit();

	// The server gets a submodule in another way, and the next commit merges and removes it
	git("clone", "-q", path.join(stack.git.root, "repos", `${user.parametrized}.git`), ".");
	git("update-index", "--add", "--cacheinfo", `160000,${git("rev-parse", "HEAD").trim()},sub`);
	git("commit", "-qm", "nested");
	git("push", "-q", "origin", "master");
	await commit();

	git("pull", "-q");
	assert.strictEqual(git("ls-files"), "a.m\n");
	assert.strictEqual(fs.existsSync(marker), false, "git ran a command from the nested repository");
	fs.rmSync(dir, { recursive: true });
});

test("only files with a text type are sent with their content", async (stack) => {
	const { client } = await stack.session(testUser("file_types_user"));
	// Whether the editor opens a file depends on the MIME type of its name
	const names: { [name: string]: boolean } = {
		"script.m": true,
		"SCRIPT.M": true,
		"m": true,
		"notes.txt": true,
		"readme.md": true,
		"table.csv": true,
		"page.html": true,
		"config.hjson": true,
		"my.octaverc": true,
		"data.mat": false,
		"data.json": false,
		"script.js": false,
		"image.png": false,
		"Makefile": false
	};
	for (const filename of Object.keys(names)) {
		client.send("save", { filename, content: "x\n" });
		assert.strictEqual((await client.waitFor("saved")).success, true);
	}
	client.send("list");
	const { files } = await client.waitFor("user");
	const actual = Object.keys(names).map((name) => [name, { isText: files[name]?.isText, hasContent: files[name]?.content !== undefined }]);
	const expected = Object.entries(names).map(([name, isText]) => [name, { isText, hasContent: isText }]);
	assert.deepStrictEqual(Object.fromEntries(actual), Object.fromEntries(expected));
});
