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

const test = useStack();

const cases: [string, number][] = [
	["/ping", 204],
	["/", 200],
	["/no-such-page", 404],
	["/auth/failure", 400]
];

cases.forEach(([path, status]) => {
	test(`GET ${path} returns ${status}`, async (stack) => {
		const res = await fetch(stack.url + path, { signal: AbortSignal.timeout(10000) });
		assert.strictEqual(res.status, status);
	});
});

test("a sign-in form without a body fails the ReCAPTCHA check", async (stack) => {
	const res = await fetch(stack.url + "/auth/tok", { method: "POST", signal: AbortSignal.timeout(10000) });
	assert.strictEqual(res.status, 400);
});

test("an email sign-in without a ReCAPTCHA response is refused", async (stack) => {
	const res = await fetch(stack.url + "/auth/tok", {
		method: "POST",
		body: new URLSearchParams({ s: "someone@example.com" }),
		signal: AbortSignal.timeout(10000)
	});
	assert.strictEqual(res.status, 400);
	assert.match(await res.text(), /ReCAPTCHA Failure/);
});
