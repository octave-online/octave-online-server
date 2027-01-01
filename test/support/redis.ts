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
import * as dgram from "dgram";
import * as net from "net";

import { Proc } from "./processes";

function findCommand(names: string[]): string {
	const found = names.find((name) => !spawnSync(name, ["--version"]).error);
	if (!found) throw new Error("Please install one of: " + names.join(", "));
	return found;
}

// Below the ports that Linux assigns by itself, so that no outgoing connection or listen(0) can take one before
// the server that it is meant for does.
const FIRST_PORT = 20000;
const END_PORT = 32768;

// Resolves with false if the port is in use
function listening(listen: (done: () => void) => void, server: net.Server|dgram.Socket): Promise<boolean> {
	return new Promise((resolve, reject) => {
		server.once("error", (err: NodeJS.ErrnoException) => {
			if (err.code === "EADDRINUSE") resolve(false);
			else reject(err);
		});
		listen(() => resolve(true));
	});
}

// A port that stays ours until this process exits, although its server may start much later, or restart.
export async function getFreePort(): Promise<number> {
	for (;;) {
		const port = FIRST_PORT + Math.floor(Math.random() * (END_PORT - FIRST_PORT));
		// Holding the UDP port of the same number keeps other test files from choosing it.
		const lock = dgram.createSocket("udp4");
		if (!await listening((done) => lock.bind(port, "127.0.0.1", done), lock)) {
			lock.close();
			continue;
		}
		const server = net.createServer();
		if (!await listening((done) => server.listen(port, done), server)) {
			lock.close();
			continue;
		}
		await new Promise((resolve) => server.close(resolve));
		lock.unref();
		return port;
	}
}

export class Redis {
	private cliCommand = findCommand(["valkey-cli", "redis-cli"]);

	private constructor(public readonly proc: Proc, public readonly port: number, private cliArgs: string[]) {}

	// "args" are added to the server's command line, and "cliArgs" to the ones of cli().  Pass "port" to restart a server.
	public static async start(dir: string, onUnexpectedExit: (proc: Proc) => void, options: { port?: number; args?: string[]; cliArgs?: string[] } = {}): Promise<Redis> {
		const command = findCommand(["valkey-server", "redis-server"]);
		const port = options.port || await getFreePort();
		const proc = new Proc("redis", command, [
			"--port", String(port),
			"--bind", "127.0.0.1", "-::1",
			"--dir", dir,
			"--save", "",
			"--notify-keyspace-events", "Ex",
			...(options.args || [])
		], process.env, onUnexpectedExit);
		try {
			// PING alone could be answered by another server that took the port first.
			await proc.waitForOutput(/Ready to accept connections/);
			const redis = new Redis(proc, port, options.cliArgs || []);
			if (redis.cli("PING") !== "PONG") throw new Error("Redis did not answer PING");
			return redis;
		} catch(err) {
			proc.dumpLog();
			await proc.stop();
			throw err;
		}
	}

	public cli(...args: string[]): string {
		return execFileSync(this.cliCommand, ["-p", String(this.port), ...this.cliArgs, ...args], { timeout: 5000 }).toString("utf-8").trim();
	}
}
