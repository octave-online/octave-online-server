"use strict";

// Mock back server: speaks the same Redis protocol as back-master, but fakes Octave and the file system.

import * as handlers from "./handlers";
import { config, logger, newRedisMessenger, GetData } from "./shared_wrap";

const log = logger("back-mock");

const CLAIM_INTERVAL = 200;

interface Session {
	state: handlers.SessionState;
	touchInterval: NodeJS.Timeout;
}

const sessions = new Map<string, Session>();

const input = newRedisMessenger().subscribeToInput();
const destroyD = newRedisMessenger().subscribeToDestroyD();
const expired = newRedisMessenger().subscribeToExpired();
const scripts = newRedisMessenger().enableSessCodeScriptsSync();
const out = newRedisMessenger();

function send(sessCode: string, messages: handlers.Message[]) {
	messages.forEach(([name, content, delay]) => {
		setTimeout(() => {
			if (!sessions.has(sessCode)) return;
			if (name === "destroy-u") return destroy(sessCode, content as string, true);
			out.output(sessCode, name, content);
		}, delay || 0);
	});
}

function destroy(sessCode: string, reason: string, notify: boolean) {
	const session = sessions.get(sessCode);
	if (!session) return;
	log.info("Destroying session:", sessCode, reason);
	clearInterval(session.touchInterval);
	sessions.delete(sessCode);
	if (notify) out.destroyU(sessCode, reason);
}

function attach(sessCode: string, content: handlers.SessionContent) {
	log.info("Attaching session:", sessCode);
	const session: Session = {
		state: handlers.createSession(content),
		touchInterval: setInterval(() => out.touchOutput(sessCode), config.redis.expire.interval)
	};
	sessions.set(sessCode, session);
	out.setLive(sessCode);
	send(sessCode, handlers.start(session.state));
}

input.on("message", (sessCode: string, name: string, getData: GetData) => {
	const session = sessions.get(sessCode);
	if (!session) return;
	getData((err: Error | null, content: any) => {
		if (err) return log.error(err);
		if (!sessions.has(sessCode)) return;
		send(sessCode, handlers.handle(session.state, name, content));
	});
});

destroyD.on("destroy-d", (sessCode: string, reason: string) => destroy(sessCode, reason, false));
expired.on("expired", (sessCode: string) => destroy(sessCode, "Octave Session Expired (downstream)", true));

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
