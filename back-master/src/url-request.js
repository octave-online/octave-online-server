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

"use strict";

// Turns a "request-url" message from Octave into the arguments for http.request.  The Octave process is not trusted.
// Only Node built-ins may be required here, because the unit tests run without back-master's dependencies.

const url = require("url");
const querystring = require("querystring");

const METHODS = ["GET", "POST", "PUT", "DELETE"];

// These change where the request goes or how it is framed.
const BLOCKED_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "keep-alive", "upgrade", "te", "trailer", "expect"]);

// The same characters that Node accepts
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const INVALID_HEADER_VALUE = /[^\t\x20-\x7e\x80-\xff]/;

function isPlainObject(value) {
	if (value === null || typeof value !== "object") return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function isStringPairs(value) {
	return Array.isArray(value) && value.length % 2 === 0 && value.every((item) => typeof item === "string");
}

function parseUrl(str) {
	// url.parse() prints a deprecation warning, and on some versions of Node.js that warning contains the whole URL, including any password.
	const noDeprecation = process.noDeprecation;
	if (!noDeprecation) process.noDeprecation = true;
	try {
		return url.parse(str);
	} finally {
		if (!noDeprecation) process.noDeprecation = noDeprecation;
	}
}

// Returns an error message, or {protocol, options, body, timeout}.  A null timeout means no deadline.
function buildUrlRequest(content, settings) {
	try {
		return build(content, settings);
	} catch(err) {
		return err.message;
	}
}

function build(content, { urlreadPatterns, urlreadMaxTimeout }) {
	if (!isPlainObject(content)) return "Invalid URL request";
	if (typeof content.url !== "string") return "Invalid URL request: url must be a string";

	// The message of a url.parse() error can contain the whole URL, including any password.
	let urlObj;
	try {
		urlObj = parseUrl(content.url);
	} catch(err) {
		return "Invalid URL";
	}

	// Check if the hostname is legal
	if (urlObj.hostname === null) {
		return "You must specify a URL of the form http://example.com/";
	}
	if (!urlreadPatterns.some((pattern) => new RegExp(pattern).test(urlObj.hostname))) {
		return `The hostname ${urlObj.hostname} is not whitelisted\nfor access by Octave Online. If you think this hostname\nshould be whitelisted, please open a support ticket.`;
	}
	if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
		return `Protocol "${urlObj.protocol}" not supported. Expected "http:"`;
	}

	const { param, action, options } = content;
	if (!isStringPairs(param)) return "Invalid URL request: param must be a list of name and value strings";
	if (typeof action !== "string") return "Invalid URL request: action must be a string";
	const method = action.toUpperCase() || "GET";
	if (!METHODS.includes(method)) return `Unsupported HTTP request method: ${method}`;

	if (options !== undefined && !isPlainObject(options)) return "Invalid URL request: options must be an object";
	const { timeout_ms = 0, user_agent = "", username = "", password = "", header_fields = [] } = options || {};
	if (!Number.isFinite(timeout_ms) || timeout_ms < 0) return "Invalid URL request: timeout_ms must be a non-negative number";
	for (const [key, value] of Object.entries({ user_agent, username, password })) {
		if (typeof value !== "string") return `Invalid URL request: ${key} must be a string`;
	}
	if (!isStringPairs(header_fields)) return "Invalid URL request: header_fields must be a list of name and value strings";
	if (INVALID_HEADER_VALUE.test(user_agent)) return "Invalid characters in the user agent";

	// Convert from the query param list to a query string
	const paramObj = {};
	for (let i=0; i<param.length; i+=2) {
		paramObj[param[i]] = param[i+1];
	}
	const encodedParams = querystring.stringify(paramObj);

	// Keyed by lowercase name, so that the last of two equal headers wins
	const headers = new Map();
	const setHeader = (name, value) => headers.set(name.toLowerCase(), [name, value]);

	let path = urlObj.path;
	let body = "";
	if (method === "GET") {
		const query = urlObj.query ? urlObj.query + "&" + encodedParams : encodedParams;
		path = urlObj.pathname + (query ? "?" + query : "") + (urlObj.hash ? urlObj.hash : "");
	} else {
		setHeader("Content-Type", "application/x-www-form-urlencoded");
		setHeader("Content-Length", Buffer.byteLength(encodedParams));
		body = encodedParams;
	}

	if (user_agent) setHeader("User-Agent", user_agent);
	for (let i=0; i<header_fields.length; i+=2) {
		const name = header_fields[i];
		const value = header_fields[i+1];
		// The name is left out of this message: it could be a whole "Authorization: ..." line, and messages are logged.
		if (!HEADER_NAME.test(name)) return `Invalid HTTP header name in header field ${i/2 + 1}`;
		const lowerName = name.toLowerCase();
		if (BLOCKED_HEADERS.has(lowerName) || lowerName.startsWith("proxy-")) return `The HTTP header ${name} is not allowed`;
		if (INVALID_HEADER_VALUE.test(value)) return `Invalid characters in the value of HTTP header ${name}`;
		setHeader(name, value);
	}

	return {
		protocol: urlObj.protocol,
		options: {
			protocol: urlObj.protocol,
			hostname: urlObj.hostname,
			port: urlObj.port,
			path,
			method,
			// Node ignores this if there is an Authorization header.
			auth: username ? `${username}:${password}` : urlObj.auth,
			headers: Object.fromEntries(headers.values())
		},
		body,
		timeout: options ? Math.min(timeout_ms || urlreadMaxTimeout, urlreadMaxTimeout) : null
	};
}

module.exports = buildUrlRequest;
