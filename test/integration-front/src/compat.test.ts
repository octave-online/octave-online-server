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

import { connectV2 } from "./support/client";
import { useStack } from "./support/stack";

const test = useStack();

test("socket.io-client v2 connects and runs a command", async (stack) => {
	const { client } = await stack.guest(connectV2);
	client.command("x = 5");
	assert.strictEqual(await client.waitForOutput("stdout"), "x = 5\n");
	await client.waitForPrompt(2);
});
