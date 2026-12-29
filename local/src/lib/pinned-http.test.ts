import { createServer, type Server } from "node:http";
import { brotliCompressSync, deflateSync, gzipSync, zstdCompressSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requestPinnedText, ResponseTooLargeError } from "./pinned-http";

describe("pinned local HTTP transport", () => {
  let server: Server;
  let port = 0;
  let observedHost = "";
  const mrs = zstdCompressSync(Buffer.from("MRS\x01\x00"));
  const partial = Buffer.from("ss://partial");
  const bodies: Record<string, Buffer> = {
    gzip: gzipSync(partial),
    br: brotliCompressSync(partial),
    deflate: deflateSync(partial),
    identity: partial,
  };

  beforeAll(async () => {
    server = createServer((request, response) => {
      observedHost = request.headers.host || "";
      const [, scenario, encoding] = (request.url || "").split("/");
      if (scenario === "stall" || scenario === "truncate") {
        const bytes = bodies[encoding];
        response.writeHead(200, {
          "Content-Encoding": encoding,
          "Content-Length": bytes.length,
          Connection: "close",
        });
        response.write(bytes.subarray(0, -1));
        if (scenario === "truncate") response.end();
        return;
      }
      const body = request.url === "/rules.mrs" ? mrs : request.url === "/large" ? "x".repeat(2048) : "ss://node";
      response.writeHead(200, {
        "Content-Type": "text/plain",
        "Content-Encoding": "gzip",
      });
      response.end(gzipSync(body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP test server address");
    port = address.port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  describe.each(Object.keys(bodies))("%s responses", (encoding) => {
    function read(scenario: string, signal: AbortSignal) {
      return requestPinnedText({
        url: `http://local.subboost.test:${port}/${scenario}/${encoding}`,
        addresses: ["127.0.0.1"],
        method: "GET",
        userAgent: "SubBoost Test",
        maxBytes: 1024,
        signal,
      });
    }

    it("rejects a stalled body when the request times out", async () => {
      const signal = AbortSignal.timeout(250);
      await expect(read("stall", signal)).rejects.toThrow();
      expect(signal.aborted).toBe(true);
    }, 3000);

    it("rejects a truncated response without waiting for cancellation", async () => {
      await expect(read("truncate", new AbortController().signal)).rejects.toThrow();
    }, 3000);
  });

  it("connects only to the validated address while preserving the original Host header", async () => {
    const response = await requestPinnedText({
      url: `http://example.test:${port}/ok`,
      addresses: ["127.0.0.1"],
      method: "GET",
      userAgent: "SubBoost Test",
      maxBytes: 1024,
      signal: new AbortController().signal,
    });

    expect(response).toMatchObject({ status: 200, content: "ss://node" });
    expect(observedHost).toBe(`example.test:${port}`);
  });

  it("enforces the limit after response decompression", async () => {
    await expect(requestPinnedText({
      url: `http://example.test:${port}/large`,
      addresses: ["127.0.0.1"],
      method: "GET",
      userAgent: "SubBoost Test",
      maxBytes: 128,
      signal: new AbortController().signal,
    })).rejects.toBeInstanceOf(ResponseTooLargeError);
  });

  it("preserves MRS bytes after decoding HTTP gzip on a pinned connection", async () => {
    const response = await requestPinnedText({
      url: `http://local.subboost.test:${port}/rules.mrs`,
      addresses: ["127.0.0.1"],
      method: "GET",
      userAgent: "SubBoost Test",
      maxBytes: mrs.byteLength,
      signal: new AbortController().signal,
      rawBytes: true,
    });
    expect(response.contentBytes).toEqual(mrs);
  });
});
