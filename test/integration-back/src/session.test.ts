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
import { createHash } from "crypto";
import { test as nodeTest } from "node:test";

import { Session } from "./support/front";
import { Stack, useStack } from "./support/stack";

const test = useStack();

function keysOf(stack: Stack, { sessCode }: Session): number {
	return Number(stack.redis.cli("EXISTS", ...["session", "input", "output"].map((type) => `oo:${type}:${sessCode}`)));
}

test("a guest session runs a command", async (stack) => {
	const { client } = await stack.session();
	client.command("x = 5");
	await client.waitForOutput("stdout", "x = 5\n");
	assert.deepStrictEqual(await client.waitFor("workspace", (d) => d.vars.length > 0), {
		vars: [{ class_name: "double", complex_flag: false, dimension: "1x1", symbol: "x", value: "5" }]
	});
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

test("an error message and a plot have the form that front passes on", async (stack) => {
	const { client } = await stack.session();
	client.command("error(\"boom\")");
	assert.deepStrictEqual(await client.waitFor("data"), { type: "stderr", data: "error: boom\n" });

	client.command("plot(1:3)");
	const { id, content } = await client.waitFor("plotd");
	const md5 = createHash("md5").update(content).digest("hex");
	assert.deepStrictEqual(await client.waitFor("plote"), { id, md5, command_number: 3 });
});

test("a signal interrupts a running command", async (stack) => {
	const { client } = await stack.session();
	client.command("while true; end");
	client.send("signal");
	await client.waitForPrompt(2);
	await stack.back.waitForOutput(/fake-octave: received SIGINT/);
});

test("exit ends the session", async (stack) => {
	const { client } = await stack.session();
	client.command("exit");
	assert.strictEqual(await client.waitFor("destroy-u"), "Shell Exited");
});

// TODO: Test session.implementation "selinux": the sandbox command line, cgroups, and file system limits.
nodeTest.todo("SELinux mode");
