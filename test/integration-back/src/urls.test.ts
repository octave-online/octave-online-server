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

import * as http from "http";
import { AddressInfo } from "net";

import { useStack } from "./support/stack";

const test = useStack({
	session: { urlreadPatterns: ["^127\\.0\\.0\\.1$"] }
});

// The fake Octave logs the answer that it receives.  Real Octave would return it from urlread().

test("Octave can read a URL on an allowed host", async (stack) => {
	const server = http.createServer((req, res) => res.end(`${req.method} ${req.url}`));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const { port } = server.address() as AddressInfo;
		const { client } = await stack.session();
		const request = { url: `http://127.0.0.1:${port}/data`, param: ["q", "1"], action: "get" };
		client.command("emit " + JSON.stringify(["request-url", request]));
		const answer = Buffer.from("GET /data?q=1", "utf-8").toString("base64");
		await stack.back.waitForOutput(new RegExp(`received \\["request-url-answer",\\[true,"${answer}"\\]\\]`));
	} finally {
		server.close();
	}
});

test("Octave can't read a URL on another host", async (stack) => {
	const { client } = await stack.session();
	client.command("emit " + JSON.stringify(["request-url", { url: "http://localhost/", param: [], action: "get" }]));
	await stack.back.waitForOutput(/received \["request-url-answer",\[false,"The hostname localhost is not whitelisted/);
});
