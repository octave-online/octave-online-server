/*
 * Copyright © 2019, Octave Online LLC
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

// Centralized logger definition for most OO projects.

let shared_gcp;
let writeStackdriverLog = function(...args) {
	if (shared_gcp === undefined) {		
		try {
			const gcp = require("./gcp/index");
			if (typeof gcp.writeLog !== "function") {
				// Only partly loaded (circular require), so skip this entry and try again later.
				return;
			}
			shared_gcp = gcp;
		} catch(e) {
			shared_gcp = null;
			debugLogger("oo:logger").info("GCP logging disabled:", e.message);
		}
		if (shared_gcp) {
			debugLogger("oo:logger").info("GCP logging enabled");
		}
	}
	if (!shared_gcp) {
		return;
	}
	shared_gcp.writeLog(...args);
};

// Use debug-logger with all logs going to stderr
const debugLogger = require("debug-logger").config({
	levels: {
		trace: { fd: 2 },
		debug: { fd: 2 },
		log: { fd: 2 },
		info: { fd: 2 },
		warn: { fd: 2 },
		error: { fd: 2 }
	}
});

process.on("unhandledRejection", (reason, promise) => {
	debugLogger("oo:unhandledRejection").error("Unhandled Rejection at:", promise, "reason:", reason);
	writeStackdriverLog("error", "unhandledRejection", [promise, reason]);
});

// debug-logger throws on a large object that has no prototype, such as Express 5's req.query.
function printable(args) {
	return args.map((arg) => arg && typeof arg === "object" && Object.getPrototypeOf(arg) === null ? { ...arg } : arg);
}

module.exports = function(id) {
	const impl = debugLogger("oo:" + id);
	return {
		/** Trace: low-level operational details */
		trace: (...args) => {
			impl.trace(...printable(args));
			// don't log to stackdriver
		},

		/** Debug: information related to app health */
		debug: (...args) => {
			impl.debug(...printable(args));
			writeStackdriverLog("debug", id, args);
		},

		/** Log: uncategorized messages from another source */
		log: (...args) => {
			impl.log(...printable(args));
			// don't log to stackdriver
		},

		/** Info: changes to an application state */
		info: (...args) => {
			impl.info(...printable(args));
			writeStackdriverLog("info", id, args);
		},

		/** Warn: unusual state, but not an error */
		warn: (...args) => {
			impl.warn(...printable(args));
			writeStackdriverLog("warning", id, args);
		},

		/** Error: unexpected state */
		error: (...args) => {
			impl.error(...printable(args));
			writeStackdriverLog("error", id, args);
		},
	};
};
