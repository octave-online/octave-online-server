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

test("a session whose client left during its bucket lookup is not started", async (stack) => {
	const owner = await stack.user("session_leaker");
	owner.client.send("save", { filename: "main.m", content: "disp(\"original\")\n" });
	await owner.client.waitFor("saved");
	owner.client.send("oo.create_bucket", { filenames: ["main.m"], main: "main.m", butype: "readonly", shortlink: "session_leaker" });
	const { bucket } = await owner.client.waitFor("bucket-created");
	await stack.leave(owner);

	const sessionKeys = () => stack.redis.cli("KEYS", "oo:session:*").split("\n").filter(Boolean);
	const before = new Set(sessionKeys());
	const disconnects = () => (stack.front.output.match(/Client Disconnect/g) || []).length;
	const disconnectsBefore = disconnects();

	// The bucket lookup waits for MongoDB, which is paused until the client has left
	stack.mongo.proc.kill("SIGSTOP");
	try {
		const client = await stack.open({ action: "bucket", info: bucket.bucket_id });
		client.close();
		const deadline = Date.now() + 10000;
		while (disconnects() === disconnectsBefore && Date.now() < deadline) {
			await sleep(50);
		}
		assert.strictEqual(disconnects(), disconnectsBefore + 1);
	} finally {
		stack.mongo.proc.kill("SIGCONT");
		// kill() assumes that the process will exit
		stack.mongo.proc.expectExit = false;
	}

	// The lookup finishes within milliseconds of SIGCONT.  Wait long enough for it to start a session if it will.
	await stack.mongo.db.command({ ping: 1 });
	const leaked = async () => {
		const deadline = Date.now() + 2000;
		while (Date.now() < deadline) {
			const added = sessionKeys().filter((key) => !before.has(key));
			if (added.length > 0) return added;
			await sleep(50);
		}
		return [];
	};
	assert.deepStrictEqual(await leaked(), []);
});
