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
import { createHash } from "crypto";

import { Received } from "./support/client";
import { useStack } from "./support/stack";

const test = useStack();

test("assign and read a variable", async (stack) => {
	const { client } = await stack.guest();
	client.command("x = 5");
	assert.strictEqual(await client.waitForOutput("stdout"), "x = 5\n");
	const { vars } = await client.waitFor("workspace");
	assert.deepStrictEqual(vars.map((v: any) => [v.symbol, v.value]), [["x", "5"]]);
	await client.waitForPrompt(2);

	client.command("x");
	assert.strictEqual(await client.waitForOutput("stdout"), "x = 5\n");
	await client.waitForPrompt(3);
});

test("error() goes to stderr", async (stack) => {
	const { client } = await stack.guest();
	client.command("error(\"boom\")");
	assert.strictEqual(await client.waitForOutput("stderr"), "error: boom\n");
	await client.waitForPrompt(2);
});

test("large output arrives whole, before the prompt", async (stack) => {
	const { client } = await stack.guest();
	client.command("bigoutput");
	await client.waitForPrompt(2);
	const output = client.events.findIndex((e) => e.name === "data" && e.data.type === "stdout");
	const prompt = client.events.findIndex((e) => e.name === "prompt" && e.data.line_number === 2);
	assert.ok(output !== -1 && output < prompt, "output did not arrive before the prompt");
	assert.strictEqual(client.events[output].data.data, "x".repeat(50000) + "\n");
});

test("plot sends matching plotd and plote", async (stack) => {
	const { client } = await stack.guest();
	client.command("plot(1)");
	const plotd = await client.waitFor("plotd");
	const plote = await client.waitFor("plote");
	assert.strictEqual(plote.id, plotd.id);
	assert.strictEqual(plote.md5, createHash("md5").update(plotd.content, "utf-8").digest("hex"));
	await client.waitForPrompt(2);
});

test("two guests stay isolated", async (stack) => {
	const a = await stack.guest();
	const b = await stack.guest();
	assert.notStrictEqual(a.sessCode, b.sessCode);

	a.client.command("x = 1;");
	b.client.command("x = 2;");
	await a.client.waitForPrompt(2);
	await b.client.waitForPrompt(2);
	a.client.command("x");
	b.client.command("x");
	await a.client.waitForPrompt(3);
	await b.client.waitForPrompt(3);

	const stdout = (events: Received[]) => events
		.filter((e) => e.name === "data" && e.data.type === "stdout")
		.map((e) => e.data.data);
	assert.deepStrictEqual(stdout(a.client.events), ["x = 1\n"]);
	assert.deepStrictEqual(stdout(b.client.events), ["x = 2\n"]);
});
