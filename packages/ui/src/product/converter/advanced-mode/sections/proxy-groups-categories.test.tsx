// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROXY_GROUP_MODULES } from "@subboost/core/generator/proxy-groups";
import { EXPERIMENTAL_CN_RULE } from "@subboost/core/generator/rules";
import type { GroupAdvancedSettingsDialog } from "./group-advanced-settings-dialog";
import type { ProxyGroupAdvancedPanel } from "./proxy-group-advanced-panel";
import { buildTargetRuleView } from "./proxy-group-rule-projection";
import { ProxyGroupsCategories } from "./proxy-groups-categories";

const mocks = vi.hoisted(() => ({
  store: vi.fn(), confirm: vi.fn(), toast: vi.fn(), generate: vi.fn(),
  rules: { loadCnCandidateRules: vi.fn() },
}));
vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: mocks.store }));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: mocks.confirm }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));
vi.mock("@subboost/ui/product/api-adapter", () => ({ useProductApiAdapter: () => ({ rules: mocks.rules }) }));
vi.mock("@subboost/core/generator/proxy-groups", async (original) => {
  const actual = await original<typeof import("@subboost/core/generator/proxy-groups")>();
  const modules = actual.PROXY_GROUP_MODULES.filter(({ id }) => ["ad", "cn", "ai", "google", "youtube"].includes(id));
  return {
    ...actual,
    PROXY_GROUP_MODULES: [...modules, { ...modules[0], category: "other", id: "", name: "Invalid", rules: [] }],
    generateProxyGroups: mocks.generate,
  };
});
vi.mock("./proxy-groups-custom-groups-panel", () => ({ ProxyGroupsCustomGroupsPanel: () => <div>Custom groups</div> }));
vi.mock("./proxy-groups-custom-routing-rules", () => ({ ProxyGroupsCustomRoutingRules: () => <div>Custom rules</div> }));
vi.mock("./proxy-group-advanced-panel", () => ({
  ProxyGroupAdvancedPanel: ({ target, rulesContent, onChange }: ComponentProps<typeof ProxyGroupAdvancedPanel>) => (
    <section aria-label={`${target.kind}:${target.id} ${target.name}`}>
      <button onClick={() => onChange({ sourceIds: ["source-a"] })}>Choose source</button>
      {rulesContent}
    </section>
  ),
}));
vi.mock("./group-advanced-settings-dialog", () => ({
  GroupAdvancedSettingsDialog: (props: ComponentProps<typeof GroupAdvancedSettingsDialog>) => (
    <div role="dialog" aria-label={props.groupName}>
      {props.groupType} {props.hidden ? "hidden" : "visible"}
      <button onClick={() => props.onOpenChange(true)}>Keep open</button>
      <button onClick={() => props.onOpenChange(false)}>Close</button>
      <button onClick={() => props.onSave({ groupType: "load-balance", hidden: false, listener: null })}>Balance</button>
      <button onClick={() => props.onSave({
        groupType: "load-balance", strategy: "round-robin", hidden: false, listener: null,
      })}>Rotate</button>
      <button onClick={() => props.onSave({
        groupType: "fallback", hidden: true, strategy: "round-robin",
        listener: { port: props.listenerBinding?.port ?? 9001, enabled: !!props.listenerBinding, allowLan: !props.listenerBinding },
      })}>Fallback</button>
    </div>
  ),
}));

const custom = { id: "custom", name: "🤖 Custom", emoji: "🤖", groupType: "select" } as const;
const ad = { kind: "module", id: "ad" } as const;
const ai = { kind: "module", id: "ai" } as const;
const extra = { id: "extra", name: "Extra", behavior: "domain", path: "geosite/extra.mrs", noResolve: true } as const;
const base = "https://local.subboost.test/rules/";
const manual = { id: "manual", type: "DOMAIN", value: "local.subboost.test", target: "🛑 Filter" };

function mount(patch: Record<string, unknown> = {}) {
  const actions = {
    toggleProxyGroup: vi.fn(), hideProxyGroup: vi.fn(), restoreHiddenProxyGroup: vi.fn(),
    setCnIpNoResolve: vi.fn(), setExperimentalCnUseCnRuleSet: vi.fn(),
    setProxyGroupNameOverride: vi.fn(), clearProxyGroupNameOverride: vi.fn(),
    addModuleRules: vi.fn(), removeModuleRule: vi.fn(), moveModuleRule: vi.fn(),
    resetModuleRuleTarget: vi.fn(), restoreModuleRule: vi.fn(), acceptModuleRuleEditWarning: vi.fn(),
    updateCustomRule: vi.fn(), removeCustomRule: vi.fn(),
    setProxyGroupAdvancedModeEnabled: vi.fn(), updateProxyGroupAdvanced: vi.fn(), setGroupListener: vi.fn(),
  };
  let snapshot: Record<string, unknown> = {
    ...actions, ruleProviderBaseUrl: base, enabledProxyGroups: ["ad", "ai", "cn"], hiddenProxyGroups: ["google"],
    customProxyGroups: [custom], proxyGroupNameOverrides: { ad: "Filter", ai: "Assist" },
    cnIpNoResolve: false, experimentalCnUseCnRuleSet: false, proxyGroupAdvancedModeEnabled: false,
    moduleRuleEditWarningAccepted: false, ...patch,
  };
  mocks.store.mockImplementation(() => snapshot);
  const view = render(<ProxyGroupsCategories />);
  return {
    ...actions,
    change(next: Record<string, unknown>) {
      snapshot = { ...snapshot, ...next };
      view.rerender(<ProxyGroupsCategories />);
    },
  };
}

function press(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function pick(trigger: HTMLElement, name: string) {
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

function row(name: string) {
  const element = screen.getByText(name).closest<HTMLElement>(".proxy-group-rule-row");
  if (!element) throw new Error(`Missing rule row for ${name}`);
  return within(element);
}

function header(name: string) {
  const element = screen.getByLabelText(`启用 ${name} 分流组`).parentElement?.parentElement;
  if (!element) throw new Error(`Missing group header for ${name}`);
  return within(element);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirm.mockResolvedValue(true);
  mocks.generate.mockReturnValue([]);
  mocks.rules.loadCnCandidateRules.mockResolvedValue([]);
});
afterEach(cleanup);

describe("ProxyGroupsCategories", () => {
  it("shows read-only rules URL, advanced mode and only the custom groups by default", () => {
    const store = mount();
    const grid = screen.getByTitle(base).closest(".grid");
    expect(grid?.classList.contains("grid-cols-[minmax(0,1fr)_96px]")).toBe(true);
    expect(grid?.classList.contains("md:grid-cols-[minmax(0,1fr)_96px]")).toBe(false);
    expect(screen.getByText(base).closest(".min-w-0.space-y-1")).toBeTruthy();
    expect(screen.getByText("高级模式").classList.contains("text-amber-300")).toBe(true);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Custom groups")).toBeTruthy();
    expect(screen.getByText("Custom rules")).toBeTruthy();
    expect(screen.queryByText("🛑 Filter")).toBeNull();
    expect(screen.getByText("未开启")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "高级模式" }));
    expect(store.setProxyGroupAdvancedModeEnabled).toHaveBeenCalledWith(true);
    store.change({ proxyGroupAdvancedModeEnabled: true });
    expect(screen.getByText("已开启")).toBeTruthy();
    press(/其他/);
    press("展开 Invalid");
    expect(screen.getByLabelText("展开 Invalid").getAttribute("aria-expanded")).toBe("false");
  });

  it.each([false, true])("applies delayed custom defaults once (already open: %s)", (open) => {
    const store = mount({ customProxyGroups: [] });
    expect(screen.queryByText("Custom groups")).toBeNull();
    press(/核心组/);
    if (open) press(/自定义分组/);
    store.change({ customProxyGroups: [custom] });
    expect(screen.getByText("Custom groups")).toBeTruthy();
    expect(screen.getByText("🛑 Filter")).toBeTruthy();
    press(/自定义分组/);
    store.change({ customProxyGroups: [] });
    store.change({ customProxyGroups: [custom] });
    expect(screen.queryByText("Custom groups")).toBeNull();
    press(/核心组/);
    expect(screen.queryByText("🛑 Filter")).toBeNull();
  });

  it("restores a hidden group and expands the right category", async () => {
    const store = mount();
    expect(screen.getByText("常用服务").closest("button")?.textContent).toContain("1/2");
    await pick(screen.getByTitle("恢复隐藏分组"), "🔍 谷歌服务");
    expect(store.restoreHiddenProxyGroup).toHaveBeenCalledWith("google");
    expect(screen.getByText("🤖 Assist")).toBeTruthy();
    expect(screen.queryByText("🔍 谷歌服务")).toBeNull();
    store.change({ hiddenProxyGroups: [] });
    expect(screen.getByText("🔍 谷歌服务")).toBeTruthy();
    expect(screen.queryByTitle("恢复隐藏分组")).toBeNull();
  });

  it("confirms disabling and hiding a core module and clears expansion only on accepted hide", async () => {
    const store = mount();
    press(/核心组/);
    const group = header("🛑 Filter");
    expect(group.queryByTitle("改名")).toBeNull();
    const toggle = group.getByRole("switch");
    mocks.confirm.mockResolvedValueOnce(false);
    await act(async () => { fireEvent.click(toggle); });
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: "继续取消", variant: "warning" }));
    expect(store.toggleProxyGroup).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(toggle); });
    expect(store.toggleProxyGroup).toHaveBeenCalledWith("ad");
    press("展开 🛑 Filter");
    expect(screen.getByText("广告域名")).toBeTruthy();
    press("收起 🛑 Filter");
    expect(screen.queryByText("广告域名")).toBeNull();
    press("展开 🛑 Filter");
    mocks.confirm.mockResolvedValueOnce(false);
    await act(async () => { fireEvent.click(group.getByTitle("删除")); });
    expect(store.hideProxyGroup).not.toHaveBeenCalled();
    expect(screen.getByText("广告域名")).toBeTruthy();
    await act(async () => { fireEvent.click(group.getByTitle("删除")); });
    expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ confirmText: "删除", variant: "warning" }));
    expect(store.hideProxyGroup).toHaveBeenCalledWith("ad");
    expect(screen.queryByText("广告域名")).toBeNull();
  });

  it("enables disabled core groups and toggles service groups directly", async () => {
    const store = mount({ enabledProxyGroups: ["ai"] });
    press(/核心组/);
    press(/常用服务/);
    fireEvent.click(header("🛑 Filter").getByRole("switch"));
    fireEvent.click(header("🤖 Assist").getByRole("switch"));
    expect(store.toggleProxyGroup.mock.calls).toEqual([["ad"], ["ai"]]);
    expect(mocks.confirm).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(header("🤖 Assist").getByTitle("删除")); });
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ variant: "default" }));
    expect(store.hideProxyGroup).toHaveBeenCalledWith("ai");
  });

  it("rejects custom and dialer collisions, cancels, clears, and commits edited names", () => {
    const store = mount({ dialerProxyGroups: [null, { name: " " }, { name: " 🤖 Dialer " }] });
    press(/常用服务/);
    function edit() {
      fireEvent.click(header("🤖 Assist").getByTitle("改名"));
      return screen.getByPlaceholderText("代理组名称");
    }
    const input = edit();
    expect(screen.getByDisplayValue("🤖")).toBeTruthy();
    expect(input.getAttribute("value")).toBe("Assist");
    for (const value of ["Custom", "Dialer"]) {
      mocks.toast.mockClear();
      fireEvent.change(input, { target: { value } });
      press("保存");
      expect(mocks.toast).toHaveBeenCalledWith({ title: "代理组名称已存在，请换一个名称。", variant: "warning" });
      expect(store.setProxyGroupNameOverride).not.toHaveBeenCalled();
    }
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByPlaceholderText("代理组名称")).toBeNull();
    for (const value of ["", "AI 服务"]) {
      fireEvent.change(edit(), { target: { value } });
      press("保存");
    }
    expect(store.clearProxyGroupNameOverride.mock.calls).toEqual([["ai"], ["ai"]]);
    fireEvent.change(edit(), { target: { value: "  Unique  " } });
    press("保存");
    expect(store.setProxyGroupNameOverride).toHaveBeenCalledWith("ai", "🤖 Unique");
    expect(screen.queryByPlaceholderText("代理组名称")).toBeNull();
  });

  it("moves and removes rules with the source ID, preserving the manual rule index", async () => {
    const store = mount({
      customRuleSets: [{ ...extra, target: "🛑 Filter" }],
      customRules: [{ ...manual, id: "other", target: ai }, manual],
    });
    press(/核心组/);
    press("展开 🛑 Filter");
    expect(header("🛑 Filter").getByText("3 规则")).toBeTruthy();
    expect(row("Extra").getByText("no-resolve")).toBeTruthy();
    expect(row("Extra").getByText(extra.path)).toBeTruthy();
    await pick(screen.getByLabelText("移动 Extra 规则集"), "🤖 Custom");
    expect(store.moveModuleRule).toHaveBeenCalledWith(ad, "extra", expect.objectContaining({ kind: "custom", id: "custom" }));
    fireEvent.click(row("Extra").getByTitle("删除规则集"));
    expect(store.removeModuleRule).toHaveBeenCalledWith(ad, "extra");
    await pick(screen.getByLabelText("移动 local.subboost.test 规则"), "🤖 Assist");
    expect(store.updateCustomRule).toHaveBeenCalledWith("manual", { target: ai });
    press("删除 local.subboost.test 规则");
    expect(store.removeCustomRule).toHaveBeenCalledWith(1);
  });

  it("adds CN candidates and forwards both CN switches", async () => {
    mocks.rules.loadCnCandidateRules.mockResolvedValueOnce([extra]);
    const store = mount();
    press(/核心组/);
    press("展开 🔒 国内服务");
    fireEvent.click(await screen.findByLabelText("启用 Extra 规则集"));
    expect(store.addModuleRules).toHaveBeenCalledWith({ kind: "module", id: "cn" }, [
      { id: "extra", name: "Extra", behavior: "domain", path: extra.path },
    ]);
    fireEvent.click(screen.getByLabelText("国内 IP 规则不解析域名"));
    expect(store.setCnIpNoResolve).toHaveBeenCalledWith(true);
    press(`恢复 ${EXPERIMENTAL_CN_RULE.name} 规则集`);
    expect(store.setExperimentalCnUseCnRuleSet).toHaveBeenCalledWith(true);
  });

  it.each([
    ["🤖 Assist", ai, false],
    ["📹 油管视频", { kind: "module", id: "youtube" }, true],
    ["🤖 Custom", { kind: "custom", id: "custom" }, false],
  ] as const)("sends the experimental rule to %s, enabling only disabled modules", async (name, target, enable) => {
    const store = mount({
      experimentalCnUseCnRuleSet: true,
      customRuleSets: target.kind === "custom" ? [{ ...EXPERIMENTAL_CN_RULE, target }] : [],
    });
    press(/核心组/);
    press("展开 🔒 国内服务");
    await pick(screen.getByLabelText(`移动 ${EXPERIMENTAL_CN_RULE.name} 规则集`), name);
    expect(store.addModuleRules).toHaveBeenCalledWith(target, [EXPERIMENTAL_CN_RULE]);
    expect(store.toggleProxyGroup.mock.calls).toEqual(enable ? [[target.id]] : []);
    expect(store.setExperimentalCnUseCnRuleSet).toHaveBeenCalledWith(false);
  });

  it.each([ai, { kind: "custom", id: "custom" }] as const)("distinguishes moving, removing and restoring to %j", (target) => {
    const key = "module:ad:category-ads-all";
    const store = mount({ builtinRuleEdits: { [key]: { target } } });
    press(/核心组/);
    press("展开 🛑 Filter");
    expect(row("广告域名").getByText("已移动")).toBeTruthy();
    press("恢复默认目标 广告域名 规则集");
    expect(store.resetModuleRuleTarget).toHaveBeenCalledWith("ad", "category-ads-all");
    press(/常用服务/);
    press("展开 🤖 Assist");
    expect(screen.getAllByText("广告域名")).toHaveLength(target.kind === "module" ? 2 : 1);
    if (target.kind === "module") {
      const moved = screen.getByLabelText("移动 广告域名 规则集").closest(".proxy-group-rule-row");
      expect(moved?.textContent).toContain("预设");
    }
    store.change({ builtinRuleEdits: { [key]: { enabled: false, target } } });
    expect(row("广告域名").getByText("已移除")).toBeTruthy();
    press("恢复 广告域名 规则集");
    expect(store.restoreModuleRule).toHaveBeenCalledWith("ad", "category-ads-all");
    store.change({ builtinRuleEdits: null });
    expect(row("广告域名").getByText("预设")).toBeTruthy();
    expect(header("🛑 Filter").getByText("1 规则")).toBeTruthy();
  });

  it("blocks restoring an excluded preset whose ID already belongs to a custom rule", () => {
    const store = mount({
      builtinRuleEdits: { "module:ad:category-ads-all": { enabled: false } },
      customRuleSets: [{ ...extra, id: "category-ads-all", target: custom.name }],
    });
    press(/核心组/);
    press("展开 🛑 Filter");
    press("恢复 广告域名 规则集");
    expect(store.restoreModuleRule).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "warning", title: "规则集已在其他分流组中" }));
  });

  it("keeps same-name custom targets separate from built-ins", () => {
    const target = { kind: "custom", id: "custom" } as const;
    const options = {
      customProxyGroups: [{ ...custom, name: "🤖 Assist" }],
      customRuleSets: [{ ...extra, target }],
      builtinRuleEdits: { "module:ad:category-ads-all": { target } },
      proxyGroupNameOverrides: { ai: "Assist" },
    };
    const view = buildTargetRuleView({
      ...options, modules: PROXY_GROUP_MODULES, enabledModules: ["ai", "ad", "cn"],
      literalTargetNames: ["🤖 Assist"], cnIpNoResolve: false,
    });
    expect(view.ruleSetsByTarget["custom:custom"]).toEqual([expect.objectContaining({ id: "category-ads-all" })]);
    expect(view.ruleSetsByTarget.ai).toBeUndefined();
    mount(options);
    press(/常用服务/);
    press("展开 🤖 Assist");
    expect(screen.queryByText("Extra")).toBeNull();
    expect(screen.queryByText("广告域名")).toBeNull();
  });

  it.each([true, false])("projects the CN IP flag onto the destination (%s)", (noResolve) => {
    mount({
      cnIpNoResolve: noResolve,
      builtinRuleEdits: { "module:cn:cn-ip": { target: ad }, "module:cn:geolocation-cn": { enabled: false } },
    });
    press(/核心组/);
    press("展开 🛑 Filter");
    expect(row("国内IP").getByText("预设")).toBeTruthy();
    expect(Boolean(row("国内IP").queryByText("no-resolve"))).toBe(noResolve);
    expect(screen.queryByText("国内域名 (精简)")).toBeNull();
  });

  it.each([ad, { kind: "custom", id: "missing" }] as const)("keeps a single original for %j despite invalid edits", (target) => {
    mount({
      builtinRuleEdits: {
        malformed: { target: ai }, "module:missing:x": { target: ai }, "module:ad:missing": { target: ai },
        "module:ad:category-ads-all": { target },
      },
      customRuleSets: [{ ...extra, target: "Missing" }],
    });
    press(/核心组/);
    press("展开 🛑 Filter");
    expect(row("广告域名").getByText("预设")).toBeTruthy();
    expect(header("🛑 Filter").getByText("1 规则")).toBeTruthy();
    expect(screen.queryByText("Extra")).toBeNull();
  });

  it("counts only effective nodes and handles malformed proxy lists", () => {
    const store = mount();
    expect(mocks.generate).not.toHaveBeenCalled();
    const node = { name: "US", type: "ss", server: "203.0.113.2", port: 8388, cipher: "aes-128-gcm" };
    mocks.generate.mockReturnValue([
      { name: "🛑 Filter", proxies: ["US", "DIRECT", "REJECT", "🤖 Assist", "Notice", null] },
      { name: "🔒 国内服务", proxies: "bad" },
    ]);
    store.change({
      nodes: [{ ...node, name: "Notice", _originName: "套餐到期提醒" }, node],
      nodeNameFilter: { enabled: true, excludeRegexes: ["套餐到期"] },
    });
    expect(mocks.generate).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: [node] }));
    press(/核心组/);
    expect(header("🛑 Filter").getByText("1 节点")).toBeTruthy();
    expect(header("🔒 国内服务").getByText("0 节点")).toBeTruthy();
  });

  it("routes advanced settings to the selected group and preserves or clears strategy as needed", () => {
    const store = mount({ proxyGroupAdvancedModeEnabled: true });
    press(/常用服务/);
    press("展开 🤖 Assist");
    fireEvent.click(within(screen.getByRole("region", { name: "module:ai 🤖 Assist" })).getByText("Choose source"));
    expect(store.updateProxyGroupAdvanced).toHaveBeenCalledWith("ai", { sourceIds: ["source-a"] });
    press("打开 🤖 Assist 高级设置");
    press("Keep open");
    expect(screen.getByRole("dialog", { name: "🤖 Assist" }).textContent).toContain("select visible");
    press("Balance");
    expect(store.updateProxyGroupAdvanced).toHaveBeenLastCalledWith("ai", {
      hidden: false, groupType: "load-balance", strategy: "consistent-hashing",
    });
    expect(store.setGroupListener).toHaveBeenLastCalledWith(ai, null);
    press("Close");
    expect(screen.queryByRole("dialog")).toBeNull();
    store.change({ proxyGroupAdvanced: { ai: { groupType: "fallback", hidden: true } } });
    press("打开 🤖 Assist 高级设置");
    expect(screen.getByRole("dialog").textContent).toContain("fallback hidden");
    press("Rotate");
    expect(store.updateProxyGroupAdvanced).toHaveBeenLastCalledWith("ai", {
      hidden: false, groupType: "load-balance", strategy: "round-robin",
    });
    press("Fallback");
    expect(store.updateProxyGroupAdvanced.mock.lastCall).toStrictEqual([
      "ai", { hidden: true, groupType: "fallback", strategy: undefined, testUrl: undefined },
    ]);
    expect(store.setGroupListener).toHaveBeenLastCalledWith(ai, { port: 9001, enabled: false, allowLan: true });
    store.change({ groupListeners: [{ target: ai, port: 7891, enabled: true, allowLan: false }] });
    press("Fallback");
    expect(store.setGroupListener).toHaveBeenLastCalledWith(ai, { port: 7891, enabled: true, allowLan: false });
  });
});
