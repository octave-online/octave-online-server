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
import { randomBytes } from "crypto";

import { Bucket, testUser } from "./support/front";
import { Stack, useStack } from "./support/stack";

const test = useStack();

async function create(stack: Stack, name: string, butype: Bucket["butype"]): Promise<Bucket> {
	const { client } = await stack.session(testUser(name));
	for (const filename of ["included.m", "left out.m"]) {
		client.send("save", { filename, content: "original" });
		await client.waitFor("saved");
	}
	const bucket: Bucket = { bucket_id: randomBytes(8).toString("hex"), butype };
	client.send("oo.create_bucket", { ...bucket, filenames: ["included.m"] });
	assert.strictEqual((await client.waitFor("bucket-repo-created")).bucket_id, bucket.bucket_id);
	return bucket;
}

// Opens the bucket as a guest, changes its file, and returns what is in Git after that
async function change(stack: Stack, bucket: Bucket): Promise<string> {
	const { client } = await stack.session(null, bucket);
	client.send("list");
	assert.deepStrictEqual(Object.keys((await client.waitFor("user")).files), ["included.m"]);
	client.send("save", { filename: "included.m", content: "changed" });
	await client.waitFor("saved");
	client.send("commit", { comment: "test" });
	await client.waitFor("committed");
	return stack.git.showBucket(bucket.bucket_id, "included.m");
}

test("a read-only bucket has the chosen files, and changes are not pushed", async (stack) => {
	assert.strictEqual(await change(stack, await create(stack, "publisher", "readonly")), "original");
});

test("changes to a project are pushed", async (stack) => {
	assert.strictEqual(await change(stack, await create(stack, "project_owner", "editable")), "changed");
});

test("a bucket with no type is read-only", async (stack) => {
	const { bucket_id } = await create(stack, "old_publisher", "editable");
	assert.strictEqual(await change(stack, { bucket_id } as Bucket), "original");
});

test("a bucket that cannot be created is reported as an error", async (stack) => {
	const { client } = await stack.session(testUser("failing_publisher"));
	const bucket: Bucket = { bucket_id: randomBytes(8).toString("hex"), butype: "readonly" };
	client.send("oo.create_bucket", { ...bucket, filenames: ["missing.m"] });
	await client.waitForOutput("stderr", "Encountered an error creating the bucket.");
	assert.ok(!client.events.some((e) => e.name === "bucket-repo-created"));
});

// front sends the ID now, but back-master still makes one if there is none
test("a bucket with no ID is given one", async (stack) => {
	const { client } = await stack.session(testUser("no_id_publisher"));
	client.send("save", { filename: "included.m", content: "original" });
	await client.waitFor("saved");
	client.send("oo.create_bucket", { butype: "readonly", filenames: ["included.m"] });
	const { bucket_id } = await client.waitFor("bucket-repo-created");
	assert.match(bucket_id, /^[1-9A-HJ-NP-Za-km-z]{16,22}$/);
	assert.strictEqual(await stack.git.showBucket(bucket_id, "included.m"), "original");
});
