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

// SIGUSR1 while the server waits for the replies to its own maintenance request.  The tests share the server, and the
// 5 s until it unsubscribes.

import * as assert from "assert";
import { setTimeout as sleep } from "timers/promises";

import { useStack } from "./support/stack";

const PAUSE = 100;
const TOKEN = "server";

const test = useStack({
	worker: { token: TOKEN },
	maintenance: {
		interval: 100,
		// Long enough for the signal to arrive first.  The next request would come before approval stops them.
		requestInterval: 1500,
		responseWaitTime: 2000,
		pauseDuration: PAUSE,
		maxNodesInMaintenance: 1,
		minNodesInCluster: 2
	}
});

test("SIGUSR1 during a maintenance request leaves the open session alone and ends the requests", async (stack) => {
	const { client } = await stack.session();
	stack.peers.replies = [true, true];
	await stack.peers.nextRequest();
	stack.back.expectExit = true;
	stack.back.signal("SIGUSR1");
	await stack.back.waitForOutput(/RECEIVED SIGUSR1/);
	assert.doesNotMatch(stack.back.output, /Maintenance request was approved/);
	const requests = stack.peers.requests().length;

	// For the next test
	stack.peers.request(1);
	await stack.waitForMaintenanceSubscribers(1);
	assert.strictEqual(stack.peers.requests().length, requests);
	client.command("disp(7)");
	await client.waitForOutput("stdout", "7\n");
});

test("after SIGUSR1, a server that was asking for maintenance refuses nobody", async (stack) => {
	assert.ok(stack.peers.answers(TOKEN).every((reply) => reply.response), "it refused a request");
});

test("after SIGUSR1, a server that was asking for maintenance does not exit by itself", async (stack) => {
	await stack.back.waitForOutput(/All user sessions are closed/);
	await sleep(10 * PAUSE);
	assert.strictEqual(stack.back.exitStatus, null);
});
