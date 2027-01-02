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

// Loaded with --require into entrypoint/back-selinux.js and back-master.  Replaces the programs in OO_TEST_PROGRAMS,
// which are called with fixed paths, and sends the log file to stderr.

import Module = require("module");
import * as path from "path";

/* eslint-disable @typescript-eslint/no-var-requires */
const childProcess = require("child_process");
const fs = require("fs");
/* eslint-enable @typescript-eslint/no-var-requires */

const loader = Module as any;
const programs: { [name: string]: string } = JSON.parse(process.env.OO_TEST_PROGRAMS || "{}");
const replace = (word: string) => Object.prototype.hasOwnProperty.call(programs, word) ? programs[word] : word;

["spawn", "execFile", "execFileSync"].forEach((name) => {
	const original = childProcess[name];
	// The arguments can be left out.
	childProcess[name] = (file: string, ...rest: any[]) => original(replace(file), ...(Array.isArray(rest[0]) ? [rest[0].map(replace), ...rest.slice(1)] : rest));
});

// Flavor mode loads this, but it is not in the repository.
const load = loader._load;
loader._load = (request: string, ...rest: unknown[]) => request === "@oo/shared/rack/operations" ? {} : load(request, ...rest);

if (process.argv[1] && path.basename(process.argv[1]) === "back-selinux.js") {
	const openSync = fs.openSync;
	fs.openSync = (filename: string, ...rest: unknown[]) => /\/monitor\/[^/]*\.log$/.test(filename) ? 2 : openSync(filename, ...rest);
}
