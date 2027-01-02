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

import { Session, testUser } from "./support/front";
import { Stack, useStack } from "./support/stack";

const test = useStack();

function keysOf(stack: Stack, { sessCode }: Session): number {
	return Number(stack.redis.cli("EXISTS", ...["session", "input", "output"].map((type) => `oo:${type}:${sessCode}`)));
}

test("a guest session runs a command", async (stack) => {
	const { client } = await stack.session();
	client.command("x = 5");
	await client.waitForOutput("stdout", "x = 5\n");
	// The packages that real Octave loads can leave other variables.
	const isX = (v: any) => v.symbol === "x";
	const { vars } = await client.waitFor("workspace", (d) => d.vars.some(isX));
	assert.deepStrictEqual(vars.find(isX), { class_name: "double", complex_flag: false, dimension: "1x1", symbol: "x", value: "5" });
	assert.deepStrictEqual(await client.waitForPrompt(2), { line_number: 2, prompt: "octave:2> " });
});

test("front can see in Redis when a session is live, and when it has ended", async (stack) => {
	const session = await stack.session();
	assert.strictEqual(stack.redis.cli("HGET", `oo:session:${session.sessCode}`, "live"), "true");
	assert.strictEqual(keysOf(stack, session), 3);
	session.client.command("exit");
	await session.client.waitFor("destroy-u");
	assert.strictEqual(keysOf(stack, session), 0);
});

test("exit ends the session", async (stack) => {
	const { client } = await stack.session();
	client.command("exit");
	assert.strictEqual(await client.waitFor("destroy-u"), "Shell Exited");
});

test("a session whose Octave exits is cleaned up without errors", async (stack) => {
	const { client, sessCode } = await stack.session();
	// The log of a session uses the name that it had in the pool.  Earlier tests leave lines like its own.
	const pooled = new RegExp(`Upgraded pool session \\S+ (\\w+) ${sessCode}`).exec(stack.back.output)![1];
	client.command("exit");
	await stack.back.waitForOutput(new RegExp(`octave-session:${pooled}:info .*Session successfully destroyed: Shell Exited`));
	// Anything logged during the cleanup has arrived once the server has done more work.
	await stack.session();
	assert.doesNotMatch(stack.back.output, /Unexpected state: DESTROYED/);
});

// Pool servers have no sessions for the "_maxima" tier, which a user can be given in the database.
test("a session that cannot be started does not stop the server", async (stack) => {
	const { sessCode } = stack.front.open(testUser("maxima_user", { tier: "_maxima" }));
	await stack.back.waitForOutput(new RegExp(`Received Session: ${sessCode}`));
	await stack.session();
});

// TODO: Test the file system limits of session.implementation "selinux".  cgroups.test.ts tests the rest.
nodeTest.todo("File system limits in SELinux mode");
