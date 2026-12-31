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

// Unit tests for the requests that back-master makes on behalf of urlread and friends

"use strict";

const http = require("http");

const { default: test } = require("ava");

const buildUrlRequest = require("../back-master/src/url-request");

const SETTINGS = {
	urlreadPatterns: ["^example\\.com$", "^127\\.0\\.0\\.1$"],
	urlreadMaxTimeout: 30000
};
const FORM = "application/x-www-form-urlencoded";

function build(fields) {
	return buildUrlRequest(Object.assign({ url: "http://example.com/a", param: [], action: "get" }, fields), SETTINGS);
}

function headersFor(options, fields) {
	return build(Object.assign({ options }, fields)).options.headers;
}

test("GET without options", (t) => {
	t.deepEqual(build({ url: "http://example.com:8080/a/b?x=1#f", param: ["q", "a b&", "r", ""] }), {
		protocol: "http:",
		options: {
			protocol: "http:",
			hostname: "example.com",
			port: "8080",
			path: "/a/b?x=1&q=a%20b%26&r=#f",
			method: "GET",
			auth: null,
			headers: {}
		},
		body: "",
		timeout: null
	});
	t.is(build({}).options.path, "/a");
	t.is(build({ url: "http://example.com/a?x=1" }).options.path, "/a?x=1&");
	t.is(build({ url: "https://example.com" }).protocol, "https:");
});

test("POST without options", (t) => {
	const request = build({ url: "http://user:secret@example.com/a?x=1#f", param: ["q", "é"], action: "post" });
	t.is(request.options.method, "POST");
	t.is(request.options.path, "/a?x=1");
	t.is(request.options.auth, "user:secret");
	t.deepEqual(request.options.headers, { "Content-Type": FORM, "Content-Length": 8 });
	t.is(request.body, "q=%C3%A9");
	t.is(request.timeout, null);
});

test("actions", (t) => {
	for (const [action, method] of [["", "GET"], ["GeT", "GET"], ["pOsT", "POST"], ["put", "PUT"], ["PUT", "PUT"], ["Delete", "DELETE"]]) {
		t.is(build({ action }).options.method, method, action);
	}
	for (const action of ["put", "delete"]) {
		const request = build({ url: "http://example.com/a?x=1", param: ["q", "1"], action });
		t.is(request.options.path, "/a?x=1");
		t.is(request.body, "q=1");
		t.deepEqual(request.options.headers, { "Content-Type": FORM, "Content-Length": 3 });
	}
	t.is(build({ action: "patch" }), "Unsupported HTTP request method: PATCH");
	t.is(build({ action: "head" }), "Unsupported HTTP request method: HEAD");
	t.is(build({ action: "get " }), "Unsupported HTTP request method: GET ");
});

test("hostname whitelist", (t) => {
	const notListed = "The hostname evil.test is not whitelisted\nfor access by Octave Online. If you think this hostname\nshould be whitelisted, please open a support ticket.";
	t.is(build({ url: "http://evil.test/" }), notListed);
	t.is(build({ url: "http://example.com@evil.test/" }), notListed);
	// Checked before everything else
	t.is(buildUrlRequest({ url: "http://evil.test/", param: 1, action: 2, options: 3 }, SETTINGS), notListed);
	t.is(build({ url: "example.com" }), "You must specify a URL of the form http://example.com/");
	t.is(build({ url: "ftp://example.com/" }), "Protocol \"ftp:\" not supported. Expected \"http:\"");
});

test("invalid URLs do not throw", (t) => {
	for (const url of ["", "http://", "http://u:%zz@example.com/", "http://[", "http://exa mple.com/"]) {
		t.is(typeof build({ url }), "string", url);
	}
});

test.serial("parsing a URL with an invalid port does not print it", async (t) => {
	const warnings = [];
	const listener = (warning) => warnings.push(warning.message);
	process.on("warning", listener);
	const result = build({ url: "http://user:secret@example.com:abc/" });
	await new Promise((resolve) => setImmediate(resolve));
	process.removeListener("warning", listener);
	t.deepEqual(warnings, []);
	t.falsy(process.noDeprecation);
	t.false(JSON.stringify(result).includes("secret"));
});

test("invalid messages", (t) => {
	for (const content of [null, undefined, 1, "http://example.com/", true, []]) {
		t.is(buildUrlRequest(content, SETTINGS), "Invalid URL request");
	}
	const invalid = (field, values) => {
		for (const value of values) {
			const result = build({ [field]: value });
			t.is(typeof result, "string", `${field}: ${JSON.stringify(value)}`);
			t.regex(result, new RegExp(`^Invalid URL request: ${field} `));
		}
	};
	invalid("url", [undefined, null, 1, {}, ["http://example.com/"]]);
	invalid("param", [undefined, null, "q", {}, { length: 0 }, ["q"], ["q", 1], [null, "1"], ["q", ["1"]]]);
	invalid("action", [undefined, null, 1, {}, ["get"]]);
	invalid("options", [null, 1, "x", true, [], new Date()]);
});

test("invalid options", (t) => {
	const invalid = (key, values) => {
		for (const value of values) {
			const result = build({ options: { [key]: value } });
			t.is(typeof result, "string", `${key}: ${String(value)}`);
			t.regex(result, new RegExp(`^Invalid URL request: ${key} `));
		}
	};
	invalid("timeout_ms", [null, "5", -1, NaN, Infinity, {}, []]);
	invalid("user_agent", [null, 1, {}, ["a"]]);
	invalid("username", [null, 1, {}, ["a"]]);
	invalid("password", [null, 1, {}, ["a"]]);
	invalid("header_fields", [null, "A: b", {}, ["A"], ["A", 1], [1, "b"], [["A", "b"]]]);
});

test("timeout", (t) => {
	const timeout = (options) => build({ options }).timeout;
	t.is(timeout(undefined), null);
	t.is(timeout({ timeout_ms: 5000 }), 5000);
	t.is(timeout({ timeout_ms: 30001 }), 30000);
	t.is(timeout({ timeout_ms: 1e300 }), 30000);
	t.is(timeout({ timeout_ms: 0 }), 30000);
	t.is(timeout({}), 30000);
	t.is(buildUrlRequest({ url: "http://example.com/", param: [], action: "", options: { timeout_ms: 5000 } }, Object.assign({}, SETTINGS, { urlreadMaxTimeout: 100 })).timeout, 100);
});

test("user agent", (t) => {
	t.deepEqual(headersFor({ user_agent: "me/1" }), { "User-Agent": "me/1" });
	t.deepEqual(headersFor({ user_agent: "" }), {});
	t.deepEqual(headersFor({ user_agent: "me/1", header_fields: ["user-agent", "other"] }), { "user-agent": "other" });
	for (const user_agent of ["a\r\nHost: evil.test", "a\nb", "a\0b", "a\u0100"]) {
		t.is(build({ options: { user_agent } }), "Invalid characters in the user agent");
	}
});

test("username and password", (t) => {
	const auth = (options, url = "http://old:pw@example.com/") => build({ url, options }).options.auth;
	t.is(auth({ username: "me", password: "secret" }), "me:secret");
	t.is(auth({ username: "me" }), "me:");
	t.is(auth({ username: "", password: "secret" }), "old:pw");
	t.is(auth({}), "old:pw");
	t.is(auth({ username: "me" }, "http://example.com/"), "me:");
	t.is(auth({ password: "secret" }, "http://example.com/"), null);
});

test("header fields", (t) => {
	t.deepEqual(headersFor({ header_fields: ["X-One", "1", "Accept", "text/plain", "X-Empty", ""] }), { "X-One": "1", "Accept": "text/plain", "X-Empty": "" });
	// The last of two equal headers wins
	t.deepEqual(headersFor({ header_fields: ["X-One", "1", "x-ONE", "2"] }), { "x-ONE": "2" });
	for (const action of ["post", "put", "delete"]) {
		t.deepEqual(headersFor({ header_fields: ["content-type", "text/csv"] }, { action }), { "content-type": "text/csv", "Content-Length": 0 });
	}
	t.deepEqual(headersFor({ header_fields: ["Content-Type", "text/csv"] }), { "Content-Type": "text/csv" });
	const headers = headersFor({ header_fields: ["__proto__", "a", "constructor", "b", "toString", "c"] });
	t.deepEqual(Object.entries(headers), [["__proto__", "a"], ["constructor", "b"], ["toString", "c"]]);
	t.is(Object.getPrototypeOf(headers), Object.prototype);
});

test("blocked headers", (t) => {
	const names = [
		"Host", "host", "HOST", "hOsT", "Content-Length", "content-LENGTH", "Transfer-Encoding", "tRANSFER-eNCODING",
		"Connection", "CONNECTION", "Keep-Alive", "keep-alive", "Upgrade", "uPgRaDe", "TE", "te", "Trailer", "tRaIlEr",
		"Expect", "EXPECT", "Proxy-Authorization", "proxy-connection", "PROXY-anything", "Proxy-"
	];
	for (const name of names) {
		for (const action of ["get", "post"]) {
			t.is(build({ action, options: { header_fields: ["X-One", "1", name, "x"] } }), `The HTTP header ${name} is not allowed`);
		}
	}
});

test("invalid header names and values", (t) => {
	const names = ["", " Host", "Host ", "\tHost", "Host\r\n", "X-A\r\nHost", "Host:", "Authorization: Bearer abc", "a b", "X\0", "é"];
	for (const name of names) {
		// The name may hold a secret, so the message doesn't repeat it.
		t.is(build({ options: { header_fields: [name, "x"] } }), "Invalid HTTP header name in header field 1", JSON.stringify(name));
	}
	for (const value of ["a\r\nHost: evil.test", "a\rb", "a\nb", "a\0b", "a\x1f", "a\x7f", "a\u0100"]) {
		t.is(build({ options: { header_fields: ["X-One", value] } }), "Invalid characters in the value of HTTP header X-One", JSON.stringify(value));
	}
	t.is(typeof build({ options: { header_fields: ["X-One", "tab\tand é"] } }), "object");
});

// Checks the result against Node itself
test("requests as sent by Node", async (t) => {
	const received = [];
	const server = http.createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => body += chunk);
		req.on("end", () => {
			received.push({ method: req.method, url: req.url, headers: req.rawHeaders.join("|"), body });
			res.end();
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const host = `127.0.0.1:${server.address().port}`;
	const send = async (content) => {
		const { options, body } = buildUrlRequest(content, SETTINGS);
		await new Promise((resolve, reject) => {
			const req = http.request(options, (res) => res.resume().on("end", resolve));
			req.on("error", reject);
			req.end(body);
		});
		return received.pop();
	};
	const basic = (auth) => `Basic ${Buffer.from(auth).toString("base64")}`;
	try {
		let got = await send({ url: `http://a:b@${host}/p`, param: ["q", "1"], action: "delete" });
		t.is(got.method, "DELETE");
		t.is(got.url, "/p");
		t.is(got.body, "q=1");
		t.true(got.headers.includes(`Content-Length|3|Host|${host}|Authorization|${basic("a:b")}`), got.headers);

		got = await send({ url: `http://a:b@${host}/p`, param: [], action: "get", options: { username: "c", header_fields: ["authorization", "Token t", "__proto__", "x"] } });
		t.true(got.headers.includes("authorization|Token t|__proto__|x|"), got.headers);
		t.false(got.headers.includes("Basic"), got.headers);

		got = await send({ url: `http://a:b@${host}/p`, param: [], action: "get", options: { username: "c", password: "d" } });
		t.true(got.headers.includes(`Authorization|${basic("c:d")}`), got.headers);
	} finally {
		server.close();
	}
});
