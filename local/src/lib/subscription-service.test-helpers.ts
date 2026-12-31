import { beforeEach, vi } from "vitest";
import { type SubscriptionRow } from "./subscription-service";
const mocks = vi.hoisted(() => ({
  generateClashYaml: vi.fn(),
  buildGenerateOptionsFromConfig: vi.fn(),
  getEffectiveTestOptions: vi.fn(),
  buildProxyProvidersFromConfig: vi.fn(),
  prepareRefreshCacheResult: vi.fn(),
  refreshNodeSnapshot: vi.fn(),
  buildManualRefreshFailureResponse: vi.fn(),
  buildManualRefreshSuccessResponseBody: vi.fn(),
  importSourceUrlDirect: vi.fn(),
  fetchSourceUserInfoHeadersDirect: vi.fn(),
  getAppUrl: vi.fn(),
  prisma: {
    subscription: {
      findMany: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    subscriptionAutoUpdateState: { upsert: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@subboost/core/generator", () => ({
  generateClashYaml: mocks.generateClashYaml,
}));

vi.mock("@subboost/core/subscription/config-utils", () => ({
  buildGenerateOptionsFromConfig: mocks.buildGenerateOptionsFromConfig,
  getEffectiveTestOptions: mocks.getEffectiveTestOptions,
}));

vi.mock("@subboost/core/subscription/proxy-providers", () => ({
  buildProxyProvidersFromConfig: mocks.buildProxyProvidersFromConfig,
}));

vi.mock("@subboost/server-core/subscription", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@subboost/server-core/subscription")>();
  return {
    ...actual,
    buildManualRefreshFailureResponse: mocks.buildManualRefreshFailureResponse,
    buildManualRefreshSuccessResponseBody: mocks.buildManualRefreshSuccessResponseBody,
    prepareRefreshCacheResult: mocks.prepareRefreshCacheResult,
    refreshNodeSnapshot: mocks.refreshNodeSnapshot,
  };
});

vi.mock("./crypto", () => ({
  encryptJson: (value: unknown) => JSON.stringify(value),
  decryptJson: (value: string | null | undefined, fallback: unknown) => {
    if (!value) return fallback;
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  },
  decryptJsonObject: (value: string | null | undefined) => {
    if (!value) return {};
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  },
}));

vi.mock("./env", () => ({
  getAppUrl: mocks.getAppUrl,
}));

vi.mock("./prisma", () => ({
  prisma: mocks.prisma,
}));

vi.mock("./source-import", () => ({
  importSourceUrlDirect: mocks.importSourceUrlDirect,
  fetchSourceUserInfoHeadersDirect: mocks.fetchSourceUserInfoHeadersDirect,
}));

export function node(name = "Node") {
  return {
    name,
    type: "ss",
    server: "node.example.com",
    port: 443,
    cipher: "aes-128-gcm",
    password: "secret",
  };
}

export function row(overrides: Partial<SubscriptionRow> = {}): SubscriptionRow {
  return {
    id: "sub-1",
    ownerId: "owner-1",
    name: "Saved",
    token: "token-1",
    isPrimary: true,
    encryptedUrls: JSON.stringify(["https://local.subboost.test/sub"]),
    encryptedNodes: JSON.stringify([node()]),
    encryptedConfig: JSON.stringify({
      sources: [{ id: "source-1", type: "url", content: "https://local.subboost.test/sub" }],
      smartNodeMatchingEnabled: false,
      testUrl: "https://203.0.113.22",
      testInterval: 600,
    }),
    encryptedSubscriptionInfo: JSON.stringify({ upload: 2048, total: 4096 }),
    autoUpdateInterval: 86400,
    cacheExpiresAt: new Date("2026-06-01T01:00:00.000Z"),
    lastAccessedAt: new Date("2026-06-01T02:00:00.000Z"),
    lastUpdatedAt: new Date("2026-06-01T03:00:00.000Z"),
    createdAt: new Date("2026-06-01T00:00:00.000Z"),
    updatedAt: new Date("2026-06-01T04:00:00.000Z"),
    autoUpdateState: {
      externalFailureCount: 2,
      failureSourceState: null,
      lastFailedAt: new Date("2026-06-01T05:00:00.000Z"),
      lastAttemptedAt: new Date("2026-06-01T06:00:00.000Z"),
      nodeQuotaFailureCount: 2,
      lastNodeQuotaExceededAt: new Date("2026-06-01T06:30:00.000Z"),
      lastNodeQuotaActual: 120,
      lastNodeQuotaLimit: 100,
      disabledAt: null,
      disabledReason: null,
      disabledPreviousInterval: null,
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAppUrl.mockReturnValue("http://127.0.0.1:3001");
  mocks.prepareRefreshCacheResult.mockReturnValue({
    ok: true,
    nodeCount: 1,
    refreshedConfig: { sources: [{ id: "source-1", type: "url", content: "https://local.subboost.test/sub" }] },
  });
  mocks.refreshNodeSnapshot.mockResolvedValue({
    nodes: [node("Fresh")],
    savedSources: [{ id: "source-1", type: "url", content: "https://local.subboost.test/sub" }],
    subscriptionInfo: { upload: 1, total: 2048 },
  });
  mocks.buildManualRefreshFailureResponse.mockReturnValue({ error: "refresh failed" });
  mocks.buildManualRefreshSuccessResponseBody.mockReturnValue({ ok: true, nodeCount: 1 });
  mocks.getEffectiveTestOptions.mockReturnValue({ testUrl: "https://203.0.113.22", testInterval: 600 });
  mocks.buildProxyProvidersFromConfig.mockReturnValue(null);
  mocks.buildGenerateOptionsFromConfig.mockReturnValue({ nodes: [node()] });
  mocks.generateClashYaml.mockReturnValue("mixed-port: 7890\n");
  mocks.prisma.subscription.findMany.mockResolvedValue([row()]);
  mocks.prisma.subscription.create.mockResolvedValue(row({ name: "Created" }));
  mocks.prisma.subscription.findFirst.mockResolvedValue(row());
  mocks.prisma.subscription.findUnique.mockResolvedValue(row());
  mocks.prisma.subscription.update.mockResolvedValue(row({ name: "Updated" }));
  mocks.prisma.subscription.updateMany.mockResolvedValue({ count: 1 });
  mocks.prisma.subscriptionAutoUpdateState.upsert.mockResolvedValue({});
  mocks.prisma.subscription.delete.mockResolvedValue(row());
  mocks.prisma.$transaction.mockImplementation(async (callback) => callback({
    subscription: {
      update: mocks.prisma.subscription.update,
      updateMany: mocks.prisma.subscription.updateMany,
    },
    subscriptionAutoUpdateState: { upsert: mocks.prisma.subscriptionAutoUpdateState.upsert },
  }));
  mocks.importSourceUrlDirect.mockResolvedValue({
    ok: true,
    parsedNodes: [node("Imported")],
    parseErrors: [],
    headers: { "subscription-userinfo": "upload=1; total=2048" },
  });
  mocks.fetchSourceUserInfoHeadersDirect.mockResolvedValue({ "subscription-userinfo": "upload=1; total=2048" });
});

export { mocks };
