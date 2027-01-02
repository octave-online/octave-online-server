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

import { Client } from "../../support/recorder";
import { testUser } from "./support/front";
import { Stack, useStack } from "./support/stack";

const GUEST_LEGAL_TIME = 1000;
const USER_LEGAL_TIME = 4000;
const ACKNOWLEDGE_DELAY = 1000;

const test = useStack({
	session: {
		legalTime: { guest: GUEST_LEGAL_TIME },
		payloadAcknowledgeDelay: ACKNOWLEDGE_DELAY
	}
});

const OUT_OF_TIME = "!!! OUT OF TIME !!!\n";
const BETWEEN_LIMITS = `pause(${(GUEST_LEGAL_TIME + 1000) / 1000})`;

// TODO: Also test the last of several pasted lines, which sometimes has no limit (octave-online/private#23).
test("a guest's time limit comes from the config, and can be extended", async (stack) => {
	const { client } = await stack.session();
	client.command("while true; end");
	await client.waitForOutput("stderr", OUT_OF_TIME);
	await client.waitForPrompt(2);

	client.command(BETWEEN_LIMITS);
	client.send("oo.add_time");
	await client.waitForPrompt(3);
	assert.strictEqual(client.output("stderr"), OUT_OF_TIME);
});

// Front looks up a user's limits and sends them with the user.
test("a user's time limit comes with the user", async (stack) => {
	const { client } = await stack.session(testUser("hasty_user", { legalTime: USER_LEGAL_TIME }));
	client.command(BETWEEN_LIMITS);
	await client.waitForPrompt(2);
	assert.strictEqual(client.output("stderr"), "");

	client.command("while true; end");
	await client.waitForOutput("stderr", OUT_OF_TIME);
	await client.waitForPrompt(3);
});

// Prints more than the user's limit, and keeps running.
async function printTooMuch(stack: Stack, name: string, pause: number): Promise<Client> {
	const { client } = await stack.session(testUser(name, { payloadLimit: 1000 }));
	client.send("save", { filename: "verbose.m", content: `disp(repmat("x", 1, 2000))\npause(${pause})\ndisp("finished")\n` });
	await client.waitFor("saved");
	client.command("verbose");
	assert.deepStrictEqual(await client.waitFor("payload-paused"), { delay: ACKNOWLEDGE_DELAY });
	return client;
}

async function assertUsable(client: Client) {
	await client.waitForPrompt(2);
	client.command("disp(\"usable\")");
	await client.waitForOutput("stdout", "usable\n");
}

test("long output is paused, and can be continued", async (stack) => {
	const client = await printTooMuch(stack, "patient_user", 0.5 + ACKNOWLEDGE_DELAY / 1000);
	client.send("oo.acknowledge_payload");
	await assertUsable(client);
	assert.strictEqual(client.output("stdout"), "x".repeat(2000) + "\nfinished\nusable\n");
	assert.strictEqual(client.output("stderr"), "");
});

test("long output is stopped if it is not continued", async (stack) => {
	const client = await printTooMuch(stack, "absent_user", 5 + ACKNOWLEDGE_DELAY / 1000);
	await client.waitForOutput("stderr", "!!! PAYLOAD TOO LARGE !!!\n");
	await assertUsable(client);
	assert.ok(!client.output("stdout").includes("finished"));
});

// The prompt can come before or after Octave stops.  signals.test.ts tests the first case by itself.
test("long output from a finished command does not hold up the next one", async (stack) => {
	const { client } = await stack.session(testUser("late_user", { payloadLimit: 1000 }));
	// Still running when the pause would have ended
	client.send("save", { filename: "after.m", content: `pause(${(ACKNOWLEDGE_DELAY + 1000) / 1000})\ndisp("finished")\n` });
	await client.waitFor("saved");
	client.command("disp(repmat(\"x\", 1, 2000))");
	await client.waitFor("payload-paused");
	client.send("oo.acknowledge_payload");
	await client.waitForPrompt(2);
	client.command("after");
	await client.waitForOutput("stdout", "finished\n");
	assert.strictEqual(client.output("stderr"), "");
});
