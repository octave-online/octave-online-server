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

const SESSCODE_REGEX = /^[0-9a-f]{24}$/;

test("a new guest gets a session", async (stack) => {
	const client = await stack.open();
	assert.deepStrictEqual(await client.waitFor("oo.authuser"), { user: null });
	const { sessCode } = await client.waitFor("sesscode");
	assert.match(sessCode, SESSCODE_REGEX);
	await client.waitFor("files-ready");
	assert.deepStrictEqual((await client.waitFor("user")).files, {});
	assert.strictEqual((await client.waitFor("prompt")).line_number, 1);
});

["not a sesscode!", "abc", "0".repeat(24)].forEach((guess) => {
	test(`sesscode "${guess}" is replaced`, async (stack) => {
		const client = await stack.open({ sessCode: guess });
		const { sessCode } = await client.waitFor("sesscode");
		assert.match(sessCode, SESSCODE_REGEX);
		assert.notStrictEqual(sessCode, guess);
		await client.waitForPrompt(1);
	});
});

test("a second socket joins a live session", async (stack) => {
	const first = await stack.guest();
	const second = await stack.open({ sessCode: first.sessCode });
	assert.strictEqual((await second.waitFor("sesscode")).sessCode, first.sessCode);
	await second.waitFor("prompt");
	await second.waitFor("files-ready");

	second.command("shared");
	assert.strictEqual(await first.client.waitForOutput("stdout"), "shared\n");
	assert.strictEqual(await second.waitForOutput("stdout"), "shared\n");
});

test("skipCreate waits for oo.reconnect", async (stack) => {
	const client = await stack.open({ skipCreate: true });
	await client.waitFor("oo.wsuser");
	await sleep(500);
	assert.ok(!client.events.some((e) => e.name === "sesscode"), "session was created");

	client.send("oo.reconnect");
	assert.match((await client.waitFor("sesscode")).sessCode, SESSCODE_REGEX);
	await client.waitFor("files-ready");
	await client.waitForPrompt(1);
});

test("oo.ping returns oo.pong", async (stack) => {
	const { client } = await stack.guest();
	client.send("oo.ping", { startTime: "1234" });
	assert.deepStrictEqual(await client.waitFor("oo.pong"), { startTime: 1234 });
});
