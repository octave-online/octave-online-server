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

import { useStack } from "./support/stack";
import { emailOf } from "./support/users";

const LEGAL_TIME = 2500;
const ACKNOWLEDGE_DELAY = 1000;

// test/integration-back tests what the limits do.  Here, front has to look them up and pass on what the user does.
const test = useStack({
	session: {
		legalTime: { user: LEGAL_TIME },
		payloadLimit: { user: 5000 },
		payloadAcknowledgeDelay: ACKNOWLEDGE_DELAY
	},
	tiers: {
		paid: {
			"session.legalTime.user": 60000,
			"sessionManager.poolTier": "_default"
		}
	}
});

const SLOW_COMMAND = `pause(${(LEGAL_TIME + 1000) / 1000})`;

test("a paid user gets a longer time limit", async (stack) => {
	const free = await stack.user("free_user");
	free.client.command(SLOW_COMMAND);
	await free.client.waitForOutput("stderr", "!!! OUT OF TIME !!!\n");

	await stack.signIn("paid_user");
	await stack.mongo.db.collection("users").updateOne({ email: emailOf("paid_user") }, { $set: { tier_override: "paid" } });
	const paid = await stack.user("paid_user");
	paid.client.command(SLOW_COMMAND);
	await paid.client.waitForPrompt(2);
	assert.strictEqual(paid.client.output("stderr"), "");
});

test("adding time lets a slow command finish", async (stack) => {
	const { client } = await stack.user("slow_user");
	client.command(SLOW_COMMAND);
	client.send("oo.add_time");
	await client.waitForPrompt(2);
	assert.strictEqual(client.output("stderr"), "");
});

test("long output is paused until the user continues", async (stack) => {
	const { client } = await stack.user("verbose_user");
	// Octave has to be busy when it is paused (octave-online/private#22), and still be when an ignored pause would end.
	const pause = (ACKNOWLEDGE_DELAY + 500) / 1000;
	client.send("save", { filename: "verbose.m", content: `disp(repmat("x", 1, 50000))\npause(${pause})\ndisp("finished")\n` });
	await client.waitFor("saved");
	client.command("verbose");
	assert.deepStrictEqual(await client.waitFor("payload-paused"), { delay: ACKNOWLEDGE_DELAY });
	client.send("oo.acknowledge_payload");
	await client.waitForPrompt(2);
	assert.strictEqual(client.output("stdout"), "x".repeat(50000) + "\nfinished\n");
	assert.strictEqual(client.output("stderr"), "");
});
