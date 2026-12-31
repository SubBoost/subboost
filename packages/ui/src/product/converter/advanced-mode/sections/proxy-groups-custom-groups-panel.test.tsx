// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROXY_GROUP_MODULES } from "@subboost/core/generator/proxy-groups";
import type {
  BuiltinRuleEdits, CustomProxyGroup, CustomRule, CustomRuleSet, GroupListenerBinding,
} from "@subboost/core/types/config";
import { ProxyGroupsCustomGroupsPanel } from "./proxy-groups-custom-groups-panel";

const notifications = vi.hoisted(() => ({
  toast: vi.fn(),
  confirmDialog: vi.fn(async () => true),
  proxyGroupAdded: vi.fn(),
}));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: notifications.toast }));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: notifications.confirmDialog }));
vi.mock("@subboost/ui/product/interactions", () => ({ useProductInteractionAdapter: () => notifications }));
vi.mock("@subboost/ui/store/config-store", () => {
  const getState = () => store;
  return { useConfigStore: Object.assign(getState, { getState }) };
});

const source: CustomProxyGroup = { id: "source", emoji: "🧩", name: "🧩 Source", groupType: "select" };
const destination: CustomProxyGroup = { ...source, id: "dest", name: "🧩 Target" };
const sourceRef = { kind: "custom", id: source.id } as const;
const destRef = { kind: "custom", id: destination.id } as const;
const rule: CustomRuleSet = {
  id: "rule-a", name: "Rule A", behavior: "domain", path: "geosite/rule-a.mrs", target: source.name,
};
const auto = { kind: "module", id: "auto", name: "⚡ Auto" };
const ad = { kind: "module", id: "ad", name: "🛑 Ads" };
const description = "描述文本（默认: 自定义代理组）";

function makeStore() {
  return {
    enabledProxyGroups: ["auto"],
    hiddenProxyGroups: PROXY_GROUP_MODULES.map(({ id }) => id).filter(id => !["auto", "ad", "cn"].includes(id)),
    proxyGroupNameOverrides: { auto: auto.name, ad: ad.name },
    customProxyGroups: [source, destination],
    customRuleSets: [rule],
    customRules: [] as CustomRule[],
    builtinRuleEdits: {} as BuiltinRuleEdits,
    cnIpNoResolve: false,
    dialerProxyGroups: [null, { name: 456 }, { name: " " }, { name: "  🧩 Dialer " }],
    groupListeners: [] as GroupListenerBinding[],
    sources: [],
    nodes: [],
    proxyGroupAdvanced: {},
    ruleProviderBaseUrl: "https://local.subboost.test/",
    testUrl: "https://local.subboost.test/ping",
    testInterval: 300,
    addCustomProxyGroup: vi.fn(),
    removeCustomProxyGroup: vi.fn(),
    updateCustomProxyGroup: vi.fn(),
    setGroupListener: vi.fn(),
    updateCustomRule: vi.fn(),
    removeCustomRule: vi.fn(),
    moveModuleRule: vi.fn(),
    removeModuleRule: vi.fn(),
    toggleProxyGroup: vi.fn(),
  };
}
let store: ReturnType<typeof makeStore>;
beforeEach(() => {
  store = makeStore();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function change(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}
function expand(name = source.name) {
  fireEvent.click(screen.getByLabelText("展开 " + name));
}
function openMoveMenu(label = "移动 Rule A 规则集") {
  fireEvent.keyDown(screen.getByLabelText(label), { key: "Enter" });
  return within(screen.getByRole("menu"));
}
function chooseTarget(name: string, label?: string) {
  fireEvent.click(openMoveMenu(label).getByRole("menuitem", { name }));
}

describe("custom group editor", () => {
  it("adds a manual group, resets both fields and rotates the emoji", () => {
    store.customProxyGroups = [];
    store.customRuleSets = [];
    vi.spyOn(Math, "random").mockReturnValue(0);
    render(<ProxyGroupsCustomGroupsPanel />);
    expect(screen.getByText("暂无自定义分组")).toBeTruthy();
    const name = screen.getByPlaceholderText<HTMLInputElement>("自定义分组名称");
    const details = screen.getByPlaceholderText<HTMLInputElement>(description);
    const emoji = screen.getByLabelText<HTMLInputElement>("emoji");
    expect(emoji.value).toBe("🧩");
    change(name, "  ");
    fireEvent.click(screen.getByTitle("新增"));
    expect(store.addCustomProxyGroup).not.toHaveBeenCalled();
    expect(notifications.toast).not.toHaveBeenCalled();
    change(name, "   New ");
    change(details, "  Useful group  ");
    fireEvent.click(screen.getByTitle("新增"));
    expect(store.addCustomProxyGroup).toHaveBeenCalledWith({
      name: "🧩 New", emoji: "🧩", description: "Useful group", groupType: "select",
    });
    expect(notifications.proxyGroupAdded).toHaveBeenCalledWith({ groupType: "select" });
    expect([emoji.value, name.value, details.value]).toEqual(["🚀", "", ""]);
    change(emoji, "");
    change(name, "Plain");
    fireEvent.click(screen.getByTitle("新增"));
    expect(store.addCustomProxyGroup).toHaveBeenLastCalledWith({
      name: "Plain", emoji: "", description: "", groupType: "select",
    });
    expect(notifications.proxyGroupAdded).toHaveBeenCalledTimes(2);
  });

  it.each([["🧩", "Source"], ["🧩", "Dialer"], ["⚡", "Auto"]])(
    "rejects duplicate names from every source (%s %s)", (emoji, name) => {
      render(<ProxyGroupsCustomGroupsPanel />);
      change(screen.getByLabelText("emoji"), emoji);
      change(screen.getByPlaceholderText("自定义分组名称"), name);
      fireEvent.click(screen.getByTitle("新增"));
      expect(notifications.toast).toHaveBeenCalledWith({
        title: "代理组名称已存在，请换一个名称。", variant: "warning",
      });
      expect(store.addCustomProxyGroup).not.toHaveBeenCalled();
      expect(notifications.proxyGroupAdded).not.toHaveBeenCalled();
      expect(screen.getByDisplayValue(name)).toBeTruthy();
    },
  );

  it("discards a blank or duplicate rename and rebuilds the draft on reopen", () => {
    render(<ProxyGroupsCustomGroupsPanel />);
    expand();
    const edit = () => fireEvent.click(screen.getAllByTitle("改名")[0]);
    edit();
    const name = screen.getByPlaceholderText<HTMLInputElement>("代理组名称");
    expect(name.value).toBe("Source");
    change(name, "   ");
    fireEvent.keyDown(name, { key: "Enter" });
    expect(notifications.toast).not.toHaveBeenCalled();
    change(name, "Target");
    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.click(screen.getByTitle("保存"));
    expect(notifications.toast).toHaveBeenCalledTimes(2);
    expect(notifications.toast).toHaveBeenCalledWith({
      title: "代理组名称已存在，请换一个名称。", variant: "warning",
    });
    change(screen.getAllByPlaceholderText(description)[1], "discard");
    fireEvent.click(screen.getByTitle("取消"));
    expect(screen.getByLabelText("收起 " + source.name)).toBeTruthy();
    edit();
    expect(screen.getByDisplayValue("Source")).toBeTruthy();
    expect(screen.queryByDisplayValue("discard")).toBeNull();
    fireEvent.keyDown(screen.getByPlaceholderText("代理组名称"), { key: "Escape" });
    expect(screen.queryByPlaceholderText("代理组名称")).toBeNull();
    expect(store.updateCustomProxyGroup).not.toHaveBeenCalled();
  });

  it("defaults the missing emoji, then accepts a renamed group and description", () => {
    store.customProxyGroups = [{ ...source, name: "No Emoji", emoji: "", description: "Old" }];
    render(<ProxyGroupsCustomGroupsPanel />);
    fireEvent.click(screen.getByTitle("改名"));
    const name = screen.getByDisplayValue("No Emoji");
    const emoji = screen.getByPlaceholderText<HTMLInputElement>("🧩");
    expect(emoji.value).toBe("🧩");
    change(emoji, "1️⃣");
    change(name, "Renamed ");
    change(screen.getByDisplayValue("Old"), "New description");
    fireEvent.keyDown(name, { key: "Enter", keyCode: 229 });
    expect(store.updateCustomProxyGroup).not.toHaveBeenCalled();
    fireEvent.keyDown(name, { key: "Enter" });
    expect(store.updateCustomProxyGroup).toHaveBeenCalledWith(source.id, {
      name: "1️⃣ Renamed", emoji: "1️⃣", description: "New description",
    });
    expect(screen.queryByPlaceholderText("代理组名称")).toBeNull();
  });

  it("asks before deleting a group with a listener and respects cancellation", async () => {
    store.groupListeners = [{ id: "binding", target: sourceRef, port: 9020 }];
    render(<ProxyGroupsCustomGroupsPanel />);
    const [bound, unbound] = screen.getAllByTitle("删除");
    fireEvent.click(unbound);
    expect(notifications.confirmDialog).not.toHaveBeenCalled();
    expect(store.removeCustomProxyGroup).toHaveBeenCalledWith(destination.id);
    notifications.confirmDialog.mockResolvedValueOnce(false);
    await act(async () => { fireEvent.click(bound); });
    expect(notifications.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      title: "确认删除「🧩 Source」？", confirmText: "删除", variant: "warning",
    }));
    expect(store.removeCustomProxyGroup).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(bound); });
    expect(store.removeCustomProxyGroup).toHaveBeenLastCalledWith(source.id);
  });
});

describe("custom group rules", () => {
  it("collapses, reopens, then shows the empty state when the last rule disappears", () => {
    store.customProxyGroups = [{ ...source, groupType: "load-balance" }];
    const view = render(<ProxyGroupsCustomGroupsPanel />);
    expect(screen.getByTitle("高级设置（类型：负载均衡 / 稳定分配）")).toBeTruthy();
    expand();
    expect(screen.getByText(rule.name)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("收起 " + source.name));
    expect(screen.queryByText(rule.name)).toBeNull();
    expand();
    fireEvent.click(screen.getByLabelText("删除 Rule A 规则集"));
    expect(store.removeModuleRule).toHaveBeenCalledWith(sourceRef, rule.id);
    store.customRuleSets = [];
    view.rerender(<ProxyGroupsCustomGroupsPanel />);
    expect(screen.getByText(/还没有规则集/)).toBeTruthy();
    expect(screen.queryByTitle("移动规则集")).toBeNull();
    expect(screen.queryByTitle("收起")).toBeNull();
  });

  it("moves manual rules by stable ID and removes them by original list position", () => {
    store.customRules = [
      { id: "other", type: "DOMAIN", value: "other.local.subboost.test", target: destRef },
      { id: "manual", type: "DOMAIN", value: "local.subboost.test", target: sourceRef },
    ];
    render(<ProxyGroupsCustomGroupsPanel />);
    expand();
    chooseTarget(auto.name, "移动 local.subboost.test 规则");
    expect(store.updateCustomRule).toHaveBeenCalledWith("manual", { target: { kind: "module", id: "auto" } });
    fireEvent.click(screen.getByLabelText("删除 local.subboost.test 规则"));
    expect(store.removeCustomRule).toHaveBeenCalledWith(1);
  });

  it("offers visible modules and enabled custom groups and disables the current group", () => {
    store.customProxyGroups = [...store.customProxyGroups, { ...source, id: "off", name: "Off", enabled: false }];
    render(<ProxyGroupsCustomGroupsPanel />);
    expand();
    const menu = openMoveMenu();
    expect(menu.getByText("内置组")).toBeTruthy();
    expect(menu.getByText("自定义组")).toBeTruthy();
    expect(menu.queryByText("Off")).toBeNull();
    expect(menu.queryByText("🚀 节点选择")).toBeNull();
    expect(menu.getByRole("menuitem", { name: source.name }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(menu.getByText(destination.name));
    expect(store.moveModuleRule).toHaveBeenCalledWith(sourceRef, rule.id, { ...destRef, name: destination.name });
    chooseTarget(auto.name);
    expect(store.moveModuleRule).toHaveBeenLastCalledWith(sourceRef, rule.id, auto);
    chooseTarget(ad.name);
    expect(store.moveModuleRule).toHaveBeenLastCalledWith(sourceRef, rule.id, ad);
    expect(store.toggleProxyGroup).not.toHaveBeenCalled();
  });

  it("rechecks source, rule and destination against current store data when selecting", () => {
    render(<ProxyGroupsCustomGroupsPanel />);
    expand();
    for (const [groups, rules] of [
      [[destination], [rule]],
      [[source, destination], []],
      [[source], [rule]],
      [[source, { ...destination, name: "   " }], [rule]],
      [[source, destination], [{ ...rule, target: destRef }]],
    ] satisfies [CustomProxyGroup[], CustomRuleSet[]][]) {
      const choice = openMoveMenu().getByText(destination.name);
      store.customProxyGroups = groups;
      store.customRuleSets = rules;
      fireEvent.click(choice);
      expect(store.moveModuleRule).not.toHaveBeenCalled();
      expect(notifications.toast).not.toHaveBeenCalled();
    }
    store.customProxyGroups = [source, destination];
    store.customRuleSets = [rule, { ...rule, target: destRef }];
    chooseTarget(destination.name);
    expect(notifications.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "规则集已存在", variant: "warning",
    }));
    expect(store.moveModuleRule).not.toHaveBeenCalled();
  });

  it("ignores malformed or missing preset edits and allows moving back to the original module", () => {
    store.builtinRuleEdits = {
      malformed: { target: sourceRef },
      noTarget: {},
      "module:missing:rule": { target: sourceRef },
      "module:ad:missing": { target: sourceRef },
      "module:ad:category-ads-all": { target: sourceRef },
    };
    render(<ProxyGroupsCustomGroupsPanel />);
    expand();
    expect(screen.getAllByTitle("移动规则集")).toHaveLength(2);
    expect(screen.getByText("预设")).toBeTruthy();
    expect(screen.getByText("广告域名")).toBeTruthy();
    for (const target of [auto, ad]) {
      chooseTarget(target.name, "移动 广告域名 规则集");
      expect(store.moveModuleRule).toHaveBeenLastCalledWith(sourceRef, "category-ads-all", target);
    }
    fireEvent.click(screen.getByLabelText("删除 广告域名 规则集"));
    expect(store.removeModuleRule).toHaveBeenCalledWith(sourceRef, "category-ads-all");
  });

  it("uses the CN IP option and drops disabled edits", () => {
    store.builtinRuleEdits = { "module:cn:cn-ip": { target: sourceRef } };
    const view = render(<ProxyGroupsCustomGroupsPanel />);
    expand();
    expect(screen.getByText("国内IP")).toBeTruthy();
    expect(screen.queryByText("no-resolve")).toBeNull();
    store.cnIpNoResolve = true;
    view.rerender(<ProxyGroupsCustomGroupsPanel />);
    expect(screen.getByText("no-resolve")).toBeTruthy();
    store.builtinRuleEdits = { "module:cn:cn-ip": { target: sourceRef, enabled: false } };
    view.rerender(<ProxyGroupsCustomGroupsPanel />);
    expect(screen.queryByText("国内IP")).toBeNull();
    expect(screen.queryByText("no-resolve")).toBeNull();
  });

  it("separates like-named targets and tracks moved rules after renaming or retargeting", () => {
    store.customProxyGroups = [{ ...source, name: "🔒 国内服务" }, destination];
    store.customRuleSets = [{ ...rule, target: sourceRef }, { ...rule, id: "second", name: "Second", target: destRef }];
    store.builtinRuleEdits = { "module:ad:category-ads-all": { target: { kind: "module", id: "cn" } } };
    const view = render(<ProxyGroupsCustomGroupsPanel />);
    expand("🔒 国内服务");
    expand(destination.name);
    expect(screen.getByText(rule.name)).toBeTruthy();
    expect(screen.queryByText("广告域名")).toBeNull();
    store.customProxyGroups = [{ ...source, name: "Renamed" }, destination];
    store.builtinRuleEdits = { "module:ad:category-ads-all": { target: sourceRef } };
    view.rerender(<ProxyGroupsCustomGroupsPanel />);
    const label = "移动 广告域名 规则集";
    const menu = openMoveMenu(label);
    expect(menu.getByText("Renamed").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(menu.getByText(auto.name));
    expect(store.moveModuleRule).toHaveBeenLastCalledWith(sourceRef, "category-ads-all", auto);
    store.builtinRuleEdits = { "module:ad:category-ads-all": { target: destRef } };
    view.rerender(<ProxyGroupsCustomGroupsPanel />);
    expect(screen.getAllByText("广告域名")).toHaveLength(1);
    chooseTarget(auto.name, label);
    expect(store.moveModuleRule).toHaveBeenLastCalledWith(destRef, "category-ads-all", auto);
  });

  it("applies advanced filters with and without existing settings or rules", () => {
    store.customProxyGroups = [{ ...source, enabled: false }];
    const view = render(<ProxyGroupsCustomGroupsPanel advancedMode nodeCounts={new Map([[source.name, 3]])} />);
    expect(screen.getByText("3 节点")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("启用 🧩 Source 分流组"));
    expect(store.updateCustomProxyGroup).toHaveBeenCalledWith(source.id, { enabled: true });
    expand();
    expect(screen.getByText("1 条")).toBeTruthy();
    expect(screen.getByText(rule.name)).toBeTruthy();
    change(screen.getByPlaceholderText("例如: IEPL|专线|家宽"), "Fast");
    expect(store.updateCustomProxyGroup).toHaveBeenLastCalledWith(source.id, { advanced: { includeRegex: "Fast" } });
    store.customProxyGroups = [{ ...source, advanced: { excludeRegex: "Slow" } }];
    store.customRuleSets = [];
    view.rerender(<ProxyGroupsCustomGroupsPanel advancedMode />);
    expect(screen.getByDisplayValue("Slow")).toBeTruthy();
    expect(screen.getByText("还没有分流规则")).toBeTruthy();
    expect(screen.queryByText(/还没有规则集/)).toBeNull();
    change(screen.getByPlaceholderText("例如: IEPL|专线|家宽"), "Fast");
    expect(store.updateCustomProxyGroup).toHaveBeenLastCalledWith(source.id, {
      advanced: { excludeRegex: "Slow", includeRegex: "Fast" },
    });
  });
});
