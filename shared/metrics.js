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

const lynx = require("lynx");

const config = require("./config");
const getHostname = require("./hostname");
const log = require("./logger")("metrics");

let shared_gcp;
let writeGoogleMetric = function(...args) {
	if (shared_gcp === undefined) {
		try {
			shared_gcp = require("@oo/shared_gcp");
			log.info("GCP monitoring enabled");
		} catch(e) {
			shared_gcp = null;
			log.info("GCP monitoring disabled:", e);
		}
	}
	if (!shared_gcp) {
		return;
	}
	shared_gcp.writeMetric(...args)
		.then(log.trace)
		.catch(log.error);
};

let _statsdClient;
function writeStatsdGauge(...args) {
	if (_statsdClient === undefined) {
		if (config.statsd.enabled) {
			_statsdClient = new lynx(config.statsd.hostname, config.statsd.port);
			log.info("Statsd monitoring enabled");
		} else {
			_statsdClient = null;
			log.info("Statsd monitoring disabled");
		}
	}
	if (!_statsdClient) {
		return;
	}
	_statsdClient.gauge(...args);
}

module.exports = {
	gauge: function(id, value) {
		writeStatsdGauge(id, value);
		writeGoogleMetric(id, value, {
			hostname: getHostname(),
		});
	}
};
