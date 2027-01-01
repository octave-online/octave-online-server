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

// For tests that use @oo/shared's Redis classes directly

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { setTimeout as sleep } from "timers/promises";

import { ROOT } from "../../../support/paths";
import { Redis } from "../../../support/redis";

export async function waitUntil(condition: () => boolean, what: string, timeout = 10000): Promise<void> {
	const end = Date.now() + timeout;
	while (!condition()) {
		assert.ok(Date.now() < end, "Timed out waiting for " + what);
		await sleep(20);
	}
}

// Writes a config file for @oo/shared and returns its path.
export function writeConfig(dir: string, name: string, config: object): string {
	const configPath = path.join(dir, name + ".json");
	// JSON is valid HJSON
	fs.writeFileSync(configPath, JSON.stringify(config));
	return configPath;
}

// OO_CONFIG_PATH must be set first, because @oo/shared reads it when loaded.
export function loadShared(): any {
	return require(path.join(ROOT, "shared"));
}

// Calls a method that ends with a Node-style callback.  Resolves with the callback's arguments.
export function call(object: any, method: string, ...args: unknown[]): Promise<any[]> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`${method} did not call back`)), 20000);
		object[method](...args, (...results: unknown[]) => {
			clearTimeout(timer);
			resolve(results);
		});
	});
}

// Resolves when the server has the subscriptions.
export function waitForSubscriptions(redis: Redis, patterns: number, channels: string[]): Promise<void> {
	return waitUntil(() => {
		if (Number(redis.cli("PUBSUB", "NUMPAT")) < patterns) return false;
		return channels.every((channel) => redis.cli("PUBSUB", "NUMSUB", channel).split("\n")[1] !== "0");
	}, "subscriptions");
}
