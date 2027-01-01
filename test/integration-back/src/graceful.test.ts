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
	maintenance: { pauseDuration: PAUSE }
});

test("after SIGUSR1, open sessions keep working until they end", async (stack) => {
	const { client } = await stack.session();
	stack.back.signal("SIGUSR1");
	await stack.back.waitForOutput(/RECEIVED SIGUSR1/);
	await sleep(5 * PAUSE);
	assert.ok(!/All user sessions are closed/.test(stack.back.output));
	client.command("disp(7)");
	await client.waitForOutput("stdout", "7\n");

	client.close();
	await stack.back.waitForOutput(/All user sessions are closed/);
	assert.strictEqual(stack.back.exitStatus, null);
	// It takes no more sessions, so there is none to check it with after this test.
	await stack.back.kill("SIGKILL");
});
