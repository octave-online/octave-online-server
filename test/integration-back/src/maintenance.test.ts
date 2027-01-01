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
import { setTimeout as sleep } from "timers/promises";

import { useStack } from "./support/stack";

const PAUSE = 200;

const test = useStack({
	maintenance: {
		// Long enough to start a session first
		interval: 10000,
		requestInterval: 100,
		responseWaitTime: 100,
		pauseDuration: PAUSE,
		// There are no other servers to approve the request.
		minNodesInCluster: 0
	}
});

test("maintenance waits for open sessions to end, then restarts the server", async (stack) => {
	const { client } = await stack.session();
	await stack.back.waitForOutput(/Maintenance request was approved/);
	await sleep(5 * PAUSE);
	client.command("disp(7)");
	await client.waitForOutput("stdout", "7\n");
	assert.strictEqual(stack.back.exitStatus, null);

	// Without Docker, maintenance exits and leaves the rest to the daemon that runs the server.
	stack.back.expectExit = true;
	client.close();
	await stack.back.exited;
	assert.strictEqual(stack.back.exitStatus, "code 0");
});
