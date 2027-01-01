/*
 * Copyright © 2018, Octave Online LLC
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

"use strict";

// The code in this file is shared among all implementations of the Octave session.  See session-impl.js for examples of implementations.

const logger = require("@oo/shared").logger;
const OnlineOffline = require("@oo/shared").OnlineOffline;
const config = require("@oo/shared").config;
const config2 = require("@oo/shared").config2;
const timeLimit = require("@oo/shared").timeLimit;
const fs = require("fs");
const os = require("os");
const path = require("path");
const async = require("async");
const http = require("http");
const https = require("https");
const uuid = require("uuid");
const RedisQueue = require("@oo/shared").RedisQueue;
const base58 = require("base-x").default("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz");
const onceMessage = require("@oo/shared").onceMessage;
const child_process = require("child_process");
const buildUrlRequest = require("./url-request");

class OctaveSession extends OnlineOffline {
	constructor(sessCode, options) {
		super();
		this.sessCode = sessCode;
		this._options = options;
		this._log = logger("octave-session:" + sessCode);
		this._mlog = logger("octave-session:" + sessCode + ":minor");

		this._log.debug("Tier:", this._options.tier);

		this._extraTime = 0;
		this._countdownExtraTime = config2.tier(this._options.tier)["session.countdownExtraTime"];
		this._countdownRequestTime = config2.tier(this._options.tier)["session.countdownRequestTime"];

		this._legalTime = config.session.legalTime.guest;
		this._payloadLimit = config.session.payloadLimit.guest;
		this._resetPayload();

		this._plotPngStore = {};
		this._plotSvgStore = {};

		this._suppressedWarningsStore = {};

		this._octaveCwd = "";

		this._pendingDialog = null;

		this._redisQueue = new RedisQueue(sessCode);
		this._redisQueue.on("message", (name, content) => {
			// An exception here would end the process, and with it everyone's sessions.
			try {
				this.sendMessage(name, content || {});
			} catch(err) {
				this._log.error("Could not handle message:", name, err);
			}
		});

		this._throttleCounter = 0;
		this._throttleTime = process.hrtime();

		this.on("error", this._handleError.bind(this));
	}

	_doCreate(next) {
		let subdir = path.join(config.worker.logDir, config.worker.sessionLogs.subdir);
		for (let i=0; i<config.worker.sessionLogs.depth; i++) {
			subdir = path.join(subdir, this.sessCode[i]);
		}
		let sessionLogPath = path.join(subdir, `${this.sessCode}.log`);
		this._mlog.trace("Storing session log in:", sessionLogPath);
		this._sessionLogStream = fs.createWriteStream(sessionLogPath);
		this._doCreateImpl(next);
	}

	_doDestroy(next, reason) {
		this._mlog.trace("Starting Destroy Procedure:", reason);
		async.series([
			(_next) => {
				if (this._countdownTimer) clearTimeout(this._countdownTimer);
				if (this._timewarnTimer) clearTimeout(this._timewarnTimer);
				if (this._timeoutTimer) clearTimeout(this._timeoutTimer);
				if (this._hardTimewarnTimer) clearTimeout(this._hardTimewarnTimer);
				if (this._hardTimeoutTimer) clearTimeout(this._hardTimeoutTimer);
				if (this._autoCommitTimer) clearInterval(this._autoCommitTimer);
				if (this._payloadInterruptTimer) clearTimeout(this._payloadInterruptTimer);
				_next(null);
			},
			(_next) => {
				this._doDestroyImpl(_next, reason);
			},
			(_next) => {
				if (this._sessionLogStream) this._sessionLogStream.end(reason);
				_next(null);
			}
		], next);
	}

	interrupt() {
		this._signal("SIGINT");
	}

	_cancelPendingDialog() {
		if (!this._pendingDialog) return false;
		const name = this._pendingDialog;
		this._pendingDialog = null;
		this._mlog.trace("Cancelling pending dialog:", name);
		switch (name) {
			case "message-dialog":
				this._sendMessageToHost("message-dialog-answer", 0);
				break;
			case "question-dialog":
				this._sendMessageToHost("question-dialog-answer", "");
				break;
			case "list-dialog":
				this._sendMessageToHost("list-dialog-answer", [[], 0]);
				break;
			case "input-dialog":
				this._sendMessageToHost("input-dialog-answer", []);
				break;
			case "file-dialog":
				this._sendMessageToHost("file-dialog-answer", ["", "", "0"]);
				break;
			default:
				this._log.warn("Unknown pending dialog type:", name);
				return false;
		}
		return true;
	}

	_pauseForDialog(name) {
		// Mirror request-input handling: Octave is blocked waiting for a user response.
		this._continueIfPaused();
		this._endCountdown();
		this.resetTimeout();
		this._resetPayload();
		this._pendingDialog = name;
	}

	enqueueMessage(name, getData) {
		this._redisQueue.enqueueMessage(name, getData);
	}

	// COUNTDOWN METHODS: For interrupting the Octave kernel after a fixed number of seconds to ensure a fair distribution of CPU time.
	// Use an interval to signal Octave once after the first timeout and then repeatedly after that, until the kernel sends us a "request-input" event to signal that it is done processing commands.
	_startCountdown() {
		if (this._countdownTimer) return;
		if (this._state !== "ONLINE") return;

		this._countdownTimer = setTimeout(this._onCountdownEnd.bind(this), this._legalTime);
	}
	_endCountdown() {
		if (this._countdownTimer) {
			clearTimeout(this._countdownTimer);
			this._countdownTimer = null;
		}
	}
	_onCountdownEnd() {
		if (new Date().valueOf() - this._extraTime < this._countdownRequestTime + config.session.countdownRequestTimeBuffer) {
			// Add 15 seconds and don't send an interrupt signal
			this._log.trace("Extending countdown with extra time");
			this._countdownTimer = setTimeout(this._onCountdownEnd.bind(this), this._countdownExtraTime);
		} else {
			// Send an interrupt signal now and again in 5 seconds
			this._log.trace("Interrupting execution due to countdown");
			this.interrupt();
			this.emit("message", "err", "!!! OUT OF TIME !!!\n");
			this._countdownTimer = setTimeout(this._onCountdownEnd.bind(this), 5000);
		}
	}
	_addTime() {
		// This method gets called when the user clicks the "Add 15 Seconds" button on the front end.
		this._extraTime = new Date().valueOf();
	}

	// TIMEOUT METHODS: For killing the Octave kernel after a fixed number of seconds to clear server resources when the client is inactive.
	resetTimeout() {
		if (this._state !== "ONLINE") return;
		if (this._timewarnTimer) clearTimeout(this._timewarnTimer);
		if (this._timeoutTimer) clearTimeout(this._timeoutTimer);
		const timewarnTime = config2.tier(this._options.tier)["session.timewarnTime"];
		const timeoutTime = config2.tier(this._options.tier)["session.timeoutTime"];
		this._mlog.trace("Resetting timeout:", timewarnTime, timeoutTime);
		this._timewarnTimer = setTimeout(() => {
			this.emit("message", "err", config.session.timewarnMessage+"\n");
		}, timewarnTime);
		this._timeoutTimer = setTimeout(() => {
			this._log.info("Session Timeout");
			this.emit("message", "destroy", "Session Timeout");
		}, timeoutTime);
	}
	resetHardTimeout() {
		if (this._state !== "ONLINE") return;
		if (this._hardTimewarnTimer) clearTimeout(this._hardTimewarnTimer);
		if (this._hardTimeoutTimer) clearTimeout(this._hardTimeoutTimer);
		const timewarnTime = config2.tier(this._options.tier)["session.hardTimewarnTime"];
		const timeoutTime = config2.tier(this._options.tier)["session.hardTimeoutTime"];
		this._mlog.trace("Resetting hard timeout:", timewarnTime, timeoutTime);
		this._hardTimewarnTimer = setTimeout(() => {
			this.emit("message", "err", config.session.hardTimewarnMessage+"\n");
		}, timewarnTime);
		this._hardTimeoutTimer = setTimeout(() => {
			this._log.info("Session Hard Timeout");
			this.emit("message", "destroy", "Session Hard Timeout");
		}, timeoutTime);
	}

	// PAYLOAD METHODS: For interrupting the Octave kernel after a large amount of stdout/stderr data to prevent infinite loops from using too much bandwidth.
	_resetPayload() {
		this._payloadSize = 0;
		this._payloadInterrupted = false;
	}
	_appendToPayload(content) {
		this._payloadSize += content.length;
		if (this._payloadSize > this._payloadLimit && !this._payloadInterrupted) {
			this._payloadInterrupted = true;

			// End the countdown, and instead give the user a specified amount of time to allow the process to continue from where it left off.
			this._signal("SIGSTOP");
			this._endCountdown();
			let payloadDelay = config.session.payloadAcknowledgeDelay;
			this._payloadInterruptTimer = setTimeout(() => {
				this._signal("SIGCONT");
				this._signal("SIGINT");

				// Send the error message after a small delay in order to let the output buffers flush first
				setTimeout(() => {
					this.emit("message", "err", "!!! PAYLOAD TOO LARGE !!!\n");

					// Octave sometimes gets confused with the interrupt signal, so send an empty command to reset things.
					this._sendMessageToHost("cmd", "");
				}, config.session.payloadMessageDelay);
			}, payloadDelay);

			// Tell the user how much time they have.
			this.emit("message", "payload-paused", {
				delay: payloadDelay
			});
		}
	}
	_acknowledgePayload() {
		if (!this._payloadInterrupted) return this._log.warn("Attempting to acknowledge payload, but process is not currently paused");
		this._log.trace("User manually acknowledged payload");
		this._continueIfPaused();
		this._resetPayload();
	}
	_continueIfPaused() {
		if (!this._payloadInterrupted) return;
		this._log.trace("Continuing execution");
		clearTimeout(this._payloadInterruptTimer);
		this._signal("SIGCONT");
		this._startCountdown();
	}

	// AUTO-COMMIT METHODS: For auto-committing the user's files on a fixed interval.
	_startAutoCommitLoop() {
		this._autoCommitTimer = setInterval(() => {
			this._log.debug("Requesting auto-commit...");
			this._commit("Scripted auto-commit", this._handleError.bind(this));
		}, config.git.autoCommitInterval);
	}

	_commit(comment, next) {
		// Set a 60-second time limit
		let _next = timeLimit(config.git.commitTimeLimit, [new Error("Out of time")], next);

		// Call the callback when a "committed" message is received
		this._onceMessageFromFiles("committed", () => { _next(null); });

		// Request the commit
		this._sendMessageToFiles("commit", { comment });
	}

	// SESSION LOG: Log all commands, input, and output to a log file
	_appendToSessionLog(type, content) {
		if (!this._sessionLogStream) return this._log.warn("Cannot log before created", { type, content });
		if (this._sessionLogStream.closed) return this._log.warn("Cannot log to a closed stream:", { type, content });
		this._sessionLogStream.write(type + ": " + content.replace(/\n/g, "\n" + type + ": ") + "\n");
	}

	// PLOTTED PNG IMAGE METHODS: Convert image links to base-64 data URIs
	// TODO: A better way to do this would be to modify GNUPlot to directly save PNG images as base-64 URIs.  I did it this way because I wanted to avoid having to maintain a fork from another major project.
	_convertPlotImages(content) {
		// Search the plot SVG for local PNG files that we need to load
		let imageNames = [];
		let regex = /xlink:href='(\w+).png'/g;
		let match;
		while ((match = regex.exec(content.content))) {
			imageNames.push(match[1]);
		}
		if (imageNames.length === 0) return false;

		// Enqueue the images for loading
		let id = uuid.v4();
		let svgObj = {
			content: content.content,
			command_number: (content.command_number || -1),
			waitCount: 0
		};
		imageNames.forEach((name) => {
			let filename = name + ".png";
			if (filename in this._plotPngStore) {
				return this._log.error("Plot image is already in the queue:", filename);
			}
			this._plotPngStore[filename] = id;
			svgObj.waitCount++;
			// Actually send the read-image job upstream:
			this._sendMessageToFiles("read-delete-binary", { filename });
		});
		this._plotSvgStore[id] = svgObj;
		this._log.debug(`Loading ${svgObj.waitCount} images for plot`, id);
		return true;
	}
	_onDeletedBinary(content) {
		if (content.filename in this._plotPngStore) {
			this._resolvePng(content);
			return true;
		} else if (!content.success) {
			// TODO: Implement a better way to resolve load errors.
			this._log.warn("Failed loading a plot image; discarding all pending plots");
			this._plotPngStore = {};
			this._plotSvgStore = {};
		} else {
			return false;
		}
	}
	_resolvePng(content) {
		let filename = content.filename;
		let base64data = content.base64data;
		let id = this._plotPngStore[filename];
		delete this._plotPngStore[filename];
		let svgObj = this._plotSvgStore[id];
		this._log.trace(`Loaded image '${filename}' for plot`, id);

		// Perform the substitution
		svgObj.content = svgObj.content.replace(`xlink:href='${filename}'`, `xlink:href='data:image/png;base64,${base64data}'`);

		// Have we loaded all of the images we need to replace?
		svgObj.waitCount--;
		if (svgObj.waitCount === 0) {
			this._log.debug("Loaded all images for plot", id);
			this.emit("message", "show-static-plot", {
				content: svgObj.content,
				command_number: svgObj.command_number
			});
			delete this._plotSvgStore[id];
		}
	}

	// URL METHODS: Perform URL requests on behalf of the user.  Uses a hard-coded whitelist in the config file for filtering out legal URLs.
	_handleRequestUrl(content) {
		// Octave must get exactly one answer: a second one would be taken as the answer to its next request.
		let answered = false;
		let deadline = null;
		const answer = (success, result) => {
			if (answered) return;
			answered = true;
			clearTimeout(deadline);
			this._sendMessageToHost("request-url-answer", [success, result]);
		};

		// The URL, parameters, and headers can contain credentials, so they are not logged.
		try {
			const request = buildUrlRequest(content, config.session);
			if (typeof request === "string") return answer(false, request);
			const { protocol, options, body, timeout } = request;

			this._log.info("Sending URL request:", options.method, protocol, options.hostname, options.port);
			const incomplete = () => answer(false, "The connection was closed before the response was complete");
			let response = null;
			let httpLib = (protocol === "https:") ? https : http;
			let req = httpLib.request(options, (res) => {
				response = res;
				this._log.trace("Received URL response:", res.statusCode);
				res.setEncoding("base64");
				let fullResult = "";
				res.on("data", (chunk) => {
					if (chunk.length + fullResult.length > config.session.urlreadMaxBytes) {
						answer(false, `Requested URL exceeds maximum of ${config.session.urlreadMaxBytes} bytes`);
						req.destroy();
					} else {
						fullResult += chunk;
					}
				});
				res.on("end", () => {
					this._log.trace("URL response after processing:", fullResult.length);
					if (res.complete) answer(true, fullResult);
					else incomplete();
				});
				res.on("error", incomplete);
				res.on("close", incomplete);
			});
			req.on("error", (err) => {
				this._log.trace("Problem with URL request:", err.code);
				if (response) incomplete();
				else answer(false, err.message);
			});
			req.on("close", () => {
				// Without a response or an error, such as after "101 Switching Protocols"
				if (!response) incomplete();
			});
			if (timeout !== null) {
				deadline = setTimeout(() => {
					this._log.trace("URL request timed out:", timeout);
					answer(false, `Request timed out after ${timeout} milliseconds`);
					req.destroy();
				}, timeout);
			}
			req.write(body);
			req.end();
		} catch(err) {
			this._log.trace("Could not send URL request:", err.code);
			answer(false, err.message);
		}
	}

	// BUCKET METHODS: Create (and destroy) buckets with snapshots of static files that can be published.
	_createBucket(bucketInfo) {
		let filenames = bucketInfo.filenames;
		if (!Array.isArray(filenames)) return;

		// Create the bucket ID.
		// Note: Starting 2021-08-07, the bucket ID is generated on the front server instead. The if statement here is for backwards compatibility.
		let bucketId = bucketInfo.bucket_id;
		if (!bucketId) {
			const bucketIdBuffer = new Buffer(16);
			uuid.v4({}, bucketIdBuffer, 0);
			bucketId = base58.encode(bucketIdBuffer);
			bucketInfo.bucket_id = bucketId;
		}

		this._log.debug("Creating new bucket:", bucketId, filenames);
		async.auto({
			"read_files": (_next) => {
				// Load the bucket files into memory.
				this._mlog.trace("Reading files for bucket");
				let jobId = uuid.v4();
				this._onceMessageFromFiles("multi-binary:" + jobId, (err, data) => {
					if (!data.success) return _next(new Error("Unsuccessful call to multi-binary"));
					_next(null, data.results);
				}, _next);
				this._sendMessageToFiles("multi-binary", {
					id: jobId,
					filenames: filenames
				});
			},
			"tmpdir": (_next) => {
				// We need to create a working directory for the bucket git
				this._mlog.trace("Creating tmpdir for bucket");
				fs.mkdtemp(path.join(os.tmpdir(), "oo-"), _next);
			},
			"session": (_next) => {
				// Create a Git session for the new bucket.
				const session = this._makeNewFileSession("create-bucket:" + bucketId);
				session.on("message", (name /*, content */) => {
					this._mlog.trace("Bucket file session message:", name);
				});
				session.on("error", (err) => {
					this._log.error("Bucket file session error:", err);
				});
				_next(null, session);
			},
			"session_create": ["tmpdir", "session", (results, _next) => {
				this._mlog.trace("Creating session for bucket");
				results.session.create(_next, results.tmpdir);
			}],
			"session_init": ["session_create", (results, _next) => {
				this._mlog.trace("Initializing session for bucket");
				onceMessage(results.session, "filelist", _next);
				results.session.sendMessage("bucket-info", {
					id: bucketId,
					readonly: false
				});
			}],
			"write_files": ["read_files", "session_init", (results, _next) => {
				this._mlog.trace("Writing files for bucket");
				let jobId = uuid.v4();
				onceMessage(results.session, "multi-binary-saved:" + jobId, (err, data) => {
					if (!data.success) return _next(new Error("Unsuccessful call to save-multi-binary"));
					_next(null);
				});
				results.session.sendMessage("save-multi-binary", {
					id: jobId,
					filenames: filenames,
					base64datas: results.read_files
				});
			}],
			"commit": ["write_files", (results, _next) => {
				this._mlog.trace("Committing files for bucket");
				onceMessage(results.session, "committed", _next);
				results.session.sendMessage("commit", {
					comment: "Scripted bucket creation: " + bucketId
				});
			}],
			"destroy_session": ["commit", (results, _next) => {
				this._mlog.trace("Destroying session for bucket");
				results.session.destroy(_next);
			}],
			"destroy_tmpdir": ["destroy_session", (results, _next) => {
				this._mlog.trace("Destroying working dir bucket");
				child_process.exec(`rm -rf ${results.tmpdir}`, _next);
			}]
		}, (err) => {
			if (err) {
				this._log.error("Error creating bucket:", err);
				this.emit("message", "err", "Encountered an error creating the bucket.\n");
			} else {
				this._log.info("Finished creating new bucket:", bucketId);
				this.emit("message", "bucket-repo-created", bucketInfo);
			}
		});
	}

	// Prevent spammy messages from clogging up the server.
	// TODO: It would be better if this were done deeper in the stack, such as host.c, so that message spamming doesn't reach all the way into the main event loop.
	_checkThrottle() {
		// FIXME: Make these config values.
		// Nominal values: 100 messages per 100 milliseconds (1000 messages/second) = spam.
		// INTERVAL_DURATION should be less than 1e9.
		let MSGS_PER_INTERVAL = 100;
		let INTERVAL_DURATION = 1e8;

		if (++this._throttleCounter < MSGS_PER_INTERVAL) return;

		this._throttleCounter = 0;
		let diff = process.hrtime(this._throttleTime);
		this._throttleTime = process.hrtime();

		if (diff[0] === 0 && diff[1] < INTERVAL_DURATION) {
			this._log.warn("Messages too rapid!  Killing process!", diff);
			this.emit("message", "destroy", "Too Many Packets");
		}
	}

	sendMessage(name, content) {
		switch (name) {
			// Messages requiring special handling
			case "interrupt":
				this._continueIfPaused();
				if (this._pendingDialog) {
					// Octave cannot be interrupted while waiting for a dialog answer.
					this._cancelPendingDialog();
				} else {
					this.interrupt();
				}
				break;

			case "oo.add_time":
				this._addTime();
				this.resetTimeout();
				break;

			case "oo.acknowledge_payload":
				this._acknowledgePayload();
				this.resetTimeout();
				break;

			case "cmd":
				// FIXME: The following translation (from content to content.data) should be performed in message-translator.js, but we're unable to do so because the data isn't downloaded from Redis until after message-translator is run.  Is there a more elegant place to put this?  Maybe all message translation should happen here in octave-session.js instead?
				content = content.data || "";
				if (typeof content !== "string") {
					this._log.error("content is not a string:", content);
					break;
				}
				this._startCountdown();
				this.resetTimeout();
				this._appendToSessionLog(name, content);
				// Split the command into individual lines and send them to Octave one-by-one.
				content.split("\n").forEach((line) => {
					this._sendMessageToHost(name, line);
				});
				break;

			case "user-info":
				if (content && content.user) {
					this._startAutoCommitLoop();
					this._legalTime = content.user.legalTime;
					this._payloadLimit = content.user.payloadLimit;
					this._countdownExtraTime = content.user.countdownExtraTime;
					this._countdownRequestTime = content.user.countdownRequestTime;
				}
				if (content.bucketId && !content.bucket) {
					// For backwards compatibility
					content.bucket = {
						bucket_id: content.bucketId,
						butype: "readonly",
					};
				}
				if (content.bucket) {
					if (!content.bucket.butype) {
						this._log.error("butype not present in bucket", content);
						content.bucket.butype = "readonly";
					}
					this._sendMessageToFiles("bucket-info", {
						id: content.bucket.bucket_id,
						legalTime: this._legalTime, // For backwards compatibility
						readonly: content.bucket.butype === "readonly",
					});
				} else {
					this._sendMessageToFiles(name, content);
				}
				break;

			case "oo.create_bucket":
				this._createBucket(content);
				break;

			// Messages to forward to the file manager
			case "list":
			case "refresh":
			case "commit":
			case "save":
			case "rename":
			case "delete":
			case "binary":
			case "read-delete-binary":
			case "siofu_start":
			case "siofu_progress":
			case "siofu_done":
				this._sendMessageToFiles(name, content);
				break;

			// Messages to forward to the Octave host
			case "request-input-answer":
			case "request-url-answer":
			case "confirm-shutdown-answer":
			case "prompt-new-edit-file-answer":
			case "debug-cd-or-addpath-error-answer":
				this._sendMessageToHost(name, content);
				break;

			case "message-dialog-answer":
			case "question-dialog-answer":
			case "list-dialog-answer":
			case "input-dialog-answer":
			case "file-dialog-answer": {
				const expected = name.replace(/-answer$/, "");
				if (this._pendingDialog !== expected) {
					this._mlog.debug("Ignoring dialog answer with no matching pending dialog:", name);
					break;
				}
				this._pendingDialog = null;
				this._startCountdown();
				this.resetTimeout();
				this._sendMessageToHost(name, content);
				break;
			}

			// Unknown messages
			default:
				this._log.debug("Message ignored:", name);
				break;
		}
	}

	_handleMessage(name, content) {
		// Check for message throttling, except for "out" and "err" messages, which are throttled via payload, and "siofu_chunk", which the upload library sends for every chunk that the client sends.  Web clients that don't wait for it send chunks fast enough to hit the limit.
		if (name !== "out" && name !== "err" && name !== "siofu_chunk") this._checkThrottle();

		// Special pre-processing of a few events here
		switch (name) {
			case "show-static-plot":
				// Convert PNG file links to embedded base 64 data
				if (this._convertPlotImages(content)) return;
				break;

			case "deleted-binary":
				// If we're waiting for any binary files, capture them here rather than sending them downstream
				if (this._onDeletedBinary(content)) return;
				break;

			case "edit-file":
				// This message arrives twice.  Octave sends it first, with only "file", when the user runs "edit".  The client may not know the file yet, because Octave may have just created it, so the message is not forwarded.  Instead, the file manager reads the file and sends "edit-file" again with "filename" and the content, and that one goes to the client.
				if (content.filename === undefined) return this._openEditedFile(content.file);
				break;

			case "display-warning":
				var opWarningMatch = /(the '.*' operator)/.exec(content.message);
				if (opWarningMatch) {
					if (this._suppressedWarningsStore[opWarningMatch[0]]) {
						this._mlog.trace("Suppressed duplicate warning:", content.id);
						return;
					}
					this._suppressedWarningsStore[opWarningMatch[0]] = true;
				}
				name = "err";
				content = content.formatted;
				break;

			case "request-url":
				// Not sent downstream, because it can contain credentials
				this._handleRequestUrl(content);
				return;

			case "display-exception":
				name = "err";
				content = content.ee_str;
				break;

			default:
				break;
		}
		if (name === "err") {
			// Filter out some error messages
			if (/warning: readline is not linked/.test(content)) return;
			if (/warning: docstring file/.test(content)) return;
			if (/error: unable to open .+macros\.texi/.test(content)) return;
			if (/^\/tmp\/octave-help-/.test(content)) return;
			if (/built-in-docstrings' not found/.test(content)) return;
		}
		if (/^multi-binary:[\w-]+$/.test(name)) return;

		// Forward remaining events downstream
		this.emit("message", name, content);
		this.emit(`msg:${name}`, content);

		// Special post-processing of a few more events here
		switch (name) {
			case "request-input":
				// The prompt can already be on its way when the output is paused.  Resume before ending the countdown, which resuming starts.
				this._continueIfPaused();
				this._endCountdown();
				this.resetTimeout();
				this._resetPayload();
				break;

			case "err":
			case "out":
				this._appendToPayload(content);
				this._appendToSessionLog(name, content);
				break;

			case "change-directory":
				this._octaveCwd = content.dir;
				break;

			// UNIMPLEMENTED FEATURES REQUIRING RESPONSE:
			case "confirm-shutdown":
				this._sendMessageToHost("confirm-shutdown-answer", true);
				break;
			case "prompt-new-edit-file":
				this._sendMessageToHost("prompt-new-edit-file-answer", true);
				break;
			case "message-dialog":
			case "question-dialog":
			case "list-dialog":
			case "input-dialog":
			case "file-dialog":
				if (this._pendingDialog) {
					this._log.warn("Received dialog while another is pending; cancelling previous", { previous: this._pendingDialog, next: name });
					this._cancelPendingDialog();
				}
				this._pauseForDialog(name);
				break;
			case "debug-cd-or-addpath-error":
				this._sendMessageToHost("debug-cd-or-addpath-error-answer", 0);
				break;

			default:
				break;
		}
	}

	// Asks the file manager to send the client a file that the user passed to "edit"
	_openEditedFile(file) {
		// Octave sends a path that is absolute or relative to its working directory.  The file manager and the client need one relative to the user's home directory.
		const home = this._getOctaveHome();
		const pathname = path.resolve(this._octaveCwd || home, file);
		if (!pathname.startsWith(home + path.sep)) return this._log.warn("Edited file is not in the home directory:", pathname);
		this._sendMessageToFiles("read-and-open-file", { file, filename: path.relative(home, pathname) });
	}

	_handleError(err) {
		if (err) this._log.error(err);
	}

	// Octave expects the file names, the folder with a slash at the end, and the number of the file type filter.  An empty name means that the user cancelled.
	_getFileDialogAnswer({ multimode, filename, pathname }) {
		// "create" is uiputfile, which "edit" uses to confirm the name of a new file.  Accept the suggested name.
		if (multimode === "create" && filename) return [filename, path.join(pathname, "/"), "1"];
		return ["", "", "0"];
	}
}

module.exports = OctaveSession;
