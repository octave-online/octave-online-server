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

// How a server decides on maintenance requests, without the servers.  maintenance-*.test.ts cover the servers.

import "../../support/preload";

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { setTimeout as sleep } from "timers/promises";
import { after, before, test } from "node:test";

import { ROOT } from "../../support/paths";
import { loadShared, writeConfig } from "./support/redis-client";

const WAIT = 10;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-maintenance-manager-"));
let config: any;
let Manager: any;

before(() => {
	process.env.OO_CONFIG_PATH = writeConfig(dir, "config", { maintenance: { responseWaitTime: WAIT } });
	config = loadShared().config;
	Manager = require(path.join(ROOT, "back-master", "src", "maintenance-request-manager"));
});

after(() => {
	fs.rmSync(dir, { recursive: true, force: true });
});

const yes = (count: number): boolean[] => Array(count).fill(true);
const no = (count: number): boolean[] => Array(count).fill(false);

// Timers run in order, so the requests made so far have been decided afterwards.
function untilDecided(): Promise<void> {
	return sleep(2 * WAIT);
}

// Whether a request with these replies is approved
async function isApproved(responses: boolean[], maxNodesInMaintenance: number, minNodesInCluster: number): Promise<boolean> {
	Object.assign(config.maintenance, { maxNodesInMaintenance, minNodesInCluster });
	const manager = new Manager();
	let approved = false;
	manager.on("request-maintenance", (id: string) => {
		responses.forEach((response) => manager.onMessage(id, false, { response }));
	});
	manager.on("maintenance-accepted", () => approved = true);
	manager._requestMaintenance();
	await untilDecided();
	return approved;
}

test("a request needs enough approvals and few enough refusals", async () => {
	for (const [responses, max, min, expected] of [
		[yes(2), 1, 2, true],
		[yes(3), 1, 2, true],
		[yes(1), 1, 2, false],
		[[], 1, 2, false],
		[[], 1, 0, true],
		[[...yes(2), ...no(1)], 1, 2, false],
		[[...no(1), ...yes(5)], 1, 2, false],
		[[...yes(2), ...no(1)], 2, 2, true],
		[[...yes(1), ...no(1)], 2, 2, false],
		[[...yes(5), ...no(2)], 2, 2, false]
	] as [boolean[], number, number, boolean][]) {
		const name = `[${responses}], at most ${max} in maintenance and at least ${min} in the cluster`;
		assert.strictEqual(await isApproved(responses, max, min), expected, name);
	}
});

// Servers that are connected to each other.  Their messages arrive when deliver() is called.
class Cluster {
	public readonly approved: string[] = [];
	private servers = new Map<string, any>();
	private messages: [string, boolean, object][] = [];

	constructor(names: string[]) {
		// The other server is enough
		Object.assign(config.maintenance, { maxNodesInMaintenance: 1, minNodesInCluster: 1 });
		names.forEach((name) => {
			const manager = new Manager();
			manager.on("request-maintenance", (id: string, priority: number) => this.messages.push([id, true, { priority }]));
			manager.on("reply-to-maintenance-request", (id: string, response: boolean) => this.messages.push([id, false, { response }]));
			manager.on("maintenance-accepted", () => this.approved.push(name));
			this.servers.set(name, manager);
		});
	}

	// What beginRequesting() does at each interval.  Without the interval, nothing is left running.
	public ask(name: string): void {
		this.servers.get(name)._requestMaintenance();
	}

	public deliver(): void {
		for (let message = this.messages.shift(); message; message = this.messages.shift()) {
			this.servers.forEach((manager) => manager.onMessage(...message!));
		}
	}
}

test("of two servers that ask one after the other, only the first is approved", async () => {
	const cluster = new Cluster(["a", "b"]);
	cluster.ask("a");
	cluster.deliver();
	cluster.ask("b");
	cluster.deliver();
	await untilDecided();
	assert.deepStrictEqual(cluster.approved, ["a"]);

	// However long the other one goes on asking
	for (let i = 0; i < 3; i++) {
		cluster.ask("b");
		cluster.deliver();
		await untilDecided();
	}
	assert.deepStrictEqual(cluster.approved, ["a"]);
});

test("two servers whose requests cross are not both approved", async () => {
	const cluster = new Cluster(["a", "b"]);
	for (let i = 0; i < 3; i++) {
		cluster.ask("a");
		cluster.ask("b");
		cluster.deliver();
		await untilDecided();
	}
	assert.ok(cluster.approved.length < 2, `approved: ${cluster.approved}`);
});

test("the server that has been asking for longer comes first", async () => {
	const cluster = new Cluster(["old", "new"]);
	// Nobody hears these, so they are refused.
	cluster.ask("old");
	cluster.ask("old");
	await untilDecided();
	assert.deepStrictEqual(cluster.approved, []);

	cluster.ask("new");
	cluster.ask("old");
	cluster.deliver();
	await untilDecided();
	assert.deepStrictEqual(cluster.approved, ["old"]);
});

test("a stopped server does not answer, and its pending request is not approved", async () => {
	Object.assign(config.maintenance, { maxNodesInMaintenance: 1, minNodesInCluster: 1 });
	// A pool server and a flavor server
	for (const clusterSize of [undefined, 1]) {
		const manager = new Manager(clusterSize);
		const events: string[] = [];
		manager.on("request-maintenance", (id: string) => manager.onMessage(id, false, { response: true }));
		manager.on("reply-to-maintenance-request", () => events.push("reply"));
		manager.on("maintenance-accepted", () => events.push("approved"));
		manager.onMessage("before", true, { priority: 5 });
		manager._requestMaintenance();
		manager.stop();
		manager.onMessage("after", true, { priority: 5 });
		await untilDecided();
		assert.deepStrictEqual(events, ["reply"]);
	}
});
