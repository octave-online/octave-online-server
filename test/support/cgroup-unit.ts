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

// A systemd unit with its own control groups, for testing session.implementation "selinux" without root.
// Programs that need root are replaced; see replace-programs.ts.  So is the sandbox, if it isn't installed.

import { execFileSync, spawnSync } from "child_process";
import { randomBytes } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const CG2TOOLS = process.env.OO_TEST_CG2TOOLS || "/usr/local/bin";

// Protects the computer that runs the tests.  Tests must use much less.
const UNIT_LIMITS = ["MemoryMax=1536M", "MemorySwapMax=0", "TasksMax=1000"];

const REAL_SANDBOX = "/usr/bin/sandbox";

const FAIL_START = `#!/bin/sh
if [ -e "$OO_TEST_DIR/fail-start" ]; then
	setsid sleep 1000 > /dev/null 2>&1 &
	echo "test sandbox: failing" >&2
	exit 1
fi
`;

// Like "sandbox -M", stays as the parent of the command and starts it in the home directory.
const FAKE_SANDBOX = `
while :; do
	case "$1" in
		-M) shift ;;
		-H) home=$2; shift 2 ;;
		-T) export TMPDIR="$2"; shift 2 ;;
		--level) shift 2 ;;
		*) break ;;
	esac
done
cd "$home" && "$@"
`;

// The file system is not mounted, but like a mounted one, it can't be unmounted while a process uses it.
// A process in the real sandbox has its own mount of the directory instead.
const SUDO = `#!/bin/sh
[ "$1" = umount ] || exit 0
for cwd in /proc/[0-9]*/cwd; do
	case "$(readlink "$cwd")" in
		"$2"|"$2"/*) echo "umount: $2: target is busy: $cwd" >&2; exit 32 ;;
	esac
done
if grep -lsF " $2/" /proc/[0-9]*/mountinfo >&2; then echo "umount: $2: still mounted in a sandbox" >&2; exit 32; fi
find "$2" -mindepth 1 -delete
`;

// Empty if the tests can run here
export function whyNoCGroups(): string {
	const missing = ["cg2util", "cg2exec"].filter((name) => !fs.existsSync(path.join(CG2TOOLS, name)));
	if (missing.length) return `${missing.join(" and ")} not found in ${CG2TOOLS}; set OO_TEST_CG2TOOLS`;
	// back-selinux.js uses worker.uid as the group, too.
	if (process.getuid!() !== 0 && process.getgid!() !== process.getuid!()) return "the user ID and the group ID are different";
	const script = "grep -qw memory $d/cgroup.controllers && grep -qw pids $d/cgroup.controllers && grep -qw cpu $d/cgroup.controllers && test -w $d/cgroup.procs && test -e $d/cgroup.kill";
	const unit = new CGroupUnit("");
	const result = spawnSync("systemd-run", unit.args(["sh", "-c", `d=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup); ${script}`]), { timeout: 10000 });
	if (result.status === 0) return "";
	return "no delegated control groups v2 from systemd-run --user: " + (result.error ? result.error.message : result.stderr.toString("utf-8").trim() || "a controller is missing");
}

// True if the sandbox can run this program.  It hides the home directory, so it can't run the fake Octave from a repository there.
export function canSandbox(program: string): boolean {
	if (!fs.existsSync(REAL_SANDBOX)) return false;
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-sandbox-check-"));
	try {
		const [home, tmp] = ["home", "tmp"].map((name) => path.join(dir, name));
		[home, tmp].forEach((name) => fs.mkdirSync(name));
		const result = spawnSync(REAL_SANDBOX, ["-M", "-H", home, "-T", tmp, "--level", "s0", "/usr/bin/test", "-x", program], { timeout: 20000 });
		return result.status === 0;
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

export class CGroupUnit {
	private name = `oo-test-${process.pid}-${randomBytes(4).toString("hex")}.scope`;

	// "extraEnv" is for back-master.
	constructor(private dir: string, private extraEnv: NodeJS.ProcessEnv = {}) {}

	public args(command: string[]): string[] {
		const properties = ["Delegate=yes", ...UNIT_LIMITS].map((property) => "--property=" + property);
		return ["--user", "--scope", "--quiet", "--collect", "--unit=" + this.name, ...properties, "--", ...command];
	}

	// "octaveHost" is the program that runs in the sandbox.
	public env(octaveHost: string): NodeJS.ProcessEnv {
		const isReal = canSandbox(octaveHost);
		process.stdout.write(`Running ${octaveHost} in ${isReal ? "the real" : "a fake"} sandbox\n`);
		const write = (name: string, content: string) => {
			const filename = path.join(this.dir, name);
			fs.writeFileSync(filename, content, { mode: 0o755 });
			return filename;
		};
		const programs = {
			"/usr/local/bin/cg2util": path.join(CG2TOOLS, "cg2util"),
			"/usr/local/bin/cg2exec": path.join(CG2TOOLS, "cg2exec"),
			"/usr/bin/sandbox": write("sandbox", FAIL_START + (isReal ? `exec ${REAL_SANDBOX} "$@"\n` : FAKE_SANDBOX)),
			"sudo": write("sudo", SUDO)
		};
		const preloads = ["preload.js", "replace-programs.js"].map((name) => `--require "${path.join(__dirname, name)}"`);
		const { XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS } = process.env;
		return {
			NODE_OPTIONS: preloads.join(" "),
			OO_TEST_DIR: this.dir,
			OO_TEST_PROGRAMS: JSON.stringify(programs),
			...(XDG_RUNTIME_DIR && { XDG_RUNTIME_DIR }),
			...(DBUS_SESSION_BUS_ADDRESS && { DBUS_SESSION_BUS_ADDRESS }),
			...this.extraEnv
		};
	}

	// The directory in /sys/fs/cgroup
	public directory(): string {
		return "/sys/fs/cgroup" + execFileSync("systemctl", ["--user", "show", "--property=ControlGroup", "--value", this.name]).toString("utf-8").trim();
	}

	// While this is on, sandboxes exit at once and leave a process behind.
	public failStart(fail: boolean): void {
		const filename = path.join(this.dir, "fail-start");
		if (fail) fs.writeFileSync(filename, "");
		else fs.unlinkSync(filename);
	}

	// Kills everything that is left, including processes that are in other process groups.
	public stop(): void {
		spawnSync("systemctl", ["--user", "kill", "--signal=SIGKILL", this.name], { timeout: 10000 });
	}
}
