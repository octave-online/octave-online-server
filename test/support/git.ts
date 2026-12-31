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

// A private Git server: git-daemon and create-repo-service, as in the utils-gitd container.

import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { Proc } from "./processes";
import { getFreePort } from "./redis";
import { ROOT } from "./paths";

export class GitServer {
	public daemonPort = 0;
	public createRepoPort = 0;
	public procs: Proc[] = [];
	public readonly env: NodeJS.ProcessEnv;
	public readonly root: string;

	constructor(dir: string) {
		this.root = path.join(dir, "git");
		fs.mkdirSync(path.join(this.root, "repos"), { recursive: true });
		fs.mkdirSync(path.join(this.root, "buckets"));
		const config = path.join(dir, "gitconfig");
		// back-filesystem pushes "master".  It also needs protocol 0, which is what the old git in the
		// utils-gitd container speaks: with protocol 2, fetching an empty repository fails silently.
		fs.writeFileSync(config, "[init]\n\tdefaultBranch = master\n[protocol]\n\tversion = 0\n");
		this.env = {
			PATH: process.env.PATH,
			HOME: dir,
			GIT_CONFIG_GLOBAL: config,
			GIT_CONFIG_NOSYSTEM: "1"
		};
	}

	public async start(onUnexpectedExit: (proc: Proc) => void): Promise<void> {
		this.daemonPort = await getFreePort();
		// Run git-daemon directly, so that stopping it can't leave it running behind a "git" wrapper
		const execPath = execFileSync("git", ["--exec-path"]).toString("utf-8").trim();
		const daemonPath = path.join(execPath, "git-daemon");
		if (!fs.existsSync(daemonPath)) throw new Error("Please install git-daemon");
		const daemon = new Proc("git-daemon", daemonPath, [
			"--verbose", "--reuseaddr", "--export-all",
			"--enable=receive-pack", "--enable=upload-archive",
			"--listen=127.0.0.1", `--port=${this.daemonPort}`,
			`--base-path=${this.root}`, this.root
		], this.env, onUnexpectedExit);
		this.procs.push(daemon);
		await daemon.waitForOutput(/Ready to rumble/);

		this.createRepoPort = await getFreePort();
		const service = path.join(ROOT, "back-filesystem", "git", "create-repo-service.js");
		const createRepo = new Proc("create-repo-service", process.execPath, [service, this.root, String(this.createRepoPort)], this.env, onUnexpectedExit);
		this.procs.push(createRepo);
		await createRepo.waitForOutput(/Listening on port/);
	}

	// Reads a file as last pushed to a user's repository
	public show(user: string, filename: string): string {
		return this.showFrom("repos", user, filename);
	}

	public showBucket(bucketId: string, filename: string): string {
		return this.showFrom("buckets", bucketId, filename);
	}

	private showFrom(type: string, name: string, filename: string): string {
		const repo = path.join(this.root, type, `${name}.git`);
		return execFileSync("git", [`--git-dir=${repo}`, "show", `master:${filename}`], { env: this.env }).toString("utf-8");
	}

	public async stop(): Promise<void> {
		await Promise.all(this.procs.map((proc) => proc.stop()));
	}
}
