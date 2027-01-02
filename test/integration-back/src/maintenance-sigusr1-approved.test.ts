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

// SIGUSR1 while the server already drains for maintenance.  The tests share the server, and the 5 s until it
// unsubscribes.

import * as assert from "assert";
import { setTimeout as sleep } from "timers/promises";

import { useStack } from "./support/stack";

const PAUSE = 100;
const TOKEN = "server";

const test = useStack({
	worker: { token: TOKEN },
	maintenance: {
		interval: 100,
		requestInterval: 400,
		responseWaitTime: 300,
		pauseDuration: PAUSE,
		maxNodesInMaintenance: 1,
		minNodesInCluster: 2
	}
});

let afterSignal: string;

test("SIGUSR1 during maintenance lets the open session end, and then the server stays", async (stack) => {
	const { client } = await stack.session();
	stack.peers.replies = [true, true];
	await stack.back.waitForOutput(/Maintenance request was approved/);
	assert.strictEqual(await stack.peers.ask(Number.MAX_VALUE), false);

	stack.back.expectExit = true;
	stack.back.signal("SIGUSR1");
	await stack.back.waitForOutput(/RECEIVED SIGUSR1/);
	// For the next test
	afterSignal = stack.peers.request(Number.MAX_VALUE);
	await stack.waitForMaintenanceSubscribers(1);
	client.command("disp(7)");
	await client.waitForOutput("stdout", "7\n");

	client.close();
	await stack.back.waitForOutput(/All user sessions are closed/);
	await sleep(10 * PAUSE);
	assert.strictEqual(stack.back.exitStatus, null);
});

test("after SIGUSR1, a server that was draining for maintenance refuses nobody", async (stack) => {
	assert.ok(afterSignal, "the previous test did not get this far");
	const answer = stack.peers.answers(TOKEN).find((reply) => reply.id === afterSignal);
	assert.ok(!answer || answer.response, "it refused the request");
});
