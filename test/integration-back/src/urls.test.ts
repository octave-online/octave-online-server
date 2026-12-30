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

import * as assert from "assert";
import * as http from "http";
import { AddressInfo } from "net";

import { useStack } from "./support/stack";

const test = useStack({
	session: { urlreadPatterns: ["^127\\.0\\.0\\.1$"], urlreadMaxBytes: 1000 }
});

// back-master makes the request for Octave, which has no network access in production.

async function serve(handler: http.RequestListener): Promise<{ server: http.Server; host: string }> {
	const server = http.createServer(handler);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { server, host: `127.0.0.1:${(server.address() as AddressInfo).port}` };
}

// Answers with the method, path, and body of the request
function echo(req: http.IncomingMessage, res: http.ServerResponse): void {
	let body = "";
	req.on("data", (chunk) => body += chunk);
	req.on("end", () => res.end(`${req.method} ${req.url}${body && " " + body}`));
}

test("Octave can read a URL on an allowed host", async (stack) => {
	const { server, host } = await serve(echo);
	try {
		const url = `http://${host}/data`;
		const { client } = await stack.session();
		client.command(`disp(urlread("${url}"))`);
		await client.waitForOutput("stdout", "GET /data\n");
		client.command(`disp(urlread("${url}", "get", {"q", "1"}))`);
		await client.waitForOutput("stdout", "GET /data?q=1\n");
	} finally {
		server.close();
	}
});

test("Octave can send PUT and DELETE requests", async (stack) => {
	const { server, host } = await serve(echo);
	try {
		const { client } = await stack.session();
		client.command(`disp(webwrite("http://${host}/data", "q", "1", weboptions("RequestMethod", "put")))`);
		await client.waitForOutput("stdout", "PUT /data q=1\n");
		client.command(`disp(webwrite("http://${host}/data", "q", "2", weboptions("RequestMethod", "delete")))`);
		await client.waitForOutput("stdout", "DELETE /data q=2\n");
	} finally {
		server.close();
	}
});

test("an unsupported request method is an error", async (stack) => {
	let requests = 0;
	const { server, host } = await serve((req, res) => {
		requests++;
		echo(req, res);
	});
	try {
		const { client } = await stack.session();
		client.command(`disp(webwrite("http://${host}/data", "q", "1", weboptions("RequestMethod", "patch")))`);
		await client.waitForOutput("stderr", "error: __restful_service__: Unsupported HTTP request method: PATCH");
		await client.waitForPrompt(2);
		assert.strictEqual(requests, 0);
	} finally {
		server.close();
	}
});

test("credentials in a URL are used but not logged or sent to the front server", async (stack) => {
	const authorization = `Basic ${Buffer.from("user:secret").toString("base64")}`;
	const { server, host } = await serve((req, res) => {
		if (req.url === "/broken") req.socket.destroy();
		else res.end(req.headers.authorization === authorization ? "authorized" : "denied");
	});
	try {
		const { client } = await stack.session();
		// Commands are logged, so the password is split up here.
		const read = (path: string) => client.command(`disp(urlread(["http://user:sec" "ret@${host}${path}"]))`);
		read("/private");
		await client.waitForOutput("stdout", "authorized\n");
		read("/broken");
		await client.waitForOutput("stderr", "error: urlread: socket hang up");
		client.command(`disp(urlread(["http://${host}/path-to" "ken"]))`);
		await client.waitForOutput("stdout", "denied\n");
		// Once this is logged, so is everything about the requests above.  No other request here is a POST.
		client.command(`disp(webwrite("http://${host}/last", "q", "1", weboptions("RequestMethod", "post")))`);
		await stack.back.waitForOutput(new RegExp(`Sending URL request: POST http: ${host.replace(":", " ")}`));
		for (const secret of ["secret", authorization.slice(6), "path-token"]) {
			assert.ok(!stack.back.output.includes(secret), `back-master logged ${secret}`);
		}
		assert.ok(!client.events.some((e) => e.name === "request-url"));
	} finally {
		server.close();
	}
});

test("a response that is too long or cut off is one error, and the next request works", async (stack) => {
	const { server, host } = await serve((req, res) => {
		if (req.url === "/long") {
			res.end("x".repeat(100000));
		} else if (req.url === "/cut-off") {
			res.writeHead(200, { "Content-Length": 10 });
			res.write("start", () => req.socket.destroy());
		} else {
			echo(req, res);
		}
	});
	try {
		const { client } = await stack.session();
		const errors = {
			"/long": "Requested URL exceeds maximum of 1000 bytes",
			"/cut-off": "The connection was closed before the response was complete"
		};
		for (const [path, message] of Object.entries(errors)) {
			client.command(`disp(urlread("http://${host}${path}"))`);
			await client.waitForOutput("stderr", `error: urlread: ${message}`);
			// Octave would take a second answer to the request above as the answer to this one.
			client.command(`disp(urlread("http://${host}/after${path}"))`);
			await client.waitForOutput("stdout", `GET /after${path}\n`);
		}
	} finally {
		server.close();
	}
});

test("a request that takes too long is one error, and the next request works", async (stack) => {
	let closed = false;
	const { server, host } = await serve((req, res) => {
		if (req.url === "/slow") req.on("close", () => closed = true);
		else setTimeout(() => echo(req, res), 200);
	});
	try {
		const { client } = await stack.session();
		client.command(`disp(webread("http://${host}/slow", weboptions("Timeout", 0.5)))`);
		await client.waitForOutput("stderr", "Request timed out after 500 milliseconds");
		client.command(`disp(webread("http://${host}/after", weboptions("Timeout", 0.5)))`);
		await client.waitForOutput("stdout", "GET /after\n");
		assert.ok(closed);
		// The time limit of the request above must not answer this one.
		client.command("pause(0.6)");
		client.command(`disp(webread("http://${host}/last", weboptions("Timeout", 0.5)))`);
		await client.waitForOutput("stdout", "GET /last\n");
	} finally {
		server.close();
	}
});

test("Octave can't read a URL on another host", async (stack) => {
	const { client } = await stack.session();
	client.command("disp(urlread(\"http://localhost/\"))");
	await client.waitForOutput("stderr", "error: urlread: The hostname localhost is not whitelisted");
	await client.waitForPrompt(2);
});
