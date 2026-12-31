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

const child_process = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { default: test } = require("ava");

const sharedDir = path.join(__dirname, "..", "shared");

// Stand-ins for the @google-cloud/* packages, which are not installed in tests.
// Every write fails, and each attempt is counted on stdout (stopping at 100 so that a loop cannot hang the test).
const standIns = {
	"@google-cloud/compute": "module.exports = { AutoscalersClient: class {}, InstanceGroupManagersClient: class {} };",
	"@google-cloud/storage": "module.exports = { Storage: class {} };",
	"@google-cloud/error-reporting": `module.exports = { ErrorReporting: class {
		event() {
			const event = { setMessage: () => event, setUser: () => event };
			return event;
		}
		report() {}
	} };`,
	"@google-cloud/logging": `
		let uploads = 0;
		const write = () => {
			console.log("UPLOAD");
			if (++uploads > 100) {
				process.exit(3);
			}
			return Promise.reject(new Error("upload failed"));
		};
		module.exports = { Logging: class {
			log() {
				return {
					entry: (data) => data,
					trace: write, debug: write, info: write, warning: write, error: write,
				};
			}
		} };
	`,
	"@google-cloud/monitoring": "module.exports = { MetricServiceClient: class {} };",
	"gcp-metadata": "module.exports = {};",
};

test("failed GCP log uploads are reported to stderr and do not loop", (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gcp-log-"));
	try {
		const nodePath = path.join(root, "node_modules");
		for (const [name, source] of Object.entries(standIns)) {
			const dir = path.join(nodePath, name);
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(path.join(dir, "index.js"), source);
		}

		const tmpShared = path.join(root, "shared");
		fs.cpSync(sharedDir, tmpShared, {
			recursive: true,
			filter: (src) => path.basename(src) !== "node_modules",
		});
		fs.copyFileSync(path.join(sharedDir, "..", "config_defaults.hjson"), path.join(root, "config_defaults.hjson"));
		fs.writeFileSync(path.join(root, "config.hjson"), "");

		// The stand-ins come first, because the real packages may be installed in shared.
		const env = { ...process.env, NODE_PATH: [nodePath, path.join(sharedDir, "node_modules")].join(path.delimiter) };
		delete env.OO_CONFIG_PATH;
		const result = child_process.spawnSync(process.execPath, ["-e", `
			require("./shared/logger")("test").error("hello");
		`], { cwd: root, env, encoding: "utf8", timeout: 20000 });

		const uploads = result.stdout.split("\n").filter((line) => line === "UPLOAD").length;
		t.is(result.status, 0, result.stderr);
		t.true(uploads <= 5, `${uploads} upload attempts`);
		t.regex(result.stderr, /upload failed/);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
