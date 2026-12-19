// Integration test: plays the front server's role against a running back-mock.
// Requires Redis with expiration events enabled and the compiled back-mock running (npm start).

import * as assert from "assert";
import { randomBytes } from "crypto";

import { newRedisMessenger, GetData } from "../src/shared_wrap";

const sessCode = randomBytes(12).toString("hex");
const front = newRedisMessenger();
const output = newRedisMessenger().subscribeToOutput();
const destroyU = newRedisMessenger().subscribeToDestroyU();

type Waiter = (name: string, data: any) => void;
const waiting: Waiter[] = [];
output.on("message", (code: string, name: string, getData: GetData) => {
	if (code !== sessCode) return;
	getData((err: Error | null, data: any) => {
		assert.ifError(err);
		waiting.slice().forEach((w) => w(name, data));
	});
});

function expect(pred: (name: string, data: any) => boolean, ms = 5000): Promise<any> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("timeout")), ms);
		const w: Waiter = (name, data) => {
			if (!pred(name, data)) return;
			clearTimeout(timer);
			waiting.splice(waiting.indexOf(w), 1);
			resolve(data);
		};
		waiting.push(w);
	});
}

(async () => {
	const ready = expect((n: string) => n === "prompt");
	front.putSessCode(sessCode, 0, { user: null });
	await ready;
	console.log("ok: session attached, got prompt");

	const stdout = expect((n: string, d: any) => n === "data" && d.type === "stdout");
	front.input(sessCode, "data", { data: "x = 7" });
	assert.strictEqual((await stdout).data, "x = 7\n");
	console.log("ok: command output");

	const big = expect((n: string, d: any) => n === "data" && d.data && d.data.length > 40000);
	front.input(sessCode, "data", { data: "bigoutput" });
	await big;
	console.log("ok: large output via attachment");

	const gone = new Promise<string>((resolve) => destroyU.on("destroy-u", (code: string, msg: string) => code === sessCode && resolve(msg)));
	front.input(sessCode, "data", { data: "exit" });
	assert.strictEqual(await gone, "Shell Exited");
	console.log("ok: exit destroys session");
})().then(() => process.exit(0), (err) => {
	console.error(err);
	process.exit(1);
});
