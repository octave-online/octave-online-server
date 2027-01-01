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

// back-master, with the fake Octave or, if OO_TEST_OCTAVE_HOST is set, a real octave-host.

import * as fs from "fs";
import * as path from "path";
import { setTimeout as sleep } from "timers/promises";

import { CGroupUnit } from "./cgroup-unit";
import { GitServer } from "./git";
import { ROOT } from "./paths";
import { Proc } from "./processes";
import { getFreePort } from "./redis";

export const REAL_OCTAVE_HOST = process.env.OO_TEST_OCTAVE_HOST;

export class BackServer {
	private constructor(private dir: string, private git: GitServer, private healthPort: number) {}

	public static async create(dir: string, git: GitServer): Promise<BackServer> {
		fs.mkdirSync(path.join(dir, "tmp"));
		return new BackServer(dir, git, await getFreePort());
	}

	// The settings that back-master needs, other than Redis
	public config() {
		return {
			worker: {
				logDir: path.join(this.dir, "logs"),
				sessionLogs: { depth: 1 },
				clockInterval: { min: 50, max: 100 }
			},
			session: {
				implementation: "unsafe",
				octaveHostPath: REAL_OCTAVE_HOST || this.writeFakeHost()
			},
			sessionManager: { poolSize: 1, poolInterval: 100 },
			git: { hostname: "127.0.0.1", gitDaemonPort: this.git.daemonPort, createRepoPort: this.git.createRepoPort },
			gcp: { health_check_port: this.healthPort },
			// A personality file would select flavor mode
			rackspace: { personality_filename: path.join(this.dir, "no-personality.json") }
		};
	}

	private writeFakeHost(): string {
		const octaveHost = path.join(this.dir, "octave-host");
		const fakeHost = path.join(__dirname, "fake-octave-host.js");
		fs.writeFileSync(octaveHost, `#!/bin/sh\nexec "${process.execPath}" "${fakeHost}" "$@"\n`, { mode: 0o755 });
		return octaveHost;
	}

	// Call waitUntilHealthy next.  Can be called again after the process has exited.
	public start(configPath: string, onUnexpectedExit: (proc: Proc) => void): Proc {
		// Not process.env: back-master writes its whole environment to its log.
		const env = {
			...this.git.env,
			TMPDIR: path.join(this.dir, "tmp"),
			LANG: "C.UTF-8",
			OO_CONFIG_PATH: configPath,
			DEBUG: "oo:*",
			DEBUG_COLORS: "no"
		};
		const preload = path.join(__dirname, "preload.js");
		return new Proc("back-master", process.execPath, ["--require", preload, path.join(ROOT, "back-master", "app.js")], env, onUnexpectedExit);
	}

	// Runs it as in production, with entrypoint/back-selinux.js and control groups.  The sandbox is real if possible.
	public startInUnit(unit: CGroupUnit, configPath: string, onUnexpectedExit: (proc: Proc) => void): Proc {
		// back-selinux.js expects its parent directory.
		fs.mkdirSync(path.join(this.dir, "logs"));
		const env = {
			...this.git.env,
			...unit.env(REAL_OCTAVE_HOST || path.join(this.dir, "octave-host")),
			TMPDIR: path.join(this.dir, "tmp"),
			LANG: "C.UTF-8",
			OO_CONFIG_PATH: configPath,
			DEBUG_COLORS: "no"
		};
		return new Proc("back-master", "systemd-run", unit.args([process.execPath, path.join(ROOT, "entrypoint", "back-selinux.js")]), env, onUnexpectedExit);
	}

	// Healthy means that a first Octave session has started.
	public async waitUntilHealthy(proc: Proc): Promise<void> {
		const deadline = Date.now() + 20000;
		while (proc.exitStatus === null && Date.now() < deadline) {
			try {
				const res = await fetch(`http://127.0.0.1:${this.healthPort}/`, { signal: AbortSignal.timeout(2000) });
				if (res.ok) return;
			} catch(err) {
				// Not listening yet
			}
			await sleep(50);
		}
		throw new Error("back-master did not become healthy");
	}
}
