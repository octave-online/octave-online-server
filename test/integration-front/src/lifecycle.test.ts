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

const test = useStack();

test("exit ends the session, and oo.reconnect starts a new one", async (stack) => {
	const { client, sessCode } = await stack.guest();
	client.command("exit");
	assert.strictEqual(await client.waitFor("destroy-u"), "Shell Exited");

	client.command("x = 5");
	assert.match(await client.waitFor("alert"), /Please reconnect/);

	client.send("oo.reconnect");
	assert.notStrictEqual((await client.waitFor("sesscode")).sessCode, sessCode);
	await client.waitForPrompt(1);
});

test("disconnecting removes the session from Redis", async (stack) => {
	const { client, sessCode } = await stack.guest();
	const keys = ["session", "input", "output"].map((type) => `oo:${type}:${sessCode}`);
	const count = () => Number(stack.redis.cli("EXISTS", ...keys));
	assert.strictEqual(count(), 3);

	client.close();
	// Much less than redis.expire.timeout, so that expiry can't be what removes the keys
	const deadline = Date.now() + 5000;
	while (count() > 0 && Date.now() < deadline) {
		await sleep(50);
	}
	assert.strictEqual(count(), 0);
});
