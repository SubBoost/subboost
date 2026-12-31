// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuleSetInfo } from "@subboost/core/rules/metadata";
import type { BuiltinRuleEdits, ProxyGroupRuleTarget } from "@subboost/core/types/config";
import { ProxyGroupsRulesLibrary } from "./proxy-groups-rules-library";

const mocks = vi.hoisted(() => ({
  rules: { searchRules: vi.fn(), getTotalRules: vi.fn() },
  interactions: { ruleAdded: vi.fn() } as { ruleAdded?: ReturnType<typeof vi.fn> },
  toast: vi.fn(),
  add: vi.fn(),
  toggle: vi.fn(),
  store: {
    enabledProxyGroups: [] as string[],
    hiddenProxyGroups: [] as string[],
    customProxyGroups: [] as { id: string; name: string; enabled?: boolean }[],
    customRuleSets: [] as { id: string; target: ProxyGroupRuleTarget }[],
    builtinRuleEdits: {} as BuiltinRuleEdits,
    generatedYaml: "",
  },
}));
vi.mock("@subboost/ui/product/api-adapter", () => ({ useProductApiAdapter: () => mocks }));
vi.mock("@subboost/ui/product/interactions", () => ({
  useProductInteractionAdapter: () => mocks.interactions,
}));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));
vi.mock("@subboost/core/generator/proxy-groups", () => import("@subboost/core/generator/proxy-group-modules"));
vi.mock("@subboost/core/generator/proxy-group-modules", () => ({
  PROXY_GROUP_MODULES: [
    { id: "auto", name: "Auto", emoji: "", rules: [{ id: "film" }, { id: "stream" }] },
    { id: "fallback", name: "Fallback", emoji: "", rules: [] },
    { id: "bare", name: "Bare", emoji: "" },
  ],
}));
vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: () => ({
    ...mocks.store,
    toggleProxyGroup: mocks.toggle,
    addModuleRules: mocks.add,
  }),
}));
vi.mock("./proxy-groups-added-rule-sets", () => ({
  ProxyGroupsAddedRuleSets: ({ showSearchHint, totalRules }: { showSearchHint: boolean; totalRules: number | null }) =>
    showSearchHint ? <p>Search {totalRules ?? 0} rules</p> : null,
}));

const { store, toast, add, toggle, interactions, rules } = mocks;

function entry(id: string, behavior: RuleSetInfo["behavior"] = "domain"): RuleSetInfo {
  const path = behavior === "domain" ? "geosite" : "geoip";
  return {
    id, name: id, nameZh: id, behavior, category: "media", format: "mrs",
    url: `https://local.subboost.test/raw/${path}/${id}.mrs`,
  };
}

const chat = entry("chat", "ipcidr");
const film = entry("film");
const invalid = { ...entry("invalid"), url: "https://local.subboost.test/raw/list.txt" };
const custom = { kind: "custom", id: "c1" } as const;
const chatPayload = { id: "chat", name: "chat", behavior: "ipcidr", noResolve: true };

function button(name: string | RegExp) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}
function selectEntry(id: string) {
  fireEvent.click(button(new RegExp("^" + id + " ")));
}
function choose(name: string) {
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
  const option = within(screen.getByRole("listbox")).getByRole("option", { name });
  fireEvent.keyDown(option, { key: "Enter" });
  expect(screen.getByRole("combobox").textContent).toContain(name);
}
async function type(text: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
}

async function show(...items: RuleSetInfo[]) {
  rules.searchRules.mockResolvedValueOnce({ items, totalMatched: items.length, source: "remote" });
  const { rerender } = render(<ProxyGroupsRulesLibrary />);
  await type("all");
  return () => rerender(<ProxyGroupsRulesLibrary />);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  interactions.ruleAdded = vi.fn();
  rules.searchRules.mockReset();
  rules.getTotalRules.mockReset().mockResolvedValue(null);
  store.enabledProxyGroups = ["auto"];
  store.hiddenProxyGroups = [];
  store.customProxyGroups = [{ id: "c1", name: "Custom" }, { id: "c2", name: "Target" }];
  store.customRuleSets = [];
  store.builtinRuleEdits = {};
  store.generatedYaml = "";
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("rule catalog", () => {
  it("renders hints, progress, errors, empty results, category fallback and missing counts", async () => {
    rules.getTotalRules.mockResolvedValueOnce(42);
    let reject!: (error: Error) => void;
    rules.searchRules.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }))
      .mockResolvedValueOnce({ items: [], totalMatched: 0 })
      .mockResolvedValueOnce({ items: [{ ...chat, category: "unknown" }], totalRules: 0, totalMatched: 1 })
      .mockResolvedValueOnce({ items: [chat] });
    render(<ProxyGroupsRulesLibrary />);
    expect(screen.getByText("规则库")).toBeTruthy();
    expect(screen.getByText("Search 0 rules")).toBeTruthy();
    await type(" ");
    expect(screen.getByText("42 规则")).toBeTruthy();
    await type("");
    expect(screen.getByText("Search 42 rules")).toBeTruthy();
    await type("offline");
    expect(screen.getByText("搜索中...")).toBeTruthy();
    expect(screen.queryByText("Search 42 rules")).toBeNull();
    await act(async () => { reject(new Error("bad query")); });
    expect(screen.getByText("bad query")).toBeTruthy();
    expect(screen.queryByText("未找到相关规则")).toBeNull();
    await type("none");
    expect(screen.getByText("未找到相关规则")).toBeTruthy();
    await type("rare");
    expect(screen.getByText("匹配 1 · 规则库")).toBeTruthy();
    expect(screen.getByText("unknown")).toBeTruthy();
    await type("chat");
    expect(screen.getByText("显示 1")).toBeTruthy();
    expect(screen.getByText("流媒体")).toBeTruthy();
  });

  it("shows cached matches, disables loading more until the next page arrives and merges it", async () => {
    let respond!: (page: unknown) => void;
    rules.searchRules.mockResolvedValueOnce({ items: [chat], source: "stale", totalMatched: 2, totalRules: 30 })
      .mockReturnValueOnce(new Promise((resolve) => { respond = resolve; }));
    render(<ProxyGroupsRulesLibrary />);
    await type(" test ");
    expect(screen.getByText("匹配 2 · 30 规则")).toBeTruthy();
    expect(screen.getByText("显示 1/2（缓存）")).toBeTruthy();
    fireEvent.click(button("加载更多"));
    expect(button("加载更多").disabled).toBe(true);
    expect(rules.searchRules).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: "test", page: 2 }));
    await act(async () => { respond({ items: [film], source: "remote", totalMatched: 2 }); });
    expect(screen.getByText("显示 2/2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "加载更多" })).toBeNull();
  });

  it("identifies active presets and allows enabling their disabled group", async () => {
    const refresh = await show(film, entry("stream", "ipcidr"));
    expect(screen.getAllByText("已启用")).toHaveLength(2);
    expect(screen.getAllByText("属于")).toHaveLength(2);
    expect(screen.getAllByText("Auto")).toHaveLength(2);
    expect(screen.getByText("域名")).toBeTruthy();
    expect(screen.getByText("IP")).toBeTruthy();
    store.enabledProxyGroups = [];
    refresh();
    fireEvent.click(screen.getAllByRole("button", { name: "开启代理组" })[0]);
    expect(toggle).toHaveBeenCalledWith("auto");
  });

  it("shows assigned custom groups and generated literal targets", async () => {
    store.customRuleSets = [{ id: "chat", target: "Custom" }, { id: "film", target: custom }];
    const refresh = await show(film, chat);
    expect(screen.getAllByText("已添加")).toHaveLength(2);
    expect(screen.getAllByText("Custom")).toHaveLength(2);
    expect(screen.getByText("域名")).toBeTruthy();
    expect(screen.getByText("IP")).toBeTruthy();
    store.customRuleSets = [{ id: "chat", target: "Target" }, { id: "film", target: "Preview" }];
    store.generatedYaml = "proxy-groups: [{name: Preview}]\nproxies: []";
    refresh();
    expect(screen.getByText("Target")).toBeTruthy();
    expect(screen.getByText("Preview")).toBeTruthy();
    expect(screen.getAllByText("已添加")).toHaveLength(2);
  });
});

describe("selecting and assigning rules", () => {
  it("toggles rows, truncates chips, removes an individual chip and clears everything", async () => {
    const entries = Array.from({ length: 6 }, (_, i) => entry("item" + i));
    await show(...entries);
    expect(screen.queryByRole("button", { name: "添加" })).toBeNull();
    selectEntry("item0");
    expect(button("添加").disabled).toBe(true);
    selectEntry("item0");
    expect(screen.queryByRole("combobox")).toBeNull();
    for (const item of entries) selectEntry(item.id);
    expect(screen.getByText("+1")).toBeTruthy();
    await type("");
    expect(screen.queryByText("Search 0 rules")).toBeNull();
    expect(screen.queryByText("item5")).toBeNull();
    fireEvent.click(screen.getByText("item0"));
    expect(screen.queryByText("item0")).toBeNull();
    expect(screen.queryByText("+1")).toBeNull();
    expect(screen.getByText("item5")).toBeTruthy();
    fireEvent.click(button("清空"));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Search 0 rules")).toBeTruthy();
    expect(add).not.toHaveBeenCalled();
  });

  it.each([["c1", "Custom"], ["c2", "Target"]])("adds an IP rule by full URL to %s", async (id, name) => {
    await show(chat);
    selectEntry("chat");
    choose("Auto");
    choose(name);
    fireEvent.click(button("添加"));
    expect(add).toHaveBeenCalledWith({ kind: "custom", id }, [{ ...chatPayload, path: chat.url }]);
    expect(toast).toHaveBeenCalledWith({ title: "已添加规则集", description: `已添加 1 条规则集到「${name}」。` });
    expect(interactions.ruleAdded).toHaveBeenCalledWith({ source: "library", kind: "ruleset" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(toggle).not.toHaveBeenCalled();
  });

  it.each([
    ["Auto", "auto", true],
    ["Fallback", "fallback", false],
    ["Bare", "bare", false],
  ] as const)("adds recognized relative paths to %s and skips unrecognized URLs", async (name, id, enabled) => {
    await show(chat, invalid, entry("video"));
    selectEntry("chat");
    selectEntry("video");
    selectEntry("invalid");
    choose(name);
    fireEvent.click(button("添加"));
    if (enabled) expect(toggle).not.toHaveBeenCalled();
    else expect(toggle).toHaveBeenCalledWith(id);
    expect(add).toHaveBeenCalledWith({ kind: "module", id }, [
      { ...chatPayload, path: "geoip/chat.mrs" },
      { id: "video", name: "video", behavior: "domain", path: "geosite/video.mrs", noResolve: false },
    ]);
    expect(toast).toHaveBeenCalledWith({
      title: "已添加规则集", description: `已添加 2 条规则集到「${name}」，1 条无法识别。`,
    });
  });

  it("adds new domain rules without an analytics callback and counts repeat assignments", async () => {
    delete interactions.ruleAdded;
    const refresh = await show(chat, entry("video"));
    selectEntry("chat");
    selectEntry("video");
    choose("Auto");
    store.customRuleSets = [{ id: "chat", target: { kind: "module", id: "auto" } }];
    refresh();
    fireEvent.click(button("添加"));
    expect(add).toHaveBeenCalledWith({ kind: "module", id: "auto" }, [
      { id: "video", name: "video", behavior: "domain", path: "geosite/video.mrs", noResolve: false },
    ]);
    expect(toast).toHaveBeenCalledWith({
      title: "已添加规则集", description: "已添加 1 条规则集到「Auto」，1 条已存在。",
    });
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("resets a hidden module and a disabled custom destination while retaining the selection", async () => {
    const refresh = await show(chat);
    selectEntry("chat");
    choose("Auto");
    store.hiddenProxyGroups = ["auto"];
    refresh();
    expect(button("添加").disabled).toBe(true);
    choose("Custom");
    store.customProxyGroups = [{ id: "c1", name: "Custom", enabled: false }];
    refresh();
    expect(button("添加").disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    const options = within(screen.getByRole("listbox"));
    for (const label of ["内置组", "自定义组", "暂无自定义组"]) {
      expect(options.getByRole("option", { name: label }).getAttribute("aria-disabled")).toBe("true");
    }
    expect(options.queryByRole("option", { name: "Auto" })).toBeNull();
    expect(options.queryByRole("option", { name: "Custom" })).toBeNull();
    expect(add).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
  });

  it.each(["hidden", "removed"])("allows adding a %s preset to a custom group", async (state) => {
    if (state === "hidden") {
      store.hiddenProxyGroups = ["auto"];
      store.enabledProxyGroups = [];
    } else store.builtinRuleEdits = { "module:auto:film": { enabled: false } };
    await show(film);
    selectEntry("film");
    choose("Custom");
    fireEvent.click(button("添加"));
    expect(add).toHaveBeenCalledWith(custom, [
      { id: "film", name: "film", behavior: "domain", path: film.url, noResolve: false },
    ]);
  });
});

describe("assignments changed while rules were selected", () => {
  it.each(["preset", "custom", "moved", "hidden move"])("blocks repeats and conflicts after a %s assignment", async (mode) => {
    store.builtinRuleEdits = { "module:auto:film": { enabled: false } };
    const refresh = await show(film);
    selectEntry("film");
    const target = mode === "preset" ? "Auto" : mode === "moved" ? "Target" : "Custom";
    choose(target);
    if (mode === "custom") store.customRuleSets = [{ id: "film", target: custom }];
    if (mode === "preset") store.builtinRuleEdits = {};
    if (mode === "moved") store.builtinRuleEdits = { "module:auto:film": { target: "Target" } };
    if (mode === "hidden move") {
      store.hiddenProxyGroups = ["auto"];
      store.enabledProxyGroups = [];
      store.builtinRuleEdits = { "module:auto:film": { target: custom } };
    }
    refresh();
    expect(screen.getByText(mode === "preset" ? "已启用" : "已添加")).toBeTruthy();
    fireEvent.click(button("添加"));
    expect(toast).toHaveBeenCalledWith({
      title: "没有新增规则集", variant: "warning", description: "所选规则集未添加：1 条已存在。",
    });
    choose(mode === "custom" ? "Fallback" : target === "Custom" ? "Target" : "Custom");
    fireEvent.click(button("添加"));
    expect(toast).toHaveBeenLastCalledWith({
      title: "规则集已在其他分流组中", variant: "warning", description: expect.stringContaining(`film（${target}）`),
    });
    expect(add).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
    expect(interactions.ruleAdded).not.toHaveBeenCalled();
  });

  it("keeps only eight named conflicts and counts the rest", async () => {
    const entries = Array.from({ length: 9 }, (_, i) => entry("rule" + i));
    const refresh = await show(...entries);
    for (const item of entries) selectEntry(item.id);
    choose("Custom");
    store.customRuleSets = entries.map(({ id }) => ({ id, target: "Target" }));
    refresh();
    fireEvent.click(button("添加"));
    expect(toast).toHaveBeenCalledWith({
      title: "规则集已在其他分流组中", variant: "warning",
      description: expect.stringMatching(/rule7（Target）[\s\S]*以及 1 条/),
    });
    expect(toast.mock.calls[0][0].description).not.toContain("rule8");
    expect(add).not.toHaveBeenCalled();
  });

  it("skips empty custom URLs with the current existing-count warning", async () => {
    await show({ ...invalid, url: "" });
    selectEntry("invalid");
    choose("Custom");
    fireEvent.click(button("添加"));
    expect(toast).toHaveBeenCalledWith({
      title: "没有新增规则集", description: "所选规则集未添加：1 条已存在。", variant: "warning",
    });
    expect(add).not.toHaveBeenCalled();
  });
});
