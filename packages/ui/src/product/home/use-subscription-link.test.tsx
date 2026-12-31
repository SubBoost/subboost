// @vitest-environment happy-dom
import type { ReactElement, ReactNode } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_FORM_NODE_SOURCE } from "@subboost/core/subscription/form-node-source";
import { useUIStore } from "@subboost/ui/store/ui-store";
import { getDraftSignature } from "./unsaved-prompt";
import { useSubscriptionLink, type HomeSubscriptionSaveInput } from "./use-subscription-link";

type Options = Parameters<typeof useSubscriptionLink>[0];
type Notice = { title: string; variant: string; action?: ReactElement };
const { toast, capture, events } = vi.hoisted(() => ({
  toast: vi.fn<(notice: Notice) => void>(),
  capture: vi.fn(),
  events: {
    subscriptionLinkIntent: vi.fn(), subscriptionLinkSaved: vi.fn(),
    saveRequirementAccepted: vi.fn(), subscriptionLinkCopied: vi.fn(),
  },
}));

vi.mock("@subboost/ui/components/ui/toaster", () => ({
  toast,
  ToastAction: ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
    <button onClick={onClick}>{children}</button>
  ),
}));
vi.mock("@subboost/ui/store/config-store/auth-handoff", () => ({ captureAuthConfigHandoff: capture }));
vi.mock("@subboost/ui/product/interactions", () => ({ useProductInteractionAdapter: () => events }));
vi.mock("@subboost/ui/store/config-store", async () => ({
  getNodeSourceIds: (await import("@subboost/core/subscription/node-source-state")).getNodeSourceIds,
  useConfigStore: { getState: () => draft },
}));

const origin = "https://local.subboost.test";
const url = origin + "/s/new";
const info = { upload: 2048, download: 1024, total: 4096 };
const editing = { id: "sub", name: "Old", token: "old", autoUpdateInterval: null, smartNodeMatchingEnabled: true };
const user: NonNullable<Options["user"]> = {
  id: "u", username: "reader", name: null, avatarUrl: null, trustLevel: 1, aiAssistantEnabled: false,
  isAdmin: false, isBanned: false, active: true, silenced: false, saveRequirementSatisfied: true,
  saveRequirementSatisfiedAt: null, createdAt: "2026-01-01", subscriptionCount: 0, templateCount: 0,
  quota: { maxSubscriptions: 3, maxNodesPerSubscription: 8, maxCustomTemplates: 1,
    maxImportSourcesPerType: 3, canUseSubscriptionLink: true },
};
const pendingUser = { ...user, saveRequirementSatisfied: false };
function freshDraft() {
  return {
    draftRevision: 0,
    proxyGroupAdvanced: { auto: { includeRegex: "Fast", hidden: true } },
    proxyGroupAdvancedModeEnabled: true,
    proxyGroupOrder: ["select", "auto"],
    nodeNameFilter: { enabled: false, excludeRegexes: [] as string[] },
    groupListeners: [{ id: "gl", target: { kind: "module" as const, id: "auto" }, port: 7891 }],
  };
}
let draft = freshDraft();
function node(name: string, source: string): Options["nodes"][number] {
  return { name, type: "http", server: "203.0.113.2", port: 443, _sourceIds: [source] };
}

function mount(overrides: Partial<Options> = {}) {
  const save = vi.fn<(request: HomeSubscriptionSaveInput) => Promise<Response>>(
    async () => Response.json({ subscription: { token: "new", subscriptionUrl: url } })
  );
  const accept = vi.fn(async () => Response.json({ ok: true }));
  const initialProps: Options = {
    authChecked: true, user, fetchUser: vi.fn(async () => {}), clearUser: vi.fn(),
    subscriptionAdapter: { saveSubscription: save, acceptSaveRequirement: accept },
    generatedYaml: "proxies: []", editingSubscription: null, setEditingSubscription: vi.fn(),
    appliedTemplateId: "template-1", template: "full",
    storeSources: [{
      id: "a", type: "url", content: " " + origin + "/sub ", tag: "A", nameTemplate: "{tag}-{name}",
      userinfoUrl: " " + origin + "/userinfo ", userinfoUserAgent: " Clash.Meta ", subscriptionUserInfo: info,
    }],
    nodes: [node("Node A", "a")], deletedNodeNames: [], deletedNodes: [],
    enabledProxyGroups: ["select", "auto"], hiddenProxyGroups: [], customRules: [],
    customProxyGroups: [], customRuleSets: [], builtinRuleEdits: {}, ruleOrder: [],
    moduleRuleEditWarningAccepted: false, dialerProxyGroups: [], proxyGroupNameOverrides: {},
    listenerPorts: { "Node A": 41000 }, dnsYaml: "dns: {}", ruleProviderBaseUrl: origin + "/rules",
    testUrl: origin + "/test", testInterval: 600, sharedHealthChecks: true,
    cnIpNoResolve: true, experimentalCnUseCnRuleSet: false, ...overrides,
  };
  const hook = renderHook(useSubscriptionLink, { initialProps });
  const { result } = hook;
  return {
    ...hook, save, accept, options: initialProps,
    open: (mode: "quick" | "advanced" = "quick") => act(() => result.current.handleGenerateSubscription(mode)),
    submit: async () => { await act(() => result.current.handleCreateSubscription()); },
    copy: async () => { await act(() => result.current.handleCopyUrl()); },
    interval: (hours: number) => act(() => {
      result.current.setAutoUpdateEnabled(true);
      result.current.setAutoUpdateHours(hours);
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  draft = freshDraft();
  useUIStore.setState({ savedDraftSignature: null, unappliedInputCount: 0 });
});
afterEach(() => {
  cleanup();
  useUIStore.setState({ savedDraftSignature: null, unappliedInputCount: 0 });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("subscription dialog", () => {
  it.each([
    ["quick", { authChecked: false }, "blockedAuth", "正在确认登录状态，请稍后再试"],
    ["advanced", { generatedYaml: "" }, "blockedNoConfig", "请先生成配置后再生成订阅链接"],
  ] as const)("blocks %s when prerequisites are missing", (mode, props, result, title) => {
    const h = mount(props);
    h.open(mode);
    expect(h.result.current.subscriptionDialog).toBe(false);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title }));
    expect(events.subscriptionLinkIntent).toHaveBeenCalledWith({ mode, result });
  });

  it.each([undefined, "/login?return=home"])("hands the latest draft to login via %s", (loginHref) => {
    const navigate = vi.spyOn(window.location, "href", "set").mockImplementation(() => {});
    const h = mount({ user: null, subscriptionAdapter: loginHref ? { loginHref } : undefined });
    h.open();
    expect(events.subscriptionLinkIntent).toHaveBeenCalledWith({ mode: "quick", result: "blockedAuth" });
    expect(capture).not.toHaveBeenCalled();
    const action = toast.mock.calls[0][0].action;
    if (!action) throw new Error("Missing login action");
    render(action);
    draft = { ...draft, draftRevision: 1 };
    fireEvent.click(screen.getByRole("button", { name: "去登录" }));
    expect(capture).toHaveBeenCalledWith(draft);
    expect(navigate).toHaveBeenCalledWith(loginHref ?? "/login");
  });

  it("clamps saved hours and registers only unapplied dialog changes", () => {
    const h = mount({ editingSubscription: { ...editing, name: "", autoUpdateInterval: 7200, smartNodeMatchingEnabled: false } });
    h.open("advanced");
    expect(h.result.current).toMatchObject({
      subscriptionDialog: true, subscriptionName: "", autoUpdateEnabled: true,
      autoUpdateHours: 12, smartNodeMatchingEnabled: false,
    });
    expect(events.subscriptionLinkIntent).toHaveBeenCalledWith({ mode: "advanced", result: "opened" });
    const count = () => useUIStore.getState().unappliedInputCount;
    expect(count()).toBe(0);
    act(() => h.result.current.setSubscriptionName("renamed"));
    expect(count()).toBe(1);
    act(() => h.result.current.setSubscriptionName(""));
    expect(count()).toBe(0);
    act(() => h.result.current.setSmartNodeMatchingEnabled(true));
    expect(count()).toBe(1);
    h.unmount();
    expect(count()).toBe(0);
  });

  it("refreshes the user after acceptance and initializes the dialog with the Beijing date", async () => {
    vi.useFakeTimers({ now: new Date("2026-06-05T17:00:00Z") });
    const h = mount({ user: pendingUser });
    h.open();
    expect(h.result.current).toMatchObject({ saveRequirementDialog: true, subscriptionDialog: false });
    expect(events.subscriptionLinkIntent).toHaveBeenCalledWith({ mode: "quick", result: "blockedRequirement" });
    await act(() => h.result.current.handleAcceptSaveRequirement());
    expect(h.accept).toHaveBeenCalledOnce();
    expect(events.saveRequirementAccepted).toHaveBeenCalledOnce();
    expect(h.options.fetchUser).toHaveBeenCalledOnce();
    expect(h.result.current).toMatchObject({
      saveRequirementDialog: false, subscriptionDialog: true, subscriptionName: "我的配置 2026/06/06",
    });
  });

  it.each(["missing", "forbidden", "offline"])("keeps confirmation pending for %s acceptance", async (kind) => {
    const h = mount({ user: pendingUser, ...(kind === "missing" ? { subscriptionAdapter: {} } : {}) });
    const error = new Error("accept offline");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    if (kind === "forbidden") h.accept.mockResolvedValueOnce(new Response(null, { status: 403 }));
    if (kind === "offline") h.accept.mockRejectedValueOnce(error);
    h.open();
    await act(() => h.result.current.handleAcceptSaveRequirement());
    if (kind === "missing") expect(toast).toHaveBeenCalledWith({ title: "当前应用未配置保存前置确认接口", variant: "destructive" });
    if (kind === "offline") expect(log).toHaveBeenCalledWith("Accept save requirement error:", error);
    else expect(log).not.toHaveBeenCalled();
    expect(h.options.fetchUser).not.toHaveBeenCalled();
    expect(events.saveRequirementAccepted).not.toHaveBeenCalled();
    expect(h.result.current).toMatchObject({ saveRequirementDialog: true, subscriptionDialog: false });
  });
});

describe("subscription payload", () => {
  it("saves normalized sources, group settings, listener ports and the pre-request signature", async () => {
    const h = mount({
      customProxyGroups: [{ id: "c", name: "Custom", emoji: "", groupType: "select", advanced: { hidden: true } }],
      dialerProxyGroups: [{ id: "d", name: "Relay", type: "select", relayNodes: ["DIRECT"], targetNodes: [], hidden: true }],
    });
    h.open("advanced");
    act(() => h.result.current.setSubscriptionName(" My Sub "));
    h.interval(24);
    expect(useUIStore.getState().unappliedInputCount).toBe(1);
    const signature = getDraftSignature(draft);
    const pending = Promise.withResolvers<Response>();
    h.save.mockReturnValueOnce(pending.promise);
    let request: Promise<void>;
    act(() => { request = h.result.current.handleCreateSubscription(); });
    expect(h.result.current.isCreatingSubscription).toBe(true);
    expect(h.save.mock.calls[0][0]).toMatchObject({
      isEditing: false, subscriptionId: null,
      payload: {
        name: " My Sub ", templateId: "template-1", autoUpdateInterval: 86400,
        urls: [origin + "/sub"], subscriptionInfo: info,
        config: {
          sources: [{ content: origin + "/sub", userinfoUrl: origin + "/userinfo",
            userinfoUserAgent: "Clash.Meta", subscriptionUserInfo: info }],
          proxyGroupAdvanced: draft.proxyGroupAdvanced, proxyGroupAdvancedModeEnabled: true,
          customProxyGroups: h.options.customProxyGroups, dialerProxyGroups: h.options.dialerProxyGroups,
          listenerPorts: { "Node A": 41000 }, groupListeners: draft.groupListeners,
          proxyGroupOrder: ["select", "auto"], nodeNameFilter: { enabled: false, excludeRegexes: [] },
        },
      },
    });
    draft = { ...draft, proxyGroupOrder: ["auto"] };
    await act(async () => {
      pending.resolve(Response.json({ subscription: { token: "new", subscriptionUrl: url } }));
      await request;
    });
    expect(h.result.current).toMatchObject({ subscriptionUrl: url, isCreatingSubscription: false });
    expect(useUIStore.getState()).toMatchObject({ savedDraftSignature: signature, unappliedInputCount: 0 });
    expect(events.subscriptionLinkSaved).toHaveBeenCalledWith({
      flow: "create", mode: "advanced", result: "success", autoUpdateEnabled: true,
      autoUpdateHours: 24, smartMatchingEnabled: true, sourceCount: 1, nodeCount: 1,
    });
  });

  it("preserves provider and pasted metadata, skips empty imports and keeps populated forms", async () => {
    const h = mount({ nodes: [], storeSources: [
      { id: "provider", type: "url", content: " " + origin + "/sub ", tag: " Provider ", nameTemplate: " {name} ",
        useProxyProviders: true, lastParsedContent: " " + origin + "/parsed ", lastParsedTag: " Last ",
        lastParsedNameTemplate: " {tag}-{name} ", subscriptionUserInfo: {} },
      { id: "paste", type: "nodes", content: " ss://static ", lastParsedContent: " trojan://parsed " },
      { id: "blank", type: "url", content: "  " },
      { id: "empty", type: "yaml", formNodeSource: true, content: EMPTY_FORM_NODE_SOURCE },
      { id: "form", type: "yaml", formNodeSource: true, content: "proxies: [{name: test, type: direct}]" },
    ] });
    h.open();
    await h.submit();
    const { payload } = h.save.mock.calls[0][0];
    expect(payload).toMatchObject({ urls: [origin + "/sub"], config: { sources: [
      { id: "provider", content: origin + "/sub", tag: "Provider", nameTemplate: "{name}",
        useProxyProviders: true, lastParsedContent: origin + "/parsed", lastParsedTag: "Last",
        lastParsedNameTemplate: "{tag}-{name}" },
      { id: "paste", type: "nodes", content: " ss://static ", lastParsedContent: "trojan://parsed" },
      { id: "form", type: "yaml", formNodeSource: true },
    ] } });
    expect(payload).not.toHaveProperty("subscriptionInfo");
    expect(payload).not.toHaveProperty("config.sources.0.subscriptionUserInfo");
  });

  it("retains unrecognized URL text and handles a successful empty response", async () => {
    const h = mount({ nodes: [], storeSources: [
      { id: "a", type: "url", content: " invalid url ", userinfoUrl: " invalid info ", lastParsedContent: " old url " },
      { id: "b", type: "yaml", content: "proxies: []" },
    ] });
    h.save.mockResolvedValueOnce(new Response(null, { status: 200 }));
    h.open();
    await h.submit();
    const { payload } = h.save.mock.calls[0][0];
    expect(payload).toMatchObject({ urls: ["invalid url"], config: { sources: [
      { id: "a", content: "invalid url", userinfoUrl: "invalid info", lastParsedContent: "old url" },
      { id: "b", content: "proxies: []" },
    ] } });
    expect(payload).not.toHaveProperty("config.sources.1.lastParsedContent");
    expect(h.result.current.subscriptionUrl).toBe("");
    expect(events.subscriptionLinkSaved).toHaveBeenCalledWith(expect.objectContaining({ result: "success" }));
  });

  it("resolves traffic and expiry only for the source that owns the hints", async () => {
    const nodes = [node("剩余流量：3 GB", "a"), node("套餐流量：10 GB", "a"), node("套餐到期：2030-01-01", "a"), node("Regular", "b")];
    const h = mount({ nodes, storeSources: [
      { id: "a", type: "url", content: origin + "/a" }, { id: "b", type: "url", content: origin + "/b" },
    ] });
    h.open();
    draft.nodeNameFilter = { enabled: true, excludeRegexes: ["^剩余流量", "^套餐流量", "^套餐到期"] };
    await h.submit();
    const { payload } = h.save.mock.calls[0][0];
    const resolved = { upload: 7 * 1024 ** 3, download: 0, total: 10 * 1024 ** 3, expire: 1893499200 };
    expect(payload.subscriptionInfo).toEqual(resolved);
    expect(payload.nodes).toEqual(nodes);
    expect(payload.config).toMatchObject({
      nodeNameFilter: draft.nodeNameFilter, sources: [{ id: "a", subscriptionUserInfo: resolved }, { id: "b" }],
    });
    expect(payload).not.toHaveProperty("config.sources.1.subscriptionUserInfo");
  });

  it("updates the editing context with the old token if the response omits it", async () => {
    const h = mount({ editingSubscription: editing });
    h.save.mockResolvedValueOnce(Response.json({ subscription: {} }));
    h.open();
    act(() => h.result.current.setSubscriptionName("Updated"));
    await h.submit();
    expect(h.save.mock.calls[0][0]).toMatchObject({ isEditing: true, subscriptionId: "sub" });
    expect(h.options.setEditingSubscription).toHaveBeenCalledWith({ ...editing, name: "Updated" });
    expect(events.subscriptionLinkSaved).toHaveBeenCalledWith(expect.objectContaining({ flow: "update", result: "success" }));
    expect(useUIStore.getState().savedDraftSignature).toBe(getDraftSignature(draft));
  });
});

describe("validation and save errors", () => {
  it.each([
    [0, "自动更新间隔必须是有效小时数"], [1.5, "自动更新间隔必须是整数小时"], [1, "自动更新最小间隔为 12 小时"],
  ] as const)("rejects %s hours before saving", async (hours, title) => {
    const h = mount();
    h.open();
    h.interval(hours);
    await h.submit();
    expect(h.save).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith({ title, variant: "warning" });
    expect(events.subscriptionLinkSaved).toHaveBeenCalledWith(expect.objectContaining({ result: "validationError" }));
  });

  it("converts fractional hours if allowed by the adapter", async () => {
    const saveSubscription = vi.fn<(request: HomeSubscriptionSaveInput) => Promise<Response>>(async () => Response.json({}));
    const h = mount({ subscriptionAdapter: { saveSubscription,
      autoUpdateIntervalPolicy: { defaultHours: 12, minHours: 0.1, stepHours: 0.1, requireIntegerHours: false } } });
    expect(h.result.current.autoUpdateHours).toBe(12);
    h.open();
    h.interval(0.1);
    await h.submit();
    expect(saveSubscription.mock.calls[0][0].payload.autoUpdateInterval).toBe(360);
  });

  it("checks the name and current YAML, then reports a missing save adapter", async () => {
    const h = mount();
    h.open();
    act(() => h.result.current.setSubscriptionName("   "));
    await h.submit();
    expect(events.subscriptionLinkSaved).toHaveBeenLastCalledWith(expect.objectContaining({ result: "validationError" }));
    act(() => h.result.current.setSubscriptionName("Sub"));
    h.rerender({ ...h.options, generatedYaml: "" });
    await h.submit();
    expect(events.subscriptionLinkSaved).toHaveBeenLastCalledWith(expect.objectContaining({ result: "noInput" }));
    expect(h.save).not.toHaveBeenCalled();
    h.rerender({ ...h.options, subscriptionAdapter: {} });
    await h.submit();
    expect(toast).toHaveBeenCalledWith({ title: "当前应用未配置订阅保存接口", variant: "destructive" });
  });

  it.each(["success", "unauthorized", "rejected"])("discards a late %s after a reset", async (kind) => {
    const h = mount();
    h.open();
    h.save.mockImplementationOnce(async () => {
      draft = { ...draft, draftRevision: 1 };
      if (kind === "rejected") throw new Error("late request");
      return Response.json({ subscription: { subscriptionUrl: url } }, { status: kind === "unauthorized" ? 401 : 200 });
    });
    await h.submit();
    expect(h.save).toHaveBeenCalledOnce();
    expect(h.result.current).toMatchObject({ subscriptionUrl: "", isCreatingSubscription: false });
    expect(h.options.clearUser).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(events.subscriptionLinkSaved).not.toHaveBeenCalled();
    expect(useUIStore.getState().savedDraftSignature).toBeNull();
  });

  it("closes the dialog and clears an expired session", async () => {
    const h = mount();
    h.open();
    h.save.mockResolvedValueOnce(Response.json({ error: "expired" }, { status: 401 }));
    await h.submit();
    expect(h.options.clearUser).toHaveBeenCalledOnce();
    expect(h.result.current.subscriptionDialog).toBe(false);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "生成订阅链接需要登录", variant: "warning" }));
  });

  it.each([
    [400, "bad input", "validationError"], [500, "创建失败", "runtimeError"], [0, "创建订阅失败，请稍后重试", "runtimeError"],
  ] as const)("reports failed saves (status %s)", async (status, title, result) => {
    const h = mount();
    h.open();
    const error = new Error("save offline");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    if (status) h.save.mockResolvedValueOnce(Response.json(status === 400 ? { error: "bad input" } : {}, { status }));
    else h.save.mockRejectedValueOnce(error);
    await h.submit();
    if (status) expect(log).not.toHaveBeenCalled();
    else expect(log).toHaveBeenCalledWith("Create subscription error:", error);
    expect(toast).toHaveBeenCalledWith({ title, variant: "destructive" });
    expect(events.subscriptionLinkSaved).toHaveBeenCalledWith(expect.objectContaining({ result }));
    expect(h.result.current.isCreatingSubscription).toBe(false);
    expect(useUIStore.getState().savedDraftSignature).toBeNull();
  });
});

describe("copying subscription links", () => {
  it.each(["create", "update"])("copies a saved %s link for two seconds", async (flow) => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const h = mount({ editingSubscription: flow === "update" ? editing : null });
    h.open();
    await h.copy();
    expect(writeText).not.toHaveBeenCalled();
    await h.submit();
    await h.copy();
    expect(writeText).toHaveBeenCalledWith(url);
    expect(events.subscriptionLinkCopied).toHaveBeenCalledWith({ mode: "quick", flow });
    expect(h.result.current.copied).toBe(true);
    act(() => { vi.advanceTimersByTime(1999); });
    expect(h.result.current.copied).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(h.result.current.copied).toBe(false);
  });

  it.each([true, false])("cleans up the fallback textarea (success %s)", async (success) => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockRejectedValue(new Error("clipboard denied"));
    vi.stubGlobal("navigator", success ? {} : { clipboard: { writeText } });
    const link = success ? "http://local.subboost.test/s/old" : url;
    const h = mount({ editingSubscription: editing });
    act(() => h.result.current.setSubscriptionUrl(link));
    let selected: string | undefined;
    const exec = vi.fn(() => {
      selected = document.querySelector("textarea")?.value;
      return success;
    });
    const original = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
    try {
      await h.copy();
    } finally {
      if (original) Object.defineProperty(document, "execCommand", original);
      else Reflect.deleteProperty(document, "execCommand");
    }
    expect(exec).toHaveBeenCalledWith("copy");
    expect(selected).toBe(link);
    expect(document.querySelector("textarea")).toBeNull();
    expect(h.result.current.copied).toBe(success);
    if (success) {
      expect(events.subscriptionLinkCopied).toHaveBeenCalledWith({ flow: "update", mode: "quick" });
      expect(toast).not.toHaveBeenCalled();
    } else {
      expect(writeText).toHaveBeenCalledWith(link);
      expect(toast).toHaveBeenCalledWith({ title: "复制失败，请手动复制订阅链接", variant: "destructive" });
      expect(events.subscriptionLinkCopied).not.toHaveBeenCalled();
    }
  });
});
