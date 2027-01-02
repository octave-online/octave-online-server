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

"use strict";

const child_process = require("child_process");
const fs = require("fs");
const path = require("path");
const logger = require("@oo/shared").logger;
const config = require("@oo/shared").config;
const config2 = require("@oo/shared").config2;

// A control group (cgroups v2) for the Octave process of one session and all of its descendants.  It is a child of the tier's control group, whose limits also apply.

const CG2UTIL = "/usr/local/bin/cg2util";
const CGROUP_ROOT = "/sys/fs/cgroup";
const CREATE_TIMEOUT = 10000;
const REMOVE_ATTEMPTS = 50;
const REMOVE_INTERVAL = 100;

// The name contains the PID of the server that owns the group.
const NAME_REGEX = /^session-(\d+)-\w+$/;

// Like cg2util and cg2exec, resolves the name relative to our own control group.
function getDirectory(name) {
	const match = /^0::(.*)$/m.exec(fs.readFileSync("/proc/self/cgroup", "utf-8"));
	if (!match) throw new Error("This process is not in a control group v2");
	return path.join(CGROUP_ROOT, match[1], name);
}

// Kills everything in the group and removes it.  The group can't be removed until the killed processes are gone.  Calls back with an error if it still exists after all attempts.
function killAndRemove(directory, next, attempt = 1) {
	fs.writeFile(path.join(directory, "cgroup.kill"), "1", (killErr) => {
		fs.rmdir(directory, (err) => {
			if (!err || err.code === "ENOENT") return next(null);
			if (attempt >= REMOVE_ATTEMPTS) return next(killErr || err);
			setTimeout(killAndRemove, REMOVE_INTERVAL, directory, next, attempt + 1);
		});
	});
}

function isRunning(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch(err) {
		return err.code !== "ESRCH";
	}
}

class SessionCGroup {
	constructor(sessCode, tier) {
		this._log = logger(`session-cgroup:${sessCode}`);
		this._mlog = logger(`session-cgroup:${sessCode}:minor`);

		const tierConfig = config2.tier(tier);
		// Relative to our own control group
		this.name = `../${tierConfig["selinux.cgroup.name"]}/session-${process.pid}-${sessCode}`;
		this._restrictions = [];
		// Memory comes first: cg2util can't enable it after "pids" if the tier's group contains processes.
		if (tierConfig["selinux.cgroup.memoryMax"] !== -1) {
			this._restrictions.push("memory.max=" + tierConfig["selinux.cgroup.memoryMax"], "memory.swap.max=0");
		}
		if (tierConfig["selinux.cgroup.pidsMax"] !== -1) {
			this._restrictions.push("pids.max=" + tierConfig["selinux.cgroup.pidsMax"]);
		}
	}

	create(next) {
		// The name becomes a path.
		if (!NAME_REGEX.test(path.basename(this.name))) return next(new Error("Invalid control group name: " + this.name));

		const args = this._restrictions.length ? ["restrict", "--auto", this.name].concat(this._restrictions) : ["create", this.name];
		child_process.execFile(CG2UTIL, args, { timeout: CREATE_TIMEOUT }, (err, stdout, stderr) => {
			if (err) {
				this._log.error("Could not create control group:", this.name, stderr.trim() || err.message);
				return next(new Error("Could not create control group"));
			}
			this._mlog.debug("Created control group:", this.name, this._restrictions);
			next(null);
		});
	}

	// Never fails: an error is only logged.  If it is called again, it also waits until the group is gone.
	destroy(next) {
		let directory;
		try {
			directory = getDirectory(this.name);
		} catch(err) {
			this._log.error("Could not remove control group:", this.name, err);
			return next(null);
		}
		killAndRemove(directory, (err) => {
			if (err) this._log.error("Could not remove control group:", this.name, err);
			else this._mlog.debug("Removed control group:", this.name);
			next(null);
		});
	}

	// Removes the groups of servers that are no longer running, with any processes that they left behind.  Call this before creating sessions, because an old server can have had our PID.
	static removeStale() {
		if (config.session.implementation !== "selinux" || config.selinux.cgroup.version !== 2) return;
		const log = logger("session-cgroup");
		const tierGroups = new Set(["_default"].concat(Object.keys(config.tiers)).map((tier) => config2.tier(tier)["selinux.cgroup.name"]));
		tierGroups.forEach((tierGroup) => {
			let directory, names;
			try {
				directory = getDirectory("../" + tierGroup);
				names = fs.readdirSync(directory);
			} catch(err) {
				// The group is created with its first session if it isn't in the config.
				if (err.code !== "ENOENT") log.error("Could not look for stale control groups:", tierGroup, err);
				return;
			}
			names.forEach((name) => {
				const match = NAME_REGEX.exec(name);
				if (!match) return;
				const pid = Number(match[1]);
				if (pid !== process.pid && isRunning(pid)) return;
				killAndRemove(path.join(directory, name), (err) => {
					if (err) log.error("Could not remove stale control group:", tierGroup, name, err);
					else log.info("Removed stale control group:", tierGroup, name);
				});
			});
		});
	}
}

module.exports = SessionCGroup;
