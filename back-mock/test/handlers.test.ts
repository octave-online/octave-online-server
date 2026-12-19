// Tests for the mock back server's pure handlers; no external services required

import { test } from "node:test";
import * as assert from "node:assert/strict";

import * as handlers from "../src/handlers";

const user: handlers.SessionContent = { user: { parametrized: "tester" } };

function names(msgs: handlers.Message[]) {
	return msgs.map((m) => m[0]);
}

test("start sends files-ready, file list, prompt", () => {
	const state = handlers.createSession(user);
	assert.deepEqual(names(handlers.start(state)), ["files-ready", "user", "prompt"]);
});

test("variable assignment and echo", () => {
	const state = handlers.createSession(user);
	const a = handlers.handle(state, "data", { data: "x = 5" });
	assert.deepEqual(a[0][1], { type: "stdout", data: "x = 5\n" });
	assert.deepEqual(names(a), ["data", "workspace", "prompt"]);
	const b = handlers.handle(state, "data", { data: "x" });
	assert.equal((b[0][1] as any).data, "x = 5\n");
});

test("exit destroys the session", () => {
	const state = handlers.createSession(user);
	assert.deepEqual(names(handlers.handle(state, "data", { data: "exit" })), ["data", "destroy-u"]);
});

test("plot sends plotd and plote with matching md5", () => {
	const state = handlers.createSession(user);
	const msgs = handlers.handle(state, "data", { data: "plot(1)" });
	assert.deepEqual(names(msgs), ["plotd", "plote", "prompt"]);
	assert.equal((msgs[0][1] as any).id, (msgs[1][1] as any).id);
});

test("file save, list, rename, delete persist per user", () => {
	const s1 = handlers.createSession(user);
	const saved = handlers.handle(s1, "save", { filename: "a.m", content: "1;" });
	assert.ok((saved[0][1] as any).success);
	const s2 = handlers.createSession(user);
	assert.deepEqual(Object.keys((handlers.handle(s2, "list")[0][1] as any).files), ["a.m"]);
	assert.equal(handlers.handle(s2, "rename", { filename: "a.m", newname: "b.m" })[0][0], "renamed");
	assert.equal(handlers.handle(s2, "delete", { filename: "b.m" })[0][0], "deleted");
	assert.equal(handlers.handle(s2, "delete", { filename: "b.m" })[0][0], "data");
});

test("pause delays the prompt", () => {
	const state = handlers.createSession(user);
	const msgs = handlers.handle(state, "data", { data: "pause(2)" });
	assert.equal(msgs[0][2], 2000);
});
