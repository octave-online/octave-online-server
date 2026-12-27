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

// Kills the back server and uses short timeouts, so it has its own file.
const test = useStack({
	redis: {
		expire: {
			// Whole seconds: Redis rejects anything else
			interval: 500,
			timeout: 2000,
			timeoutShort: 2000
		}
	}
});

test("a session expires when the back server dies", async (stack) => {
	const { client } = await stack.guest();
	// SIGTERM would send "Server Maintenance" instead
	await stack.back.kill("SIGKILL");
	assert.strictEqual(await client.waitFor("destroy-u", undefined, 20000), "Octave Session Expired");
});
