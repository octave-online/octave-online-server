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

import * as assert from "assert";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { test } from "node:test";

import { ROOT } from "../../support/paths";

function loadConfig(configPath: string) {
	const script = `process.stdout.write(JSON.stringify(require(${JSON.stringify(path.join(ROOT, "shared", "config"))}).redis))`;
	return spawnSync(process.execPath, ["-e", script], {
		env: { ...process.env, OO_CONFIG_PATH: configPath },
		encoding: "utf-8",
		timeout: 20000
	});
}

test("OO_CONFIG_PATH overrides a default and keeps the rest", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-integration-"));
	try {
		const configPath = path.join(dir, "config.hjson");
		fs.writeFileSync(configPath, "redis: {\n\tport: 1234\n}\n");
		const result = loadConfig(configPath);
		assert.strictEqual(result.status, 0, result.stderr);
		const redis = JSON.parse(result.stdout);
		assert.strictEqual(redis.port, 1234);
		assert.strictEqual(redis.hostname, "redis");
		assert.strictEqual(redis.expire.timeout, 16000);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("an unreadable OO_CONFIG_PATH exits with code 1", () => {
	const result = loadConfig(path.join(os.tmpdir(), "oo-integration-missing", "config.hjson"));
	assert.strictEqual(result.status, 1);
	assert.match(result.stderr, /Could not read OO_CONFIG_PATH/);
});
