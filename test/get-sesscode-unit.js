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

const { default: test } = require("ava");

const shared = require("@oo/shared");

function getSessCode(scriptResult, next) {
	const fake = {
		_runScript: (memo, keys, args, callback) => callback(null, scriptResult),
		_handleError: () => {},
		touchOutput: () => {},
	};
	shared.RedisMessenger.prototype._getSessCode.call(fake, "chan", next);
}

test("an error thrown by the getSessCode callback does not call it again", (t) => {
	let calls = 0;
	t.throws(() => getSessCode(["sess", "{}"], () => {
		calls++;
		throw new Error("from the callback");
	}), { message: "from the callback" });
	t.is(calls, 1);
});

test("getSessCode reports content that is not JSON", (t) => {
	const calls = [];
	getSessCode(["sess", "{"], (...args) => calls.push(args));
	t.is(calls.length, 1);
	t.true(calls[0][0] instanceof SyntaxError);
});
