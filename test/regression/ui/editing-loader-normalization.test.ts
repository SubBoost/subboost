import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import { mergeParsedSourceNodes } from "@subboost/core/subscription/source-node-refresh";
import { refreshNodeSnapshot } from "@subboost/server-core/subscription/refresh-node-snapshot";
import { useEditingSubscriptionLoader } from "@subboost/ui/product/home/use-editing-subscription-loader";

const mocks = vi.hoisted(() => {
  const bag: {
    storeState: Record<string, unknown>;
    effectCleanups: Array<() => void>;
  } = {
    storeState: {},
    effectCleanups: [],
  };
  const useConfigStore = vi.fn() as ReturnType<typeof vi.fn> & {
    getState: ReturnType<typeof vi.fn>;
    setState: ReturnType<typeof vi.fn>;
  };
  useConfigStore.getState = vi.fn(() => bag.storeState);
  useConfigStore.setState = vi.fn((updater: unknown) => {
    const patch = typeof updater === "function"
      ? (updater as (state: Record<string, unknown>) => Record<string, unknown>)(bag.storeState)
      : updater;
    bag.storeState = { ...bag.storeState, ...(patch as Record<string, unknown>) };
  });
  return {
    bag,
    useConfigStore,
    useState: vi.fn((initial: unknown) => [initial, vi.fn()]),
    useEffect: vi.fn((effect: () => void | (() => void)) => {
      const cleanup = effect();
      if (typeof cleanup === "function") bag.effectCleanups.push(cleanup);
    }),
    captureAuthConfigHandoff: vi.fn(),
    toast: vi.fn(),
  };
});

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: mocks.useState,
  useRef: () => ({ current: null }),
  useEffect: mocks.useEffect,
}));

vi.mock("../../../node_modules/react/index.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: mocks.useState,
  useRef: () => ({ current: null }),
  useEffect: mocks.useEffect,
}));

vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: mocks.useConfigStore,
}));

vi.mock("@subboost/ui/store/config-store/auth-handoff", () => ({
  captureAuthConfigHandoff: mocks.captureAuthConfigHandoff,
}));

vi.mock("@subboost/ui/components/ui/toaster", () => ({
  toast: mocks.toast,
}));

function node(name: string, sourceId: string): ParsedNode {
  return {
    name,
    type: "ss",
    server: "local.subboost.test",
    port: 443,
    cipher: "aes-128-gcm",
    password: "test-only",
    _originName: name,
    _sourceIds: [sourceId],
  } as unknown as ParsedNode;
}

function response(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: vi.fn(async () => body),
  } as unknown as Response;
}

function resetStoreState() {
  mocks.bag.storeState = {
    reset: vi.fn(),
    generateConfig: vi.fn(),
    sources: [
      {
        id: "current-1",
        type: "url",
        content: " invalid first url ",
        lastParsedContent: " invalid previous url ",
        userinfoUrl: " invalid userinfo url ",
      },
      {
        id: "current-2",
        type: "url",
        content: " invalid second url ",
      },
      {
        id: "current-yaml",
        type: "yaml",
        content: "proxies: []",
      },
    ],
    nodes: [],
    enabledProxyGroups: ["select", "auto"],
    hiddenProxyGroups: [],
    customRules: [],
    customProxyGroups: [],
    customRuleSets: [],
    builtinRuleEdits: {},
    proxyGroupAdvanced: {},
    proxyGroupNameOverrides: {},
    proxyGroupOrder: [],
    ruleOrder: [],
    deletedNodeNames: [],
    deletedNodes: [],
    listenerPorts: {},
    groupListeners: [],
    dialerProxyGroups: [],
    appliedTemplateId: null,
    moduleRuleEditWarningAccepted: false,
    experimentalCnUseCnRuleSet: false,
    cnIpNoResolve: true,
    dnsYaml: "",
    ruleProviderBaseUrl: "",
    testUrl: "",
    testInterval: 300,
  };
}

async function flushAsync() {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

function useSavedSubscription(nodes: ParsedNode[], config: Record<string, unknown>, subscriptionInfo?: { upload: number }) {
  const sources = ["a", "b"].map((id) => ({ id, type: "url", content: "https://local.subboost.test/" + id }));
  const subscription = { id: "sub-1", token: "token-1", nodes, config: { sources, ...config }, subscriptionInfo };
  const setStoreSources = vi.fn();
  useEditingSubscriptionLoader({
    editSubscriptionId: subscription.id,
    loadSubscription: async () => response({ subscription }),
    setCopied: vi.fn(),
    setEditingSubscription: vi.fn(),
    setStoreSources,
    setSubscriptionName: vi.fn(),
    setSubscriptionUrl: vi.fn(),
  });
  return setStoreSources;
}

describe("editing subscription loader state normalization", () => {
  let originalWindow: typeof globalThis.window | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bag.effectCleanups = [];
    resetStoreState();
    originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: { href: "" } },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: originalWindow,
    });
  });

  it("does not assign a mixed subscription total to the only URL when reopening", async () => {
    const usage = { upload: 2097152 };
    const setSources = useSavedSubscription([node("A", "a")], { sources: [
      { id: "a", type: "url", content: "https://local.subboost.test/a" },
      { id: "b", type: "yaml", content: 'proxies: [{name: "已用流量: 2 MB", type: direct}]', subscriptionUserInfo: usage },
    ] }, usage);
    await flushAsync();
    const [url, yaml] = setSources.mock.calls[0][0];
    expect(url).not.toHaveProperty("subscriptionUserInfo");
    expect(yaml.subscriptionUserInfo).toEqual(usage);
  });

  it("retains deletion snapshots and live siblings when editing and refreshing each source", async () => {
    const removed = { ...node("Shared", "a"), server: "203.0.113.1" };
    const live = { ...node("Shared", "b"), server: "203.0.113.2", name: "Shared (2)" };
    const deletedNodes = [{
      originName: "Shared", name: "Shared", node: removed, listenerPort: 41001,
      dialerRelayGroupIds: ["relay"], dialerTargetGroupIds: ["target"],
      groupMemberships: [{ kind: "module", id: "auto", field: "excludedMembers", index: 0 }],
    }];
    const setSources = useSavedSubscription([live, { ...removed, name: "Stale" }], {
      deletedNodes, deletedNodeNames: ["Shared"], listenerPorts: { "Shared (2)": 41002, Stale: 41001 },
    });
    await flushAsync();
    expect(mocks.bag.storeState.nodes).toEqual([live]);
    expect(mocks.bag.storeState.deletedNodes).toEqual(deletedNodes);
    expect(mocks.bag.storeState.listenerPorts).toEqual({ "Shared (2)": 41002 });
    expect(setSources).toHaveBeenCalledWith([
      expect.objectContaining({ id: "a" }), expect.objectContaining({ id: "b", nodeCount: 1 }),
    ]);
    const refreshed = await refreshNodeSnapshot({
      storedNodes: [live],
      config: {
        sources: setSources.mock.calls[0][0],
        deletedNodes: mocks.bag.storeState.deletedNodes,
        deletedNodeNames: mocks.bag.storeState.deletedNodeNames,
      },
      urls: [],
      fetchUrlNodes: async ({ id }) => ({
        ok: true, nodes: [{ ...(id === "a" ? removed : live), name: "Shared" }],
      }),
    });
    expect(refreshed.refreshedUrlSourceCount).toBe(2);
    expect(refreshed.nodes).toEqual([live]);
  });

  it("keeps an identical connection owned by a separate source", async () => {
    const removed = { ...node("Shared", "a"), server: "203.0.113.1" };
    const live = { ...removed, _sourceIds: ["b"], name: "Shared (2)" };
    const deletedNodes = [{ originName: "Shared", name: "Shared", node: removed }];
    useSavedSubscription([live], { deletedNodes, deletedNodeNames: ["Shared"] });
    await flushAsync();
    expect(mocks.bag.storeState.nodes).toEqual([live]);
    expect(mergeParsedSourceNodes([live], [removed], ["Shared"], {
      sourceId: "b", deletedNodes, smartNodeMatchingEnabled: false,
    }).nodes).toEqual([live]);
  });

  it("keeps a different connection even when it reuses the deleted name and source", async () => {
    const removed = { ...node("Shared", "a"), server: "203.0.113.1" };
    const live = { ...removed, port: 8443 };
    const deletedNodes = [{ originName: "Shared", name: "Shared", node: removed }];
    useSavedSubscription([live], { deletedNodes });
    await flushAsync();
    expect(mocks.bag.storeState.nodes).toEqual([live]);
    expect(mocks.bag.storeState.deletedNodeNames).toEqual(["Shared"]);
    expect(mergeParsedSourceNodes([live], [live], ["Shared"], { sourceId: "a", deletedNodes }).nodes).toEqual([live]);
  });

  it("combines exact deletions from several sources and handles snapshots without source IDs", async () => {
    const shared = { ...node("Shared", "a"), server: "203.0.113.1" };
    const deletedNodes = ["a", "b"].map((id) => ({
      originName: "Shared", name: id, node: { ...shared, _sourceIds: [id] },
    }));
    const both = { ...shared, _sourceIds: ["a", "b"] };
    const other = { ...shared, server: "203.0.113.3", name: "Other" };
    useSavedSubscription([both, other], { deletedNodes });
    await flushAsync();
    expect(mocks.bag.storeState.nodes).toEqual([other]);
    expect(mocks.bag.storeState.deletedNodes).toEqual(deletedNodes);
    useSavedSubscription([both, other], {
      deletedNodes: [{ node: { ...shared, _sourceIds: undefined } }],
    });
    await flushAsync();
    expect(mocks.bag.storeState.nodes).toEqual([other]);
    expect(mocks.bag.storeState.deletedNodes).toEqual([expect.objectContaining({ originName: "Shared", name: "Shared" })]);
  });

  it("matches old display names within their own origin and ignores broken snapshots", async () => {
    const kept = { ...node("Shared", "a"), name: "Kept" };
    const other = { ...node("Other", "a"), name: "Removed" };
    useSavedSubscription([kept, other, { ...node("Shared", "b"), name: "Removed" }, node("Gone", "a")], {
      deletedNodes: [
        { originName: " Shared ", name: " Removed ", node: { type: "ss", name: "Removed" } },
        { originName: "Other", name: "Old" },
      ],
      deletedNodeNames: ["Gone", "Shared"],
    });
    await flushAsync();
    expect(mocks.bag.storeState.nodes).toEqual([kept, other]);
    expect(mocks.bag.storeState.deletedNodes).toEqual([
      { originName: "Shared", name: "Removed" }, { originName: "Other", name: "Old" },
    ]);
    expect(mocks.bag.storeState.deletedNodeNames).toEqual(["Shared", "Other", "Gone"]);
  });

  it("recognizes the saved sibling when its source again supplies the deleted display name", async () => {
    const removed = node("Shared", "b");
    const fresh = { ...removed, port: 8443 };
    const live = { ...fresh, name: "Shared (2)" };
    const legacy = { originName: "Shared", name: "Shared" };
    const deletedNodes = [legacy];
    const setSources = useSavedSubscription([live], { deletedNodes, deletedNodeNames: ["Shared"] });
    await flushAsync();
    expect(mocks.bag.storeState.nodes).toEqual([live]);
    const refreshed = await refreshNodeSnapshot({
      storedNodes: [live],
      config: {
        sources: setSources.mock.calls[0][0],
        deletedNodes: mocks.bag.storeState.deletedNodes,
        deletedNodeNames: mocks.bag.storeState.deletedNodeNames,
      },
      urls: [],
      fetchUrlNodes: async ({ id }) => ({
        ok: true, nodes: [id === "a" ? { ...node("Shared", "a"), server: "203.0.113.3" } : fresh],
      }),
    });
    expect(refreshed.refreshedUrlSourceCount).toBe(2);
    expect(refreshed.nodes).toEqual([live]);

    const refresh = (nodes: ParsedNode[], candidate: ParsedNode, sourceId = "b") =>
      mergeParsedSourceNodes(nodes, [candidate], ["Shared"], { sourceId, deletedNodes }).nodes;
    expect(refresh([live], fresh)).toEqual([live]);
    for (const batch of [[removed, fresh], [fresh, removed]]) {
      expect(mergeParsedSourceNodes([live], batch, ["Shared"], { sourceId: "b", deletedNodes }).nodes).toEqual([live]);
      expect(mergeParsedSourceNodes([removed, live], batch, ["Shared"], { sourceId: "b", deletedNodes }).nodes).toEqual([live]);
    }
    expect(refresh([live], { ...fresh, server: "203.0.113.3" })).toEqual([]);
    expect(refresh([live], fresh, "a")).toEqual([live]);
    expect(refresh([fresh], fresh)).toEqual([]);
    expect(refresh([], fresh)).toEqual([]);
    expect(mergeParsedSourceNodes([live], [fresh], ["Shared"], {
      sourceId: "b", deletedNodes: [legacy, { ...legacy, node: live }],
    }).nodes).toEqual([]);
  });

  it("keeps surviving names on their original connections when the source order changes", () => {
    const removed = node("Shared", "b");
    const fresh = { ...removed, port: 8443 };
    const third = { ...removed, port: 9443 };
    const live = [{ ...fresh, name: "Shared (2)" }, { ...third, name: "Shared (3)" }];
    const deletedNodes = [{ originName: "Shared", name: "Shared" }];
    const merged = mergeParsedSourceNodes(live, [removed, third, fresh], ["Shared"], { sourceId: "b", deletedNodes });
    expect(merged.nodes).toEqual(live);
    expect(merged.renameMap.size).toBe(0);
  });

  it("does not apply a single old origin marker to an ambiguous batch", async () => {
    const nodes = [node("Shared", "a"), { ...node("Shared", "b"), name: "Shared (2)", server: "203.0.113.2" }];
    useSavedSubscription(nodes, { deletedNodeNames: ["Shared"] });
    await flushAsync();
    expect(mocks.bag.storeState.nodes).toEqual(nodes);
    expect(mocks.bag.storeState.deletedNodeNames).toEqual(["Shared"]);
    expect(mocks.bag.storeState.deletedNodes).toEqual([]);
    const first = mergeParsedSourceNodes(nodes, [nodes[0]], ["Shared"], { sourceId: "a" });
    const second = mergeParsedSourceNodes(first.nodes, [nodes[1]], ["Shared"], { sourceId: "b" });
    expect(second.nodes).toEqual(nodes);
  });

  it.each([
    [{ template: "full" }, "builtin-full"],
    [{ template: "standard", appliedTemplateId: "builtin-minimal" }, "builtin-standard"],
    [{ template: "minimal", appliedTemplateId: " saved-custom " }, "saved-custom"],
    [{ template: "minimal", appliedTemplateId: null }, null],
  ])("restores the template source from %j without inheriting a previous ID", async (config, expected) => {
    mocks.bag.storeState.appliedTemplateId = "previous";
    useEditingSubscriptionLoader({
      editSubscriptionId: "sub-1",
      loadSubscription: async () => response({ subscription: { id: "sub-1", token: "token-1", config } }),
      setCopied: vi.fn(),
      setEditingSubscription: vi.fn(),
      setStoreSources: vi.fn(),
      setSubscriptionName: vi.fn(),
      setSubscriptionUrl: vi.fn(),
    });
    await flushAsync();
    expect(mocks.bag.storeState.appliedTemplateId).toEqual(expected);
  });

  it("normalizes saved configuration without borrowing current mixed sources", async () => {
    const setStoreSources = vi.fn();
    const setEditingSubscription = vi.fn();
    const options = {
      editSubscriptionId: "sub-1",
      loadSubscription: vi.fn(async () =>
        response({
          subscription: {
            id: "sub-1",
            token: "token-1",
            name: "State coverage",
            urls: ["invalid first url", "invalid second url", 123],
            nodes: [node("Alpha", "current-1"), node("Beta", "current-2")],
            config: {
              proxyGroupAdvanced: {
                " group ": { includeRegex: " Alpha " },
                " empty ": {},
                " ": { excludeRegex: "Beta" },
              },
              groupListeners: [
                null,
                {},
                { target: { kind: "bad", id: "ignored" }, port: 41000 },
                { target: { kind: "module", id: 7 }, port: 41001 },
                { target: { kind: "custom", id: " " }, port: 41002 },
                {
                  id: " explicit ",
                  target: { kind: "module", id: " select " },
                  port: 41003,
                  enabled: false,
                  allowLan: true,
                },
                { id: " ", target: { kind: "custom", id: " custom " }, port: 41004 },
                { target: { kind: "custom", id: "custom" }, port: 41005 },
                { target: { kind: "dialer", id: "dialer" }, port: 70000 },
              ],
            },
          },
        })
      ),
      loginHref: "/login",
      setCopied: vi.fn(),
      setEditingSubscription,
      setStoreSources,
      setSubscriptionName: vi.fn(),
      setSubscriptionUrl: vi.fn(),
    };

    useEditingSubscriptionLoader(options);
    await flushAsync();

    expect(setStoreSources).toHaveBeenCalledWith([
      expect.objectContaining({
        id: "sub-url-1",
        content: "invalid first url",
        lastParsedContent: "invalid first url",
      }),
      expect.objectContaining({
        id: "sub-url-2",
        content: "invalid second url",
        lastParsedContent: "invalid second url",
      }),
    ]);
    expect(mocks.bag.storeState.proxyGroupAdvanced).toEqual({
      group: { includeRegex: "Alpha" },
    });
    expect(mocks.bag.storeState.groupListeners).toEqual([
      {
        id: "explicit",
        target: { kind: "module", id: "select" },
        port: 41003,
        enabled: false,
        allowLan: true,
      },
      {
        id: "group_listener_7",
        target: { kind: "custom", id: "custom" },
        port: 41004,
      },
    ]);
    expect(setEditingSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ id: "sub-1", token: "token-1" })
    );
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "节点来源信息缺失", variant: "warning" }));
  });
});
