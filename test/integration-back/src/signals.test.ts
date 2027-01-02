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

import "../../support/preload";

import * as assert from "assert";
import childProcess = require("child_process");
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { once } from "events";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "timers/promises";

import { ROOT } from "../../support/paths";
import { writeConfig } from "./support/redis-client";

const DELAY = 300;
const ACKNOWLEDGE_DELAY = 50;
const realExec = childProcess.exec;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-signals-"));
let Handler: any;
let OctaveSession: any;

// A process takes the place of Octave.
let octave: childProcess.ChildProcess;
let handler: any;

before(() => {
	process.env.OO_CONFIG_PATH = writeConfig(dir, "config", { session: { payloadAcknowledgeDelay: ACKNOWLEDGE_DELAY } });
	Handler = require(path.join(ROOT, "back-master", "src", "session-impl")).selinux_handler;
	OctaveSession = require(path.join(ROOT, "back-master", "src", "octave-session"));
});

after(() => {
	fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
	octave = childProcess.spawn("sleep", ["100"]);
	await once(octave, "spawn");
	handler = new Handler("signals", { tier: "default" });
	handler._spwn = octave;
	// ps-tree gives the ID as a string
	handler.octavePID = String(octave.pid);
});

afterEach(() => {
	(childProcess as any).exec = realExec;
	octave.kill("SIGKILL");
});

function isStopped(): boolean {
	return /^State:\s+T/m.test(fs.readFileSync(`/proc/${octave.pid}/status`, "utf-8"));
}

async function waitUntilStopped(stopped: boolean): Promise<void> {
	const end = Date.now() + 5000;
	while (isStopped() !== stopped) {
		assert.ok(Date.now() < end, `Timed out waiting for the process to ${stopped ? "stop" : "continue"}`);
		await sleep(10);
	}
}

test("a process can be stopped, continued and interrupted", async () => {
	handler.signal("SIGSTOP");
	await waitUntilStopped(true);
	handler.signal("SIGCONT");
	await waitUntilStopped(false);
	const exit = once(octave, "exit");
	handler.signal("SIGINT");
	assert.deepStrictEqual(await exit, [null, "SIGINT"]);
});

// octave-online/private#34
test("a process continues if it is stopped and continued at once", async () => {
	// If a command sends SIGSTOP, it may be slow to start.
	(childProcess as any).exec = (command: string, ...args: any[]) => {
		return (realExec as any)(/STOP/.test(command) ? `sleep ${DELAY / 1000}; ${command}` : command, ...args);
	};
	handler.signal("SIGSTOP");
	handler.signal("SIGCONT");
	await sleep(2 * DELAY);
	assert.strictEqual(isStopped(), false);
});

// The host can still be running when Octave has exited.
test("a signal to a process that has exited is only logged", async () => {
	const host = childProcess.spawn("sleep", ["100"]);
	try {
		await once(host, "spawn");
		handler._spwn = host;
		const exit = once(octave, "exit");
		octave.kill("SIGKILL");
		await exit;
		const errors: any[][] = [];
		handler._log.error = (...args: any[]) => errors.push(args);
		handler.signal("SIGINT");
		assert.strictEqual(errors.length, 1);
		assert.strictEqual(errors[0][1].code, "ESRCH");
	} finally {
		host.kill("SIGKILL");
	}
});

// octave-online/private#22
test("a prompt that arrives after a pause continues Octave, and ends the pause", async () => {
	const session = new OctaveSession("signals", { tier: "default" });
	const signals: string[] = [];
	session._signal = (name: string) => signals.push(name);
	session._payloadLimit = 1000;
	session._handleMessage("out", "x".repeat(2000));
	assert.deepStrictEqual(signals, ["SIGSTOP"]);
	session._handleMessage("request-input", { line_number: 2, prompt: "> " });
	await sleep(4 * ACKNOWLEDGE_DELAY);
	assert.deepStrictEqual(signals, ["SIGSTOP", "SIGCONT"]);
});
