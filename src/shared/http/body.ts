import { AppError } from "@/shared/errors/app-error";

/**
 * Reads the request body as raw bytes while enforcing a hard size limit.
 * The raw bytes are needed for webhook signature verification, and the limit
 * stops a client from streaming an unbounded body into memory.
 */
export async function readRawBody(request: Request, maxBytes: number): Promise<Buffer> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    throw new AppError("payload_too_large", "Request body is too large");
  }
  if (!request.body) return Buffer.alloc(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new AppError("payload_too_large", "Request body is too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function parseJson(raw: Buffer | string): unknown {
  try {
    return JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8"));
  } catch {
    throw new AppError("bad_request", "Body must be valid JSON");
  }
}

/** Reads a small JSON body (default 16 KB) from a browser/API request. */
export async function readJsonBody(request: Request, maxBytes = 16 * 1024): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new AppError("unsupported_media_type", "Content-Type must be application/json");
  }
  return parseJson(await readRawBody(request, maxBytes));
}
