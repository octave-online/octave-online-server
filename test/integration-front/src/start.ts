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

// "npm start" runs the servers for use in a browser, until interrupted.

/* eslint-disable no-console */

import { Stack } from "./support/stack";
import { signInLink } from "./support/users";

async function main(): Promise<void> {
	const stack = await Stack.start({}, Number(process.env.PORT) || 8080);
	console.log(`Front server: ${stack.url}`);
	console.log(`Sign in as user@example.com: ${await signInLink(stack.url, "user@example.com")}`);
	console.log("Press Ctrl-C to stop.  All data is then deleted.");

	await new Promise((resolve) => ["SIGINT", "SIGTERM"].forEach((signal) => process.once(signal, resolve)));
	await stack.stop();
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
