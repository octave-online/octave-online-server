/*
 * Copyright © 2027, Octave Online LLC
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

// The Octave host's temporary directory is removed when its process ends.

import * as assert from "assert";
import * as fs from "fs";

import { Stack, useStack } from "./support/stack";

const test = useStack();

async function tmpdirOf(stack: Stack, sessCode: string): Promise<string> {
	// The log of a session uses the name that it had in the pool.
	const upgraded = new RegExp(`Upgraded pool session \\S+ (\\w+) ${sessCode}`);
	// The log can arrive after the session is ready.
	await stack.back.waitForOutput(upgraded);
	const pooled = upgraded.exec(stack.back.output)![1];
	const created = new RegExp(`host-handler:${pooled}:minor\\S* Created tmpdir: (\\S+)`);
	await stack.back.waitForOutput(created);
	return created.exec(stack.back.output)![1];
}

async function assertRemoved(dir: string): Promise<void> {
	const deadline = Date.now() + 10000;
	while (fs.existsSync(dir) && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.ok(!fs.existsSync(dir), `${dir} was left behind`);
}

test("the temporary directory is removed when Octave exits", async (stack) => {
	const { client, sessCode } = await stack.session();
	const dir = await tmpdirOf(stack, sessCode);
	assert.ok(fs.existsSync(dir));
	client.command("exit");
	await assertRemoved(dir);
});

test("the temporary directory is removed when the client leaves", async (stack) => {
	const { client, sessCode } = await stack.session();
	const dir = await tmpdirOf(stack, sessCode);
	assert.ok(fs.existsSync(dir));
	client.close();
	await assertRemoved(dir);
});
