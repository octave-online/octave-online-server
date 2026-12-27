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
