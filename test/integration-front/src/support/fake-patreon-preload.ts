// Loaded into front with --require, so that requests to Patreon go to the test's server at FAKE_PATREON_URL.

import * as http from "http";
// The object that other modules get from require(), which can be changed
// eslint-disable-next-line @typescript-eslint/no-var-requires
const https = require("https");

const target = new URL(process.env.FAKE_PATREON_URL!);

// simple-oauth2 gets the token with https.request
const realRequest = https.request;
https.request = function(options: any, ...args: any[]) {
	if (options.hostname !== "www.patreon.com") return (realRequest as any).call(https, options, ...args);
	return (http.request as any)({ ...options, protocol: "http:", hostname: target.hostname, port: target.port, agent: undefined }, ...args);
};

// front reads the identity with fetch
const realFetch = globalThis.fetch;
globalThis.fetch = (input: any, init?: any) => {
	return realFetch(String(input).replace("https://www.patreon.com", target.origin), init);
};
