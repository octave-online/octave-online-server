"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("module");
const path = require("path");

function loadOctaveSession() {
	// Stub @oo/shared so the module can be required without installed deps.
	const sharedPath = path.resolve(__dirname, "../../shared/index.js");
	const fakeShared = {
		logger: () => {
			const fn = () => {};
			fn.trace = () => {};
			fn.debug = () => {};
			fn.info = () => {};
			fn.warn = () => {};
			fn.error = () => {};
			fn.log = () => {};
			return fn;
		},
		OnlineOffline: class OnlineOffline {
			constructor() { this._state = "ONLINE"; }
			on() {}
			emit() {}
			isOnline() { return this._state === "ONLINE"; }
		},
		config: {
			session: { legalTime: { guest: 60000 }, payloadLimit: { guest: 1000 }, countdownRequestTimeBuffer: 0, timewarnMessage: "", hardTimewarnMessage: "", payloadAcknowledgeDelay: 1, payloadMessageDelay: 1 },
			worker: { logDir: "/tmp", sessionLogs: { subdir: "x", depth: 0 } },
			git: { autoCommitInterval: 999999, commitTimeLimit: 1000 },
			docker: { memoryShares: "1" }
		},
		config2: { tier: () => ({ "session.countdownExtraTime": 15000, "session.countdownRequestTime": 15000, "session.timewarnTime": 60000, "session.timeoutTime": 120000, "session.hardTimewarnTime": 60000, "session.hardTimeoutTime": 120000 }) },
		timeLimit: (_ms, _err, next) => next,
		RedisQueue: class { constructor() {} on() {} enqueueMessage() {} },
		onceMessage: () => {}
	};

	const sharedModule = new Module(sharedPath);
	sharedModule.filename = sharedPath;
	sharedModule.exports = fakeShared;
	sharedModule.loaded = true;
	require.cache[sharedPath] = sharedModule;

	// Also stub the @oo/shared resolve by name.


	// Stub external deps used by octave-session.js
	const stubs = {
		"temp": { mkdir: () => {} },
		"async": { series: (_tasks, cb) => cb && cb(null), auto: (_tasks, cb) => cb && cb(null), whilst: () => {}, waterfall: () => {} },
		"uuid": { v4: () => "00000000-0000-0000-0000-000000000000" },
		"base-x": () => ({ encode: () => "id" })
	};
	for (const [name, exports] of Object.entries(stubs)) {
		const p = name;
		require.cache[p] = { id: p, filename: p, loaded: true, exports };
	}
	const origResolve2 = Module._resolveFilename;
	Module._resolveFilename = function(request, parent, isMain) {
		if (request === "@oo/shared") return sharedPath;
		if (Object.prototype.hasOwnProperty.call(stubs, request)) return request;
		return origResolve2.call(this, request, parent, isMain);
	};

	const sessionPath = path.resolve(__dirname, "../src/octave-session.js");
	delete require.cache[sessionPath];
	const OctaveSession = require(sessionPath);

	Module._resolveFilename = origResolve2;
	return OctaveSession;
}

function makeSession() {
	const OctaveSession = loadOctaveSession();
	const s = Object.create(OctaveSession.prototype);
	s._log = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
	s._mlog = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
	s._pendingDialog = null;
	s._payloadInterrupted = false;
	s._countdownTimer = null;
	s._hostMessages = [];
	s._emitted = [];
	s._extraTime = 0;
	s._countdownExtraTime = 15000;
	s._countdownRequestTime = 15000;
	s._legalTime = 60000;
	s._payloadLimit = 1000;
	s._state = "ONLINE";
	s._sendMessageToHost = (name, content) => { s._hostMessages.push({ name, content }); };
	s._signal = (sig) => { s._lastSignal = sig; s._signals = s._signals || []; s._signals.push(sig); };
	s.emit = (name, ...args) => { s._emitted.push({ name, args }); };
	s._startCountdown = () => { s._countdownStarted = (s._countdownStarted || 0) + 1; };
	s._endCountdown = () => { s._countdownEnded = (s._countdownEnded || 0) + 1; };
	s.resetTimeout = () => { s._timeoutReset = (s._timeoutReset || 0) + 1; };
	s._resetPayload = () => { s._payloadReset = (s._payloadReset || 0) + 1; };
	s._continueIfPaused = () => { s._continued = (s._continued || 0) + 1; };
	s._appendToPayload = () => {};
	s._appendToSessionLog = () => {};
	return s;
}

test("dialog request pauses countdown and is not auto-answered", () => {
	const s = makeSession();
	s._handleMessage("list-dialog", { list: ["a"], mode: "Single" });
	assert.equal(s._pendingDialog, "list-dialog");
	assert.deepEqual(s._hostMessages, []);
	// Pause behavior mirrors request-input: countdown ended, timeout reset, payload reset.
	assert.ok(s._countdownEnded >= 1);
	assert.ok(s._timeoutReset >= 1);
	assert.ok(s._payloadReset >= 1);
	// The message is emitted downstream (and also as msg:<name> internally).
	const emittedNames = s._emitted.map((e) => e.name === "message" ? e.args[0] : e.name);
	assert.ok(emittedNames.includes("list-dialog"));
});

test("matching dialog answer is forwarded once and clears pending state", () => {
	const s = makeSession();
	s._handleMessage("question-dialog", { message: "Q?" });
	s.sendMessage("question-dialog-answer", "Yes");
	assert.equal(s._pendingDialog, null);
	assert.deepEqual(s._hostMessages, [{ name: "question-dialog-answer", content: "Yes" }]);
	assert.equal(s._countdownStarted, 1);
	// second answer is ignored (shared-workspace safety)
	s.sendMessage("question-dialog-answer", "No");
	assert.deepEqual(s._hostMessages, [{ name: "question-dialog-answer", content: "Yes" }]);
});

test("mismatched dialog answer is ignored", () => {
	const s = makeSession();
	s._handleMessage("input-dialog", { prompt: ["Name"] });
	s.sendMessage("message-dialog-answer", 0);
	assert.equal(s._pendingDialog, "input-dialog");
	assert.deepEqual(s._hostMessages, []);
});

test("interrupt cancels pending dialog instead of SIGINT", () => {
	const s = makeSession();
	s._handleMessage("file-dialog", { multimode: "off", filename: "", pathname: "/home/user/" });
	s.sendMessage("interrupt", {});
	assert.equal(s._pendingDialog, null);
	assert.deepEqual(s._hostMessages, [{ name: "file-dialog-answer", content: ["", "", "0"] }]);
	assert.deepEqual(s._signals || [], []);
});

test("interrupt without pending dialog still sends SIGINT", () => {
	const s = makeSession();
	s.sendMessage("interrupt", {});
	assert.deepEqual(s._signals, ["SIGINT"]);
	assert.deepEqual(s._hostMessages, []);
});
