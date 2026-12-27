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

// Stands in for GNU Octave.  Speaks the JSON protocol that octave-host relays.
//
// Commands:
//   exit                  exits, as Octave does
//   hang                  does not return to the prompt until interrupted
//   cat FILE              prints a file from the working directory
//   emit ["name", data]   sends an arbitrary message
//   anything else         is echoed to stdout

import * as fs from "fs";
import * as path from "path";

import { ROOT } from "./paths";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const JSONStreamSafe = require(path.join(ROOT, "shared", "json-stream-safe"));

let line = 1;
let hanging = false;

function send(name: string, data: unknown): void {
	process.stdout.write(JSON.stringify([name, data]));
}

function prompt(): void {
	send("request-input", `octave:${line++}> `);
}

// back-master shows our stderr in its own log
function log(message: string): void {
	process.stderr.write(`fake-octave: ${message}\n`);
}

function run(command: string): void {
	const [word, ...rest] = command.split(" ");
	const argument = rest.join(" ");
	if (command === "exit") {
		send("exit", 0);
		process.stdout.write("", () => process.exit(0));
		return;
	} else if (command === "hang") {
		hanging = true;
		return;
	} else if (word === "cat") {
		try {
			send("out", fs.readFileSync(argument, "utf-8"));
		} catch(err) {
			send("err", `error: cannot read ${argument}\n`);
		}
	} else if (word === "emit") {
		const [name, data] = JSON.parse(argument);
		send(name, data);
	} else {
		send("out", command + "\n");
	}
	prompt();
}

// back-master finds the process to signal by this name
process.title = "octave-cli";

process.on("SIGINT", () => {
	log("received SIGINT");
	if (!hanging) return;
	hanging = false;
	prompt();
});

new JSONStreamSafe(process.stdin).on("data", ([name, data]: [string, any]) => {
	log(`received ${JSON.stringify([name, data])}`);
	if (name === "cmd") run(data);
});
process.stdin.on("end", () => process.exit(0));

prompt();
