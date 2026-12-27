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

export interface Received {
	name: string;
	data: any;
}

export type OutputType = "stdout"|"stderr";

interface ClientSocket {
	emit(name: string, data: object): unknown;
	disconnect(): unknown;
}

// Records every event from the moment of connection, so that a wait can't miss an early one.
export class Client {
	public readonly events: Received[] = [];
	private consumed = new Set<Received>();
	private listeners = new Set<() => void>();
	private outputRead = { stdout: 0, stderr: 0 };
	private failure: Error|null = null;

	constructor(private socket: ClientSocket) {}

	public record(name: string, data: any): void {
		this.events.push({ name, data });
		this.listeners.forEach((listener) => listener());
	}

	public fail(err: Error): void {
		this.failure = err;
		this.listeners.forEach((listener) => listener());
	}

	// The default is an empty object: the back server would wait for an attachment if the payload were empty.
	public send(name: string, data: object = {}): void {
		this.socket.emit(name, data);
	}

	public command(command: string): void {
		this.send("data", { data: command });
	}

	// Calls "find" after each event, until it returns something
	private wait<T>(find: () => T|undefined, describe: () => string, timeout: number): Promise<T> {
		return new Promise((resolve, reject) => {
			let timer: NodeJS.Timeout|undefined = undefined;
			const check = () => {
				const found = find();
				if (found === undefined && !this.failure) return;
				if (timer) clearTimeout(timer);
				this.listeners.delete(check);
				if (found !== undefined) resolve(found);
				else reject(this.failure);
			};
			timer = setTimeout(() => {
				this.listeners.delete(check);
				reject(new Error("Timed out waiting for " + describe()));
			}, timeout);
			this.listeners.add(check);
			check();
		});
	}

	// Resolves with the data of the first matching event that no earlier wait has returned.
	public async waitFor(name: string, match: (data: any) => boolean = () => true, timeout = 10000): Promise<any> {
		const event = await this.wait(
			() => {
				const found = this.events.find((e) => e.name === name && !this.consumed.has(e) && match(e.data));
				if (found) this.consumed.add(found);
				return found;
			},
			() => `"${name}".  Received: ${this.events.map((e) => e.name).join(", ")}`,
			timeout
		);
		return event.data;
	}

	// Makes later waits ignore the events of this name that have already arrived.
	public skip(name: string): void {
		this.events.filter((e) => e.name === name).forEach((e) => this.consumed.add(e));
	}

	// Everything Octave has printed.  It can arrive in any number of pieces.
	public output(type: OutputType): string {
		return this.events
			.filter((e) => e.name === "data" && e.data.type === type)
			.map((e) => e.data.data)
			.join("");
	}

	// Resolves once this text has been printed after the text that the previous call waited for.
	public async waitForOutput(type: OutputType, text: string, timeout = 10000): Promise<void> {
		await this.wait(
			() => {
				const index = this.output(type).indexOf(text, this.outputRead[type]);
				if (index === -1) return undefined;
				this.outputRead[type] = index + text.length;
				return true;
			},
			() => `${JSON.stringify(text)} on ${type}.  Received: ${JSON.stringify(this.output(type).slice(-1000))}`,
			timeout
		);
	}

	public waitForPrompt(lineNumber: number): Promise<any> {
		return this.waitFor("prompt", (d) => d.line_number === lineNumber);
	}

	public close(): void {
		this.socket.disconnect();
	}
}
