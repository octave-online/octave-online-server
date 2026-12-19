"use strict";

// Pure message handlers for the mock back server.  No Redis or I/O in this file.
// Each handler returns a list of downstream messages.

import * as crypto from "crypto";

const PLOT_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"100\" height=\"100\"><circle cx=\"50\" cy=\"50\" r=\"40\"/></svg>";
const BIG_OUTPUT_LENGTH = 50000;

// A downstream message: [name, content] or [name, content, delayMs].
// A message named "destroy-u" ends the session.
export type Message = [name: string, content: unknown, delayMs?: number];

export interface SessionContent {
	user?: { parametrized?: string } | null;
	bucket?: { bucket_id: string } | null;
}

export interface SessionState {
	files: Map<string, string>;
	vars: Record<string, number>;
	line: number;
	plots: number;
}

const md5 = (s: string) => crypto.createHash("md5").update(s, "utf-8").digest("hex");
const b64 = (s: string) => Buffer.from(s, "utf-8").toString("base64");

const filesByOwner = new Map<string, Map<string, string>>();

function getFiles(content?: SessionContent | null): Map<string, string> {
	const owner = content && content.bucket ? "bucket:" + content.bucket.bucket_id
		: content && content.user ? "user:" + content.user.parametrized : null;
	if (!owner) return new Map();
	let files = filesByOwner.get(owner);
	if (!files) filesByOwner.set(owner, files = new Map());
	return files;
}

export function createSession(content?: SessionContent | null): SessionState {
	return { files: getFiles(content), vars: {}, line: 1, plots: 0 };
}

function prompt(state: SessionState): Message {
	return ["prompt", { line_number: state.line, prompt: `octave:${state.line}> ` }];
}

function stdout(data: string): Message {
	return ["data", { type: "stdout", data }];
}

function stderr(data: string): Message {
	return ["data", { type: "stderr", data }];
}

function workspace(state: SessionState): Message {
	const vars = Object.keys(state.vars).map((symbol) => ({
		scope: "local",
		symbol,
		class_name: "double",
		dimension: "1x1",
		value: String(state.vars[symbol]),
		complex_flag: false
	}));
	return ["workspace", { vars }];
}

function fileList(state: SessionState, refresh?: boolean): Message {
	const files: Record<string, { isText: boolean, content: string }> = {};
	state.files.forEach((content, filename) => {
		files[filename] = { isText: true, content: b64(content) };
	});
	return ["user", { success: true, files, refresh: !!refresh }];
}

function runCommand(state: SessionState, cmd: string): Message[] {
	const out: Message[] = [];
	const line = cmd.trim();
	let m: RegExpExecArray | null;
	state.line++;

	if (line === "exit") {
		out.push(["data", { type: "exit", code: 0 }], ["destroy-u", "Shell Exited"]);
		return out;
	} else if (line === "clc") {
		out.push(["ctrl", { command: "clc" }]);
	} else if (/^(plot|sombrero|fplot)\b/.test(line)) {
		const id = "plot-" + (++state.plots);
		out.push(["plotd", { id, content: PLOT_SVG }]);
		out.push(["plote", { id, md5: md5(PLOT_SVG), command_number: state.line - 1 }]);
	} else if ((m = /^pause\((\d+(?:\.\d+)?)\)/.exec(line))) {
		out.push([prompt(state)[0], prompt(state)[1], Number(m[1]) * 1000]);
		return out;
	} else if (/^error\(/.test(line)) {
		out.push(stderr("error: " + line.replace(/^error\(["']?|["']?\)\s*;?$/g, "") + "\n"));
	} else if (line === "bigoutput") {
		out.push(stdout("x".repeat(BIG_OUTPUT_LENGTH) + "\n"));
	} else if ((m = /^(\w+)\s*=\s*(-?\d+(?:\.\d+)?)\s*(;?)$/.exec(line))) {
		state.vars[m[1]] = Number(m[2]);
		if (!m[3]) out.push(stdout(`${m[1]} = ${m[2]}\n`));
		out.push(workspace(state));
	} else if (/^\w+$/.test(line) && line in state.vars) {
		out.push(stdout(`${line} = ${state.vars[line]}\n`));
	} else if (line) {
		out.push(stdout(line + "\n"));
	}
	out.push(prompt(state));
	return out;
}

// Returns the messages sent when a session is first attached.
export function start(state: SessionState): Message[] {
	return [["files-ready", {}], fileList(state), prompt(state)];
}

export function handle(state: SessionState, name: string, data?: any): Message[] {
	const content = data || {};
	switch (name) {
		case "data":
		case "cmd":
			return String(content.data || "").split("\n").reduce((acc: Message[], cmd) => acc.concat(runCommand(state, cmd)), []);
		case "list":
		case "refresh":
			return [fileList(state, name === "refresh")];
		case "save":
			state.files.set(content.filename, content.content);
			return [["saved", { success: true, filename: content.filename, md5sum: md5(content.content) }]];
		case "rename":
			if (!state.files.has(content.filename)) return [stderr(`Cannot rename: no such file ${content.filename}\n`)];
			state.files.set(content.newname, state.files.get(content.filename)!);
			state.files.delete(content.filename);
			return [["renamed", { success: true, oldname: content.filename, newname: content.newname }]];
		case "delete":
			if (!state.files.delete(content.filename)) return [stderr(`Whoops, the file ${content.filename} does not exist any more.\n`)];
			return [["deleted", { success: true, filename: content.filename }]];
		case "binary":
			if (!state.files.has(content.filename)) return [];
			return [["binary", {
				success: true,
				filename: content.filename,
				base64data: b64(state.files.get(content.filename)!),
				mime: "application/octet-stream"
			}]];
		case "signal":
		case "interrupt":
			return [prompt(state)];
		case "oo.add_time":
		case "oo.acknowledge_payload":
		default:
			return [];
	}
}
