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

// Loaded with --require, before back-master or @oo/shared.

import Module = require("module");

const loader = Module as any;
const resolveFilename = loader._resolveFilename;

loader._resolveFilename = function(request: string, ...args: unknown[]) {
	// The logger sends to Google Cloud whenever these packages are installed.
	if (request.startsWith("@google-cloud/") || request === "gcp-metadata") {
		throw Object.assign(new Error(`Cannot find module '${request}' (blocked in tests)`), { code: "MODULE_NOT_FOUND" });
	}
	// A native module, used only for logging, that does not compile on Node 22
	if (request === "@sematext/gc-stats") {
		return require.resolve("./gc-stats-stub");
	}
	return resolveFilename.call(this, request, ...args);
};
