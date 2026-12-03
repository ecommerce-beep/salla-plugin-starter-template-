/**
 * Typed application errors. `message` is always safe to show to API clients;
 * internal detail goes in `cause` and is only logged (after redaction).
 */
export type ErrorCode =
  | "bad_request"
  | "validation_failed"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "payload_too_large"
  | "unsupported_media_type"
  | "rate_limited"
  | "not_configured"
  | "not_implemented"
  | "reauthorization_required"
  | "upstream_error"
  | "internal_error";

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  validation_failed: 422,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429,
  not_configured: 503,
  not_implemented: 501,
  reauthorization_required: 409,
  upstream_error: 502,
  internal_error: 500,
};

export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: { cause?: unknown; details?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "AppError";
    this.status = STATUS[code];
    this.details = options?.details;
  }

  readonly details: unknown;
}

export const isAppError = (e: unknown): e is AppError => e instanceof AppError;
