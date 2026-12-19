// Tests for the mock back server's pure handlers; no external services required

"use strict";

const test = require("ava");

const handlers = require("../back-mock/handlers");

const user = { user: { parametrized: "tester" } };

function names(msgs) {
	return msgs.map((m) => m[0]);
}

test("start sends files-ready, file list, prompt", (t) => {
	const state = handlers.createSession(user);
	t.deepEqual(names(handlers.start(state)), ["files-ready", "user", "prompt"]);
});

test("variable assignment and echo", (t) => {
	const state = handlers.createSession(user);
	const a = handlers.handle(state, "data", { data: "x = 5" });
	t.deepEqual(a[0][1], { type: "stdout", data: "x = 5\n" });
	t.deepEqual(names(a), ["data", "workspace", "prompt"]);
	const b = handlers.handle(state, "data", { data: "x" });
	t.is(b[0][1].data, "x = 5\n");
});

test("exit destroys the session", (t) => {
	const state = handlers.createSession(user);
	t.deepEqual(names(handlers.handle(state, "data", { data: "exit" })), ["data", "destroy-u"]);
});

test("plot sends plotd and plote with matching md5", (t) => {
	const state = handlers.createSession(user);
	const msgs = handlers.handle(state, "data", { data: "plot(1)" });
	t.deepEqual(names(msgs), ["plotd", "plote", "prompt"]);
	t.is(msgs[0][1].id, msgs[1][1].id);
});

test("file save, list, rename, delete persist per user", (t) => {
	const s1 = handlers.createSession(user);
	const saved = handlers.handle(s1, "save", { filename: "a.m", content: "1;" });
	t.true(saved[0][1].success);
	const s2 = handlers.createSession(user);
	t.deepEqual(Object.keys(handlers.handle(s2, "list")[0][1].files), ["a.m"]);
	t.is(handlers.handle(s2, "rename", { filename: "a.m", newname: "b.m" })[0][0], "renamed");
	t.is(handlers.handle(s2, "delete", { filename: "b.m" })[0][0], "deleted");
	t.is(handlers.handle(s2, "delete", { filename: "b.m" })[0][0], "data");
});

test("pause delays the prompt", (t) => {
	const state = handlers.createSession(user);
	const msgs = handlers.handle(state, "data", { data: "pause(2)" });
	t.is(msgs[0][2], 2000);
});
