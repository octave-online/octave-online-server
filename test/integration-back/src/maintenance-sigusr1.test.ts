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

// A server that is draining after SIGUSR1 must not keep another one from maintenance
// (octave-online/octave-online-server#173).

import * as assert from "assert";

import { useStack } from "./support/stack";

const test = useStack({
	worker: { token: "draining" }
});

test("a server that drains after SIGUSR1 neither blocks another server's maintenance nor counts as online", async (stack) => {
	// Before the other server starts, which could take it
	const { client } = await stack.session();
	const other = await stack.startBack({
		worker: { token: "other" },
		maintenance: {
			interval: 100,
			requestInterval: 400,
			responseWaitTime: 300,
			pauseDuration: 100,
			maxNodesInMaintenance: 1,
			minNodesInCluster: 2
		}
	});
	const failed = (id: string) => other.waitForOutput(new RegExp(`Maintenance request failed; trying again: ${id}`));
	const { id } = await stack.peers.nextRequest();
	const answer = await stack.peers.received.waitFor("reply", (reply) => reply.id === id);
	assert.strictEqual(answer.token, "draining");
	assert.strictEqual(answer.response, true);

	// It unsubscribes after 5 s.  The other server asks all the time.
	stack.back.expectExit = true;
	stack.back.signal("SIGUSR1");
	await stack.back.waitForOutput(/RECEIVED SIGUSR1/);
	await stack.waitForMaintenanceSubscribers(2);
	assert.ok(stack.peers.answers("draining").every((reply) => reply.response), "it refused a request");

	// Its approval would be the second.
	stack.peers.replies = [true];
	const request = await stack.peers.nextRequest();
	await failed(request.id);

	other.expectExit = true;
	stack.peers.replies = [true, true];
	await other.waitForOutput(/Maintenance request was approved/);
	await other.exited;
	assert.strictEqual(other.exitStatus, "code 0");

	// It is still draining.
	client.command("disp(7)");
	await client.waitForOutput("stdout", "7\n");
	assert.strictEqual(stack.back.exitStatus, null);
});
