// Linking a Patreon account, with a server in this file standing in for Patreon.

import * as assert from "assert";
import * as http from "http";
import * as path from "path";
import { after, before } from "node:test";
import { AddressInfo } from "net";

import { useStack } from "./support/stack";
import { cookieFrom, emailOf, signInLink } from "./support/users";

const requests: { url: string, headers: http.IncomingHttpHeaders, body: string }[] = [];

const patreon = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => body += chunk);
	req.on("end", () => {
		requests.push({ url: req.url!, headers: req.headers, body });
		res.setHeader("Content-Type", "application/json");
		res.end(JSON.stringify(req.url === "/api/oauth2/token" ?
			{ access_token: "the-access-token", refresh_token: "the-refresh-token", expires_in: 3600, scope: "identity", token_type: "Bearer" } :
			{ data: { id: "12345", relationships: { memberships: { data: [] } } } }));
	});
});

before(async () => {
	await new Promise<void>((resolve) => patreon.listen(0, "127.0.0.1", resolve));
	process.env.FAKE_PATREON_URL = `http://127.0.0.1:${(patreon.address() as AddressInfo).port}`;
	process.env.NODE_OPTIONS = `--require ${JSON.stringify(path.join(__dirname, "support", "fake-patreon-preload.js"))}`;
});

const test = useStack({ patreon: { client_id: "the-client", client_secret: "the-secret", state_secret: "state", login_redirect: "/pledge" } });

after(() => { patreon.close(); });

test("linking a Patreon account saves its token", async (stack) => {
	const email = emailOf("patron");
	const cookie = cookieFrom(await fetch(await signInLink(stack.url, email), { redirect: "manual" }));
	const get = (url: string) => fetch(stack.url + url, { headers: { cookie }, redirect: "manual", signal: AbortSignal.timeout(20000) });

	const authorize = new URL((await get("/auth/patreon")).headers.get("location")!);
	assert.strictEqual(authorize.origin + authorize.pathname, "https://www.patreon.com/oauth2/authorize");
	assert.strictEqual(authorize.searchParams.get("response_type"), "code");
	assert.strictEqual(authorize.searchParams.get("client_id"), "the-client");
	assert.strictEqual(authorize.searchParams.get("scope"), "identity");

	const started = Date.now();
	const res = await get(`/auth/patreon/callback?code=the-code&state=${encodeURIComponent(authorize.searchParams.get("state")!)}`);
	assert.strictEqual(res.headers.get("location"), "/pledge");

	const [token, identity] = requests;
	const form = new URLSearchParams(token.body);
	assert.strictEqual(form.get("grant_type"), "authorization_code");
	assert.strictEqual(form.get("code"), "the-code");
	assert.strictEqual(token.headers.authorization, "Basic " + Buffer.from("the-client:the-secret").toString("base64"));
	assert.strictEqual(identity.headers.authorization, "Bearer the-access-token");

	const user = await stack.mongo.db.collection("users").findOne({ email });
	assert.strictEqual(user!.patreon.user_id, "12345");
	const { expires_at, ...saved } = user!.patreon.oauth2;
	assert.deepStrictEqual(saved, { access_token: "the-access-token", refresh_token: "the-refresh-token", expires_in: 3600, scope: "identity", token_type: "Bearer" });
	// A date, an hour from now
	assert.ok(expires_at instanceof Date);
	assert.ok(expires_at.getTime() >= started + 3600e3 && expires_at.getTime() <= Date.now() + 3600e3);
});
