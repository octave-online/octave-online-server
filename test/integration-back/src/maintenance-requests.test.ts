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

// Maintenance requests that are not approved, and the server's answers to other servers.  maintenance-approved.test.ts
// covers approval, which ends the server.

import * as assert from "assert";
import * as os from "os";

import { Message } from "./support/peers";
import { Stack, useStack } from "./support/stack";

const TOKEN = "server";

const test = useStack({
	worker: { token: TOKEN },
	maintenance: {
		interval: 100,
		requestInterval: 400,
		responseWaitTime: 300,
		maxNodesInMaintenance: 1,
		minNodesInCluster: 2
	}
});

function refused(stack: Stack, request: Message): Promise<void> {
	return stack.back.waitForOutput(new RegExp(`Maintenance request failed; trying again: ${request.id}`));
}

test("without replies, a server keeps asking, with a growing priority", async (stack) => {
	stack.peers.replies = [];
	const first = await stack.peers.nextRequest();
	assert.deepStrictEqual(first, {
		id: first.id,
		isRequest: true,
		token: TOKEN,
		hostname: os.hostname(),
		priority: first.priority
	});
	await refused(stack, first);
	const second = await stack.peers.nextRequest();
	await refused(stack, second);
	assert.notStrictEqual(second.id, first.id);
	assert.strictEqual(second.priority, first.priority! + 1);
});

test("one refusal is enough", async (stack) => {
	stack.peers.replies = [true, true, false, true];
	await refused(stack, await stack.peers.nextRequest());
});

test("too few approvals are not enough", async (stack) => {
	stack.peers.replies = [true];
	await refused(stack, await stack.peers.nextRequest());
});

test("late replies and replies to other requests don't count", async (stack) => {
	stack.peers.replies = [];
	const old = await stack.peers.nextRequest();
	await refused(stack, old);
	stack.peers.reply(old.id, [true, true]);

	const request = await stack.peers.nextRequest();
	stack.peers.reply(old.id, [true, true]);
	stack.peers.reply("unknown", [true, true]);
	stack.peers.reply(stack.peers.request(Number.MAX_VALUE), [true, true]);
	await refused(stack, request);
});

test("a server agrees only to requests with a higher priority than its own", async (stack) => {
	stack.peers.replies = [];
	const { priority } = await stack.peers.nextRequest();
	// Far enough above for the requests that it makes in the meantime
	assert.strictEqual(await stack.peers.ask(priority! + 1000), true);
	assert.strictEqual(await stack.peers.ask(priority!), false);
	assert.strictEqual(await stack.peers.ask(0), false);
});

test("a server does not answer itself", async (stack) => {
	const request = await stack.peers.nextRequest();
	// It answers in order, so an answer to its own request would have come first.
	await stack.peers.ask(0);
	assert.ok(!stack.peers.answers(TOKEN).some((answer) => answer.id === request.id));
});

test("malformed messages do no harm", async (stack) => {
	stack.peers.replies = [];
	const request = await stack.peers.nextRequest();
	for (const message of [
		"not JSON",
		"",
		"null",
		"5",
		"[]",
		"{}",
		...[
			{ isRequest: true },
			{ isRequest: true, id: null, priority: "high" },
			{ isRequest: true, id: { a: 1 }, priority: {} },
			{ isRequest: true, id: "__proto__", priority: 1 },
			{ isRequest: false, id: "__proto__", response: true },
			{ isRequest: false, id: "constructor", response: true },
			{ isRequest: false, id: request.id }
		].map((message) => JSON.stringify(message))
	]) {
		// The server and "peers" receive it.
		assert.strictEqual(stack.redis.cli("PUBLISH", "oo:reboot-request", message), "2");
	}
	assert.strictEqual(await stack.peers.ask(Number.MAX_VALUE), true);
	await refused(stack, await stack.peers.nextRequest());
});
