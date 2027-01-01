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

const test = useStack({
	git: { autoCommitInterval: 1000 }
});

test("when the back server restarts, users are told, and keep their files", async (stack) => {
	const { client } = await stack.user("restart_user");
	client.send("save", { filename: "a.m", content: "a" });
	await client.waitFor("saved");

	// How a deployment stops it
	const exited = stack.back.kill("SIGTERM");
	assert.strictEqual(await client.waitFor("destroy-u"), "Server Maintenance");
	await exited;
	assert.strictEqual(stack.back.exitStatus, "code 0");

	await stack.startBack();
	client.send("oo.reconnect");
	await client.waitForPrompt(1);
	assert.deepStrictEqual((await stack.user("restart_user")).files, { "a.m": "a" });
});

test("when the back server crashes, files that were auto-committed are kept", async (stack) => {
	const { client } = await stack.user("crash_user");
	client.send("save", { filename: "a.m", content: "a" });
	await client.waitFor("saved");
	client.skip("committed");
	// The first commit may have started before the file was saved.
	await client.waitFor("committed");
	await client.waitFor("committed");
	await stack.back.kill("SIGKILL");

	await stack.startBack();
	assert.deepStrictEqual((await stack.user("crash_user")).files, { "a.m": "a" });
});

test("when the front server restarts, the browser gets its session back", async (stack) => {
	const { client, sessCode } = await stack.guest();
	client.command("x = 5;");
	await client.waitForPrompt(2);

	await stack.front.kill("SIGTERM");
	await stack.startFront();
	// The web client reconnects by itself, with the session that it had.
	const again = await stack.open({ action: "session", sessCode });
	assert.strictEqual((await again.waitFor("sesscode")).sessCode, sessCode);
	await again.waitFor("prompt");
	again.command("x");
	await again.waitForOutput("stdout", "x = 5\n");
});

test("after Redis restarts, both servers reconnect and take new sessions", async (stack) => {
	await stack.restartRedis();
	// Messages that are published before the servers have subscribed again are lost.
	const subscribed = () => stack.redis.cli("PUBSUB", "NUMSUB", "oo:destroy-u").split("\n")[1] !== "0" && Number(stack.redis.cli("PUBSUB", "NUMPAT")) >= 4;
	const deadline = Date.now() + 30000;
	while (!subscribed()) {
		assert.ok(Date.now() < deadline, "The servers did not subscribe again");
		await sleep(50);
	}
	await sleep(1000);

	const { client } = await stack.guest();
	client.command("x = 5");
	await client.waitForOutput("stdout", "x = 5\n");
});
