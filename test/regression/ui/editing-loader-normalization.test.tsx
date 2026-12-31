// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParsedNode } from "@subboost/core/types/node";
import { mergeParsedSourceNodes } from "@subboost/core/subscription/source-node-refresh";
import { refreshNodeSnapshot } from "@subboost/server-core/subscription/refresh-node-snapshot";
import { useEditingSubscriptionLoader } from "@subboost/ui/product/home/use-editing-subscription-loader";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { useUIStore } from "@subboost/ui/store/ui-store";
import { toast } from "@subboost/ui/components/ui/toaster";

vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: vi.fn() }));

const draft = useConfigStore.getState;
const sources = ["a", "b"].map((id) => ({ id, type: "url", content: "https://local.subboost.test/" + id }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useConfigStore.setState(useConfigStore.getInitialState(), true);
  useUIStore.setState(useUIStore.getInitialState(), true);
});

function node(name: string, sourceId: string): ParsedNode {
  return {
    name, type: "ss", server: "local.subboost.test", port: 443, cipher: "aes-128-gcm", password: "test-only",
    _originName: name, _sourceIds: [sourceId],
  };
}

async function restore(nodes: ParsedNode[], config: Record<string, unknown>, subscriptionInfo?: { upload: number }) {
  const subscription = { id: "sub-1", token: "token-1", nodes, config: { sources, ...config }, subscriptionInfo };
  await renderSubscription(subscription);
}

async function renderSubscription(subscription: { id: string; token: string; config: Record<string, unknown> }) {
  const options = {
    editSubscriptionId: subscription.id,
    loadSubscription: async () => Response.json({ subscription }),
    setCopied: vi.fn(),
    setEditingSubscription: vi.fn(useUIStore.getState().setEditingSubscription),
    setStoreSources: draft().setSources,
    setSubscriptionName: vi.fn(),
    setSubscriptionUrl: vi.fn(),
  };
  const hook = renderHook(() => useEditingSubscriptionLoader(options));
  await waitFor(() => expect(hook.result.current).toBe(false));
  expect(options.setEditingSubscription).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: subscription.id }));
  hook.unmount();
}

describe("edit restoration and source refresh", () => {
  it("does not assign a mixed subscription total to the only URL when reopening", async () => {
    const usage = { upload: 2097152 };
    await restore([node("A", "a")], { sources: [
      { id: "a", type: "url", content: "https://local.subboost.test/a" },
      { id: "b", type: "yaml", content: 'proxies: [{name: "已用流量: 2 MB", type: direct}]', subscriptionUserInfo: usage },
    ] }, usage);
    const [url, yaml] = draft().sources;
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
    await restore([live, { ...removed, name: "Stale" }], {
      deletedNodes, deletedNodeNames: ["Shared"], listenerPorts: { "Shared (2)": 41002, Stale: 41001 },
    });
    expect(draft().nodes).toEqual([live]);
    expect(draft().deletedNodes).toEqual(deletedNodes);
    expect(draft().listenerPorts).toEqual({ "Shared (2)": 41002 });
    expect(draft().sources).toEqual([
      expect.objectContaining({ id: "a" }), expect.objectContaining({ id: "b", nodeCount: 1 }),
    ]);
    const refreshed = await refreshNodeSnapshot({
      storedNodes: [live],
      config: {
        sources: draft().sources,
        deletedNodes: draft().deletedNodes,
        deletedNodeNames: draft().deletedNodeNames,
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
    await restore([live], { deletedNodes, deletedNodeNames: ["Shared"] });
    expect(draft().nodes).toEqual([live]);
    expect(mergeParsedSourceNodes([live], [removed], ["Shared"], {
      sourceId: "b", deletedNodes, smartNodeMatchingEnabled: false,
    }).nodes).toEqual([live]);
  });

  it("keeps a different connection even when it reuses the deleted name and source", async () => {
    const removed = { ...node("Shared", "a"), server: "203.0.113.1" };
    const live = { ...removed, port: 8443 };
    const deletedNodes = [{ originName: "Shared", name: "Shared", node: removed }];
    await restore([live], { deletedNodes });
    expect(draft().nodes).toEqual([live]);
    expect(draft().deletedNodeNames).toEqual(["Shared"]);
    expect(mergeParsedSourceNodes([live], [live], ["Shared"], { sourceId: "a", deletedNodes }).nodes).toEqual([live]);
  });

  it("combines exact deletions from several sources and handles snapshots without source IDs", async () => {
    const shared = { ...node("Shared", "a"), server: "203.0.113.1" };
    const deletedNodes = ["a", "b"].map((id) => ({
      originName: "Shared", name: id, node: { ...shared, _sourceIds: [id] },
    }));
    const both = { ...shared, _sourceIds: ["a", "b"] };
    const other = { ...shared, server: "203.0.113.3", name: "Other" };
    await restore([both, other], { deletedNodes });
    expect(draft().nodes).toEqual([other]);
    expect(draft().deletedNodes).toEqual(deletedNodes);
    await restore([both, other], {
      deletedNodes: [{ node: { ...shared, _sourceIds: undefined } }],
    });
    expect(draft().nodes).toEqual([other]);
    expect(draft().deletedNodes).toEqual([expect.objectContaining({ originName: "Shared", name: "Shared" })]);
  });

  it("matches old display names within their own origin and ignores broken snapshots", async () => {
    const kept = { ...node("Shared", "a"), name: "Kept" };
    const other = { ...node("Other", "a"), name: "Removed" };
    await restore([kept, other, { ...node("Shared", "b"), name: "Removed" }, node("Gone", "a")], {
      deletedNodes: [
        { originName: " Shared ", name: " Removed ", node: { type: "ss", name: "Removed" } },
        { originName: "Other", name: "Old" },
      ],
      deletedNodeNames: ["Gone", "Shared"],
    });
    expect(draft().nodes).toEqual([kept, other]);
    expect(draft().deletedNodes).toEqual([
      { originName: "Shared", name: "Removed" }, { originName: "Other", name: "Old" },
    ]);
    expect(draft().deletedNodeNames).toEqual(["Shared", "Other", "Gone"]);
  });

  it("recognizes the saved sibling when its source again supplies the deleted display name", async () => {
    const removed = node("Shared", "b");
    const fresh = { ...removed, port: 8443 };
    const live = { ...fresh, name: "Shared (2)" };
    const legacy = { originName: "Shared", name: "Shared" };
    const deletedNodes = [legacy];
    await restore([live], { deletedNodes, deletedNodeNames: ["Shared"] });
    expect(draft().nodes).toEqual([live]);
    const refreshed = await refreshNodeSnapshot({
      storedNodes: [live],
      config: {
        sources: draft().sources,
        deletedNodes: draft().deletedNodes,
        deletedNodeNames: draft().deletedNodeNames,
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
    await restore(nodes, { deletedNodeNames: ["Shared"] });
    expect(draft().nodes).toEqual(nodes);
    expect(draft().deletedNodeNames).toEqual(["Shared"]);
    expect(draft().deletedNodes).toEqual([]);
    const first = mergeParsedSourceNodes(nodes, [nodes[0]], ["Shared"], { sourceId: "a" });
    const second = mergeParsedSourceNodes(first.nodes, [nodes[1]], ["Shared"], { sourceId: "b" });
    expect(second.nodes).toEqual(nodes);
  });

  it.each([
    { config: { template: "full" }, expected: "builtin-full" },
    { config: { template: "standard", appliedTemplateId: "builtin-minimal" }, expected: "builtin-standard" },
    { config: { template: "minimal", appliedTemplateId: " saved-custom " }, expected: "saved-custom" },
    { config: { template: "minimal", appliedTemplateId: null }, expected: null },
  ])("restores the template ID from $config", async ({ config, expected }) => {
    useConfigStore.setState({ appliedTemplateId: "previous" });
    await restore([], config);
    expect(draft().appliedTemplateId).toEqual(expected);
  });

  it("normalizes saved configuration without borrowing current mixed sources", async () => {
    useConfigStore.setState({ sources: [
      { id: "current-1", type: "url", content: " invalid first url ", lastParsedContent: " invalid previous url " },
      { id: "current-2", type: "url", content: " invalid second url " },
      { id: "current-yaml", type: "yaml", content: "proxies: []" },
    ] });
    const subscription = {
      id: "sub-1", token: "token-1", name: "State",
      urls: ["invalid first url", "invalid second url", 123],
      nodes: [node("Alpha", "current-1"), node("Beta", "current-2")],
      config: {
        proxyGroupAdvanced: {
          " group ": { includeRegex: " Alpha " }, " empty ": {}, " ": { excludeRegex: "Beta" },
        },
        groupListeners: [
          null, {},
          { target: { kind: "bad", id: "ignored" }, port: 41000 },
          { target: { kind: "module", id: 7 }, port: 41001 },
          { target: { kind: "custom", id: " " }, port: 41002 },
          { id: " explicit ", target: { kind: "module", id: " select " }, port: 41003, enabled: false, allowLan: true },
          { id: " ", target: { kind: "custom", id: " custom " }, port: 41004 },
          { target: { kind: "custom", id: "custom" }, port: 41005 },
          { target: { kind: "dialer", id: "dialer" }, port: 70000 },
        ],
      },
    };
    await renderSubscription(subscription);
    expect(useUIStore.getState().editingSubscription).toMatchObject({ id: "sub-1", token: "token-1" });
    expect(draft().sources).toMatchObject([
      { id: "sub-url-1", content: "invalid first url", lastParsedContent: "invalid first url" },
      { id: "sub-url-2", content: "invalid second url", lastParsedContent: "invalid second url" },
    ]);
    expect(draft().proxyGroupAdvanced).toEqual({ group: { includeRegex: "Alpha" } });
    expect(draft().groupListeners).toEqual([
      { id: "explicit", target: { kind: "module", id: "select" }, port: 41003, enabled: false, allowLan: true },
      { id: "group_listener_7", target: { kind: "custom", id: "custom" }, port: 41004 },
    ]);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "节点来源信息缺失", variant: "warning" }));
  });
});
