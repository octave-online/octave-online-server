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

"use strict";

const { PassThrough } = require("stream");

const test = require("ava").default;

const JSONStreamSafe = require("../shared/json-stream-safe");

async function parse(chunks) {
	const input = new PassThrough();
	const values = [];
	const parser = new JSONStreamSafe(input);
	parser.on("data", (value) => values.push(value));
	for (const chunk of chunks) {
		input.write(chunk);
		await new Promise(resolve => setTimeout(resolve, 10));
	}
	return values;
}

test("messages split across chunks", async (t) => {
	const bytes = Buffer.from("[\"out\",\"é]😀\"][\"ack\",{\"a\":[1,[2]]}]");
	const values = await parse(Array.from(bytes, byte => Buffer.from([byte])));
	t.deepEqual(values, [["out", "é]😀"], ["ack", { a: [1, [2]] }]]);
});

test("messages before bad input in the same chunk are kept", async (t) => {
	const values = await parse(["[\"a\",1][\"b\",2]oops[\"lost\",3]", "[\"c\",4]"]);
	t.deepEqual(values, [["a", 1], ["b", 2], ["c", 4]]);
});
