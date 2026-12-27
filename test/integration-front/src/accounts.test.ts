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

import { useStack } from "./support/stack";
import { cookieFrom, emailOf, signInWithPassword } from "./support/users";

const test = useStack();

test("the link in the email creates an account, and later opens the same one", async (stack) => {
	const first = await stack.user("newcomer");
	assert.deepStrictEqual(first.files, {});
	const { user } = await first.client.waitFor("oo.authuser");
	assert.strictEqual(user.email, "newcomer@example.com");

	const second = await stack.user("newcomer");
	assert.strictEqual((await second.client.waitFor("oo.authuser")).user._id, user._id);
	assert.strictEqual(await stack.mongo.db.collection("users").countDocuments({ email: user.email }), 1);
});

test("a link with a wrong token does not sign in", async (stack) => {
	const res = await fetch(`${stack.url}/auth/tok?u=newcomer%40example.com&t=wrong`, { redirect: "manual" });
	assert.strictEqual(res.headers.get("location"), "/auth/failure");
	assert.strictEqual(res.headers.get("set-cookie"), null);
});

test("a user sets a password, signs in with it, and changes it", async (stack) => {
	const email = emailOf("password_user");
	const { client } = await stack.user("password_user");
	for (const [password, previous] of [["first", "never set"], ["second", "first"]]) {
		client.send("oo.set_password", { new_pwd: password });
		assert.strictEqual(await client.waitFor("alert"), "Your password has been changed.");

		const cookie = cookieFrom(await signInWithPassword(stack.url, email, password));
		const again = await stack.open({}, cookie);
		assert.strictEqual((await again.waitFor("oo.authuser")).user.email, email);

		const rejected = await signInWithPassword(stack.url, email, previous);
		assert.match(rejected.headers.get("location")!, /^\/auth\/incorrect/);
	}
});

test("signing out makes the user a guest again", async (stack) => {
	const cookie = await stack.signIn("leaver");
	await fetch(`${stack.url}/logout`, { headers: { cookie }, redirect: "manual" });
	const client = await stack.open({}, cookie);
	assert.deepStrictEqual(await client.waitFor("oo.authuser"), { user: null });
});

test("the password hash stays on the server", async (stack) => {
	const { client } = await stack.user("private_user");
	client.send("oo.set_password", { new_pwd: "secret" });
	await client.waitFor("alert");
	const { password_hash: hash } = (await stack.mongo.db.collection("users").findOne({ email: emailOf("private_user") }))!;
	assert.match(hash, /^\$2/);

	const again = await stack.user("private_user");
	assert.ok(!JSON.stringify(again.client.events).includes(hash));
});
