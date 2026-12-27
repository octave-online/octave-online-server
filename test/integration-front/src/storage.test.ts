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
import { textFiles } from "./support/users";

const test = useStack();

test("a saved script is there, and runs, when the user comes back", async (stack) => {
	const first = await stack.user("returning");
	first.client.send("save", { filename: "hello.m", content: "disp(\"hello\")\n" });
	await first.client.waitFor("saved");
	await stack.leave(first);

	const second = await stack.user("returning");
	assert.notStrictEqual(second.sessCode, first.sessCode);
	assert.deepStrictEqual(second.files, { "hello.m": "disp(\"hello\")\n" });
	second.client.command("hello");
	await second.client.waitForOutput("stdout", "hello\n");
});

test("changes, renames and deletions are kept", async (stack) => {
	const first = await stack.user("organizer");
	for (const filename of ["changed.m", "old name.m", "deleted.m"]) {
		first.client.send("save", { filename, content: filename });
		await first.client.waitFor("saved");
	}
	await stack.leave(first);

	const second = await stack.user("organizer");
	second.client.send("save", { filename: "changed.m", content: "changed" });
	await second.client.waitFor("saved");
	second.client.send("rename", { filename: "old name.m", newname: "new name.m" });
	await second.client.waitFor("renamed");
	second.client.send("delete", { filename: "deleted.m" });
	await second.client.waitFor("deleted");
	await stack.leave(second);

	const third = await stack.user("organizer");
	assert.deepStrictEqual(third.files, { "changed.m": "changed", "new name.m": "old name.m" });
});

test("a file that Octave writes is kept, and shows after a refresh", async (stack) => {
	const first = await stack.user("writer");
	first.client.command("dlmwrite(\"out.csv\", 5)");
	await first.client.waitForPrompt(2);
	first.client.send("refresh");
	assert.deepStrictEqual(textFiles(await first.client.waitFor("user")), { "out.csv": "5\n" });
	await stack.leave(first);

	assert.deepStrictEqual((await stack.user("writer")).files, { "out.csv": "5\n" });
});

test("a user's two sessions merge their files", async (stack) => {
	const first = await stack.user("two_tabs");
	const second = await stack.user("two_tabs");
	first.client.send("save", { filename: "first.m", content: "1" });
	await first.client.waitFor("saved");
	second.client.send("save", { filename: "second.m", content: "2" });
	await second.client.waitFor("saved");
	await stack.leave(first);
	await stack.leave(second);

	assert.deepStrictEqual((await stack.user("two_tabs")).files, { "first.m": "1", "second.m": "2" });
});

test("users don't see each other's files", async (stack) => {
	const first = await stack.user("neighbor_a");
	first.client.send("save", { filename: "a.m", content: "a" });
	await first.client.waitFor("saved");
	await stack.leave(first);
	assert.deepStrictEqual((await stack.user("neighbor_b")).files, {});
});
