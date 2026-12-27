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

import { testUser } from "./support/front";
import { useStack } from "./support/stack";

const test = useStack({
	session: { payloadAcknowledgeDelay: 1000 }
});

// Front looks up a user's limits and sends them with the user.
test("the time limit sent with the user applies, and can be extended", async (stack) => {
	const { client } = await stack.session(testUser("hasty_user", { legalTime: 1000 }));
	client.command("while true; end");
	await client.waitForOutput("stderr", "!!! OUT OF TIME !!!\n");
	await client.waitForPrompt(2);

	client.command("pause(2)");
	client.send("oo.add_time");
	await client.waitForPrompt(3);
	assert.strictEqual(client.output("stderr"), "!!! OUT OF TIME !!!\n");
});

test("the output limit sent with the user applies, and the output can be continued", async (stack) => {
	const { client } = await stack.session(testUser("verbose_user", { payloadLimit: 1000 }));
	// Octave has to be busy when it is paused (octave-online/private#22).
	client.send("save", { filename: "verbose.m", content: "disp(repmat(\"x\", 1, 2000))\npause(0.5)\ndisp(\"finished\")\n" });
	await client.waitFor("saved");
	client.command("verbose");
	assert.deepStrictEqual(await client.waitFor("payload-paused"), { delay: 1000 });
	client.send("oo.acknowledge_payload");
	await client.waitForOutput("stdout", "finished\n");
	await client.waitForPrompt(2);
	assert.strictEqual(client.output("stderr"), "");
});
