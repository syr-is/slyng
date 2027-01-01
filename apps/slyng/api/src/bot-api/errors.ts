import { Metadata, status } from '@grpc/grpc-js';
import { GRANT_ERRORS, type GrantErrorCode } from '@slyng/key-trees';
import type { HttpReply } from './loopback';

/** What a gRPC call ends with when it fails. */
export class CallError extends Error {
	constructor(
		readonly code: status,
		readonly details: string,
		readonly metadata = new Metadata()
	) {
		super(details);
	}
}

export function tooMany(waitMs: number, details = 'Too many requests'): CallError {
	const metadata = new Metadata();
	metadata.set('retry-after-ms', String(Math.ceil(waitMs)));
	return new CallError(status.RESOURCE_EXHAUSTED, details, metadata);
}

const CODES: Record<number, status> = {
	400: status.INVALID_ARGUMENT,
	401: status.UNAUTHENTICATED,
	403: status.PERMISSION_DENIED,
	404: status.NOT_FOUND,
	409: status.ALREADY_EXISTS,
	410: status.NOT_FOUND,
	413: status.INVALID_ARGUMENT,
	422: status.INVALID_ARGUMENT,
	502: status.UNAVAILABLE,
	503: status.UNAVAILABLE,
	504: status.DEADLINE_EXCEEDED
};

type ErrorBody = {
	message?: string | string[];
	retry_after?: number;
	missing?: string;
	code?: string;
	reason?: string;
	errors?: { path?: (string | number)[]; message?: string }[];
};

/** An HTTP refusal as a gRPC one, with the same words. */
export function fromHttp({ status: http, data }: HttpReply): CallError {
	const body = (data ?? {}) as ErrorBody;
	const message = [body.message ?? 'Something went wrong'].flat().join('; ');
	if (http === 429) return tooMany((body.retry_after ?? 1) * 1000, message);
	const issues = (body.errors ?? [])
		.slice(0, 5)
		.map(({ path = [], message: text = '' }) => [path.join('.'), text].filter(Boolean).join(': '));
	const metadata = new Metadata();
	if (body.missing) metadata.set('missing-permission', body.missing);
	const code = body.code as GrantErrorCode | undefined;
	if (code && Object.hasOwn(GRANT_ERRORS, code)) {
		metadata.set('slyng-error', code);
		if (body.reason) metadata.set('slyng-error-reason', body.reason);
		return new CallError(status[GRANT_ERRORS[code].grpc], message, metadata);
	}
	if (body.code) metadata.set('error-code', body.code);
	return new CallError(
		CODES[http] ?? (http >= 500 ? status.INTERNAL : status.INVALID_ARGUMENT),
		[message, issues.join('; ')].filter(Boolean).join(': ').slice(0, 1000),
		metadata
	);
}
