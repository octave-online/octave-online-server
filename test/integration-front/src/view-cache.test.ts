/*
 * Copyright © 2027, Octave Online LLC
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

// With NODE_ENV=production, Express keeps compiled views, and the front server clears them at an interval.

import * as assert from "assert";

import { Stack, useStack } from "./support/stack";

const test = useStack({ front: { view_cache_clear_interval: 200 } });

async function page(stack: Stack, language: string): Promise<string> {
	const res = await fetch(`${stack.url}/?lng=${language}`, { signal: AbortSignal.timeout(10000) });
	assert.strictEqual(res.status, 200);
	return res.text();
}

test("a cached page is still rendered in the language of each request", async (stack) => {
	const english = await page(stack, "en");
	const pseudo = await page(stack, "en-XA");
	assert.notStrictEqual(pseudo, english);
	assert.strictEqual(await page(stack, "en"), english);
	assert.strictEqual(await page(stack, "en-XA"), pseudo);
});

test("the front server keeps serving pages after it clears the cache", async (stack) => {
	// The log of the new process has only what this test causes.
	await stack.front.kill("SIGKILL");
	await stack.startFront();
	const before = await page(stack, "en");
	// Lists the cached views, so this shows that there was one to clear.
	await stack.front.waitForOutput(/Clearing EJS Cache:.*index\.ejs/);
	assert.strictEqual(await page(stack, "en"), before);
});
