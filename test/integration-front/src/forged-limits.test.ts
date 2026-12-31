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

import { useStack } from "./support/stack";

const LEGAL_TIME = 2000;

const test = useStack({
	session: {
		legalTime: { guest: LEGAL_TIME }
	}
});

test("a client cannot forge an event that lifts its time limit", async (stack) => {
	const { client } = await stack.guest();
	client.send("user-info", { user: { legalTime: 60000, payloadLimit: 1e6 } });
	client.command(`pause(${(LEGAL_TIME + 1000) / 1000})`);
	await client.waitForOutput("stderr", "!!! OUT OF TIME !!!\n");
});
