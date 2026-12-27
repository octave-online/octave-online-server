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
import { emailOf } from "./support/users";

const test = useStack();

test("a student enrolls, and the instructor sees and removes them", async (stack) => {
	// Only an administrator can make someone an instructor.
	await stack.signIn("teacher");
	await stack.mongo.db.collection("users").updateOne({ email: emailOf("teacher") }, { $set: { instructor: ["cs101"] } });
	const roster = async () => {
		const { client } = await stack.user("teacher");
		const { program, users } = await client.waitFor("instructor");
		assert.strictEqual(program, "cs101");
		return { client, users };
	};
	assert.deepStrictEqual((await roster()).users, []);

	const student = await stack.user("student");
	student.client.send("enroll", { program: "cs101" });
	assert.strictEqual(await student.client.waitFor("alert"), "Successfully enrolled");

	const { client, users } = await roster();
	assert.deepStrictEqual(users.map((u: any) => u.email), ["student@example.com"]);

	client.send("oo.unenroll_student", { userId: users[0]._id });
	assert.match(await client.waitFor("alert"), /^Student successfully unenrolled/);
	assert.deepStrictEqual((await roster()).users, []);
});
