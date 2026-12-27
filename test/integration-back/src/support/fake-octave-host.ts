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

// Stands in for octave-host (back-octave/host.c): runs "octave-cli" connected to our standard streams.

import { spawn } from "child_process";
import * as path from "path";

const octave = spawn(process.execPath, [path.join(__dirname, "fake-octave.js")], { stdio: "inherit" });
octave.on("exit", (code) => process.exit(code === null ? 1 : code));
