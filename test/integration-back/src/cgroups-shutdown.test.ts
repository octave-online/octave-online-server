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
import * as fs from "fs";
import * as path from "path";
import { setTimeout as sleep } from "timers/promises";

import { useCGroupStack } from "./support/stack";

const test = useCGroupStack({ selinux: { prlimit: { addressSpace: -1 } } });

test("SIGTERM removes the groups of all sessions", async (stack) => {
	const { client } = await stack.session();
	client.command("system('setsid sleep 1000 > /dev/null 2>&1 &');");
	await client.waitForPrompt(2);
	const directory = path.join(stack.unit.directory(), "oo/octave");
	const removed = /session-cgroup:\w+:minor.* Removed control group/g;
	const created = fs.readdirSync(directory).filter((name) => name.startsWith("session-")).length;
	assert.ok(created >= 2);
	await stack.back.kill("SIGTERM");
	assert.strictEqual(stack.back.exitStatus, "code 0");
	assert.ok(stack.back.output.match(removed)!.length >= created);
	assert.doesNotMatch(stack.back.output, /Could not remove control group|Error destroying session/);
	// systemd removes the unit when its last process has ended.
	const deadline = Date.now() + 10000;
	while (fs.existsSync(directory) && Date.now() < deadline) await sleep(100);
	assert.ok(!fs.existsSync(directory), "Something is still running");
});
