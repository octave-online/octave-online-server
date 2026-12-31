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

// Stands in for GNU Octave.  Speaks the JSON protocol that octave-host relays, with the messages and the
// order that Octave uses (libinterp/corefcn/octave-json-link.cc in the Octave sources).
//
// Understands only the statements below, and must do the same as Octave for each.  To keep it so, every one of
// them is used in test/integration-back, which also runs with real Octave.  Anything else is an error.
//
//   x = 5       x       disp(5)       disp("text")       disp(repmat("x", 1, 50000))
//   error("message")       pause(0.5)       while true; end       clc       plot(1:3)       exit
//   dlmwrite("file", 5)       printf("%s", fileread("file"))
//   disp(uigetdir())       disp(nthargout(1:3, @uigetfile))       disp(nthargout(1:3, @uiputfile, "name"))
//   disp(urlread("url"))       disp(urlread("url", "get", {"name", "value"}))
//   disp(urlread(["ur" "l"]))  disp(webwrite("url", "name", "value", weboptions("RequestMethod", "put")))
//   disp(webread("url", weboptions("Timeout", 0.5)))
//   edit name.m       mkdir("name");       cd("name")       symlink("target", "name");
//   for i = 1:3 ... end, on separate lines       name, which runs name.m       % comments

import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { ROOT } from "./paths";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const JSONStreamSafe = require(path.join(ROOT, "shared", "json-stream-safe"));

class OctaveError extends Error {}

const variables = new Map<string, string>();
const queue: string[] = [];
let lineNumber = 1;
// The lines of an unfinished "for" block
let block: string[]|null = null;
let onInput: (() => void)|null = null;
let onFileDialogAnswer: ((answer: string[]) => void)|null = null;
let onShutdownAnswer: (() => void)|null = null;
let onInterrupt: (() => void)|null = null;
let onUrlAnswer: (() => void)|null = null;
// Like Octave, keeps an answer that nothing is waiting for, and uses it for the next request
const urlAnswers: [boolean, string][] = [];
let onNewFileAnswer: ((answer: boolean) => void)|null = null;

function send(name: string, data: unknown): void {
	process.stdout.write(JSON.stringify([name, data]));
}

// back-master shows our stderr in its own log
function log(message: string): void {
	process.stderr.write(`fake-octave: ${message}\n`);
}

function sendWorkspace(): void {
	const ws = Array.from(variables.keys()).sort().map((symbol) => ({
		class_name: "double",
		complex_flag: false,
		dimension: "1x1",
		symbol,
		value: variables.get(symbol)
	}));
	send("set-workspace", { debug: false, top_level: true, update_variable_editor: true, ws });
}

// Octave asks for input only when nothing is waiting, so pasted lines get one prompt at the end.
async function nextLine(): Promise<string> {
	if (!queue.length) {
		send("request-input", block ? "> " : `octave:${lineNumber}> `);
		await new Promise<void>((resolve) => onInput = resolve);
		onInput = null;
	}
	return queue.shift()!;
}

// Waits for a time, or forever, unless the user interrupts
async function wait(milliseconds?: number): Promise<void> {
	let timer: NodeJS.Timeout|undefined = undefined;
	const interrupted = await new Promise<boolean>((resolve) => {
		onInterrupt = () => resolve(true);
		if (milliseconds !== undefined) timer = setTimeout(() => resolve(false), milliseconds);
	});
	onInterrupt = null;
	if (timer) clearTimeout(timer);
	if (interrupted) {
		send("out", "\n");
		throw new OctaveError();
	}
}

function readFile(filename: string): string {
	try {
		return fs.readFileSync(filename, "utf-8");
	} catch(err) {
		throw new OctaveError(`fileread: cannot open file ${filename}`);
	}
}

// Returns the file name, the folder, and the number of the file type filter.  They are all 0 if the user cancelled.
async function fileDialog(multimode: string, filename: string): Promise<(string|number)[]> {
	send("file-dialog", { filename, filter: [["*", "All Files"]], multimode, pathname: process.cwd(), title: "" });
	const answer = await new Promise<string[]>((resolve) => onFileDialogAnswer = resolve);
	onFileDialogAnswer = null;
	// Octave accepts fewer items, but then outputs are missing.
	if (answer.length !== 3 || !answer.every((item) => typeof item === "string")) {
		throw new OctaveError(`fake-octave.ts expected 3 strings from the file dialog: ${JSON.stringify(answer)}`);
	}
	return answer[0] ? [answer[0], answer[1], parseInt(answer[2]) || 0] : [0, 0, 0];
}

// back-master makes the request, because Octave has no network access.
async function requestUrl(caller: string, url: string, action: string, param: string[], timeout = 5): Promise<string> {
	const options = { timeout_ms: timeout * 1000, user_agent: "", username: "", password: "", header_fields: [] };
	send("request-url", { action, options, param, url });
	if (!urlAnswers.length) await new Promise<void>((resolve) => onUrlAnswer = resolve);
	onUrlAnswer = null;
	const [success, result] = urlAnswers.shift()!;
	if (!success) throw new OctaveError(`${caller}: ${result}`);
	return Buffer.from(result, "base64").toString("utf-8");
}

async function edit(file: string): Promise<void> {
	if (fs.existsSync(file)) {
		send("edit-file", { file: path.resolve(file) });
		return;
	}
	send("prompt-new-edit-file", { file });
	const create = await new Promise<boolean>((resolve) => onNewFileAnswer = resolve);
	onNewFileAnswer = null;
	if (!create) return;
	fs.writeFileSync(file, "function template ()\nendfunction\n");
	send("edit-file", { file });
}

function display(name: string): void {
	// Octave's output often arrives in pieces
	send("out", `${name} = `);
	send("out", variables.get(name) + "\n");
}

async function exit(): Promise<void> {
	send("confirm-shutdown", {});
	await new Promise<void>((resolve) => onShutdownAnswer = resolve);
	send("clear-workspace", {});
	process.stdout.write("", () => process.exit(0));
	await new Promise(() => undefined);
}

async function run(line: string): Promise<void> {
	const statement = line.trim();
	let m: RegExpExecArray|null;
	if (!statement || statement.startsWith("%")) {
		return;
	} else if ((m = /^([a-z]\w*) = (-?\d+)(;?)$/i.exec(statement))) {
		variables.set(m[1], m[2]);
		if (!m[3]) display(m[1]);
	} else if (statement === "clc") {
		send("clear-screen", {});
	} else if (statement === "exit") {
		await exit();
	} else if (statement === "while true; end") {
		await wait();
	} else if ((m = /^pause\((\d+(?:\.\d+)?)\)$/.exec(statement))) {
		await wait(Number(m[1]) * 1000);
	} else if ((m = /^error\("(.*)"\)$/.exec(statement))) {
		throw new OctaveError(m[1]);
	} else if ((m = /^disp\((?:(-?\d+)|"(.*)")\)$/.exec(statement))) {
		send("out", (m[1] || m[2]) + "\n");
	} else if ((m = /^disp\(repmat\("(.*)", 1, (\d+)\)\)$/.exec(statement))) {
		send("out", m[1].repeat(Number(m[2])) + "\n");
	} else if ((m = /^dlmwrite\("(.*)", (-?\d+)\)$/.exec(statement))) {
		fs.writeFileSync(m[1], m[2] + "\n");
	} else if ((m = /^printf\("%s", fileread\("(.*)"\)\)$/.exec(statement))) {
		send("out", readFile(m[1]));
	} else if (/^plot\(.*\)$/.test(statement)) {
		send("show-static-plot", { command_number: lineNumber, content: "<svg>plot</svg>" });
	} else if (/^disp\(uigetdir\(\)\)$/.test(statement)) {
		send("out", (await fileDialog("dir", ""))[0] + "\n");
	} else if ((m = /^disp\(nthargout\(1:3, @(?:uigetfile|uiputfile, "([^"]*)")\)\)$/.exec(statement))) {
		const outputs = await fileDialog(m[1] === undefined ? "off" : "create", m[1] || "");
		send("out", `{\n${outputs.map((value, i) => `  [1,${i + 1}] = ${value}\n`).join("")}}\n`);
	} else if ((m = /^disp\(urlread\("([^"]*)"(?:, "(get)", \{(.*)\})?\)\)$/.exec(statement))) {
		send("out", await requestUrl("urlread", m[1], m[2] || "", JSON.parse(`[${m[3] || ""}]`)) + "\n");
	} else if ((m = /^disp\(urlread\(\["([^"]*)" "([^"]*)"\]\)\)$/.exec(statement))) {
		send("out", await requestUrl("urlread", m[1] + m[2], "", []) + "\n");
	} else if ((m = /^disp\(webwrite\("([^"]*)", "([^"]*)", "([^"]*)", weboptions\("RequestMethod", "(\w+)"\)\)\)$/.exec(statement))) {
		send("out", await requestUrl("__restful_service__", m[1], m[4], [m[2], m[3]]) + "\n");
	} else if ((m = /^disp\(webread\("([^"]*)", weboptions\("Timeout", (\d+(?:\.\d+)?)\)\)\)$/.exec(statement))) {
		send("out", await requestUrl("__restful_service__", m[1], "get", [], Number(m[2])) + "\n");
	} else if ((m = /^edit (\S+)$/.exec(statement))) {
		await edit(m[1]);
	} else if ((m = /^mkdir\("(\w+)"\);$/.exec(statement))) {
		fs.mkdirSync(m[1]);
	} else if ((m = /^system\('([^']*)'\);$/.exec(statement))) {
		execSync(m[1]);
	} else if ((m = /^symlink\("([^"]*)", "([^"]*)"\);$/.exec(statement))) {
		fs.symlinkSync(m[1], m[2]);
	} else if ((m = /^cd\("(\w+)"\)$/.exec(statement))) {
		process.chdir(m[1]);
		send("change-directory", { dir: process.cwd() });
	} else if (variables.has(statement)) {
		display(statement);
	} else if (/^\w+$/.test(statement) && fs.existsSync(statement + ".m")) {
		for (const scriptLine of readFile(statement + ".m").split("\n")) await run(scriptLine);
	} else {
		throw new OctaveError(`fake-octave.ts does not support this statement: ${statement}`);
	}
}

async function runBlock([header, ...body]: string[]): Promise<void> {
	const m = /^for (\w+) = (\d+):(\d+)$/.exec(header);
	if (!m) throw new OctaveError(`fake-octave.ts does not support this loop: ${header}`);
	for (let i = Number(m[2]); i <= Number(m[3]); i++) {
		variables.set(m[1], String(i));
		for (const line of body) await run(line);
	}
}

async function evaluate(line: string): Promise<void> {
	const statement = line.trim();
	if (block && statement !== "end") {
		block.push(line);
		return;
	}
	if (/^for /.test(statement)) {
		block = [statement];
		return;
	}
	if (!statement || statement.startsWith("%")) return;
	const lines = block;
	block = null;
	// Octave counts the statement before running it: plots carry the next line number.
	lineNumber++;
	try {
		await (lines ? runBlock(lines) : run(line));
	} catch(err) {
		if (!(err instanceof OctaveError)) throw err;
		// An interrupt has no message
		if (err.message) send("display-exception", { beep: false, ee_str: `error: ${err.message}\n` });
	}
}

async function main(): Promise<void> {
	// The first message is how back-master knows that the host has started.
	send("set-history", { hist: [] });
	for (;;) {
		sendWorkspace();
		await evaluate(await nextLine());
	}
}

// back-master finds the process to signal by this name
process.title = "octave-cli";

process.on("SIGINT", () => {
	log("received SIGINT");
	if (onInterrupt) onInterrupt();
});

new JSONStreamSafe(process.stdin).on("data", ([name, data]: [string, any]) => {
	log(`received ${JSON.stringify([name, data])}`);
	if (name === "cmd") {
		queue.push(data);
		if (onInput) onInput();
	} else if (name === "confirm-shutdown-answer") {
		if (data && onShutdownAnswer) onShutdownAnswer();
	} else if (name === "file-dialog-answer") {
		if (onFileDialogAnswer) onFileDialogAnswer(data);
	} else if (name === "request-url-answer") {
		urlAnswers.push(data);
		if (onUrlAnswer) onUrlAnswer();
	} else if (name === "prompt-new-edit-file-answer") {
		if (onNewFileAnswer) onNewFileAnswer(data);
	}
});
process.stdin.on("end", () => process.exit(0));

main().catch((err) => {
	log(err.stack);
	process.exit(1);
});
