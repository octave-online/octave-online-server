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

const EXPIRE_TIMEOUT = 2000;

// Kills servers and uses short timeouts, so it has its own file.
const test = useStack({
	redis: {
		expire: {
			// Whole seconds: Redis rejects anything else
			interval: 500,
			timeout: EXPIRE_TIMEOUT,
			timeoutShort: EXPIRE_TIMEOUT
		}
	}
});

test("a session outlives its expiry time while both servers run", async (stack) => {
	const { client } = await stack.guest();
	client.command("x = 5;");
	await client.waitForPrompt(2);
	await sleep(2 * EXPIRE_TIMEOUT);
	client.command("x");
	await client.waitForOutput("stdout", "x = 5\n");
});

test("a session expires when the back server dies", async (stack) => {
	const { client } = await stack.guest();
	// SIGTERM would send "Server Maintenance" instead
	await stack.back.kill("SIGKILL");
	assert.strictEqual(await client.waitFor("destroy-u", undefined, 20000), "Octave Session Expired");
	await stack.startBack();
});

test("the back server ends its sessions when the front server dies", async (stack) => {
	const session = await stack.guest();
	await stack.front.kill("SIGKILL");
	assert.strictEqual(await stack.sessionEnded(session), "Octave Session Expired (downstream)");
	await stack.startFront();
});
