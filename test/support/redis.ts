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

import { execFileSync, spawnSync } from "child_process";
import * as net from "net";

import { Proc } from "./processes";

function findCommand(names: string[]): string {
	const found = names.find((name) => !spawnSync(name, ["--version"]).error);
	if (!found) throw new Error("Please install one of: " + names.join(", "));
	return found;
}

export function getFreePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.on("error", reject);
		server.listen(0, () => {
			const { port } = server.address() as net.AddressInfo;
			server.close(() => resolve(port));
		});
	});
}

export class Redis {
	private cliCommand = findCommand(["valkey-cli", "redis-cli"]);

	private constructor(public readonly proc: Proc, public readonly port: number) {}

	public static async start(dir: string, onUnexpectedExit: (proc: Proc) => void): Promise<Redis> {
		const command = findCommand(["valkey-server", "redis-server"]);
		const port = await getFreePort();
		const proc = new Proc("redis", command, [
			"--port", String(port),
			"--bind", "127.0.0.1", "-::1",
			"--dir", dir,
			"--save", "",
			"--notify-keyspace-events", "Ex"
		], process.env, onUnexpectedExit);
		try {
			// PING alone could be answered by another server that took the port first.
			await proc.waitForOutput(/Ready to accept connections/);
			const redis = new Redis(proc, port);
			if (redis.cli("PING") !== "PONG") throw new Error("Redis did not answer PING");
			return redis;
		} catch(err) {
			proc.dumpLog();
			await proc.stop();
			throw err;
		}
	}

	public cli(...args: string[]): string {
		return execFileSync(this.cliCommand, ["-p", String(this.port), ...args], { timeout: 5000 }).toString("utf-8").trim();
	}
}
