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

import { ChildProcess, spawn } from "child_process";

const MAX_OUTPUT = 1024 * 1024;
const LOG_LINES = 200;
const STOP_TIMEOUT = 3000;

const running = new Set<Proc>();

export class Proc {
	public output = "";
	public exitStatus: string|null = null;
	// Set once the test stops or kills the process
	public expectExit = false;
	public readonly exited: Promise<void>;
	private child: ChildProcess;
	private outputListeners = new Set<() => void>();

	constructor(public readonly name: string, command: string, args: string[], env: NodeJS.ProcessEnv, onUnexpectedExit: (proc: Proc) => void) {
		// Detached makes it the leader of a process group, so that its children can be killed with it.
		this.child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
		running.add(this);

		const collect = (chunk: Buffer) => {
			this.output = (this.output + chunk.toString("utf-8")).slice(-MAX_OUTPUT);
			this.outputListeners.forEach((listener) => listener());
		};
		this.child.stdout!.on("data", collect);
		this.child.stderr!.on("data", collect);

		this.exited = new Promise((resolve) => {
			const done = (status: string) => {
				if (this.exitStatus !== null) return;
				this.exitStatus = status;
				running.delete(this);
				this.outputListeners.forEach((listener) => listener());
				if (!this.expectExit) onUnexpectedExit(this);
				resolve();
			};
			this.child.on("close", (code, signal) => done(signal || `code ${code}`));
			this.child.on("error", (err) => done(err.message));
		});
	}

	public waitForOutput(pattern: RegExp, timeout = 20000): Promise<void> {
		return new Promise((resolve, reject) => {
			let timer: NodeJS.Timeout|undefined = undefined;
			const check = () => {
				const found = pattern.test(this.output);
				if (!found && this.exitStatus === null) return;
				if (timer) clearTimeout(timer);
				this.outputListeners.delete(check);
				if (found) resolve();
				else reject(new Error(`${this.name} exited (${this.exitStatus}) before printing ${pattern}`));
			};
			timer = setTimeout(() => {
				this.outputListeners.delete(check);
				reject(new Error(`Timed out waiting for ${this.name} to print ${pattern}`));
			}, timeout);
			this.outputListeners.add(check);
			check();
		});
	}

	// For signals that do not end the process
	public signal(signal: NodeJS.Signals): void {
		this.child.kill(signal);
	}

	// SIGKILL also kills its children, which would otherwise be left running.
	public kill(signal: NodeJS.Signals): Promise<void> {
		this.expectExit = true;
		if (this.exitStatus === null && this.child.pid) {
			process.kill(signal === "SIGKILL" ? -this.child.pid : this.child.pid, signal);
		}
		return this.exited;
	}

	public async stop(): Promise<void> {
		const timer = setTimeout(() => this.kill("SIGKILL"), STOP_TIMEOUT);
		await this.kill("SIGTERM");
		clearTimeout(timer);
	}

	public dumpLog(): void {
		const lines = this.output.split("\n").slice(-LOG_LINES).join("\n");
		const status = this.exitStatus === null ? "running" : `exited: ${this.exitStatus}`;
		process.stderr.write(`\n===== ${this.name} (${status}) =====\n${lines}\n`);
	}
}

// Last resort, in case a test file ends without stopping its stack
process.on("exit", () => running.forEach((proc) => proc.kill("SIGKILL")));
process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));
process.once("SIGHUP", () => process.exit(129));
