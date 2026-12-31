import { mocks, node, row } from "./subscription-service.test-helpers";
import { describe, expect, it } from "vitest";
import { buildSubscriptionCacheExpiry, buildSubscriptionFetchCallbacks, generateSubscriptionYaml, refreshSubscription } from "./subscription-service";

describe("local subscription service", () => {
  it("builds fetch callbacks for refresh source imports", async () => {
    const callbacks = buildSubscriptionFetchCallbacks();

    await expect(
      callbacks.fetchUrlNodes({
        id: "source-1",
        type: "url",
        content: "https://local.subboost.test/sub",
        userinfoUrl: "https://local.subboost.test/info",
        userinfoUserAgent: "UA",
      } as any)
    ).resolves.toEqual({
      ok: true,
      nodes: [node("Imported")],
      errors: [],
      headers: { "subscription-userinfo": "upload=1; total=2048" },
    });

    mocks.importSourceUrlDirect.mockResolvedValueOnce({
      ok: false,
      responseStatus: 500,
      error: "HTTP 500",
      publicReason: "HTTP 500",
      errorInfo: { category: "network" },
    });
    await expect(callbacks.fetchUrlNodes({ id: "bad", type: "url", content: "https://203.0.113.21" } as any)).resolves.toMatchObject({
      ok: false,
      responseStatus: 500,
      error: "HTTP 500",
    });

    await expect(callbacks.fetchUrlUserInfo({ id: "source-1", type: "url", content: "", useProxyProviders: true, userinfoUrl: "x" })).resolves.toEqual({
      "subscription-userinfo": "upload=1; total=2048",
    });

    await callbacks.fetchUrlNodes({ id: "source-2", type: "url", content: "https://local.subboost.test/sub" } as any);
    expect(mocks.importSourceUrlDirect).toHaveBeenLastCalledWith({ url: "https://local.subboost.test/sub" });

    mocks.importSourceUrlDirect.mockResolvedValueOnce({
      ok: false,
      error: "network",
      errorInfo: { category: "network" },
    });
    await expect(callbacks.fetchUrlNodes({ id: "bad-2", type: "url", content: "https://203.0.113.21" } as any)).resolves.toEqual({
      ok: false,
      nodes: [],
      responseStatus: undefined,
      error: "network",
      errorInfo: { category: "network" },
      publicReason: undefined,
    });
  });

  it("refreshes subscriptions and persists successful snapshots", async () => {
    expect(buildSubscriptionCacheExpiry(new Date("2026-06-01T00:00:00.000Z")).toISOString()).toBe(
      "2026-06-01T01:00:00.000Z"
    );

    await expect(refreshSubscription("owner-1", "sub-1")).resolves.toEqual({
      ok: true,
      body: { ok: true, nodeCount: 1 },
    });
    expect(mocks.prisma.$transaction).toHaveBeenCalled();
    expect(mocks.prisma.subscriptionAutoUpdateState.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          nodeQuotaFailureCount: 0,
          lastNodeQuotaExceededAt: null,
          lastNodeQuotaActual: null,
          lastNodeQuotaLimit: null,
        }),
      })
    );

    mocks.prisma.subscription.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(refreshSubscription("owner-1", "sub-1")).resolves.toEqual({
      ok: false,
      response: {
        body: {
          error: "Subscription changed while refresh was in progress.",
          code: "SUBSCRIPTION_CHANGED",
        },
        status: 409,
      },
    });

    mocks.prepareRefreshCacheResult.mockReturnValueOnce({ ok: false, reason: "too_many_nodes" });
    await expect(refreshSubscription("owner-1", "sub-1")).resolves.toEqual({
      ok: false,
      response: { error: "refresh failed" },
    });

    mocks.prisma.subscription.findFirst.mockResolvedValueOnce(null);
    await expect(refreshSubscription("owner-1", "missing")).resolves.toBeNull();
  });

  it("generates YAML and updates access time when a subscription has nodes or proxy providers", async () => {
    await expect(generateSubscriptionYaml("token-1")).resolves.toMatchObject({
      yaml: "mixed-port: 7890\n",
      name: "Saved",
      subscriptionInfo: { upload: 2048, total: 4096 },
      cacheExpirySeconds: 3600,
      autoUpdateIntervalSeconds: 86400,
      isAdmin: true,
    });
    expect(mocks.buildGenerateOptionsFromConfig).toHaveBeenCalledWith(
      expect.objectContaining({ sources: expect.any(Array) }),
      expect.objectContaining({ nodes: [expect.objectContaining({ name: "Node" })], proxyProviders: null })
    );
    expect(mocks.prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: "sub-1" },
      data: { lastAccessedAt: expect.any(Date) },
    });

    mocks.prisma.subscription.findUnique.mockResolvedValueOnce(null);
    await expect(generateSubscriptionYaml("missing")).resolves.toBeNull();

    mocks.prisma.subscription.findUnique.mockResolvedValueOnce(
      row({ encryptedNodes: JSON.stringify([]), encryptedConfig: JSON.stringify({}) })
    );
    mocks.buildProxyProvidersFromConfig.mockReturnValueOnce(null);
    await expect(generateSubscriptionYaml("empty")).resolves.toBeNull();

    mocks.prisma.subscription.findUnique.mockResolvedValueOnce(
      row({ encryptedNodes: JSON.stringify([]), encryptedConfig: JSON.stringify({ proxyProviders: { provider: {} } }) })
    );
    mocks.buildProxyProvidersFromConfig.mockReturnValueOnce({ provider: { url: "https://local.subboost.test/provider.yaml" } });
    await expect(generateSubscriptionYaml("provider-only")).resolves.toMatchObject({ yaml: "mixed-port: 7890\n" });
  });
});
