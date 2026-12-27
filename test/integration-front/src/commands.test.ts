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

import { useStack } from "./support/stack";

const test = useStack();

test("assign and read a variable", async (stack) => {
	const { client } = await stack.guest();
	client.command("x = 5");
	await client.waitForOutput("stdout", "x = 5\n");
	const { vars } = await client.waitFor("workspace", (d) => d.vars.length > 0);
	assert.deepStrictEqual(vars.map((v: any) => [v.symbol, v.value]), [["x", "5"]]);
	await client.waitForPrompt(2);

	client.command("x");
	await client.waitForOutput("stdout", "x = 5\n");
	await client.waitForPrompt(3);
});

test("error() goes to stderr", async (stack) => {
	const { client } = await stack.guest();
	client.command("error(\"boom\")");
	await client.waitForOutput("stderr", "error: boom\n");
	await client.waitForPrompt(2);
});

test("pasted lines run in order, including a loop", async (stack) => {
	const { client } = await stack.guest();
	client.command("a = 1\n% note\n\nfor i = 1:2\ni\nend\na");
	await client.waitForPrompt(4);
	// Octave shows "> " when it needs the rest of a loop, which depends on timing
	assert.strictEqual(client.output("stdout").replace(/> /g, ""), "a = 1\ni = 1\ni = 2\na = 1\n");
});

test("the stop button interrupts a command, and the session still works", async (stack) => {
	const { client } = await stack.guest();
	client.command("while true; end");
	client.send("signal");
	await client.waitForPrompt(2);
	client.command("disp(\"still here\")");
	await client.waitForOutput("stdout", "still here\n");
});

test("large output arrives whole, before the prompt", async (stack) => {
	const { client } = await stack.guest();
	client.command("disp(repmat(\"x\", 1, 50000))");
	await client.waitForPrompt(2);
	const prompt = client.events.findIndex((e) => e.name === "prompt" && e.data.line_number === 2);
	assert.strictEqual(client.output("stdout"), "x".repeat(50000) + "\n");
	assert.ok(!client.events.slice(prompt).some((e) => e.name === "data"), "output arrived after the prompt");
});

test("plot sends matching plotd and plote", async (stack) => {
	const { client } = await stack.guest();
	client.command("plot(1:3)");
	const plotd = await client.waitFor("plotd");
	assert.match(plotd.content, /<svg/);
	const plote = await client.waitFor("plote");
	assert.strictEqual(plote.id, plotd.id);
	assert.strictEqual(plote.md5, createHash("md5").update(plotd.content, "utf-8").digest("hex"));
	assert.strictEqual(plote.command_number, 2);
	await client.waitForPrompt(2);
});

test("clc clears the screen", async (stack) => {
	const { client } = await stack.guest();
	client.command("clc");
	assert.deepStrictEqual(await client.waitFor("ctrl"), { command: "clc" });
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
	assert.strictEqual(a.client.output("stdout"), "x = 1\n");
	assert.strictEqual(b.client.output("stdout"), "x = 2\n");
});
