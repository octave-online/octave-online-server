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

const VERIFY_URL = "https://www.google.com/recaptcha/api/siteverify";
const TIMEOUT = 10000;

// Checks the "g-recaptcha-response" field of a form.  Resolves with a list of error codes, which is empty if the user passed.
export async function verifyRecaptcha(secret: string, response: unknown, remoteip: string|undefined): Promise<string[]> {
	if (!response) return ["missing-input-response"];
	if (typeof response !== "string") return ["invalid-input-response"];
	const form = new URLSearchParams({ secret, response });
	if (remoteip) form.set("remoteip", remoteip);
	try {
		const res = await fetch(VERIFY_URL, { method: "POST", body: form, signal: AbortSignal.timeout(TIMEOUT) });
		if (!res.ok) return ["http-error", String(res.status)];
		const body = await res.json();
		if (body.success === true) return [];
		const errorCodes = body["error-codes"];
		return Array.isArray(errorCodes) && errorCodes.length > 0 ? errorCodes : ["unknown-error"];
	} catch(err) {
		return ["request-error", String(err)];
	}
}
