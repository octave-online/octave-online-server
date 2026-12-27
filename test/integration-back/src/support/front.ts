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

// Plays the front server's role over Redis, as front/src/back_server_handler.ts does.

import { randomBytes } from "crypto";
import { EventEmitter, once } from "events";
import * as path from "path";

import { Client } from "../../../support/recorder";
import { ROOT } from "../../../support/paths";

export interface User {
	parametrized: string;
	[key: string]: unknown;
}

export interface Bucket {
	bucket_id: string;
	butype: "readonly"|"editable"|"collab";
}

export interface Session {
	client: Client;
	sessCode: string;
}

type GetData = (next: (err: Error|null, data: any) => void) => void;

// The declarations in shared/index.d.ts do not say what these methods take.
interface Messenger extends EventEmitter {
	_client: EventEmitter;
	subscribeToOutput(): this;
	subscribeToDestroyU(): this;
	putSessCode(sessCode: string, millisecondBoost: number, content: object): void;
	input(sessCode: string, name: string, data: object): void;
	destroyD(sessCode: string, reason: string): void;
	touchInput(sessCode: string, short: boolean): void;
	close(): void;
}

interface OpenSession {
	client: Client;
	queue: { enqueueMessage(name: string, getData: GetData): void };
	touchTimer: NodeJS.Timeout;
}

// The user fields that the back server reads.  As for guests in the test config, legalTime is longer than any wait.
export function testUser(name: string, changes: object = {}): User {
	return {
		parametrized: name,
		consoleText: name,
		tier: "_default",
		legalTime: 60000,
		payloadLimit: 10000,
		countdownExtraTime: 15000,
		countdownRequestTime: 3000,
		...changes
	};
}

export class Front {
	private sessions = new Map<string, OpenSession>();
	private messengers: Messenger[] = [];
	private output!: Messenger;
	private destroyU!: Messenger;
	private sender!: Messenger;
	private shared: any;

	// OO_CONFIG_PATH must be set first, because @oo/shared reads it when loaded.
	public static async connect(): Promise<Front> {
		const front = new Front();
		try {
			await front.init();
		} catch(err) {
			// Otherwise the clients keep reconnecting, and the test process never exits.
			front.stop();
			throw err;
		}
		return front;
	}

	private async init(): Promise<void> {
		this.shared = require(path.join(ROOT, "shared"));
		const messenger = (): Messenger => {
			const m = new this.shared.RedisMessenger();
			this.messengers.push(m);
			return m;
		};
		this.sender = messenger();
		this.output = messenger().subscribeToOutput();
		this.destroyU = messenger().subscribeToDestroyU();
		await Promise.all([once(this.output._client, "psubscribe"), once(this.destroyU._client, "subscribe")]);

		this.output.on("message", (sessCode: string, name: string, getData: GetData) => {
			const session = this.sessions.get(sessCode);
			if (session) session.queue.enqueueMessage(name, getData);
		});
		this.destroyU.on("destroy-u", (sessCode: string, reason: string) => {
			const session = this.sessions.get(sessCode);
			if (session) session.client.record("destroy-u", reason);
		});
	}

	// Queues a new session for the back server.  Pass null for a guest.
	public open(user: User|null = null, bucket: Bucket|null = null): Session {
		const sessCode = randomBytes(12).toString("hex");
		const client = new Client({
			emit: (name: string, data: object) => this.sender.input(sessCode, name, data),
			disconnect: () => this.close(sessCode)
		});
		const queue = new this.shared.RedisQueue(sessCode);
		queue.on("message", (name: string, data: unknown) => client.record(name, data));
		const touchTimer = setInterval(() => this.sender.touchInput(sessCode, false), this.shared.config.redis.expire.interval);
		this.sessions.set(sessCode, { client, queue, touchTimer });
		this.sender.putSessCode(sessCode, 0, { user, bucket });
		return { client, sessCode };
	}

	// What the front server does when the browser disconnects
	private close(sessCode: string): void {
		const session = this.sessions.get(sessCode);
		if (!session) return;
		clearInterval(session.touchTimer);
		this.sessions.delete(sessCode);
		this.sender.destroyD(sessCode, "Client Disconnect");
	}

	public fail(err: Error): void {
		this.sessions.forEach((session) => session.client.fail(err));
	}

	public closeSessions(): void {
		Array.from(this.sessions.keys()).forEach((sessCode) => this.close(sessCode));
	}

	public stop(): void {
		this.closeSessions();
		this.messengers.forEach((m) => m.close());
	}
}
