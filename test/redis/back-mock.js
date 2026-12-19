// Integration test: plays the front server's role against a running back-mock.
// Requires Redis with expiration events enabled and `node ../back-mock/app.js` running.

"use strict";

const assert = require("assert");
const shared = require("@oo/shared");

const sessCode = require("crypto").randomBytes(12).toString("hex");
const front = new shared.RedisMessenger();
const output = new shared.RedisMessenger().subscribeToOutput();
const destroyU = new shared.RedisMessenger().subscribeToDestroyU();

const waiting = [];
output.on("message", (code, name, getData) => {
	if (code !== sessCode) return;
	getData((err, data) => {
		assert.ifError(err);
		waiting.slice().forEach((w) => w(name, data));
	});
});

function expect(pred, ms = 5000) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("timeout")), ms);
		const w = (name, data) => {
			if (!pred(name, data)) return;
			clearTimeout(timer);
			waiting.splice(waiting.indexOf(w), 1);
			resolve(data);
		};
		waiting.push(w);
	});
}

(async () => {
	const ready = expect((n) => n === "prompt");
	front.putSessCode(sessCode, 0, { user: null });
	await ready;
	console.log("ok: session attached, got prompt");

	const stdout = expect((n, d) => n === "data" && d.type === "stdout");
	front.input(sessCode, "data", { data: "x = 7" });
	assert.strictEqual((await stdout).data, "x = 7\n");
	console.log("ok: command output");

	const big = expect((n, d) => n === "data" && d.data && d.data.length > 40000);
	front.input(sessCode, "data", { data: "bigoutput" });
	await big;
	console.log("ok: large output via attachment");

	const gone = new Promise((resolve) => destroyU.on("destroy-u", (code, msg) => code === sessCode && resolve(msg)));
	front.input(sessCode, "data", { data: "exit" });
	assert.strictEqual(await gone, "Shell Exited");
	console.log("ok: exit destroys session");
})().then(() => process.exit(0), (err) => {
	console.error(err);
	process.exit(1);
});
