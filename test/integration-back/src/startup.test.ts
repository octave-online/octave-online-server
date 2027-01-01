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
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { REAL_OCTAVE_HOST } from "../../support/back";
import { useStack } from "./support/stack";

// An Octave host that exits at once if the file "fail" exists.  If "quit" exists, it exits just after saying that it has started.  The file is removed.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oo-failing-host-"));
const fail = path.join(dir, "fail");
const quit = path.join(dir, "quit");
const octaveHost = path.join(dir, "octave-host");
const realHost = REAL_OCTAVE_HOST ? `"${REAL_OCTAVE_HOST}"` : `"${process.execPath}" "${path.join(__dirname, "../../support/fake-octave-host.js")}"`;
fs.writeFileSync(octaveHost, `#!/bin/sh\nif rm "${fail}" 2>/dev/null; then exit 1; fi\nif rm "${quit}" 2>/dev/null; then echo '["set-history",{"hist":[]}]'; sleep 0.1; exit 1; fi\nexec ${realHost} "$@"\n`, { mode: 0o755 });
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

const test = useStack({
	session: { octaveHostPath: octaveHost }
});

test("a session whose Octave does not start is cleaned up and replaced", async (stack) => {
	fs.writeFileSync(fail, "");
	// Taking a session makes the server start another, which fails.
	await stack.session();
	await stack.back.waitForOutput(/Session failed to create[^]*Session successfully destroyed/);
	const failed = /Session failed to create: (\w+)/.exec(stack.back.output)![1];
	const tmpdir = new RegExp(`host-handler:${failed}:minor\\S* Created tmpdir: (\\S+)`).exec(stack.back.output)![1];
	// The removal can still be running.
	const deadline = Date.now() + 10000;
	while (fs.existsSync(tmpdir) && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.ok(!fs.existsSync(tmpdir), `${tmpdir} was left behind`);
	await stack.session();
	assert.doesNotMatch(stack.back.output, /Unexpected state/);
});

test("an Octave that exits right after starting does not stop the server", async (stack) => {
	fs.writeFileSync(quit, "");
	// Taking a session makes the server start another, which exits.
	await stack.session();
	await stack.back.waitForOutput(/Session failed to create[^]*Process exited prematurely|Process exited prematurely[^]*Session failed to create/);
	await stack.session();
	assert.doesNotMatch(stack.back.output, /Unexpected state/);
});
