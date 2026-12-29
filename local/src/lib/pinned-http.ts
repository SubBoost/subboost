import { isIP } from "node:net";
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

export class ResponseTooLargeError extends Error {
  constructor() {
    super("Subscription response exceeds the configured byte limit");
    this.name = "ResponseTooLargeError";
  }
}

export type DirectHttpResponse = {
  status: number;
  headers: Record<string, string>;
  content: string;
  contentBytes?: Uint8Array;
};

function normalizeHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  return out;
}

function responseDecoder(response: IncomingMessage) {
  const encoding = String(response.headers["content-encoding"] || "").trim().toLowerCase();
  if (encoding === "gzip" || encoding === "x-gzip") return createGunzip();
  if (encoding === "deflate") return createInflate();
  if (encoding === "br") return createBrotliDecompress();
  return null;
}

async function readLimitedBodyBytes(response: IncomingMessage, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  const decoder = responseDecoder(response);
  const chunks: Buffer[] = [];
  let total = 0;
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      total += chunk.byteLength;
      if (total > maxBytes) return done(new ResponseTooLargeError());
      chunks.push(chunk);
      done();
    },
  });
  // A premature HTTP close must also stop the decoder, even after it has emitted some bytes.
  await pipeline(decoder ? [response, decoder, sink] : [response, sink], { signal });
  return Buffer.concat(chunks, total);
}

function openPinnedRequest(params: {
  parsed: URL;
  address: string;
  method: "GET" | "HEAD";
  userAgent: string;
  signal: AbortSignal;
}): Promise<IncomingMessage> {
  const requestImpl = params.parsed.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const request = requestImpl({
      protocol: params.parsed.protocol,
      hostname: params.address,
      family: isIP(params.address) || undefined,
      port: params.parsed.port || undefined,
      path: `${params.parsed.pathname}${params.parsed.search}`,
      method: params.method,
      headers: {
        Host: params.parsed.host,
        "User-Agent": params.userAgent,
        Accept: "text/plain, application/yaml, application/x-yaml, */*;q=0.8",
        "Accept-Encoding": "gzip, deflate, br",
        "Cache-Control": "no-cache",
      },
      signal: params.signal,
      ...(params.parsed.protocol === "https:" && !isIP(params.parsed.hostname)
        ? { servername: params.parsed.hostname }
        : {}),
    }, resolve);
    request.once("error", reject);
    request.end();
  });
}

export async function requestPinnedText(params: {
  url: string;
  addresses: readonly string[];
  method: "GET" | "HEAD";
  userAgent: string;
  maxBytes: number;
  signal: AbortSignal;
  rawBytes?: boolean;
}): Promise<DirectHttpResponse> {
  const parsed = new URL(params.url);
  let lastError: unknown = new Error("No validated address is available");
  let response: IncomingMessage | null = null;
  for (const address of params.addresses) {
    try {
      response = await openPinnedRequest({ ...params, parsed, address });
      break;
    } catch (error) {
      lastError = error;
      if (params.signal.aborted) throw error;
    }
  }
  if (!response) throw lastError;

  const headers = normalizeHeaders(response.headers);
  if ((response.statusCode || 0) >= 300 && (response.statusCode || 0) < 400) {
    response.destroy();
    return { status: response.statusCode || 0, headers, content: "" };
  }
  const contentLength = Number(headers["content-length"] || "0");
  if (Number.isFinite(contentLength) && contentLength > params.maxBytes) {
    response.destroy();
    throw new ResponseTooLargeError();
  }
  const status = response.statusCode || 0;
  if (params.method === "HEAD") {
    response.resume();
    return { status, headers, content: "" };
  }
  const bytes = await readLimitedBodyBytes(response, params.maxBytes, params.signal);
  return params.rawBytes
    ? { status, headers, content: "", contentBytes: bytes }
    : { status, headers, content: bytes.toString("utf8") };
}
