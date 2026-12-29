import { describe, expect, it, vi } from "vitest";
import { importSubscriptionFromUrl, type SourceImportTransportRequest, type SourceImportTransportResult } from "./source-import";

const ss = "{name: ss, type: ss, server: local.subboost.test, port: 443, cipher: aes-128-gcm, password: secret}";
const anytls = "{name: tls, type: anytls, server: local.subboost.test, port: 8443, password: pass, alpn: [h2], client-fingerprint: chrome}";

describe("bounded complete snapshot import", () => {
  it("ignores usage on HTTP success pages without usable nodes", async () => {
    const fetchText = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: "<html>Sign in</html>", headers: { "subscription-userinfo": "total=99999" } })
      .mockResolvedValueOnce({ ok: true, content: `proxies: [${ss}]`, headers: { "subscription-userinfo": "total=20000" } })
      .mockResolvedValueOnce({ ok: true, content: `proxies: [${ss}, ${anytls}]`, headers: { profile: "full" } });
    const result = await importSubscriptionFromUrl(
      { url: "https://local.subboost.test/sub" },
      { fetchText, userAgents: ["login", "partial", "full"] }
    );
    expect(result).toMatchObject({
      ok: true, content: `proxies: [${ss}, ${anytls}]`,
      headers: { profile: "full", "subscription-userinfo": "total=20000" },
    });
    expect(fetchText).toHaveBeenCalledTimes(3);
  });

  it.each([
    [undefined, undefined, "upload=2000; total=8000"],
    ["invalid", "total=oops", "upload=2000; total=8000"],
    ["upload=3000; total=9000", " ", "upload=3000; total=9000"],
    ["upload=3000; total=9000", "upload=0; total=6000", "upload=0; total=6000"],
    ["expire=1900000000", "upload=1000", "upload=1000; total=8000; expire=1900000000"],
    ["total=1500", undefined, "total=1500"],
    ["total=1500", "expire=1900000000", "total=1500; expire=1900000000"],
    ["total=9000;upload=3000", "total=5", "total=9000;upload=3000"],
  ])("keeps the winning content paired while resolving %s with %s", async (winning, supplemental, expected) => {
    const fetchText = vi.fn(async ({ purpose, userAgent }: SourceImportTransportRequest) => {
      const headers: Record<string, string> = { "Content-Type": userAgent };
      if (purpose === "userinfo") {
        headers["subscription-userinfo"] = supplemental ?? "";
        return { ok: true, headers: {
          ...headers, "plan-name": "Plan", "Profile-Web-Page-Url": "https://local.subboost.test/plan",
        } };
      }
      if (userAgent === "full") {
        if (winning) headers["subscription-userinfo"] = winning;
        return { ok: true, content: `proxies: [${ss}, ${anytls}]`, headers };
      }
      return { ok: userAgent !== "failed", content: `proxies: [${ss}]`, headers: {
        ...headers, "x-content": "other", "plan-name": "Other",
        "Subscription-Userinfo": userAgent === "failed" ? "total=30000" : "upload=2000; total=8000",
      } };
    });
    const result = await importSubscriptionFromUrl({
      url: "https://local.subboost.test/sub", userinfoUserAgent: supplemental ? "usage" : undefined,
    }, { fetchText, userAgents: ["failed", "full", "partial"] });
    expect(result).toMatchObject({ ok: true, content: `proxies: [${ss}, ${anytls}]` });
    if (!result.ok) return;
    expect(result.headers).toEqual({
      "content-type": "full", "subscription-userinfo": expected,
      ...(supplemental ? { "plan-name": "Plan", "profile-web-page-url": "https://local.subboost.test/plan" } : {}),
    });
    expect(fetchText).toHaveBeenCalledTimes(supplemental ? 4 : 3);
  });

  it("retains earlier usage when a later profile wins and the explicit lookup throws", async () => {
    const fetchText = vi.fn(async ({ purpose, userAgent }: SourceImportTransportRequest): Promise<SourceImportTransportResult> => {
      if (purpose === "userinfo") throw new Error("offline");
      if (userAgent === "partial") {
        return { ok: true, content: `proxies: [${ss}]`, headers: { "subscription-userinfo": "total=8000" } };
      }
      return { ok: true, content: `proxies: [${ss}, ${anytls}]`, headers: { "plan-name": "Current" } };
    });
    const result = await importSubscriptionFromUrl({
      url: "https://local.subboost.test/sub", userinfoUrl: "https://local.subboost.test/usage",
    }, { fetchText, userAgents: ["partial", "full"] });
    expect(result).toMatchObject({
      ok: true, content: `proxies: [${ss}, ${anytls}]`,
      headers: { "subscription-userinfo": "total=8000", "plan-name": "Current" },
    });
    expect(fetchText).toHaveBeenCalledTimes(3);
  });

  it("compares clean YAML profiles when an entire protocol is hidden", async () => {
    const fetchText = vi.fn(async ({ userAgent }: SourceImportTransportRequest) => ({
      ok: true,
      content: `proxies: [${ss}${userAgent === "clash-verge/v2.5.2" ? ", " + anytls : ""}]`,
      headers: { profile: userAgent },
    }));
    const result = await importSubscriptionFromUrl({ url: "https://local.subboost.test/sub" }, { fetchText });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.parsedNodes.map((node) => node.type)).toEqual(["ss", "anytls"]);
    expect(result.headers.profile).toBe("clash-verge/v2.5.2");
    expect(fetchText).toHaveBeenCalledTimes(4);
  });

  it("selects richer fields for the same nodes and retains success after failures", async () => {
    const basic = anytls.replace(", alpn: [h2], client-fingerprint: chrome", "");
    const fetchText = vi.fn(async ({ userAgent }: SourceImportTransportRequest) => userAgent === "bad"
      ? { ok: false, error: "timeout" }
      : { ok: true, content: `proxies: [${userAgent === "rich" ? anytls : basic}]` });
    const result = await importSubscriptionFromUrl({ url: "https://local.subboost.test/sub" }, { fetchText, userAgents: ["basic", "rich", "bad"] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.parsedNodes[0]).toMatchObject({ alpn: ["h2"], "client-fingerprint": "chrome" });
  });

  it("caps custom candidates, preserves byte limits and keeps success after thrown requests", async () => {
    const fetchText = vi.fn(async ({ userAgent, maxBytes, timeoutMs }: SourceImportTransportRequest) => {
      expect(maxBytes).toBe(1234);
      expect(timeoutMs).toBeGreaterThan(0);
      expect(timeoutMs).toBeLessThanOrEqual(100);
      if (userAgent !== "first") throw new Error("synthetic request failure");
      return { ok: true, content: `proxies: [${ss}]` };
    });
    const result = await importSubscriptionFromUrl({ url: "https://local.subboost.test/sub" }, {
      fetchText, maxBytes: 1234, timeoutMs: 100, userAgents: ["first", "second", "third", "fourth", "fifth", "first"],
    });
    expect(result.ok).toBe(true);
    expect(fetchText).toHaveBeenCalledTimes(4);
  });

  it("does not launch another request or userinfo after the shared deadline", async () => {
    vi.useFakeTimers();
    try {
      const fetchText = vi.fn(async () => {
        vi.advanceTimersByTime(60_000);
        return { ok: true, content: `proxies: [${ss}]` };
      });
      const result = await importSubscriptionFromUrl({ url: "https://local.subboost.test/sub", userinfoUrl: "https://local.subboost.test/info" }, { fetchText });
      expect(result.ok).toBe(true);
      expect(fetchText).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("reports failure when the budget expires before the first request", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValueOnce(0).mockReturnValue(60_000);
    try {
      const fetchText = vi.fn();
      const result = await importSubscriptionFromUrl({ url: "https://local.subboost.test/sub" }, { fetchText });
      expect(result).toMatchObject({ ok: false, error: "获取 url 失败" });
      expect(fetchText).not.toHaveBeenCalled();
    } finally { now.mockRestore(); }
  });

  it("keeps the parse failure when remaining candidates only fail transport", async () => {
    const fetchText = vi.fn().mockResolvedValueOnce({ ok: true, content: "proxies: []" })
      .mockResolvedValue({ ok: false, error: "timeout" });
    expect(await importSubscriptionFromUrl({ url: "https://local.subboost.test/sub" }, { fetchText }))
      .toMatchObject({ ok: false, errorInfo: { category: "parse" } });
    expect(fetchText).toHaveBeenCalledTimes(4);
  });
});
