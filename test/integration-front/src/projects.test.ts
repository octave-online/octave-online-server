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

import { Session, Stack, useStack } from "./support/stack";
import { textFiles } from "./support/users";

const test = useStack();

// Creates a bucket or project with one file, as the "create" dialog does
async function create(stack: Stack, name: string, butype: string) {
	const { client } = await stack.user(name);
	client.send("save", { filename: "main.m", content: "disp(\"original\")\n" });
	await client.waitFor("saved");
	client.send("oo.create_bucket", { filenames: ["main.m"], main: "main.m", butype, shortlink: name });
	const { bucket } = await client.waitFor("bucket-created");
	return { client, bucket, init: { action: butype === "readonly" ? "bucket" : "project", info: bucket.bucket_id } };
}

async function openAsGuest(stack: Stack, init: object): Promise<Session & { files: Record<string, string> }> {
	const session = await stack.ready(await stack.open(init));
	return { ...session, files: textFiles(await session.client.waitFor("user")) };
}

async function overwrite(stack: Stack, session: Session) {
	session.client.send("save", { filename: "main.m", content: "disp(\"changed\")\n" });
	await session.client.waitFor("saved");
	await stack.leave(session);
}

test("anyone can open and run a published bucket, but not change it", async (stack) => {
	const { init } = await create(stack, "publisher", "readonly");
	const first = await openAsGuest(stack, init);
	assert.strictEqual((await first.client.waitFor("bucket-info")).main, "main.m");
	first.client.command("main");
	await first.client.waitForOutput("stdout", "original\n");
	await overwrite(stack, first);

	assert.deepStrictEqual((await openAsGuest(stack, init)).files, { "main.m": "disp(\"original\")\n" });
});

test("the owner's changes to a private project are kept", async (stack) => {
	const { init } = await create(stack, "project_owner", "editable");
	await overwrite(stack, await stack.user("project_owner", init));
	assert.deepStrictEqual((await stack.user("project_owner", init)).files, { "main.m": "disp(\"changed\")\n" });
});

test("only the owner can open a private project", async (stack) => {
	const { init } = await create(stack, "secretive", "editable");
	for (const cookie of ["", await stack.signIn("stranger")]) {
		const client = await stack.open(init, cookie);
		assert.strictEqual(await client.waitFor("destroy-u"), "Permission Denied");
		assert.ok(!client.events.some((e) => e.name === "bucket-info" || e.name === "sesscode"));
	}
});

test("a project that its owner shares can be opened and changed by others", async (stack) => {
	const { init } = await create(stack, "collaborator", "editable");
	const owner = await stack.user("collaborator", init);
	owner.client.send("oo.toggle_sharing", { enabled: true });
	await owner.client.waitFor("reload");
	await stack.leave(owner);

	const guest = await openAsGuest(stack, init);
	guest.client.send("save", { filename: "main.m", content: "disp(\"changed\")\n" });
	await guest.client.waitFor("saved");
	guest.client.command("main");
	await guest.client.waitForOutput("stdout", "changed\n");
});

test("buckets are listed for their owner, and can be renamed and deleted", async (stack) => {
	const { client, bucket, init } = await create(stack, "curator", "readonly");
	const shortlinks = async () => {
		const { buckets } = await (await stack.user("curator")).client.waitFor("all-buckets");
		return buckets.map((b: any) => b.shortlink);
	};
	assert.deepStrictEqual(await shortlinks(), ["curator"]);

	const opened = await stack.user("curator", init);
	opened.client.send("oo.change_bucket_shortlink", { old_shortlink: "curator", new_shortlink: "renamed" });
	assert.strictEqual((await opened.client.waitFor("oo.change-bucket-shortlink-response")).success, true);
	assert.deepStrictEqual(await shortlinks(), ["renamed"]);

	client.send("oo.delete_bucket", { bucket_id: bucket.bucket_id });
	await client.waitFor("bucket-deleted");
	assert.deepStrictEqual(await shortlinks(), []);
	const late = await stack.open(init);
	assert.strictEqual(await late.waitFor("destroy-u"), "Invalid Bucket or Project");
});

test("a shortlink that is taken is refused", async (stack) => {
	const { client } = await create(stack, "first_come", "readonly");
	client.send("oo.create_bucket", { filenames: ["main.m"], main: "main.m", butype: "readonly", shortlink: "first_come" });
	assert.strictEqual((await client.waitFor("oo.create-bucket-error")).type, "duplicate-key");
});
