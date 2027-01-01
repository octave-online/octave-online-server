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

const { default: test } = require("ava");
const child_process = require("child_process");
const path = require("path");

// In a child process, because which messages are printed is decided by DEBUG at startup.
test("a large object without a prototype can be logged", (t) => {
	const script = `
		const log = require(${JSON.stringify(path.join(__dirname, "..", "shared", "logger"))})("test");
		const object = Object.assign(Object.create(null), { name: "x".repeat(100) });
		for (const level of ["trace", "debug", "log", "info", "warn", "error"]) log[level]("Object:", object);
	`;
	const result = child_process.spawnSync(process.execPath, ["-e", script], { env: { ...process.env, DEBUG: "oo:*" }, encoding: "utf-8" });
	t.is(result.status, 0, result.stderr);
	t.is(result.stderr.match(/Object:/g).length, 6);
});
