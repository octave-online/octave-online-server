/*
 * Copyright © 2018, Octave Online LLC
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

const EventEmitter = require("events");
const redis = require("redis");
const log = require("./logger")("redis-util");
const mlog = require("./logger")("redis-util:minor");
const config = require("./config");
// const log = require("./logger")("redis-util");

// The options are the ones of node-redis 3, which existing config files use.
function clientOptions() {
	const { auth_pass, password, auth_user, user, db, tls, ...unsupported } = config.redis.options || {};
	if (Object.keys(unsupported).length) {
		throw new Error("Unsupported options in redis.options: " + Object.keys(unsupported).join(", "));
	}
	const socket = { host: config.redis.hostname, port: Number(config.redis.port) };
	return {
		socket: tls ? { ...tls, ...socket, tls: true } : socket,
		username: auth_user || user,
		password: auth_pass || password,
		database: db,
		// RESP3, the default, needs Redis 6 or newer.
		RESP: 2,
		// By default, a command fails after 5 seconds, including while it waits for the connection.
		commandOptions: { timeout: undefined },
	};
}

// A command of the mock never completes.
const pending = () => new Promise(() => {});

/* eslint-disable no-unused-vars -- `...args` are currently unused in most of the functions. */
class MockRedisClient extends EventEmitter {
	pSubscribe(name, ...args) {
		mlog.trace("Ignoring pSubscribe:", name);
		return pending();
	}
	subscribe(name, ...args) {
		mlog.trace("Ignoring subscribe:", name);
		return pending();
	}
	scriptLoad(name, ...args) {
		mlog.trace("Ignoring scriptLoad:", name);
		return pending();
	}
	evalSha(name, ...args) {
		mlog.trace("Ignoring evalSha:", name);
		return pending();
	}
	eval(name, ...args) {
		mlog.trace("Ignoring eval:", name);
		return pending();
	}
	get(name, ...args) {
		mlog.trace("Ignoring get:", name);
		return pending();
	}
	del(name, ...args) {
		mlog.trace("Ignoring del:", name);
		return pending();
	}
	publish(name, ...args) {
		mlog.trace("Ignoring publish:", name);
		return pending();
	}
	zAdd(name, ...args) {
		mlog.trace("Ignoring zAdd:", name);
		return pending();
	}
	zRem(name, ...args) {
		mlog.trace("Ignoring zRem:", name);
		return pending();
	}
	hGet(name, ...args) {
		mlog.trace("Ignoring hGet:", name);
		return pending();
	}
	hSet(name, ...args) {
		mlog.trace("Ignoring hSet:", name);
		return pending();
	}
	set(name, ...args) {
		mlog.trace("Ignoring set:", name);
		return pending();
	}
	expire(name, ...args) {
		mlog.trace("Ignoring expire:", name);
		return pending();
	}
	rename(name, ...args) {
		mlog.trace("Ignoring rename:", name);
		return pending();
	}
	lPush(name, ...args) {
		mlog.trace("Ignoring lPush:", name);
		return pending();
	}
	brPopLPush(name, ...args) {
		mlog.trace("Ignoring brPopLPush:", name);
		return pending();
	}
	multi() {
		mlog.trace("Ignoring multi");
		return new MockRedisClient();
	}
	exec() {
		mlog.trace("Ignoring exec");
		return pending();
	}
	close() {
		mlog.trace("Ignoring close");
		return pending();
	}
}
/* eslint-enable no-unused-vars */

let createClient;
if (config.redis.hostname) {
	createClient = () => {
		mlog.debug("Connecting to Redis");
		const client = redis.createClient(clientOptions());
		// Commands are queued until the connection is ready.  Connection errors are also "error" events.
		client.connect().catch((err) => log.trace("Could not connect to Redis:", err));
		return client;
	};
} else {
	log.warn("Redis is disabled; using mock");
	createClient = () => {
		mlog.debug("Creating mock Redis client");
		return new MockRedisClient();
	};
}

module.exports = {
	createClient,

	chan: {
		needsOctave: "oo:needs-octave",
		destroyD: "oo:destroy-d",
		destroyU: "oo:destroy-u",
		rebootRequest: "oo:reboot-request",
		session: (sessCode) => {
			return "oo:session:" + sessCode;
		},
		input: (sessCode) => {
			return "oo:input:" + sessCode;
		},
		output: (sessCode) => {
			return "oo:output:" + sessCode;
		},
		attachment: (id) => {
			return "attachment:" + id;
		},
		needsOctaveFlavor: (flavor) => {
			return "oo:needs-flavor:" + flavor;
		},
		flavorStatus: (flavor) => {
			return "oo:flavor-status-" + flavor;
		},
		otOps: (docId) => {
			return "ot:" + docId + ":ops";
		},
		otDoc: (docId) => {
			return "ot:" + docId + ":doc";
		},
		otSub: (docId) => {
			return "ot:" + docId + ":sub";
		},
		otCnt: (docId) => {
			return "ot:" + docId + ":cnt";
		},
		wsSess: (wsId) => {
			return "oo:workspace:" + wsId + ":sess";
		},
		wsSub: (wsId) => {
			return "oo:workspace:" + wsId + ":sub";
		},
	},

	getSessCodeFromChannel: (channel) => {
		const match = /^oo:(\w+):(\w+)$/.exec(channel);
		if (!match) throw new Error("Can't extract sessCode from channel name");
		return match[2];
	},

	isValidSessCode: (sessCode) => {
		return /^\w{24}$/.test(sessCode);
	}
};
