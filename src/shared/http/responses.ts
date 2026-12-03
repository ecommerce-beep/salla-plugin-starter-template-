import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { AppError, isAppError } from "@/shared/errors/app-error";
import { ConfigError } from "@/shared/config/env";
import { logger as rootLogger, type Logger } from "@/shared/logging/logger";

export interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string[]> };
}

const NO_STORE = { "Cache-Control": "no-store" };

export function json<T>(body: T, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(NO_STORE)) if (!headers.has(k)) headers.set(k, v);
  return Response.json(body, { ...init, headers });
}

function zodFields(error: ZodError): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
}

/**
 * Converts any thrown value into a safe JSON error response.
 * Unknown errors become a generic 500; their details are only logged (redacted).
 */
export function errorResponse(error: unknown, log: Logger = rootLogger): Response {
  if (error instanceof ZodError) {
    return json<ErrorBody>(
      { error: { code: "validation_failed", message: "Request validation failed", fields: zodFields(error) } },
      { status: 422 },
    );
  }
  if (isAppError(error)) {
    if (error.status >= 500 && error.code !== "not_implemented") log.error("request failed", { code: error.code, err: error });
    const headers: HeadersInit = {};
    if (error.code === "rate_limited" && typeof error.details === "number") headers["Retry-After"] = String(error.details);
    return json<ErrorBody>({ error: { code: error.code, message: error.message } }, { status: error.status, headers });
  }
  if (error instanceof ConfigError) {
    // Names of missing variables are logged server-side, not returned to the client.
    log.error("configuration error", { missing: error.missing, err: error });
    return json<ErrorBody>({ error: { code: "not_configured", message: "Service is not configured" } }, { status: 503 });
  }
  log.error("unhandled error", { err: error });
  return json<ErrorBody>({ error: { code: "internal_error", message: "Internal server error" } }, { status: 500 });
}

type Handler<C> = (request: Request, context: C) => Promise<Response>;

/** Wraps a Route Handler so every failure path produces a safe, structured response. */
export function withErrorHandling<C>(name: string, handler: Handler<C>): Handler<C> {
  return async (request, context) => {
    const log = rootLogger.child({ route: name });
    try {
      return await handler(request, context);
    } catch (error) {
      // Let Next.js control-flow errors (prerender bail-out, redirect, notFound) through.
      unstable_rethrow(error);
      return errorResponse(error, log);
    }
  };
}

export { AppError };
