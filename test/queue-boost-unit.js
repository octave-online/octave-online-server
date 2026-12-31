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

test("queue boost moves a session ahead by the whole boost", (t) => {
	const zadds = [];
	const multi = {
		zadd: (...args) => zadds.push(args),
		hset: () => multi,
		set: () => multi,
		exec: () => {},
	};
	const fake = {
		_ensureNotSubscribed: () => {},
		_client: { multi: () => multi },
		_handleError: () => {},
	};
	const before = Date.now();
	shared.RedisMessenger.prototype._putSessCode.call(fake, "sess", 60000, "chan", {});
	const after = Date.now();

	t.is(zadds.length, 1);
	const score = zadds[0][1];
	// A boost of 60000 milliseconds means the session sorts as if it joined a minute earlier.
	t.true(score >= before - 60000 && score <= after - 60000, `score ${score} is ${before - score} ms before now`);
});
