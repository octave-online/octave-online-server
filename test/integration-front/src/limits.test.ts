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

import { Client } from "./support/client";
import { useStack } from "./support/stack";
import { emailOf } from "./support/users";

const LEGAL_TIME = 1500;
const ACKNOWLEDGE_DELAY = 1000;

const test = useStack({
	session: {
		legalTime: { guest: LEGAL_TIME, user: LEGAL_TIME },
		payloadLimit: { guest: 5000, user: 5000 },
		payloadAcknowledgeDelay: ACKNOWLEDGE_DELAY
	},
	tiers: {
		paid: {
			"session.legalTime.user": 60000,
			"sessionManager.poolTier": "_default"
		}
	}
});

const OUT_OF_TIME = "!!! OUT OF TIME !!!\n";

async function assertUsable(client: Client, lineNumber: number) {
	await client.waitForPrompt(lineNumber);
	client.command("disp(\"usable\")");
	await client.waitForOutput("stdout", "usable\n");
}

// TODO: Also test the last of several pasted lines, which sometimes has no limit (octave-online/private#23).
test("a slow command is stopped at the time limit", async (stack) => {
	const { client } = await stack.guest();
	client.command("while true; end");
	await client.waitForOutput("stderr", OUT_OF_TIME);
	await assertUsable(client, 2);
});

test("adding time lets a slow command finish", async (stack) => {
	const { client } = await stack.guest();
	client.command(`pause(${(LEGAL_TIME + 1000) / 1000})`);
	client.send("oo.add_time");
	await client.waitForPrompt(2);
	assert.strictEqual(client.output("stderr"), "");
});

test("a paid user gets a longer time limit", async (stack) => {
	await stack.signIn("paid_user");
	await stack.mongo.db.collection("users").updateOne({ email: emailOf("paid_user") }, { $set: { tier_override: "paid" } });
	const { client } = await stack.user("paid_user");
	client.command(`pause(${(LEGAL_TIME + 1000) / 1000})`);
	await client.waitForPrompt(2);
	assert.strictEqual(client.output("stderr"), "");
});

// Prints more than the limit, and keeps running.  Octave has to be busy when it is paused (octave-online/private#22).
async function printTooMuch(client: Client, pause: number) {
	client.send("save", { filename: "verbose.m", content: `disp(repmat("x", 1, 50000))\npause(${pause})\ndisp("finished")\n` });
	await client.waitFor("saved");
	client.command("verbose");
	assert.deepStrictEqual(await client.waitFor("payload-paused"), { delay: ACKNOWLEDGE_DELAY });
}

test("long output is paused until the user continues", async (stack) => {
	const { client } = await stack.guest();
	await printTooMuch(client, 0.5);
	client.send("oo.acknowledge_payload");
	await assertUsable(client, 2);
	assert.strictEqual(client.output("stdout"), "x".repeat(50000) + "\nfinished\nusable\n");
	assert.strictEqual(client.output("stderr"), "");
});

test("long output is stopped if the user does not continue", async (stack) => {
	const { client } = await stack.guest();
	await printTooMuch(client, 5 + ACKNOWLEDGE_DELAY / 1000);
	await client.waitForOutput("stderr", "!!! PAYLOAD TOO LARGE !!!\n");
	await assertUsable(client, 2);
	assert.ok(!client.output("stdout").includes("finished"));
});
