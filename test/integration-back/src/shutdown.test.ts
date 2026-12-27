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

test("SIGTERM commits files, ends sessions and exits cleanly", async (stack) => {
	const user = testUser("shutdown_user");
	const { client } = await stack.session(user);
	client.send("save", { filename: "b.m", content: "disp(2)\n" });
	await client.waitFor("saved");

	await stack.back.kill("SIGTERM");
	assert.strictEqual(stack.back.exitStatus, "code 0");
	assert.strictEqual(await client.waitFor("destroy-u"), "Server Maintenance");
	assert.strictEqual(stack.git.show(user.parametrized, "b.m"), "disp(2)\n");
});
