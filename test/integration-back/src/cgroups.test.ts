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

// The control groups of sessions.  The sandbox itself is replaced; see ../../support/cgroup-unit.ts.

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { setTimeout as sleep } from "timers/promises";

import { Session, testUser, User } from "./support/front";
import { Stack, useCGroupStack } from "./support/stack";

const MIB = 1024 * 1024;
const ADDRESS_SPACE = 64e9;

const test = useCGroupStack({
	selinux: {
		cgroup: {
			name: "oo/tiers/free",
			memoryMax: 400 * MIB,
			pidsMax: 90,
			cg2groups: [
				{ name: "oo", restrictions: ["cpu.max=300000 100000"] },
				{ name: "oo/tiers/free", restrictions: ["cpu.max=200000 100000"] },
				{ name: "oo/tiers/vip", restrictions: ["cpu.max=250000 100000", "cpu.weight=200"] }
			]
		},
		// Node.js, which runs the fake Octave, reserves much more than Octave.
		prlimit: { addressSpace: ADDRESS_SPACE }
	},
	tiers: {
		vip: {
			"selinux.cgroup.name": "oo/tiers/vip",
			"selinux.cgroup.memoryMax": 500 * MIB,
			"selinux.cgroup.pidsMax": -1
		},
		short: { "session.timeoutTime": 4000 }
	}
});

// The name that the session had in the pool
async function pooledName(stack: Stack, { sessCode }: Session): Promise<string> {
	const upgraded = new RegExp(`Upgraded pool session \\S+ (\\w+) ${sessCode}`);
	await stack.back.waitForOutput(upgraded);
	return upgraded.exec(stack.back.output)![1];
}

function tierDirectory(stack: Stack, tier = "free"): string {
	return path.join(stack.unit.directory(), "oo/tiers", tier);
}

function sessionGroups(stack: Stack, tier = "free"): string[] {
	return fs.readdirSync(tierDirectory(stack, tier)).filter((name) => name.startsWith("session-"));
}

async function groupOf(stack: Stack, session: Session, tier = "free"): Promise<string> {
	const pooled = await pooledName(stack, session);
	const names = sessionGroups(stack, tier).filter((name) => name.endsWith("-" + pooled));
	assert.strictEqual(names.length, 1, `No group for ${pooled}`);
	return path.join(tierDirectory(stack, tier), names[0]);
}

function read(directory: string, file: string): string {
	return fs.readFileSync(path.join(directory, file), "utf-8").trim();
}

function processes(directory: string): number[] {
	return read(directory, "cgroup.procs").split("\n").filter(Boolean).map(Number);
}

function commandLine(pid: number): string {
	try {
		return fs.readFileSync(`/proc/${pid}/cmdline`, "utf-8").replace(/\0/g, " ").trim();
	} catch(err) {
		return "";
	}
}

async function waitUntil(what: string, condition: () => boolean, timeout = 20000): Promise<void> {
	const deadline = Date.now() + timeout;
	while (!condition()) {
		if (Date.now() > deadline) throw new Error("Timed out waiting until " + what);
		await sleep(50);
	}
}

// Starts a process in the home directory that outlives Octave, and returns its PID.
let seconds = 1000;
async function leaveProcess({ client }: Session, group: string): Promise<number> {
	const command = `sleep ${++seconds}`;
	client.command(`system('setsid ${command} > /dev/null 2>&1 &');`);
	const find = () => processes(group).find((pid) => commandLine(pid) === command);
	await waitUntil("the process has started", () => find() !== undefined);
	return find()!;
}

async function openWithProcess(stack: Stack, user: User|null = null) {
	const session = await stack.session(user);
	const group = await groupOf(stack, session);
	const pid = await leaveProcess(session, group);
	return { session, group, pid, pooled: await pooledName(stack, session) };
}

async function assertCleanedUp(stack: Stack, { group, pid, pooled }: { group: string; pid: number; pooled: string }): Promise<void> {
	await waitUntil("the group is removed", () => !fs.existsSync(group), 30000);
	assert.strictEqual(commandLine(pid), "");
	// The fake umount fails if a process still uses the files.
	await stack.back.waitForOutput(new RegExp(`octave-session:${pooled}:info .*Session successfully destroyed`));
	const created = new RegExp(`host-handler:${pooled}:minor\\S* Created tmpdir: (\\S+)`).exec(stack.back.output)!;
	await waitUntil("the temporary directory is removed", () => !fs.existsSync(created[1]));
}

test("every session has its own group with the limits of its tier", async (stack) => {
	const [free, other, vip] = [await stack.session(), await stack.session(), await stack.session(testUser("cgroup_vip", { tier: "vip" }))];
	const group = await groupOf(stack, free);
	assert.notStrictEqual(group, await groupOf(stack, other));
	assert.strictEqual(read(group, "memory.max"), String(400 * MIB));
	assert.strictEqual(read(group, "memory.swap.max"), "0");
	assert.strictEqual(read(group, "memory.oom.group"), "0");
	assert.strictEqual(read(group, "pids.max"), "90");

	const vipGroup = await groupOf(stack, vip, "vip");
	assert.strictEqual(read(vipGroup, "memory.max"), String(500 * MIB));
	// The file doesn't exist if no session of the tier has a limit.
	assert.ok(!fs.existsSync(path.join(vipGroup, "pids.max")));

	// The limits from cg2groups are still on the parents.
	assert.strictEqual(read(path.join(stack.unit.directory(), "oo"), "cpu.max"), "300000 100000");
	assert.strictEqual(read(tierDirectory(stack), "cpu.max"), "200000 100000");
	assert.strictEqual(read(tierDirectory(stack, "vip"), "cpu.max"), "250000 100000");
	assert.strictEqual(read(tierDirectory(stack, "vip"), "cpu.weight"), "200");
	assert.deepStrictEqual(processes(tierDirectory(stack)), []);

	const octave = processes(group).find((pid) => /octave-cli/.test(fs.readFileSync(`/proc/${pid}/comm`, "utf-8")));
	assert.ok(octave, "Octave is not in the group");
	assert.match(fs.readFileSync(`/proc/${octave}/limits`, "utf-8"), new RegExp(`Max address space +${ADDRESS_SPACE} `));
});

test("a session that exceeds its memory loses a process, and others lose nothing", async (stack) => {
	const other = await openWithProcess(stack);
	const session = await stack.session();
	const group = await groupOf(stack, session);
	// "tail" holds its input until the end.
	session.client.command("system('for i in 1 2 3; do (head -c 150M /dev/zero; sleep 20) | tail -c 150M > /dev/null 2>&1 & done > /dev/null 2>&1');");
	const kills = (directory: string) => Number(/^oom_kill (\d+)$/m.exec(read(directory, "memory.events"))![1]);
	await waitUntil("a process is killed", () => kills(group) > 0);
	assert.ok(Number(read(group, "memory.current")) <= 400 * MIB);
	session.client.command("disp(5)");
	await session.client.waitForOutput("stdout", "5\n");

	assert.strictEqual(kills(other.group), 0);
	assert.notStrictEqual(commandLine(other.pid), "");
	other.session.client.command("disp(6)");
	await other.session.client.waitForOutput("stdout", "6\n");
});

test("a session can't exceed its number of processes", async (stack) => {
	const session = await stack.session();
	const group = await groupOf(stack, session);
	// The refusal can end the inner shell.
	session.client.command("system('(for i in $(seq 150); do sleep 20 & done) > /dev/null 2>&1 || true');");
	await waitUntil("a fork is refused", () => /^max [1-9]/m.test(read(group, "pids.events")));
	assert.ok(Number(read(group, "pids.current")) <= 90);
	await stack.session();
});

test("exit kills what is left and removes the group", async (stack) => {
	const opened = await openWithProcess(stack);
	opened.session.client.command("exit");
	await assertCleanedUp(stack, opened);
});

test("files are committed first when the client leaves, and then the group is removed before unmounting", async (stack) => {
	const user = testUser("cgroup_user");
	const opened = await openWithProcess(stack, user);
	opened.session.client.command("system('(while sleep 0.05; do date +%s%N > writing; mv writing written; done) > /dev/null 2>&1 &');");
	await waitUntil("the writer has started", () => processes(opened.group).some((pid) => commandLine(pid) === "sleep 0.05"));
	await sleep(500);
	opened.session.client.close();
	await assertCleanedUp(stack, opened);
	assert.match(stack.git.show(user.parametrized, "written"), /^\d+\n$/);

	const position = (pattern: string) => {
		const match = new RegExp(pattern.replace("CODE", opened.pooled)).exec(stack.back.output);
		assert.ok(match, `${pattern} not found`);
		return match.index;
	};
	const positions = [
		"octave-session:CODE:minor.* Requesting to commit changes to Git",
		"files-controller:CODE:debug.* Files successfully committed",
		"octave-session:CODE:minor.* Requesting termination of Octave host process",
		"host-handler:CODE:debug.* Process Exit:",
		"session-cgroup:CODE:minor.* Removed control group:",
		"capped-file-system:CODE:minor.* Unmounting file system"
	].map(position);
	assert.deepStrictEqual(positions, positions.slice().sort((a, b) => a - b));
});

test("the group is removed after a timeout", async (stack) => {
	const opened = await openWithProcessInTier(stack, "short");
	assert.strictEqual(await opened.session.client.waitFor("destroy-u"), "Session Timeout");
	await assertCleanedUp(stack, opened);
});

async function openWithProcessInTier(stack: Stack, tier: string) {
	return openWithProcess(stack, testUser("cgroup_" + tier, { tier }));
}

test("the group is removed when Octave crashes", async (stack) => {
	const opened = await openWithProcess(stack);
	opened.session.client.command("system('kill -9 $PPID');");
	assert.strictEqual(await opened.session.client.waitFor("destroy-u"), "Shell Exited");
	await assertCleanedUp(stack, opened);
});

test("the group is removed when Octave has to be killed", async (stack) => {
	const opened = await openWithProcess(stack);
	opened.session.client.command("x = 7");
	opened.session.client.command("while true; end");
	await opened.session.client.waitForOutput("stdout", "x = 7\n");
	// The disconnect takes another channel in Redis, and must not overtake the loop.
	await sleep(1000);
	opened.session.client.close();
	await stack.back.waitForOutput(new RegExp(`host-handler:${opened.pooled}:trace.* Sending SIGKILL`));
	await assertCleanedUp(stack, opened);
});

test("the group is removed when a session fails to start", async (stack) => {
	stack.unit.failStart(true);
	try {
		await stack.session();
		const failed = /Session failed to create: (\w+) Error: Process exited prematurely/;
		await stack.back.waitForOutput(failed);
		const name = failed.exec(stack.back.output)![1];
		await stack.back.waitForOutput(new RegExp(`session-cgroup:${name}:minor.* Removed control group`));
		assert.ok(!sessionGroups(stack).some((group) => group.endsWith(name)));
	} finally {
		stack.unit.failStart(false);
	}
	await stack.session();
});

test("a session whose group can't be created is not started", async (stack) => {
	const directory = tierDirectory(stack);
	await stack.session();
	fs.chmodSync(directory, 0o555);
	try {
		// Uses up the pool
		stack.front.open();
		const failed = /session-cgroup:(\w+):error.* Could not create control group: [^]*?Permission denied/;
		await stack.back.waitForOutput(failed);
		const name = failed.exec(stack.back.output)![1];
		await stack.back.waitForOutput(new RegExp(`Session failed to create: ${name}`));
		assert.doesNotMatch(stack.back.output, new RegExp(`host-handler:${name}:minor.* Spawning process`));
	} finally {
		fs.chmodSync(directory, 0o755);
	}
	await stack.session();
});

// Last, because the server restarts
test("after a crash of the server, its groups are removed, but not those of a running one", async (stack) => {
	const opened = await openWithProcess(stack);
	// This test is the other server.
	const live = path.join(tierDirectory(stack), `session-${process.pid}-abc`);
	const unrelated = path.join(tierDirectory(stack), "custom");
	[live, unrelated].forEach((directory) => fs.mkdirSync(directory));
	const before = sessionGroups(stack);
	const pid = Number(/^session-(\d+)-/.exec(path.basename(opened.group))![1]);
	process.kill(pid, "SIGKILL");

	await stack.back.waitForOutput(new RegExp(`Removed stale control group: oo/tiers/free ${path.basename(opened.group)}`));
	assert.strictEqual(commandLine(opened.pid), "");
	await waitUntil("only the other server's group is left", () => sessionGroups(stack).filter((name) => before.includes(name)).join() === path.basename(live));
	assert.ok(fs.existsSync(unrelated));
	[live, unrelated].forEach((directory) => fs.rmdirSync(directory));
	stack.front.closeSessions();
	await stack.session();
});
