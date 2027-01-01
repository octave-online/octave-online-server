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

import Ajv, { ValidateFunction } from "ajv";

import { logger } from "./shared_wrap";

// Limits for what one client can write to the log
const MAX_LOG_LINES = 20;
const MAX_LOGGED_FIELDS = 10;
const MAX_LOGGED_NAME_LENGTH = 40;

const STRING = { type: "string" };
const NUMBER = { type: "number" };
const INTEGER = { type: "integer" };
const BOOLEAN = { type: "boolean" };
const OBJECT = { type: "object" };
const TIME = { type: ["number", "string"] };
const ANY = {};

// Node.js throws an exception for a path with a null byte
const FILENAME = { type: "string", pattern: "^[^\\u0000]*$" };

type Fields = Record<string, object>;

interface MessageSchema {
	type: string;
	properties: Fields;
	required: string[];
	additionalProperties: boolean;
}

// Schema for the data of one message.  Optional fields can be missing or null.
function fields(required: Fields, optional: Fields = {}): MessageSchema {
	return {
		type: "object",
		properties: {
			...required,
			...Object.fromEntries(Object.entries(optional).map(([name, schema]) => {
				return [name, { anyOf: [schema, { type: "null" }] }];
			}))
		},
		required: Object.keys(required),
		additionalProperties: false
	};
}

// JSON Schemas for all messages that the client can send.  Messages that are not listed here are ignored.
// When a message in the web client changes, change it here and in test/integration-front/src/client-messages.test.ts too.
// Anyone can send anything, and unexpected data can end this process or the back server's, or change the meaning of a database query.
const SCHEMAS: Record<string, MessageSchema> = {
	//// Messages for the front server ////

	"init": fields({}, { action: STRING, info: STRING, sessCode: STRING, skipCreate: BOOLEAN, flavor: STRING }),
	"enroll": fields({ program: STRING }),
	"update_students": fields({}, { program: STRING }),
	"oo.unenroll_student": fields({ userId: STRING }),
	"oo.reenroll_student": fields({ userId: STRING, program: STRING }),
	"oo.ping": fields({ startTime: TIME }),
	"oo.toggle_sharing": fields({ enabled: BOOLEAN }),
	"oo.reconnect": fields({}),
	// An empty password removes the password
	"oo.set_password": fields({ new_pwd: STRING }),
	"oo.create_bucket": fields(
		{ filenames: { type: "array", items: FILENAME }, butype: STRING, shortlink: STRING },
		{ main: STRING, base_bucket_id: STRING }
	),
	"oo.delete_bucket": fields({ bucket_id: STRING }),
	"oo.change_bucket_shortlink": fields({ new_shortlink: STRING }, { old_shortlink: STRING }),
	"oo.flavor_upgrade": fields({ flavor: STRING }),
	"oo.generate_zip": fields({}),
	// Only logged
	"oo.gtag_status": fields({}, { gtagUrl: ANY, dataLayer: ANY }),

	//// Messages for the workspace ////

	"ot.change": fields({ docId: STRING, rev: INTEGER, op: { type: "array", items: { type: ["string", "integer"] } } }),
	"ot.cursor": fields({ docId: STRING }, { cursor: fields({}, { position: NUMBER, selectionEnd: NUMBER }) }),

	//// Messages for the back server ////

	"signal": fields({}),
	"data": fields({ data: STRING }),
	"list": fields({}),
	"refresh": fields({}),
	"save": fields({ filename: FILENAME, content: STRING }),
	"rename": fields({ filename: FILENAME, newname: FILENAME }),
	"delete": fields({ filename: FILENAME }),
	"binary": fields({ filename: FILENAME }),
	"oo.add_time": fields({}),
	"oo.acknowledge_payload": fields({}),

	// From socketio-file-upload.  The server side uses the ID as a property name, and allocates as many bytes as a numeric content says.
	"siofu_start": fields({ id: INTEGER, name: FILENAME }, { mtime: TIME, meta: OBJECT, size: NUMBER, encoding: STRING }),
	"siofu_progress": fields({ id: INTEGER, content: STRING }, { size: NUMBER, start: NUMBER, end: NUMBER, base64: BOOLEAN }),
	"siofu_done": fields({ id: INTEGER }, { interrupt: BOOLEAN })
};

const ajv = new Ajv({ allowUnionTypes: true, removeAdditional: true });
const validators = new Map<string, ValidateFunction>(
	Object.entries(SCHEMAS).map(([name, schema]) => [name, ajv.compile(schema)])
);

// Makes the name of a message or field from the client safe to log.
function printableName(name: string): string {
	const printable = name.slice(0, MAX_LOGGED_NAME_LENGTH).replace(/[^\w.-]/g, "?");
	return name.length > MAX_LOGGED_NAME_LENGTH ? printable + "..." : printable;
}

function unknownFields(name: string, data: unknown): string[] {
	if (!data || typeof data !== "object" || Array.isArray(data)) return [];
	const known = SCHEMAS[name].properties;
	return Object.keys(data).filter((field) => !Object.prototype.hasOwnProperty.call(known, field));
}

// Checks the messages from one client.  Logs each problem once, without the values of fields, since they can be private.
export class ClientMessageValidator {
	private logged = new Set<string>();

	constructor(private socketId: string) {}

	// Returns the data of a message from the client, without unknown fields, or null if the message is invalid.
	public validate(name: unknown, data: unknown): any|null {
		if (typeof name !== "string") {
			this.logOnce("Ignoring message without a name from client");
			return null;
		}
		data = data ?? {};
		const validate = validators.get(name);
		if (!validate) {
			this.logOnce("Ignoring unknown message from client: " + printableName(name));
			return null;
		}
		const removed = unknownFields(name, data);
		if (removed.length) {
			const more = removed.length - MAX_LOGGED_FIELDS;
			this.logOnce(`Removing unknown fields from client message: ${name}: ${removed.slice(0, MAX_LOGGED_FIELDS).map(printableName).join(", ")}${more > 0 ? ` and ${more} more` : ""}`);
		}
		if (!validate(data)) {
			this.logOnce(`Ignoring invalid message from client: ${name} ${ajv.errorsText(validate.errors)}`);
			return null;
		}
		return data;
	}

	private logOnce(message: string): void {
		if (this.logged.size > MAX_LOG_LINES || this.logged.has(message)) return;
		if (this.logged.size === MAX_LOG_LINES) message = "Not logging more problems with messages from this client";
		this.logged.add(message);
		logger("client-messages:" + this.socketId).warn(message);
	}
}
