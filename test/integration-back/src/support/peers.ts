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

// Plays the other back servers in maintenance requests.  They all share one Redis channel.

import { randomUUID } from "crypto";
import { once } from "events";

import { Client } from "../../../support/recorder";
import { loadShared } from "./redis-client";

const TOKEN = "test-peer";

export interface Message {
	id: string;
	isRequest: boolean;
	// worker.token of the sender
	token: string;
	hostname: string;
	priority?: number;
	response?: boolean;
}

export class Peers {
	// The messages from real servers, as "request" and "reply" events
	public readonly received = new Client({
		emit: (_name: string, message: object) => this.publisher.publish(this.channel, JSON.stringify(message)),
		disconnect: () => [this.publisher, this.subscriber].forEach((client) => client.end(true))
	});
	// The others' replies to each request from now on, one for each server
	public replies: boolean[] = [];
	private shared = loadShared();
	private channel: string = this.shared.redisUtil.chan.rebootRequest;
	private publisher = this.shared.redisUtil.createClient();
	private subscriber = this.shared.redisUtil.createClient();

	// OO_CONFIG_PATH must be set first, because @oo/shared reads it when loaded.
	public static async join(): Promise<Peers> {
		const peers = new Peers();
		peers.subscriber.on("message", (_channel: string, json: string) => peers.onMessage(json));
		peers.subscriber.subscribe(peers.channel);
		await once(peers.subscriber, "subscribe");
		return peers;
	}

	private onMessage(json: string): void {
		// Tests publish malformed messages too.
		if (!json.includes("token")) return;
		const message: Message = JSON.parse(json);
		if (message.token === TOKEN) return;
		if (message.isRequest) this.reply(message.id, this.replies);
		this.received.record(message.isRequest ? "request" : "reply", message);
	}

	public reply(id: string, responses: boolean[]): void {
		responses.forEach((response) => {
			this.received.send("reply", { id, isRequest: false, token: TOKEN, hostname: TOKEN, response });
		});
	}

	// Asks as another server would.  Returns the ID of the request.
	public request(priority: number): string {
		const id = randomUUID();
		this.received.send("request", { id, isRequest: true, token: TOKEN, hostname: TOKEN, priority });
		return id;
	}

	// Asks, and resolves with the first answer.
	public async ask(priority: number): Promise<boolean> {
		const id = this.request(priority);
		return (await this.received.waitFor("reply", (reply) => reply.id === id)).response;
	}

	// Resolves with the next request that a server makes.
	public nextRequest(): Promise<Message> {
		this.received.skip("request");
		return this.received.waitFor("request");
	}

	public requests(): Message[] {
		return this.received.events.filter((e) => e.name === "request").map((e) => e.data);
	}

	public answers(token: string): Message[] {
		return this.received.events.filter((e) => e.name === "reply" && e.data.token === token).map((e) => e.data);
	}

	public leave(): void {
		this.received.close();
	}
}
