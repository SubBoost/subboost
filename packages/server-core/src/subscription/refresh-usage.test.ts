import { describe, expect, it, vi } from "vitest";
import { refreshNodeSnapshot } from "./refresh-node-snapshot";

const content = "https://local.subboost.test/sub";
const node = { name: "A", type: "direct" } as const;
const usage = { upload: 2000, download: 3000, total: 9000, expire: 1900000000 };
const main = { "subscription-userinfo": "upload=2000; download=3000; total=9000; expire=1900000000" };
const source = { id: "one", type: "url", content, userinfoUrl: content };

describe("traffic by source", () => {
  it("probes only successfully refreshed URLs missing their own usage", async () => {
    const fetchUrlUserInfo = vi.fn(async ({ id }) => id === "second" ? { "subscription-userinfo": "total=30000" } : undefined);
    const result = await refreshNodeSnapshot({
      config: { sources: [
        { id: "first", type: "url", content },
        { id: "second", type: "url", content: content + "2" },
        { ...source, id: "failed", content: content + "3" },
        { id: "empty", type: "url", content: content + "4" },
      ] },
      urls: [], storedNodes: [],
      fetchUrlNodes: vi.fn()
        .mockResolvedValueOnce({ ok: true, nodes: [node], headers: { "subscription-userinfo": "total=20000" } })
        .mockResolvedValueOnce({ ok: true, nodes: [{ ...node, name: "B" }] })
        .mockResolvedValueOnce({ ok: false, nodes: [] })
        .mockResolvedValueOnce({ ok: true, nodes: [] }),
      fetchUrlUserInfo,
    });
    expect(result.subscriptionInfo).toEqual({ total: 50000 });
    expect(result.savedSources.map((item) => item.subscriptionUserInfo?.total)).toEqual([20000, 30000, undefined, undefined]);
    expect(fetchUrlUserInfo).toHaveBeenCalledTimes(1);
    expect(fetchUrlUserInfo).toHaveBeenCalledWith(expect.objectContaining({ id: "second" }));
  });

  it("ignores usage on an empty node response", async () => {
    const result = await refreshNodeSnapshot({
      config: { sources: [source] }, urls: [], storedNodes: [],
      fetchUrlNodes: async () => ({ ok: true, nodes: [], headers: { "subscription-userinfo": "total=99999" } }),
    });
    expect(result.subscriptionInfo).toEqual({});
    expect(result.failedSourceCount).toBe(1);
  });

  it("does not count a cached provider reading without a metadata transport", async () => {
    const result = await refreshNodeSnapshot({
      config: { sources: [{ ...source, useProxyProviders: true, subscriptionUserInfo: usage }] },
      urls: [], storedNodes: [], fetchUrlNodes: vi.fn(),
    });
    expect(result.subscriptionInfo).toEqual({});
    expect(result.savedSources[0].subscriptionUserInfo).toEqual(usage);
  });

  it("overrides only reported fields, adds independent sources and takes the earliest expiry", async () => {
    const fetchUrlUserInfo = vi.fn(async ({ id }) => ({
      "subscription-userinfo": id === "one" ? "upload=0; total=12000" : "total=16000; expire=1800000000",
    }));
    const run = (sources: unknown[]) => refreshNodeSnapshot({
      config: { sources }, urls: [], storedNodes: [],
      fetchUrlNodes: async () => ({ ok: true, nodes: [node], headers: main }),
      fetchUrlUserInfo,
    });
    const first = await run([
      source, { id: "two", type: "url", content: content + "2" },
      { ...source, id: "provider", useProxyProviders: true },
      { id: "text", type: "yaml", content: 'proxies: [{name: "已用流量: 2 MB", type: direct}]' },
    ]);
    expect(first.savedSources[0].subscriptionUserInfo).toEqual({ ...usage, upload: 0, total: 12000 });
    expect(first.subscriptionInfo).toEqual({
      upload: 2000 + 2 * 1024 ** 2, download: 6000, total: 37000, expire: 1800000000,
    });
    expect((await run(first.savedSources)).subscriptionInfo).toEqual(first.subscriptionInfo);
    expect(fetchUrlUserInfo).toHaveBeenCalledTimes(4);
  });

  it.each(["empty", "invalid", "missing", "thrown"])("keeps fresh usage and excludes stale data on %s", async (mode) => {
    const result = await refreshNodeSnapshot({
      config: { sources: [
        source,
        ...["offline", "provider"].map((id) => ({
          ...source, id, subscriptionUserInfo: { total: 99000 }, useProxyProviders: id === "provider",
        })),
      ] },
      urls: [], storedNodes: [],
      fetchUrlNodes: async ({ id }) => id === "one"
        ? { ok: true, nodes: [node], headers: main }
        : { ok: false, nodes: [], error: "offline", headers: main },
      fetchUrlUserInfo: async () => {
        if (mode === "thrown") throw new Error("offline");
        if (mode === "missing") return undefined;
        return { "subscription-userinfo": mode === "invalid" ? "total=oops" : "" };
      },
    });
    expect(result.subscriptionInfo).toEqual(usage);
    expect(result.savedSources.map((item) => item.subscriptionUserInfo)).toEqual([
      usage, { total: 99000 }, { total: 99000 },
    ]);
  });
});
