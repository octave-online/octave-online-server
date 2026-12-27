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

// back-master makes the request for Octave, which has no network access in production.

test("Octave can read a URL on an allowed host", async (stack) => {
	const server = http.createServer((req, res) => res.end(`${req.method} ${req.url}`));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/data`;
		const { client } = await stack.session();
		client.command(`disp(urlread("${url}"))`);
		await client.waitForOutput("stdout", "GET /data\n");
		client.command(`disp(urlread("${url}", "get", {"q", "1"}))`);
		await client.waitForOutput("stdout", "GET /data?q=1\n");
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
