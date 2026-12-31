import { afterEach, describe, expect, it, vi } from "vitest";

import { refreshNodeSnapshot } from "./refresh-node-snapshot";

import * as parser from "@subboost/core/parser";

describe("refreshNodeSnapshot", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("records URL failures from message, fetch error, parse error, and default fallback", async () => {
    const fetchUrlNodes = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        nodes: [],
        errorInfo: {
          category: "network",
          message: "HTTP 500",
        },
        responseStatus: 500,
      })
      .mockResolvedValueOnce({
        ok: false,
        nodes: [],
        error: "fetch failed",
      })
      .mockResolvedValueOnce({
        ok: true,
        nodes: [],
        errors: ["parse failed"],
      })
      .mockResolvedValueOnce({
        ok: true,
        nodes: [],
      });

    const result = await refreshNodeSnapshot({
      config: {
        sources: [
          { id: "message", type: "url", content: "https://203.0.113.27/sub" },
          { id: "fetch", type: "url", content: "https://203.0.113.28/sub" },
          { id: "parse", type: "url", content: "https://203.0.113.29/sub" },
          { id: "default", type: "url", content: "https://203.0.113.30/sub" },
        ],
      },
      urls: [],
      storedNodes: [],
      fetchUrlNodes,
    });

    expect(result.failedSources).toEqual([
      expect.objectContaining({ id: "message", errorMessage: "HTTP 500", errorCategory: "network", httpStatus: 500 }),
      expect.objectContaining({ id: "fetch", errorMessage: "fetch failed" }),
      expect.objectContaining({ id: "parse", errorMessage: "parse failed", errorCategory: "parse" }),
      expect.objectContaining({ id: "default", errorMessage: "未解析到可用节点" }),
    ]);
    expect(result.failedSourceCount).toBe(4);
    expect(result.usedUrlFetch).toBe(false);
  });

  it("skips supplemental provider userinfo when no headers are returned", async () => {
    const fetchUrlUserInfo = vi.fn(async () => undefined);

    const result = await refreshNodeSnapshot({
      config: {
        sources: [
          {
            id: "provider",
            type: "url",
            content: "https://203.0.113.31/sub",
            useProxyProviders: true,
            userinfoUrl: "https://203.0.113.31/userinfo",
          },
        ],
      },
      urls: [],
      storedNodes: [],
      fetchUrlNodes: vi.fn(),
      fetchUrlUserInfo,
    });

    expect(fetchUrlUserInfo).toHaveBeenCalledTimes(1);
    expect(result.subscriptionInfo).toEqual({});
    expect(result.detachedSourceCount).toBe(0);
    expect(result.refreshedSourceCount).toBe(0);
  });

  it("records non-Error static parse exceptions with the generic parse message", async () => {
    vi.spyOn(parser, "parseSubscription").mockImplementationOnce(() => {
      throw "bad parser";
    });

    const result = await refreshNodeSnapshot({
      config: {
        sources: [
          {
            id: "static-throw",
            type: "nodes",
            content: "trojan://secret@static.example.com:443#Static",
          },
        ],
      },
      urls: [],
      storedNodes: [],
      fetchUrlNodes: vi.fn(),
    });

    expect(result.failedSources).toEqual([
      expect.objectContaining({
        id: "static-throw",
        errorCategory: "parse",
        errorMessage: "解析失败",
      }),
    ]);
  });
});
