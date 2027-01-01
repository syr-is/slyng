import { brotliDecompressSync } from 'node:zlib';
import type { ServiceError } from '@grpc/grpc-js';
import { instantiate } from './core/core.js';
import type { Refusal } from './core/interfaces/slyng-bot-core-types';
import { MODULES } from './core/modules';

/**
 * The part that all bot libraries share: packages/rust/slyng-bot-core, as WebAssembly. It decides,
 * signs and checks. Sending, waiting, the time and randomness stay here.
 */
export type Core = ReturnType<typeof instantiate>;

export type { Failure } from './core/interfaces/slyng-bot-core-types';
export type { Ending, Session } from './core/interfaces/slyng-bot-core-live';
export type { Problem } from './core/interfaces/slyng-bot-core-statements';

/** @types/node doesn't know it. */
declare const WebAssembly: { Module: new (bytes: Uint8Array) => object };

let loaded: Core | undefined;

/** Loaded when it is first needed, and there at once: a builder can't wait for it. */
export function core(): Core {
	loaded ??= instantiate(
		(name) => new WebAssembly.Module(brotliDecompressSync(Buffer.from(MODULES[name], 'base64'))),
		{}
	);
	return loaded;
}

/** What the core hands back instead of an answer, if that is what was thrown. */
export function refused<T extends { code: string; message: string }>(error: unknown): T {
	// A real error means that the core itself broke.
	if (error instanceof Error || typeof error !== 'object' || !error) throw error;
	return error as T;
}

export const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

/** An error of gRPC, without what it knows about the request. */
export function refusalOf({ code, details, metadata }: ServiceError): Refusal {
	const said = (name: string) => metadata?.get(name)[0]?.toString();
	return {
		status: code ?? 2,
		details: details ?? '',
		retryAfterMs: said('retry-after-ms'),
		slyngError: said('slyng-error'),
		slyngErrorReason: said('slyng-error-reason'),
		missingPermission: said('missing-permission'),
		errorCode: said('error-code')
	};
}
