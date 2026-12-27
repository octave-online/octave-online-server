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

import * as fs from "fs";
import * as path from "path";

export const ROOT = path.resolve(__dirname, "..", "..", "..", "..");

export interface Expire {
	interval: number;
	timeout: number;
	timeoutShort: number;
}

// Writes a config file for one stack and returns its path.  JSON is valid HJSON.
export function writeConfig(dir: string, redisPort: number, expire?: Expire): string {
	const configPath = path.join(dir, "config.json");
	fs.writeFileSync(configPath, JSON.stringify({
		redis: {
			hostname: "localhost",
			port: redisPort,
			...(expire && { expire })
		},
		mongo: { hostname: "" },
		// Has the privacy.txt that front reads at startup, without building the client
		front: { static_path: "client/app" }
	}));
	return configPath;
}
