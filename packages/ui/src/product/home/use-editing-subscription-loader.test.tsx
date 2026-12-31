// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { captureAuthConfigHandoff } from "@subboost/ui/store/config-store/auth-handoff";
import { useUIStore } from "@subboost/ui/store/ui-store";
import { toast } from "@subboost/ui/components/ui/toaster";
import { getDraftSignature } from "./unsaved-prompt";
import type { EditingSubscriptionLoaderOptions as Options } from "./editing-subscription-types";
import { useEditingSubscriptionLoader } from "./use-editing-subscription-loader";

vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: vi.fn() }));
vi.mock("@subboost/ui/store/config-store/auth-handoff", () => ({ captureAuthConfigHandoff: vi.fn() }));

const base = "https://local.subboost.test";
const url = base + "/sub";
const other = base + "/second";
const identity = { id: "sub-1", token: "token-1" };
const draft = useConfigStore.getState;
const ui = useUIStore.getState;
const reset = vi.fn(useConfigStore.getInitialState().reset);
const generate = vi.fn(useConfigStore.getInitialState().generateConfig);

beforeEach(() => {
  vi.clearAllMocks();
  useConfigStore.setState({ reset, generateConfig: generate });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useConfigStore.setState(useConfigStore.getInitialState(), true);
  useUIStore.setState(useUIStore.getInitialState(), true);
});

function node(name: string, ...ids: string[]) {
  return {
    name, type: "ss", server: "local.subboost.test", port: 443,
    cipher: "aes-128-gcm", password: "test-only",
    ...(ids.length ? { _sourceIds: ids } : {}),
  };
}

function mount(overrides: Partial<Options> = {}) {
  const callbacks = {
    setEditingSubscription: vi.fn(ui().setEditingSubscription),
    setStoreSources: vi.fn(draft().setSources),
    setCopied: vi.fn<Options["setCopied"]>(),
    setSubscriptionName: vi.fn<Options["setSubscriptionName"]>(),
    setSubscriptionUrl: vi.fn<Options["setSubscriptionUrl"]>(),
  };
  const initialProps: Options = { editSubscriptionId: identity.id, ...callbacks, ...overrides };
  const hook = renderHook(useEditingSubscriptionLoader, { initialProps });
  return { ...callbacks, ...hook, initialProps };
}

async function restore(fields: Record<string, unknown>) {
  const subscription = { ...identity, ...fields };
  const loadSubscription = vi.fn(async (_id: string) => Response.json({ subscription }));
  const hook = mount({ loadSubscription });
  expect(hook.result.current).toBe(true);
  await waitFor(() => expect(hook.result.current).toBe(false));
  expect(loadSubscription).toHaveBeenCalledExactlyOnceWith(identity.id);
  expect(reset).toHaveBeenCalledOnce();
  expect(generate).toHaveBeenCalledOnce();
  expect(hook.setEditingSubscription).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(identity));
  expect(ui().savedDraftSignature).toBe(getDraftSignature(draft()));
  expect(hook.setSubscriptionUrl).toHaveBeenCalledExactlyOnceWith("");
  expect(hook.setCopied).toHaveBeenCalledExactlyOnceWith(false);
  return hook;
}

function expectCleared(hook: ReturnType<typeof mount>) {
  expect(hook.setEditingSubscription).toHaveBeenCalledExactlyOnceWith(null);
  expect(hook.setSubscriptionName).toHaveBeenCalledExactlyOnceWith("");
  expect(hook.setSubscriptionUrl).toHaveBeenCalledExactlyOnceWith("");
  expect(hook.setCopied).toHaveBeenCalledExactlyOnceWith(false);
  expect(ui().editingSubscription).toBeNull();
}

describe("editing route ownership", () => {
  it("keeps an applied template but drops a previous edit on a new home visit", () => {
    ui().setEditingSubscription({ ...identity, name: "Old", autoUpdateInterval: 60, smartNodeMatchingEnabled: true });
    useConfigStore.setState({ appliedTemplateId: "tpl-applied", template: "full" });
    const previous = draft();
    const loadSubscription = vi.fn();
    const hook = mount({
      editSubscriptionId: null, hasEditingSubscription: Boolean(ui().editingSubscription), loadSubscription,
    });
    expectCleared(hook);
    expect(draft()).toBe(previous);
    expect(draft()).toMatchObject({ appliedTemplateId: "tpl-applied", template: "full" });
    expect(loadSubscription).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([null, identity.id])("waits for auth with edit ID %s", (editSubscriptionId) => {
    const previous = draft();
    const loadSubscription = vi.fn();
    const hook = mount({ authChecked: false, editSubscriptionId, loadSubscription });
    expect(hook.result.current).toBe(false);
    expect(hook.setEditingSubscription).not.toHaveBeenCalled();
    expect(loadSubscription).not.toHaveBeenCalled();
    expect(draft()).toBe(previous);
  });

  it("starts after auth and resets once on same-page exit, ignoring a late response", async () => {
    const load = Promise.withResolvers<Response>();
    const loadSubscription = vi.fn(() => load.promise);
    const hook = mount({ hasEditingSubscription: true, authChecked: false, loadSubscription });
    expect(hook.setEditingSubscription).not.toHaveBeenCalled();
    expect(loadSubscription).not.toHaveBeenCalled();
    const ready = { ...hook.initialProps, authChecked: true };
    hook.rerender(ready);
    expect(hook.result.current).toBe(true);
    expect(loadSubscription).toHaveBeenCalledExactlyOnceWith(identity.id);
    hook.rerender({ ...ready, editSubscriptionId: null });
    expect(hook.result.current).toBe(false);
    await act(async () => load.resolve(Response.json({ subscription: identity })));
    expectCleared(hook);
    expect(reset).toHaveBeenCalledOnce();
    expect(generate).toHaveBeenCalledOnce();
    expect(hook.setStoreSources).not.toHaveBeenCalled();
  });

  it("captures the draft and redirects on 401 without reading the response", async () => {
    const previous = draft();
    const redirect = vi.spyOn(window.location, "href", "set").mockImplementation(() => {});
    const response = new Response(null, { status: 401 });
    const hook = mount({ loginHref: "/login?next=/", loadSubscription: async () => response });
    await waitFor(() => expect(hook.result.current).toBe(false));
    expect(captureAuthConfigHandoff).toHaveBeenCalledExactlyOnceWith(previous);
    expect(redirect).toHaveBeenCalledExactlyOnceWith("/login?next=/");
    expect(draft()).toBe(previous);
    expect(hook.setEditingSubscription).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it.each(["unmount", "rejection", "reset", "json", "401", "error"])(
    "ignores obsolete work after %s", async (stage) => {
      const load = Promise.withResolvers<Response>();
      const parsed = Promise.withResolvers<unknown>();
      const response = Response.json({ subscription: { ...identity, urls: [url] } }, { status: stage === "401" ? 401 : 200 });
      const json = vi.spyOn(response, "json");
      const hook = mount({ loadSubscription: () => load.promise });
      expect(hook.result.current).toBe(true);
      if (stage === "json") {
        json.mockReturnValue(parsed.promise);
        await act(async () => load.resolve(response));
        expect(json).toHaveBeenCalledOnce();
      }
      const unmounted = stage === "unmount" || stage === "rejection";
      if (unmounted) hook.unmount();
      else useConfigStore.getInitialState().reset();
      const previous = draft();
      await act(async () => {
        if (stage === "json") parsed.resolve({ subscription: identity });
        else if (stage === "rejection" || stage === "error") load.reject(new Error("offline"));
        else load.resolve(response);
      });
      if (!unmounted) expect(hook.result.current).toBe(false);
      if (stage !== "json") expect(json).not.toHaveBeenCalled();
      expect(draft()).toBe(previous);
      expect(reset).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
      expect(hook.setEditingSubscription).not.toHaveBeenCalled();
      expect(hook.setStoreSources).not.toHaveBeenCalled();
      expect(captureAuthConfigHandoff).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    },
  );

  it("leaves the new account's request loading when an old request finishes", async () => {
    const old = Promise.withResolvers<Response>();
    const current = Promise.withResolvers<Response>();
    let request = old;
    const hook = mount({ userId: "old", loadSubscription: () => request.promise });
    request = current;
    hook.rerender({ ...hook.initialProps, userId: "new" });
    await act(async () => old.resolve(Response.json({ subscription: identity })));
    expect(hook.result.current).toBe(true);
    expect(reset).not.toHaveBeenCalled();
    expect(hook.setEditingSubscription).not.toHaveBeenCalled();
    await act(async () => current.resolve(Response.json({ subscription: { ...identity, name: "New" } })));
    await waitFor(() => expect(hook.result.current).toBe(false));
    expect(ui().editingSubscription?.name).toBe("New");
    expect(reset).toHaveBeenCalledOnce();
  });

  it.each([
    { title: "当前应用未配置订阅加载接口", loadSubscription: undefined },
    { title: "订阅数据不完整", loadSubscription: async () => Response.json({ subscription: { id: "broken" } }) },
    { title: "服务异常", loadSubscription: async () => Response.json({ error: "服务异常" }, { status: 500 }) },
    { title: "加载订阅失败", loadSubscription: async () => Response.json({}, { status: 502 }) },
    { title: "加载订阅失败", loadSubscription: () => Promise.reject("offline"), reason: "offline" },
  ])("reports $title and clears the edit", async ({ title, loadSubscription, reason }) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const previous = draft();
    const hook = mount({ loadSubscription });
    await waitFor(() => expect(toast).toHaveBeenCalledExactlyOnceWith({ title, variant: "destructive" }));
    expect(log).toHaveBeenCalledExactlyOnceWith(reason ?? new Error(title));
    expect(hook.result.current).toBe(false);
    expect(hook.setEditingSubscription).toHaveBeenCalledExactlyOnceWith(null);
    expect(draft()).toBe(previous);
  });
});

describe("editing subscription restoration", () => {
  it("restores rule targets, hidden groups, source details, settings and labels", async () => {
    const customProxyGroups = [
      { id: "custom-1", name: "Custom", emoji: "", groupType: "select", enabled: false, advanced: { hidden: true } },
    ];
    const customRuleSets = [
      { id: "custom-ai", name: "Custom AI", behavior: "domain", path: "geosite/custom-ai.mrs", target: "🤖 Labs" },
    ];
    const settings = {
      template: "full", appliedTemplateId: "template-1", proxyGroupAdvanced: { auto: { hidden: true } },
      moduleRuleEditWarningAccepted: true, proxyGroupNameOverrides: { ai: "Labs" },
      builtinRuleEdits: { "module:ai:openai": { enabled: false } },
      nodeNameFilter: { enabled: true, excludeRegexes: ["^Remote$"] },
      dnsYaml: "dns: {}", ruleProviderBaseUrl: base + "/rules", testUrl: base + "/test",
      testInterval: 600, cnIpNoResolve: false, experimentalCnUseCnRuleSet: true, sharedHealthChecks: true,
      customProxyGroups, customRuleSets,
    };
    const hook = await restore({
      name: "Saved", autoUpdateInterval: 7200, urls: [other],
      nodes: [node("Remote", "source-url"), node("Deleted")],
      config: {
        ...settings,
        sources: [{
          id: " source-url ", type: "url", content: " " + url + " ", tag: " TAG ", nameTemplate: " {tag}-{name} ",
          useProxyProviders: true, userinfoUrl: " " + base + "/info ", userinfoUserAgent: " Clash.Meta ",
          subscriptionUserInfo: { upload: 1024, download: -1, total: 4096 },
        }],
        deletedNodes: [{ originName: "Deleted", name: "Deleted" }],
        deletedNodeNames: ["Legacy", "Deleted"],
        enabledGroups: ["select", "auto", "ai", "youtube"], hiddenProxyGroups: ["youtube"],
        customRules: [
          { id: "disabled-target", type: "DOMAIN", value: "local.subboost.test", target: { kind: "custom", id: "custom-1" } },
          { id: "active-target", type: "DOMAIN", value: "127.0.0.1", target: "DIRECT" },
        ],
        dialerProxyGroups: [{ id: "dialer-1", name: "Relay", type: "select", relayNodes: ["Remote"], targetNodes: [], hidden: true }],
        ruleOrder: ["custom-rule:disabled-target", "custom-rule:active-target"],
        proxyGroupOrder: ["module:ai", "module:ai", ""],
        listenerPorts: { Remote: 41000, Deleted: 41001 }, smartNodeMatchingEnabled: false,
      },
    });
    expect(hook.setStoreSources).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({
      id: "source-url", type: "url", content: url, parsed: true, parsing: false, nodeCount: 1,
      tag: "TAG", nameTemplate: "{tag}-{name}", useProxyProviders: true,
      userinfoUrl: base + "/info", userinfoUserAgent: "Clash.Meta",
      subscriptionUserInfo: { upload: 1024, total: 4096 },
    })]);
    expect(draft()).toMatchObject({
      ...settings,
      nodes: [{ name: "Remote", _originName: "Remote", _sourceIds: ["source-url"] }],
      deletedNodeNames: ["Deleted", "Legacy"], enabledProxyGroups: ["select", "auto", "ai"],
      hiddenProxyGroups: ["youtube"], dialerProxyGroups: [{ id: "dialer-1", hidden: true }],
      ruleOrder: ["custom-rule:disabled-target", "custom-rule:active-target", "custom-rule-set:custom-ai"],
      proxyGroupAdvancedModeEnabled: true, proxyGroupOrder: ["module:ai"],
    });
    expect(draft().listenerPorts).toEqual({ Remote: 41000 });
    expect(ui().editingSubscription).toEqual({
      ...identity, name: "Saved", autoUpdateInterval: 7200, smartNodeMatchingEnabled: false,
    });
    expect(hook.setSubscriptionName).toHaveBeenCalledExactlyOnceWith("Saved");
  });

  it("resets a stale draft and records an empty valid subscription as saved", async () => {
    useConfigStore.setState({ ruleOrder: ["old"], proxyGroupOrder: ["old-group"] });
    const hook = await restore({ name: "", urls: "not-array", nodes: "not-array", config: null });
    expect(hook.setStoreSources).not.toHaveBeenCalled();
    expect(hook.setSubscriptionName).toHaveBeenCalledWith("");
    expect(draft()).toMatchObject({ nodes: [], ruleOrder: [], proxyGroupOrder: [], template: "standard" });
    expect(ui().editingSubscription).toEqual({
      ...identity, name: "未命名订阅", autoUpdateInterval: null, smartNodeMatchingEnabled: true,
    });
  });

  it("warns about unverifiable ownership when restoring multiple URL sources", async () => {
    await restore({ name: "", urls: [" " + url + " ", other], nodes: [node("One"), node("Two")], config: {} });
    expect(draft().sources).toMatchObject([
      { id: "sub-url-1", type: "url", content: url, parsed: true },
      { id: "sub-url-2", type: "url", content: other, parsed: true },
    ]);
    expect(toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "节点来源信息缺失", variant: "warning" }));
    expect(draft().nodeNameFilter).toEqual({ enabled: false, excludeRegexes: [] });
    expect(ui().editingSubscription).toMatchObject({ name: "未命名订阅", autoUpdateInterval: null, smartNodeMatchingEnabled: true });
  });

  const usage = { upload: 1024, download: 2048, total: 4096, expire: 1893456000 };
  const source = { id: "1", type: "url", content: url } as const;

  it("fills missing single-source usage from the subscription snapshot", async () => {
    await restore({ urls: [url], nodes: [node("One", "1")], subscriptionInfo: usage, config: { sources: [source] } });
    expect(draft().sources).toMatchObject([{ ...source, subscriptionUserInfo: usage }]);
  });

  it("keeps source usage separate even when an aggregate exists", async () => {
    await restore({
      urls: [url, other], nodes: [node("One", "1"), node("Two", "2")],
      subscriptionInfo: { upload: 10_000, download: 20_000, total: 100_000 },
      config: { sources: [{ ...source, subscriptionUserInfo: usage }, { id: "2", type: "url", content: other }] },
    });
    expect(draft().sources).toMatchObject([
      { ...source, subscriptionUserInfo: usage, nodeCount: 1 },
      { id: "2", type: "url", content: other, nodeCount: 1 },
    ]);
    expect(draft().sources[1]).not.toHaveProperty("subscriptionUserInfo");
  });

  it.each([url, other])("uses only the saved URL when the current draft contains %s", async (content) => {
    useConfigStore.setState({ sources: [
      { ...source, id: "current", content, tag: "Old", useProxyProviders: true, subscriptionUserInfo: { total: 10 } },
      { id: "yaml", type: "yaml", content: "proxies: []" },
      { id: "nodes", type: "nodes", content: "ss://node" },
    ] });
    await restore({ urls: [url], nodes: [node("New")], subscriptionInfo: usage, config: {} });
    expect(draft().sources).toMatchObject([{ ...source, lastParsedContent: url, subscriptionUserInfo: usage }]);
    expect(draft().sources[0]).not.toHaveProperty("tag");
    expect(draft().sources[0]).not.toHaveProperty("useProxyProviders");
  });

  it("replaces stale ownership and drops deleted nodes, invalid ports and duplicate targets", async () => {
    useConfigStore.setState({ sources: [
      { ...source, id: "current", tag: "Old" }, { id: "yaml", type: "yaml", content: "proxies: []" },
    ] });
    const listeners = [
      { id: "gl-1", target: { kind: "module", id: "auto" }, port: 7891 },
      { id: "gl-2", target: { kind: "custom", id: "c1" }, port: 7892, enabled: false, allowLan: true },
    ];
    await restore({
      urls: [url], nodes: [node("Active", "current"), node("Gone", "current")], autoUpdateInterval: 30.4,
      config: {
        deletedNodeNames: ["Gone"], listenerPorts: { Active: 41000, Gone: 41001, Bad: "x", OutOfRange: 70000 },
        groupListeners: [
          ...listeners, { target: listeners[0].target, port: 7899 },
          { target: { kind: "node", id: "n1" }, port: 7893 }, { target: { kind: "dialer", id: "d1" }, port: 70000 },
        ],
      },
    });
    expect(draft().sources).toMatchObject([{ id: "sub-url-1", type: "url", content: url, lastParsedContent: url }]);
    expect(draft().nodes).toMatchObject([{ name: "Active", _originName: "Active", _sourceIds: ["sub-url-1"] }]);
    expect(draft().deletedNodes).toEqual([{ originName: "Gone", name: "Gone" }]);
    expect(draft().listenerPorts).toEqual({ Active: 41000 });
    expect(draft().groupListeners).toEqual(listeners);
    expect(ui().editingSubscription).toMatchObject({ autoUpdateInterval: 30, smartNodeMatchingEnabled: true });
  });

  it("assigns stable type IDs and filters sparse source, group and listener records", async () => {
    const customRuleSets = [
      { id: "ai-ip", name: "ai-ip", behavior: "ipcidr", path: "geoip/ai.mrs", target: "🤖 Labs", noResolve: true },
      { id: "ai-domain", name: "ai-domain", behavior: "domain", path: "geosite/ai.mrs", target: "🤖 Labs" },
    ];
    await restore({
      nodes: [node("A", "1"), node("B", "2"), node("C", "3")], subscriptionInfo: usage,
      config: {
        sources: [
          null, { type: "bad", content: "ignored" }, { type: "url", content: url, lastParsedContent: " " },
          { type: "yaml", content: "proxies: []", lastParsedContent: " proxies: [] ", formNodeSource: true,
            subscriptionUserInfo: { upload: -1 } },
          { type: "nodes", content: "ss://node", lastParsedContent: " ss://node " },
        ],
        deletedNodes: [null, { originName: " ", name: "Bad" }, { originName: " B ", name: " " }],
        deletedNodeNames: ["B", "B", " "], hiddenProxyGroups: [1, " cn ", "cn", ""],
        customRuleSets, builtinRuleEdits: { "module:ai:openai": { enabled: false } },
        proxyGroupNameOverrides: { ai: "Labs", bad: 1 }, proxyGroupOrder: [1, "module:ai", "module:ai", ""],
        ruleOrder: ["module:ai", "module:ai"],
        listenerPorts: { A: 41000, B: 41001, C: 70000, Missing: 41002, Bad: "41003" },
        cnIpNoResolve: false, experimentalCnUseCnRuleSet: true,
      },
    });
    expect(draft().sources).toMatchObject([
      { ...source, lastParsedContent: url },
      { id: "2", type: "yaml", content: "proxies: []", lastParsedContent: "proxies: []", formNodeSource: true },
      { id: "3", type: "nodes", content: "ss://node", lastParsedContent: "ss://node" },
    ]);
    expect(draft().sources[1]).not.toHaveProperty("subscriptionUserInfo");
    expect(draft()).toMatchObject({
      nodes: [{ name: "A" }, { name: "C" }], deletedNodeNames: ["B"], hiddenProxyGroups: ["cn"],
      enabledProxyGroups: ["select", "auto", "ad", "private", "global", "final"],
      customRuleSets, builtinRuleEdits: { "module:ai:openai": { enabled: false } },
      proxyGroupOrder: ["module:ai"], cnIpNoResolve: false, experimentalCnUseCnRuleSet: true,
    });
    expect(draft().proxyGroupNameOverrides).toEqual({ ai: "Labs" });
    expect(draft().listenerPorts).toEqual({ A: 41000 });
  });

  it("generates source IDs when there are more rows than candidate IDs", async () => {
    await restore({
      nodes: [node("A", "b"), node("B", "a")],
      config: { sources: [
        { type: "url", content: url, lastParsedContent: " " + base + "/last ", lastParsedTag: " B ", lastParsedNameTemplate: " {name} " },
        { type: "url", content: other, userinfoUrl: "", userinfoUserAgent: "" },
        { type: "yaml", content: "proxies: []" }, { type: "nodes", content: "ss://node" },
        { id: "bad", type: "url", content: "" }, { type: "bad", content: "ignored" },
      ] },
    });
    expect(draft().sources).toMatchObject([
      { type: "url", content: url, lastParsedContent: base + "/last", lastParsedTag: "B", lastParsedNameTemplate: "{name}" },
      { type: "url", content: other, lastParsedContent: other },
      { type: "yaml", content: "proxies: []" }, { type: "nodes", content: "ss://node" },
    ]);
    const prefix = draft().sources[0].id.replace(/-0$/, "");
    expect(prefix).toMatch(/^sub-src-\d+$/);
    expect(draft().sources.map(({ id }) => id)).toEqual([0, 1, 2, 3].map((i) => prefix + "-" + i));
  });

  it.each([["a", "b"], ["2", "10"]])("sorts candidate IDs %s and %s and retains URL metadata", async (first, second) => {
    const invalid = "ftp://local.subboost.test/sub";
    await restore({
      urls: [invalid, 42, other], nodes: [node("A", second), node("B", first)], subscriptionInfo: usage,
      config: {
        sources: [
          { type: "url", content: invalid, lastParsedContent: invalid + "/last", userinfoUrl: "invalid info",
            userinfoUserAgent: " Agent-One ", subscriptionUserInfo: { download: 5 } },
          { type: "url", content: other, useProxyProviders: true, subscriptionUserInfo: { expire: 1893456000 } },
        ],
        listenerPorts: { "": 41000, A: 41001, B: 41002 }, ruleOrder: [], proxyGroupOrder: [],
      },
    });
    expect(draft().sources).toMatchObject([
      { id: first, type: "url", content: invalid, lastParsedContent: invalid + "/last", userinfoUrl: "invalid info",
        userinfoUserAgent: "Agent-One", subscriptionUserInfo: { download: 5 }, nodeCount: 1 },
      { id: second, type: "url", content: other, lastParsedContent: other, useProxyProviders: true,
        subscriptionUserInfo: { expire: 1893456000 }, nodeCount: 1 },
    ]);
    expect(draft().listenerPorts).toEqual({ A: 41001, B: 41002 });
    expect(draft().ruleOrder).toEqual([]);
  });

  it("disambiguates duplicate IDs and keeps reset defaults when saved orders are absent", async () => {
    const defaults = { ruleOrder: ["state-rule"], proxyGroupOrder: ["state-group"] };
    reset.mockImplementationOnce(() => {
      useConfigStore.getInitialState().reset();
      useConfigStore.setState(defaults);
    });
    const sources = ["first", "second", "third"].map((label) => ({
      id: "dup", type: "url", content: label + " invalid url",
      lastParsedContent: label + " invalid last", userinfoUrl: label + " invalid info",
    }));
    await restore({
      urls: ["invalid url", 123], nodes: [node("A", "dup"), node("B", "dup-2"), node("C", "dup-3")],
      config: {
        sources,
        deletedNodes: [{ originName: " Ghost ", name: "Ghost Display" }, { originName: "Ghost", name: "Duplicate Ghost" }],
        moduleRuleOverrides: { empty: [{ id: "valid-empty-path", path: " " }, { id: "missing-path" }, null] },
        moduleRuleExclusions: "bad", listenerPorts: { A: 42000, B: 42001 },
      },
    });
    expect(draft().sources).toMatchObject(sources.map((row, index) => ({
      ...row, id: ["dup", "dup-2", "dup-3"][index], nodeCount: 1,
    })));
    expect(draft().deletedNodeNames).toEqual(["Ghost"]);
    expect(draft().customRuleSets).toEqual([]);
    expect(draft().builtinRuleEdits).toEqual({});
    expect(draft()).toMatchObject(defaults);
  });
});
