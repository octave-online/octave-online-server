import { EventEmitter } from "events";

import * as Shared from "@oo/shared";

export const config = Shared.config;

export interface ILogger {
	trace(...args: any): void;
	debug(...args: any): void;
	log(...args: any): void;
	info(...args: any): void;
	warn(...args: any): void;
	error(...args: any): void;
}

export function logger(id: string): ILogger {
	return Shared.logger(id) as ILogger;
}

export type GetData = (next: (err: Error | null, content: any) => void) => void;

// The generated shared/index.d.ts types every RedisMessenger method as (...args: any[]) => void.
// This declares the parts that the mock uses.
export interface IRedisMessenger extends EventEmitter {
	subscribeToInput(): this;
	subscribeToOutput(): this;
	subscribeToDestroyD(): this;
	subscribeToDestroyU(): this;
	subscribeToExpired(): this;
	enableSessCodeScriptsSync(): this;
	getSessCode(next: (err: Error | null, sessCode: string | null, content: any) => void): void;
	putSessCode(sessCode: string, millisecondBoost: number, content: any): void;
	input(sessCode: string, name: string, content: any): void;
	output(sessCode: string, name: string, content: any): void;
	destroyU(sessCode: string, reason: string): void;
	setLive(sessCode: string): void;
	touchOutput(sessCode: string): void;
}

export function newRedisMessenger(): IRedisMessenger {
	return new Shared.RedisMessenger() as unknown as IRedisMessenger;
}
