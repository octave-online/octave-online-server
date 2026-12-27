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

import * as path from "path";

import { ROOT } from "../../../support/paths";

// The copy that front uses, so that the tokens match
// eslint-disable-next-line @typescript-eslint/no-var-requires
const EasyNoPassword = require(path.join(ROOT, "front", "node_modules", "easy-no-password"));

// Belongs in the config as auth.easy.secret
export const TOKEN_SECRET = "integration-tests";

// The link that front would send by email.  Opening it signs in, and creates the account on first use.
export function signInLink(url: string, email: string): Promise<string> {
	return new Promise((resolve, reject) => {
		EasyNoPassword(TOKEN_SECRET).createToken(email, (err: Error|null, token: string) => {
			if (err) reject(err);
			else resolve(`${url}/auth/tok?u=${encodeURIComponent(email)}&t=${token}`);
		});
	});
}
