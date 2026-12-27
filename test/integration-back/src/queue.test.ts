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

// worker.clockInterval.max in the test config
const CLOCK_INTERVAL = 100;

const test = useStack({
	worker: { maxSessions: 1 }
});

test("a session waits in the queue while the server is full", async (stack) => {
	const first = await stack.session();
	// Until another session is ready, the second user would have to wait in any case.
	await stack.back.waitForOutput(new RegExp(`Upgraded pool session \\S+ \\w+ ${first.sessCode}[^]*Session successfully created`));
	const second = stack.front.open();
	await sleep(5 * CLOCK_INTERVAL);
	assert.deepStrictEqual(second.client.events, []);
	assert.strictEqual(stack.redis.cli("ZRANGE", "oo:needs-octave", "0", "-1"), second.sessCode);

	first.client.close();
	await second.client.waitForPrompt(1);
});

test("a user who gives up waiting leaves the queue", async (stack) => {
	const first = await stack.session();
	const second = stack.front.open();
	const third = stack.front.open();
	second.client.close();
	first.client.close();
	await third.client.waitForPrompt(1);
	assert.deepStrictEqual(second.client.events, []);
});
