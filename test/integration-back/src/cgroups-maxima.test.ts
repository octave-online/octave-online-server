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

import { useCGroupStack } from "./support/stack";

// A flavor server has only sessions of the "_maxima" tier.
const test = useCGroupStack({ flavors: { test: {} } }, { OO_FLAVOR_OVERRIDE: "test" });

test("sessions of the _maxima tier have no limits", async (stack) => {
	assert.match(stack.back.output, /Enabled tiers: \[ '_maxima' \]/);
	const directory = path.join(stack.unit.directory(), "oo/octave");
	// Other sessions can still be starting, with an empty group.
	const monitor = /Created monitor session: (\w+)/;
	await stack.back.waitForOutput(monitor);
	const name = monitor.exec(stack.back.output)![1];
	const group = fs.readdirSync(directory).find((entry) => entry.endsWith("-" + name));
	assert.ok(group);
	const [pid] = fs.readFileSync(path.join(directory, group, "cgroup.procs"), "utf-8").split("\n");
	assert.match(fs.readFileSync(`/proc/${pid}/limits`, "utf-8"), /Max address space +unlimited/);
	// The files don't exist if no session has a limit.
	["memory.max", "memory.swap.max", "pids.max"].forEach((name) => {
		const file = path.join(directory, group, name);
		if (fs.existsSync(file)) assert.strictEqual(fs.readFileSync(file, "utf-8"), "max\n");
	});
	stack.back.expectExit = true;
});
