"use strict";

// Mock back server: speaks the same Redis protocol as back-master, but fakes Octave and the file system.

const shared = require("@oo/shared");
const handlers = require("./handlers");

const log = shared.logger("back-mock");
const config = shared.config;
const RedisMessenger = shared.RedisMessenger;

const CLAIM_INTERVAL = 200;

const sessions = new Map();

const input = new RedisMessenger().subscribeToInput();
const destroyD = new RedisMessenger().subscribeToDestroyD();
const expired = new RedisMessenger().subscribeToExpired();
const scripts = new RedisMessenger().enableSessCodeScriptsSync();
const out = new RedisMessenger();

function send(sessCode, messages) {
	messages.forEach(([name, content, delay]) => {
		setTimeout(() => {
			if (!sessions.has(sessCode)) return;
			if (name === "destroy-u") return destroy(sessCode, content, true);
			out.output(sessCode, name, content);
		}, delay || 0);
	});
}

function destroy(sessCode, reason, notify) {
	const session = sessions.get(sessCode);
	if (!session) return;
	log.info("Destroying session:", sessCode, reason);
	clearInterval(session.touchInterval);
	sessions.delete(sessCode);
	if (notify) out.destroyU(sessCode, reason);
}

function attach(sessCode, content) {
	log.info("Attaching session:", sessCode);
	const session = { state: handlers.createSession(content) };
	session.touchInterval = setInterval(() => out.touchOutput(sessCode), config.redis.expire.interval);
	sessions.set(sessCode, session);
	out.setLive(sessCode);
	send(sessCode, handlers.start(session.state));
}

input.on("message", (sessCode, name, getData) => {
	const session = sessions.get(sessCode);
	if (!session) return;
	getData((err, content) => {
		if (err) return log.error(err);
		if (!sessions.has(sessCode)) return;
		send(sessCode, handlers.handle(session.state, name, content));
	});
});

destroyD.on("destroy-d", (sessCode, reason) => destroy(sessCode, reason, false));
expired.on("expired", (sessCode) => destroy(sessCode, "Octave Session Expired (downstream)", true));

const claimTimer = setInterval(() => {
	scripts.getSessCode((err, sessCode, content) => {
		if (err) return log.error("Error getting sessCode:", err);
		if (sessCode) attach(sessCode, content);
	});
}, CLAIM_INTERVAL);

function exit() {
	clearInterval(claimTimer);
	Array.from(sessions.keys()).forEach((sessCode) => destroy(sessCode, "Server Maintenance", true));
	setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", exit);
process.on("SIGTERM", exit);

log.info("Mock back server started");
