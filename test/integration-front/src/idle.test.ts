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

// These times are short enough to end the sessions of other tests, so this has its own file.
// They must be longer than Octave takes to start: a new session can be idle until its first prompt.
const test = useStack({
	session: { timewarnTime: 4000, timeoutTime: 8000 }
});

test("an idle session is warned and ended, and the user can start another", async (stack) => {
	const { client, sessCode } = await stack.guest();
	await client.waitForOutput("stderr", "your session will expire");
	assert.strictEqual(await client.waitFor("destroy-u"), "Session Timeout");

	client.send("oo.reconnect");
	assert.notStrictEqual((await client.waitFor("sesscode")).sessCode, sessCode);
	await client.waitForPrompt(1);
});

test("an idle user's files are saved", async (stack) => {
	const session = await stack.user("idle_user");
	session.client.send("save", { filename: "draft.m", content: "draft" });
	await session.client.waitFor("saved");
	assert.strictEqual(await stack.sessionEnded(session), "Session Timeout");
	assert.deepStrictEqual((await stack.user("idle_user")).files, { "draft.m": "draft" });
});
