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

// A private MongoDB.  mongodb-memory-server-core downloads it on first use and keeps it for later runs.
// Set MONGOMS_SYSTEM_BINARY to use an installed mongod instead.
// "node dist/integration-front/src/support/mongo.js" only downloads it.

import * as fs from "fs";
import * as path from "path";
import { Db, MongoClient } from "mongodb";
import { MongoBinary } from "mongodb-memory-server-core";

import { Proc } from "../../../support/processes";
import { getFreePort } from "../../../support/redis";

const DB_NAME = "oo";

export class Mongo {
	private constructor(public readonly proc: Proc, private readonly port: number, private readonly client: MongoClient) {}

	public static async start(dir: string, onUnexpectedExit: (proc: Proc) => void): Promise<Mongo> {
		const command = await MongoBinary.getPath();
		const port = await getFreePort();
		const dbPath = path.join(dir, "mongo");
		fs.mkdirSync(dbPath);
		const proc = new Proc("mongod", command, [
			"--port", String(port),
			"--bind_ip", "127.0.0.1",
			"--dbpath", dbPath,
			"--wiredTigerCacheSizeGB", "0.25"
		], process.env, onUnexpectedExit);
		try {
			await proc.waitForOutput(/Waiting for connections/);
			return new Mongo(proc, port, await MongoClient.connect(`mongodb://127.0.0.1:${port}/`));
		} catch(err) {
			proc.dumpLog();
			await proc.stop();
			throw err;
		}
	}

	public get config() {
		return { hostname: "127.0.0.1", port: this.port, db: DB_NAME };
	}

	public get db(): Db {
		return this.client.db(DB_NAME);
	}

	public async stop(): Promise<void> {
		await this.client.close();
		await this.proc.stop();
	}
}

if (require.main === module) {
	MongoBinary.getPath().catch((err) => {
		// eslint-disable-next-line no-console
		console.error(err);
		process.exit(1);
	});
}
