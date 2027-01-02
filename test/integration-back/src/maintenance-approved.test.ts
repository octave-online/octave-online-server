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

const PAUSE = 100;

const test = useStack({
	maintenance: {
		interval: 100,
		requestInterval: 400,
		responseWaitTime: 300,
		pauseDuration: PAUSE,
		maxNodesInMaintenance: 1,
		minNodesInCluster: 2
	}
});

test("a server asks until the others agree, then refuses everyone until its sessions have ended", async (stack) => {
	const { client } = await stack.session();
	stack.peers.replies = [true, true, false];
	const { id } = await stack.peers.nextRequest();
	await stack.back.waitForOutput(new RegExp(`Maintenance request failed; trying again: ${id}`));
	assert.strictEqual(await stack.peers.ask(Number.MAX_VALUE), true);

	stack.peers.replies = [true, true];
	await stack.back.waitForOutput(/Maintenance request was approved/);
	const requests = stack.peers.requests().length;
	assert.strictEqual(await stack.peers.ask(Number.MAX_VALUE), false);
	// Longer than the time between requests
	await sleep(8 * PAUSE);
	assert.strictEqual(await stack.peers.ask(Number.MAX_VALUE), false);
	assert.strictEqual(stack.peers.requests().length, requests);
	client.command("disp(7)");
	await client.waitForOutput("stdout", "7\n");

	stack.back.expectExit = true;
	client.close();
	await stack.back.exited;
	assert.strictEqual(stack.back.exitStatus, "code 0");
});
