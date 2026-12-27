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

import { io } from "socket.io-client";
import ioV2 = require("socket.io-client-v2");

export interface Received {
	name: string;
	data: any;
}

interface ClientSocket {
	emit(name: string, data: object): unknown;
	disconnect(): unknown;
}

// Records every event from the moment of connection, so that a wait can't miss an early one.
export class Client {
	public readonly events: Received[] = [];
	private consumed = new Set<Received>();
	private listeners = new Set<() => void>();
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

	// The default is an empty object: back-mock would wait for an attachment if the payload were empty.
	public send(name: string, data: object = {}): void {
		this.socket.emit(name, data);
	}

	public command(command: string): void {
		this.send("data", { data: command });
	}

	// Resolves with the data of the first matching event that no earlier wait has returned.
	public waitFor(name: string, match: (data: any) => boolean = () => true, timeout = 10000): Promise<any> {
		return new Promise((resolve, reject) => {
			let timer: NodeJS.Timeout|undefined = undefined;
			const check = () => {
				const event = this.events.find((e) => e.name === name && !this.consumed.has(e) && match(e.data));
				if (!event && !this.failure) return;
				if (timer) clearTimeout(timer);
				this.listeners.delete(check);
				if (event) {
					this.consumed.add(event);
					resolve(event.data);
				} else {
					reject(this.failure);
				}
			};
			timer = setTimeout(() => {
				this.listeners.delete(check);
				const seen = this.events.map((e) => e.name).join(", ");
				reject(new Error(`Timed out waiting for "${name}".  Received: ${seen}`));
			}, timeout);
			this.listeners.add(check);
			check();
		});
	}

	public waitForOutput(type: "stdout"|"stderr"): Promise<string> {
		return this.waitFor("data", (d) => d.type === type).then((d) => d.data);
	}

	public waitForPrompt(lineNumber: number): Promise<any> {
		return this.waitFor("prompt", (d) => d.line_number === lineNumber);
	}

	public close(): void {
		this.socket.disconnect();
	}
}

export function connect(url: string): Client {
	const socket = io(url, { forceNew: true, reconnection: false });
	const client = new Client(socket);
	socket.onAny((name, data) => client.record(name, data));
	return client;
}

// The web client uses socket.io-client v2, which has no onAny.
export function connectV2(url: string): Client {
	const socket = ioV2(url, { forceNew: true, reconnection: false });
	const client = new Client(socket);
	const onevent = socket.onevent;
	socket.onevent = function(packet) {
		client.record(packet.data[0], packet.data[1]);
		onevent.call(this, packet);
	};
	return client;
}
