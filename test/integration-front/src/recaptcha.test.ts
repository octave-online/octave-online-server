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

// Stands in for Google's replies.  Needs front to be built, but not running.

import * as assert from "assert";
import * as path from "path";
import { test } from "node:test";

import { ROOT } from "../../support/paths";

// The path is only known at run time
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { verifyRecaptcha } = require(path.join(ROOT, "front", "dist", "recaptcha"));

const cases: [string, object, string[]][] = [
	["accepts a success", { success: true }, []],
	["refuses a failure", { success: false, "error-codes": ["timeout-or-duplicate"] }, ["timeout-or-duplicate"]],
	["refuses a failure with no error codes", { success: false }, ["unknown-error"]],
	["refuses a failure with an empty list of error codes", { success: false, "error-codes": [] }, ["unknown-error"]]
];

cases.forEach(([name, reply, expected]) => {
	test(`ReCAPTCHA verification ${name}`, async (t) => {
		t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(reply)));
		assert.deepStrictEqual(await verifyRecaptcha("secret", "response", "127.0.0.1"), expected);
	});
});
