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

// Tests of entrypoint/back-selinux.js with a fake back-master

"use strict";

const child_process = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { default: test } = require("ava");

const projectDir = path.join(__dirname, "..");
const sharedDir = path.join(projectDir, "shared");

// Runs the entrypoint until it exits.  Each item in runs is the code of back-master for one start.
function runEntrypoint(t, runs) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "back-selinux-"));
	t.teardown(() => fs.rmSync(root, { recursive: true, force: true }));
	const write = (name, content) => {
		fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		fs.writeFileSync(path.join(root, name), content);
	};

	fs.cpSync(sharedDir, path.join(root, "shared"), {
		recursive: true,
		filter: (src) => path.basename(src) !== "node_modules",
	});
	for (const name of ["entrypoint/back-selinux.js", "config_defaults.hjson"]) {
		write(name, fs.readFileSync(path.join(projectDir, name)));
	}
	const logDir = path.join(root, "logs");
	fs.mkdirSync(logDir);
	// JSON is valid HJSON
	write("config.hjson", JSON.stringify({
		worker: { logDir, uid: process.getuid(), sessionLogs: { depth: 0 } },
		// Version 2 needs cg2util.
		selinux: { cgroup: { version: 1 } },
	}));
	write("entrypoint/exit.js", "module.exports = () => console.log('EXIT ROUTINE');");
	write("back-master/app.js", `
		const fs = require("fs");
		const run = fs.existsSync("count") ? Number(fs.readFileSync("count", "utf8")) : 0;
		fs.writeFileSync("count", String(run + 1));
		[${runs.map((code) => `() => { ${code} }`).join(", ")}][run]();
	`);

	const env = { ...process.env, NODE_PATH: path.join(sharedDir, "node_modules") };
	delete env.OO_CONFIG_PATH;
	const result = child_process.spawnSync(process.execPath, ["entrypoint/back-selinux.js"], {
		// The entrypoint doesn't exit on SIGTERM.
		cwd: root, env, encoding: "utf8", timeout: 20000, killSignal: "SIGKILL"
	});
	const monitorDir = path.join(logDir, "monitor");
	const logs = fs.readdirSync(monitorDir).map((name) => fs.readFileSync(path.join(monitorDir, name), "utf8"));
	return { ...result, logs, starts: Number(fs.readFileSync(path.join(root, "back-master", "count"), "utf8")) };
}

test("the log continues after back-master crashes", (t) => {
	const result = runEntrypoint(t, [
		"console.error('first'); process.exitCode = 1;",
		"console.error('second'); process.kill(process.pid, 'SIGKILL');",
		"console.error('third'); process.exitCode = 1;",
		"console.error('fourth');",
	]);
	t.is(result.status, 0, result.stderr);
	t.is(result.starts, 4);
	t.deepEqual(result.logs, ["first\nsecond\nthird\nfourth\n"]);
});

test("a clean exit ends the entrypoint", (t) => {
	const result = runEntrypoint(t, ["console.error('only');"]);
	t.is(result.status, 0, result.stderr);
	t.is(result.starts, 1);
	t.deepEqual(result.logs, ["only\n"]);
	t.is(result.stdout.split("EXIT ROUTINE").length, 2, result.stdout);
});

test("noisy http2 messages are still removed after a restart", (t) => {
	const print = "console.error('send: noise'); console.error('kept');";
	const result = runEntrypoint(t, [print + "process.exitCode = 1;", print]);
	t.is(result.status, 0, result.stderr);
	t.deepEqual(result.logs, ["kept\nkept\n"]);
});
