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
import { test as nodeTest } from "node:test";

import { useStack } from "./support/stack";

const test = useStack();

test("a guest session runs a command", async (stack) => {
	const { client } = await stack.session();
	client.command("x = 5");
	assert.strictEqual(await client.waitForOutput("stdout"), "x = 5\n");
	await client.waitForPrompt(2);
});

test("a signal interrupts a running command", async (stack) => {
	const { client } = await stack.session();
	client.command("hang");
	client.send("signal");
	await client.waitForPrompt(2);
	await stack.back.waitForOutput(/fake-octave: received SIGINT/);
});

test("exit ends the session", async (stack) => {
	const { client } = await stack.session();
	client.command("exit");
	assert.deepStrictEqual(await client.waitFor("data", (d) => d.type === "exit"), { type: "exit", code: 0 });
	assert.strictEqual(await client.waitFor("destroy-u"), "Shell Exited");
});

// TODO: Test session.implementation "selinux": the sandbox command line, cgroups, and file system limits.
nodeTest.todo("SELinux mode");
