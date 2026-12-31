// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getModuleRuleOrderKey } from "@subboost/core/generator/module-rules";
import { resolveModuleName } from "@subboost/core/generator/rules";
import * as routing from "@subboost/core/rules/custom-routing-rule-sets";
import { DEFAULT_RULE_PROVIDER_BASE_URL } from "@subboost/core/rules/metadata";
import type { BuiltinRuleEdits, CustomProxyGroup, CustomRuleSet, RuleSetMetadata } from "@subboost/core/types/config";
import type { ProductRulesApi } from "@subboost/ui/product/api-adapter";
import { ProxyGroupsAddedRuleSets } from "./proxy-groups-added-rule-sets";
import {
  RULE_EDIT_ACTIONS_CLASS,
  RULE_EDIT_PRIMARY_FIELD_CLASS,
  RULE_EDIT_TARGET_SELECT_TRIGGER_CLASS,
  RULE_EDIT_TRAILING_CONTROLS_CLASS,
  RULE_TARGET_SELECT_TRIGGER_CLASS,
  RULE_TYPE_BADGE_CLASS,
} from "./proxy-groups-rule-editor-layout";

vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: () => store }));
vi.mock("@subboost/ui/product/api-adapter", () => ({ useProductApiAdapter: () => ({ rules: { detectRuleSet } }) }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: (value: unknown) => toast(value) }));

const toast = vi.fn();
const detectRuleSet = vi.fn<NonNullable<ProductRulesApi["detectRuleSet"]>>();
const moduleRule: CustomRuleSet = {
  id: "a", name: "Rule A", path: "geosite/a.mrs", behavior: "domain", target: "⚡ Auto", noResolve: true,
};
const customRule: CustomRuleSet = {
  id: "b", name: "Rule B", path: "geoip/b.mrs", behavior: "ipcidr", target: "Custom",
};
const provider = "https://local.subboost.test/rules/new.txt";
const node = resolveModuleName("cn");
const selected = resolveModuleName("select");
const metadata: RuleSetMetadata = { name: "New", path: provider, format: "text", behavior: "classical" };

function createStore() {
  const customProxyGroups: CustomProxyGroup[] = [
    { id: "one", name: "Custom", emoji: "", groupType: "select" },
    { id: "two", name: "Target", emoji: "", groupType: "select" },
  ];
  const builtinRuleEdits: BuiltinRuleEdits = {};
  return {
    enabledProxyGroups: ["auto", "select"], hiddenProxyGroups: [] as string[],
    customRuleSets: [moduleRule, customRule], customProxyGroups, builtinRuleEdits,
    proxyGroupNameOverrides: { auto: "Auto", final: "Final" },
    generatedYaml: "", nodes: [],
    toggleProxyGroup: vi.fn(), updateModuleRule: vi.fn(), moveModuleRule: vi.fn(),
    removeModuleRule: vi.fn(), updateCustomProxyGroup: vi.fn(),
  };
}

let store: ReturnType<typeof createStore>;

beforeEach(() => {
  store = createStore();
  toast.mockReset();
  detectRuleSet.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show() {
  const view = render(<ProxyGroupsAddedRuleSets totalRules={null} />);
  return () => view.rerender(<ProxyGroupsAddedRuleSets totalRules={null} />);
}

function row(path: string) {
  const element = screen.getByTitle(path).parentElement;
  if (!element) throw new Error("Missing rule row");
  return within(element);
}

function edit(path: string) {
  fireEvent.click(row(path).getByRole("button", { name: "编辑规则集" }));
}

function save() {
  fireEvent.click(screen.getByTitle("保存规则集"));
}

function cancel() {
  fireEvent.click(screen.getByTitle("取消编辑"));
}

function choose(name: string) {
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
  const option = screen.getAllByRole("option", { name }).find(item => item.getAttribute("data-state") !== "checked");
  if (!option) throw new Error("Missing alternative " + name);
  fireEvent.keyDown(option, { key: "Enter" });
  expect(screen.getByRole("combobox").textContent).toBe(name);
}

function checkConflict() {
  save();
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "规则集已存在", variant: "warning" }));
  expect(store.updateModuleRule).not.toHaveBeenCalled();
  expect(store.moveModuleRule).not.toHaveBeenCalled();
  expect(store.toggleProxyGroup).not.toHaveBeenCalled();
  expect(screen.getByTitle("取消编辑")).toBeTruthy();
}

describe("added rule sets", () => {
  it("still offers search before optional group and rule data has loaded", () => {
    Object.assign(store, {
      customRuleSets: undefined, customProxyGroups: undefined, builtinRuleEdits: undefined, proxyGroupNameOverrides: undefined,
    });
    render(<ProxyGroupsAddedRuleSets totalRules={0} showSearchHint />);
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.queryByTitle("编辑规则集")).toBeNull();
  });

  it("shows the count only when supplied and hides the empty list by default", () => {
    store.customRuleSets = [];
    const view = render(<ProxyGroupsAddedRuleSets totalRules={null} />);
    expect(view.container.childElementCount).toBe(0);
    view.rerender(<ProxyGroupsAddedRuleSets totalRules={null} showSearchHint />);
    expect(view.container.textContent).toBe("从在线规则集中搜索并添加你需要的规则");
    view.rerender(<ProxyGroupsAddedRuleSets totalRules={12} showSearchHint />);
    expect(view.container.textContent).toBe("从12条在线规则集中搜索并添加你需要的规则");
  });

  it("shows compact paths and targets without leaking hidden groups or metadata", () => {
    const base = DEFAULT_RULE_PROVIDER_BASE_URL.replace(/\/+$/, "");
    store.customRuleSets.push(
      { ...moduleRule, id: "site", path: base + "/geosite/scholar.mrs" },
      { ...customRule, id: "ip", path: base + "/geoip/private.mrs" },
      { ...moduleRule, id: "url", path: provider + ".mrs" },
      { ...moduleRule, id: "hidden", path: "geosite/hidden.mrs", target: "🐟 Final" },
    );
    store.hiddenProxyGroups = ["final"];
    show();
    expect(screen.getByText("已添加 5")).toBeTruthy();
    expect(row("geosite/a").getByText("RULE-SET").className).toBe(RULE_TYPE_BADGE_CLASS);
    expect(row("geosite/a").getByText("⚡ Auto")).toBeTruthy();
    expect(row("geosite/a").getByText("no-resolve")).toBeTruthy();
    expect(row("geoip/b").getByText("Custom")).toBeTruthy();
    expect(row("geoip/b").queryByText("no-resolve")).toBeNull();
    for (const path of ["geosite/scholar", "geoip/private", provider + ".mrs"]) {
      expect(screen.getByText(path)).toBeTruthy();
    }
    expect(document.body.textContent).not.toMatch(/Rule [AB]|域名|IP|geosite\/a\.mrs|geoip\/b\.mrs|hidden|Final/);
    expect(document.body.textContent).not.toContain(base);
  });

  it("keeps the path read-only and discards a cancelled draft", () => {
    show();
    edit("geosite/a");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByTitle("geosite/a").className).toContain(RULE_EDIT_PRIMARY_FIELD_CLASS);
    const trigger = screen.getByRole("combobox");
    expect(trigger.textContent).toBe("⚡ Auto");
    expect(trigger.className).toContain(RULE_EDIT_TARGET_SELECT_TRIGGER_CLASS);
    expect(trigger.parentElement?.className).toBe(RULE_EDIT_TRAILING_CONTROLS_CLASS);
    expect(screen.getByTitle("保存规则集").parentElement?.className).toBe(RULE_EDIT_ACTIONS_CLASS);
    expect(RULE_EDIT_ACTIONS_CLASS).toContain("w-[92px]");
    expect(RULE_TARGET_SELECT_TRIGGER_CLASS).toContain("w-[120px]");
    expect(screen.getByText("no-resolve").className).toContain("proxy-group-rule-no-resolve-label");
    choose("Target");
    fireEvent.click(screen.getByRole("switch", { name: "设置 Rule A no-resolve" }));
    cancel();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(store.updateModuleRule).not.toHaveBeenCalled();
    edit("geosite/a");
    expect(screen.getByRole("combobox").textContent).toBe("⚡ Auto");
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });

  it.each([
    { source: moduleRule, from: "auto", path: "geosite/a", label: "", to: null, toggle: false },
    { source: moduleRule, from: "auto", path: "geosite/a", label: "🐟 Final", to: { kind: "module", id: "final" }, toggle: true },
    { source: moduleRule, from: "auto", path: "geosite/a", label: "Target", to: { kind: "custom", id: "two" }, toggle: false },
    { source: customRule, from: "one", path: "geoip/b", label: "", to: null, toggle: false },
    { source: customRule, from: "one", path: "geoip/b", label: "Target", to: { kind: "custom", id: "two" }, toggle: false },
    { source: customRule, from: "one", path: "geoip/b", label: "🐟 Final", to: { kind: "module", id: "final" }, toggle: true },
    { source: customRule, from: "one", path: "geoip/b", label: "⚡ Auto", to: { kind: "module", id: "auto" }, toggle: false },
  ])("saves $path from $from with destination '$label'", ({ source, from, path, label, to, toggle }) => {
    show();
    edit(path);
    if (label) choose(label);
    fireEvent.click(screen.getByRole("switch"));
    save();
    const { target, ...rule } = source;
    expect(store.updateModuleRule).toHaveBeenCalledExactlyOnceWith(from, rule.id, { ...rule, noResolve: !rule.noResolve }, target);
    if (to) {
      expect(store.moveModuleRule).toHaveBeenCalledExactlyOnceWith(from, rule.id, to, target);
      expect(store.updateModuleRule).toHaveBeenCalledBefore(store.moveModuleRule);
    } else expect(store.moveModuleRule).not.toHaveBeenCalled();
    if (toggle) expect(store.toggleProxyGroup).toHaveBeenCalledExactlyOnceWith("final");
    else expect(store.toggleProxyGroup).not.toHaveBeenCalled();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(detectRuleSet).not.toHaveBeenCalled();
  });

  it("removes another row without losing the draft, then deletes the edited rule", () => {
    const refresh = show();
    edit("geoip/b");
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(row("geosite/a").getByRole("button", { name: "删除规则集" }));
    expect(store.removeModuleRule).toHaveBeenCalledWith("auto", "a", "⚡ Auto");
    store.customRuleSets = [customRule];
    refresh();
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByTitle("删除规则集"));
    expect(store.removeModuleRule).toHaveBeenLastCalledWith("one", "b", "Custom");
    expect(store.updateCustomProxyGroup).not.toHaveBeenCalled();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("drops a stale draft when its row disappears and comes back", () => {
    const refresh = show();
    edit("geosite/a");
    store.hiddenProxyGroups = ["auto"];
    refresh();
    expect(screen.queryByTitle("geosite/a")).toBeNull();
    store.hiddenProxyGroups = [];
    refresh();
    expect(row("geosite/a").getByTitle("编辑规则集")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it.each(["hidden", "removed", "blank"])("rejects a destination that becomes %s while editing", mode => {
    const refresh = show();
    edit("geosite/a");
    choose(mode === "hidden" ? "🐟 Final" : "Target");
    if (mode === "hidden") store.hiddenProxyGroups = ["final"];
    if (mode === "removed") store.customProxyGroups = store.customProxyGroups.slice(0, 1);
    if (mode === "blank") store.customProxyGroups = store.customProxyGroups.map(g => g.id === "two" ? { ...g, name: "   " } : g);
    refresh();
    checkConflict();
  });

  it.each(["🐟 Final", "Target"])("rejects a duplicate identifier on %s even when its row is incomplete", target => {
    store.customRuleSets.push({ ...moduleRule, target, path: "" });
    show();
    edit("geosite/a");
    choose(target);
    checkConflict();
  });

  it.each(["active", "disabled", "moved", "same"])("checks a built-in rule that is %s", mode => {
    store.customRuleSets = [{ ...moduleRule, id: "private-ip" }];
    const key = getModuleRuleOrderKey("private", "private-ip");
    if (mode === "disabled") store.builtinRuleEdits[key] = { enabled: false };
    if (mode === "moved") store.builtinRuleEdits[key] = { target: { kind: "custom", id: "two" } };
    if (mode === "same") store.builtinRuleEdits[key] = { target: { kind: "module", id: "private" } };
    show();
    edit("geosite/a");
    choose(resolveModuleName("private"));
    if (mode === "active" || mode === "same") return checkConflict();
    save();
    expect(toast).not.toHaveBeenCalled();
    expect(store.moveModuleRule).toHaveBeenCalledWith("auto", "private-ip", { kind: "module", id: "private" }, "⚡ Auto");
  });

  it("does not save a whitespace-only path or a stale literal selection", () => {
    store.customRuleSets = [{ ...moduleRule, path: "   " }, { ...customRule, target: "DIRECT" }];
    const refresh = show();
    fireEvent.click(screen.getAllByTitle("编辑规则集")[0]);
    save();
    expect(screen.getByTitle("取消编辑")).toBeTruthy();
    cancel();
    edit("geoip/b");
    store.customRuleSets = [customRule];
    refresh();
    save();
    expect(store.updateModuleRule).not.toHaveBeenCalled();
    expect(store.moveModuleRule).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("supports collected rows that omit the optional raw target", () => {
    const collect = routing.collectCustomRoutingRuleSets;
    vi.spyOn(routing, "collectCustomRoutingRuleSets").mockImplementation(options =>
      collect(options).map(item => ({ ...item, rawTarget: undefined })),
    );
    show();
    edit("geosite/a");
    save();
    expect(store.updateModuleRule).toHaveBeenCalledWith("auto", "a", {
      id: "a", name: "Rule A", behavior: "domain", path: "geosite/a.mrs", noResolve: true,
    });
    edit("geoip/b");
    choose("⚡ Auto");
    save();
    expect(store.moveModuleRule).toHaveBeenCalledWith("one", "b", { kind: "module", id: "auto" });
    edit("geosite/a");
    fireEvent.click(row("geosite/a").getByTitle("删除规则集"));
    expect(store.removeModuleRule).toHaveBeenCalledWith("auto", "a");
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

function literalRules(target: string, path = "geosite/node.mrs") {
  store.generatedYaml = JSON.stringify({
    "proxy-groups": [{ name: selected }], proxies: [{ name: node }, { name: "module:cn" }],
  });
  store.customRuleSets = [{ ...moduleRule, path, target }];
}

describe("literal destinations", () => {
  it.each([
    [node, node], ["module:cn", "module:cn"], ["DIRECT", "DIRECT"], ["Missing", selected],
  ])("retains raw target %s on save and deletion", (raw, displayed) => {
    literalRules(raw);
    show();
    expect(row("geosite/node").getByTitle(displayed)).toBeTruthy();
    edit("geosite/node");
    expect(screen.getByRole("combobox").textContent).toBe(displayed);
    save();
    expect(store.updateModuleRule).toHaveBeenCalledWith(displayed, "a", expect.objectContaining({
      path: "geosite/node.mrs", noResolve: true,
    }), raw);
    expect(store.moveModuleRule).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle("删除规则集"));
    expect(store.removeModuleRule).toHaveBeenCalledExactlyOnceWith(displayed, "a", raw);
  });

  it("distinguishes the node and the disabled module with the same display name", () => {
    literalRules(node);
    show();
    edit("geosite/node");
    choose(node);
    save();
    expect(store.updateModuleRule).toHaveBeenCalledWith(node, "a", expect.objectContaining({ id: "a" }), node);
    expect(store.moveModuleRule).toHaveBeenCalledWith(node, "a", { kind: "module", id: "cn" }, node);
    expect(store.updateModuleRule).toHaveBeenCalledBefore(store.moveModuleRule);
    expect(store.toggleProxyGroup).toHaveBeenCalledExactlyOnceWith("cn");
  });

  it.each([[provider, provider], ["geosite/node.mrs", "geosite/node"]])("keeps the saved format for unchanged %s", (path, display) => {
    literalRules(node, path);
    store.customRuleSets[0].format = "text";
    show();
    edit(display);
    save();
    expect(store.updateModuleRule).toHaveBeenCalledWith(node, "a", expect.objectContaining({ path, format: "text" }), node);
    expect(detectRuleSet).not.toHaveBeenCalled();
  });
});

// The path is read-only. A same-ID store refresh can leave an older path in the draft.
function refreshDuringEdit(rule: CustomRuleSet, display: string, format: "yaml" | "text" = "yaml") {
  store.customRuleSets = [rule];
  const refresh = show();
  edit(display);
  store.customRuleSets = [{ ...rule, path: "https://local.subboost.test/latest", behavior: "classical", format }];
  refresh();
}

describe("provider detection after concurrent changes", () => {
  it.each(["text", "yaml"] as const)("replaces %s metadata when saving a known MRS URL", format => {
    const path = "https://local.subboost.test/geoip/replacement.mrs";
    refreshDuringEdit({ ...moduleRule, path }, path, format);
    save();
    expect(store.updateModuleRule).toHaveBeenCalledWith("auto", "a", {
      id: "a", name: "Rule A", path, format: "mrs", behavior: "ipcidr", noResolve: true,
    }, "⚡ Auto");
    expect(detectRuleSet).not.toHaveBeenCalled();
  });

  it("uses the MRS default for a relative path with a literal destination", () => {
    literalRules(node);
    refreshDuringEdit(store.customRuleSets[0], "geosite/node");
    save();
    expect(store.updateModuleRule).toHaveBeenCalledExactlyOnceWith(node, "a", {
      id: "a", name: "Rule A", behavior: "domain", path: "geosite/node.mrs", format: "mrs", noResolve: true,
    }, node);
    expect(detectRuleSet).not.toHaveBeenCalled();
    expect(store.moveModuleRule).not.toHaveBeenCalled();
  });

  it("normalizes a relative draft, preserves its name and moves it to an enabled module", () => {
    refreshDuringEdit({ ...customRule, path: " /geosite/renamed.mrs " }, "geosite/renamed");
    choose("⚡ Auto");
    save();
    expect(store.updateModuleRule).toHaveBeenCalledWith("one", "b", {
      id: "b", name: "Rule B", path: "geosite/renamed.mrs", format: "mrs", behavior: "domain", noResolve: false,
    }, "Custom");
    expect(store.moveModuleRule).toHaveBeenCalledWith("one", "b", { kind: "module", id: "auto" }, "Custom");
    expect(store.toggleProxyGroup).not.toHaveBeenCalled();
  });

  it("keeps a literal owner and uses the API response for an unknown format", async () => {
    detectRuleSet.mockResolvedValue(metadata);
    refreshDuringEdit({ ...moduleRule, target: "DIRECT", path: provider }, provider);
    save();
    await waitFor(() => expect(store.updateModuleRule).toHaveBeenCalledExactlyOnceWith("DIRECT", "a", {
      id: "a", name: "Rule A", behavior: "classical", format: "text", path: provider, noResolve: true,
    }, "DIRECT"));
    expect(detectRuleSet).toHaveBeenCalledWith({ url: provider, signal: expect.any(AbortSignal) });
    expect(store.moveModuleRule).not.toHaveBeenCalled();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it.each(["error", "unknown", "bad format"])("reports %s without committing the draft", async mode => {
    if (mode === "error") detectRuleSet.mockRejectedValue(new Error("Invalid provider"));
    if (mode === "unknown") detectRuleSet.mockImplementation(() => { throw "invalid"; });
    if (mode === "bad format") detectRuleSet.mockResolvedValue({ ...metadata, format: "mrs" });
    refreshDuringEdit({ ...moduleRule, target: "DIRECT", path: provider }, provider);
    save();
    const title = mode === "error" ? "Invalid provider" : mode === "unknown" ? "规则识别失败" : "无法识别规则文件";
    await waitFor(() => expect(toast).toHaveBeenCalledExactlyOnceWith({ title, variant: "warning" }));
    expect(store.updateModuleRule).not.toHaveBeenCalled();
    expect(screen.getByTitle("取消编辑")).toBeTruthy();
  });

  it.each(["success", "failure"])("discards late %s after cancellation and ignores double saves", async outcome => {
    let settle!: () => void;
    const pending = new Promise<RuleSetMetadata>((resolve, reject) => {
      settle = () => outcome === "success" ? resolve(metadata) : reject(new Error("cancelled"));
    });
    detectRuleSet.mockReturnValue(pending);
    refreshDuringEdit({ ...moduleRule, target: "DIRECT", path: provider }, provider);
    save();
    save();
    expect(detectRuleSet).toHaveBeenCalledTimes(1);
    const signal = detectRuleSet.mock.calls[0][0].signal;
    expect(signal?.aborted).toBe(false);
    cancel();
    expect(signal?.aborted).toBe(true);
    await act(async () => { settle(); });
    expect(store.updateModuleRule).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
