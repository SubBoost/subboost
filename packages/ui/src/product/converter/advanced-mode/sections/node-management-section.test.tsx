// @vitest-environment happy-dom
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NodeManagementSection } from "./node-management-section";

const effects = vi.hoisted(() => ({
  confirm: vi.fn(),
  toast: vi.fn(),
  listenerPortConfigured: vi.fn(),
}));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: effects.confirm }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: effects.toast }));
vi.mock("@subboost/ui/product/interactions", () => ({ useProductInteractionAdapter: () => effects }));
vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: () => store }));
vi.mock("@subboost/ui/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: "div", DialogBody: "div", DialogHeader: "header",
  DialogTitle: "h2", DialogDescription: "p", DialogFooter: "footer",
}));

const warningKey = "subboost.listenerPortWarningAccepted";
const alpha = "[HK] Alpha";
const initStore = () => ({
  sources: [
    { id: "a", tag: "HK", lastParsedTag: "HK", lastParsedNameTemplate: "[{tag}] {name}" },
    { id: "b", tag: "JP" },
  ],
  nodes: [
    { name: alpha, type: "ss", _sourceIds: ["a", " a ", "", "b"], _originName: "Alpha" },
    { name: "Beta", type: "vless", _sourceIds: ["missing"] },
  ],
  deletedNodes: [],
  deletedNodeNames: [],
  nodeNameFilter: { enabled: false, excludeRegexes: [] },
  listenerPorts: {},
  setNodeOrder: vi.fn(),
  removeNode: vi.fn(),
  restoreDeletedNode: vi.fn(),
  renameNode: vi.fn(),
  restoreNodeName: vi.fn(),
  bulkRenameNodes: vi.fn(),
  setListenerPort: vi.fn(),
  bulkSetListenerPorts: vi.fn(),
  setNodeNameFilter: vi.fn(),
});
let store: ReturnType<typeof initStore>;
beforeEach(() => {
  store = initStore();
  vi.clearAllMocks();
  effects.confirm.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.removeItem(warningKey);
});

function show(data: Record<string, unknown> = {}, isExpanded = true) {
  Object.assign(store, data);
  const onToggle = vi.fn();
  const view = render(<NodeManagementSection isExpanded={isExpanded} onToggle={onToggle} />);
  return { ...view, onToggle };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const listener = () => screen.getByRole("switch", { name: "监听端口" });
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const enter = (input: HTMLElement, value: string) => {
  change(input, value);
  fireEvent.keyDown(input, { key: "Enter" });
};
function row(name: string) {
  const container = screen.getByTitle(name).closest("div");
  if (!container) throw new Error("Missing row " + name);
  return within(container);
}
const port = (name: string) => row(name).getByPlaceholderText<HTMLInputElement>("-");
const order = (name: string) => row(name).getByTitle<HTMLInputElement>("排序位置（1=最前）");

describe("Node management", () => {
  it("shows the summary while collapsed and allows configuring filters before import", () => {
    const { onToggle, rerender } = show({ nodes: [], nodeNameFilter: undefined }, false);
    fireEvent.click(button(/节点管理/));
    expect(onToggle).toHaveBeenCalledOnce();
    expect(screen.getByText("无节点")).toBeTruthy();
    expect(screen.queryByPlaceholderText("搜索节点...")).toBeNull();
    rerender(<NodeManagementSection isExpanded onToggle={onToggle} />);
    expect(screen.getByText("请先在上方导入节点")).toBeTruthy();
    expect(screen.getByPlaceholderText("搜索节点...").hasAttribute("disabled")).toBe(true);
    expect(listener().getAttribute("aria-checked")).toBe("false");
    expect(listener().hasAttribute("disabled")).toBe(true);
    expect(button("批量编辑").hasAttribute("disabled")).toBe(true);
    fireEvent.click(button("自动处理"));
    expect(screen.getByText("导入 0 · 排除 0 · 保留 0")).toBeTruthy();
  });

  it("deduplicates deleted origins and searches by display or original name", () => {
    show({
      deletedNodeNames: [" Gone ", "Deleted", "", 123, "Beta"],
      deletedNodes: [
        { originName: "Deleted", name: "[HK] Old" },
        { originName: "Alpha", name: alpha },
        null, { originName: 123, name: 456 }, { originName: " Gone ", name: 789 },
      ],
    });
    expect(screen.getByText("2 个节点")).toBeTruthy();
    expect(screen.getByText("2 已删除")).toBeTruthy();
    expect(screen.getAllByText("DEL")).toHaveLength(2);
    expect(order(alpha).value).toBe("1");
    expect(order("Beta").value).toBe("2");
    const search = screen.getByPlaceholderText("搜索节点...");
    change(search, " GoNE ");
    expect(screen.queryByTitle(alpha)).toBeNull();
    expect(screen.queryByTitle("Beta")).toBeNull();
    expect(screen.getByTitle("Gone").textContent).toBe("Gone");
    fireEvent.click(button("恢复节点 Gone"));
    expect(store.restoreDeletedNode).toHaveBeenCalledWith("Gone");
    for (const term of ["old", "deleted"]) {
      change(search, term);
      expect(screen.getByTitle("[HK] Old")).toBeTruthy();
      expect(screen.getByTitle("源名: Deleted")).toBeTruthy();
      expect(screen.queryByTitle("Gone")).toBeNull();
    }
    change(search, "unknown");
    expect(screen.getByText("未找到匹配节点")).toBeTruthy();
  });

  it("edits only the base name with the imported template and falls back to current or default metadata", () => {
    show({
      sources: [
        { ...store.sources[0], tag: "New", nameTemplate: "{tag}:{name}" },
        { id: "b", tag: "JP" },
        { id: "c", tag: "Current", lastParsedTag: "Old", nameTemplate: "{tag}:{name}", lastParsedNameTemplate: "" },
        { id: "d", tag: 123 },
      ],
      nodes: [
        ...store.nodes,
        { type: "ss", name: "Current:Delta", _sourceIds: [123, " c ", "c"] },
        { type: "ss", name: "[JP] Default", _sourceIds: ["b"] },
        { type: "ss", name: "Gamma", _sourceIds: "b" },
        { type: "ss", name: "Numeric Tag", _sourceIds: ["d"] },
      ],
    });
    expect(row(alpha).getByText("HK")).toBeTruthy();
    expect(row(alpha).queryByText("JP")).toBeNull();
    for (const [name, base, expected] of [
      [alpha, "Alpha", "[HK] Next"],
      ["Current:Delta", "Delta", "Current:Next"],
      ["[JP] Default", "Default", "[JP]Next"],
      ["Beta", "Beta", "Next"],
      ["Gamma", "Gamma", "Next"],
      ["Numeric Tag", "Numeric Tag", "Next"],
    ]) {
      expect(screen.getByTitle(name).textContent).toBe(base);
      fireEvent.click(row(name).getByTitle("重命名节点"));
      enter(screen.getByDisplayValue(base), " Next ");
      expect(store.renameNode).toHaveBeenLastCalledWith(name, expected);
    }
  });

  it("treats missing or non-text display names as an empty editable base", () => {
    show({
      nodes: [
        { name: 123, type: "ss", _sourceIds: ["a"] },
        { name: "", type: "ss", _originName: " " },
      ],
    });
    expect(screen.getByTitle("123").textContent).toBe("");
    for (const edit of screen.getAllByTitle("重命名节点")) {
      fireEvent.click(edit);
      expect(screen.getByTitle("保存节点名称")).toBeTruthy();
      fireEvent.click(button("取消重命名"));
    }
    expect(store.renameNode).not.toHaveBeenCalled();
    expect(effects.toast).not.toHaveBeenCalled();
  });

  it("keeps names with a missing template slot or missing base intact", () => {
    show({
      sources: [{ id: "a", tag: "" }, { id: "b", tag: "HK", nameTemplate: "{tag}-only" }, { id: "c", tag: "JP" }],
      nodes: [
        { type: "ss", name: "HK-only", _sourceIds: ["b"] },
        { type: "ss", name: "HK-", _sourceIds: ["a", "b"] },
        { type: "ss", name: "[JP]", _sourceIds: ["c"] },
      ],
    });
    for (const name of ["HK-only", "HK-", "[JP]"]) {
      expect(screen.getByTitle(name).textContent).toBe(name);
      fireEvent.click(row(name).getByTitle("重命名节点"));
      expect(screen.queryByTitle("保存节点名称")).toBeNull();
    }
    expect(effects.toast).toHaveBeenCalledTimes(3);
    expect(effects.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "无法重命名该节点", variant: "warning" }));
    expect(store.renameNode).not.toHaveBeenCalled();
  });

  it("uses effective nodes for search and bulk edits but the raw import for automatic rules", () => {
    show({ nodeNameFilter: { enabled: true, excludeRegexes: ["beta"] } });
    expect(screen.getByText("1 个节点")).toBeTruthy();
    expect(screen.queryByTitle("Beta")).toBeNull();
    change(screen.getByPlaceholderText("搜索节点..."), "beta");
    expect(screen.getByText("未找到匹配节点")).toBeTruthy();
    fireEvent.click(button("批量编辑"));
    expect(screen.getByText("匹配 1 · 将修改 0")).toBeTruthy();
    fireEvent.click(button("取消"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button(/自动处理/));
    expect(screen.getByText("导入 2 · 排除 1 · 保留 1")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByText("Beta")).toBeTruthy();
    change(within(screen.getByRole("dialog")).getByDisplayValue("beta"), "Alpha");
    expect(within(screen.getByRole("dialog")).getByText(alpha)).toBeTruthy();
    fireEvent.click(button("保存"));
    expect(store.setNodeNameFilter).toHaveBeenCalledWith({
      enabled: true, includeEnabled: true, excludeEnabled: true, excludeRegexes: ["Alpha"],
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([true, false])("counts enabled automatic rules only (include=%s)", (includeEnabled) => {
    show({ nodeNameFilter: { enabled: true, includeEnabled, excludeEnabled: false,
      includeRegexes: ["Alpha"], excludeRegexes: ["beta"] } });
    expect(button(/自动处理/).textContent).toBe(includeEnabled ? "自动处理1" : "自动处理");
  });

  it.each([
    { content: 123, valid: false },
    { content: "", valid: false },
    { content: "not a url", valid: false },
    { content: "ftp://local.subboost.test/provider", valid: false },
    { content: " https://local.subboost.test/provider ", valid: true },
    { content: "http://127.0.0.1/provider", valid: true },
  ])("allows empty output only alongside a usable provider ($content)", ({ content, valid }) => {
    show({
      sources: [{ id: "provider", type: "url", useProxyProviders: true, content }],
      nodeNameFilter: { enabled: true, excludeRegexes: ["Alpha|Beta"] },
    });
    expect(listener().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(button(/自动处理/));
    expect(Boolean(screen.queryByText("proxy-providers 不参与。"))).toBe(valid);
    expect(Boolean(screen.queryByRole("alert"))).toBe(!valid);
    expect(button("保存").hasAttribute("disabled")).toBe(!valid);
  });

  it("orders effective slots, preserving hidden nodes and ignoring unchanged or invalid input", () => {
    show({
      nodes: [...store.nodes, { type: "ss", name: "Gamma" }],
      nodeNameFilter: { enabled: true, excludeRegexes: ["beta"] },
    });
    expect(order("Gamma").value).toBe("2");
    expect(row(alpha).getByTitle("上移节点").hasAttribute("disabled")).toBe(true);
    expect(row("Gamma").getByTitle("下移节点").hasAttribute("disabled")).toBe(true);
    for (const value of ["oops", "0", "01"]) enter(order(alpha), value);
    expect(store.setNodeOrder).not.toHaveBeenCalled();
    fireEvent.click(row(alpha).getByTitle("下移节点"));
    fireEvent.click(row("Gamma").getByTitle("上移节点"));
    change(screen.getByPlaceholderText("搜索节点..."), "gamma");
    enter(order("Gamma"), "1");
    expect(store.setNodeOrder.mock.calls).toEqual([
      [alpha, 2, [alpha, "Gamma"]], ["Gamma", 1, [alpha, "Gamma"]], ["Gamma", 1, [alpha, "Gamma"]],
    ]);
  });

  it("asks before enabling ports, remembers consent and clears invalid drafts on disable", async () => {
    effects.confirm.mockResolvedValueOnce(false);
    show({ listenerPorts: { Beta: 70000 } });
    const toggle = async () => act(async () => { fireEvent.click(listener()); });
    await toggle();
    expect(effects.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: "我已了解，开启" }));
    expect(screen.queryByPlaceholderText("-")).toBeNull();
    expect(window.localStorage.getItem(warningKey)).toBeNull();
    await toggle();
    expect(window.localStorage.getItem(warningKey)).toBe("1");
    enter(port(alpha), "bad");
    expect(port(alpha).title).toContain("1-65535");
    await toggle();
    expect(listener().getAttribute("aria-checked")).toBe("false");
    await toggle();
    expect(port(alpha).title).not.toContain("1-65535");
    expect(port(alpha).value).toBe("");
    fireEvent.blur(port(alpha));
    expect(store.setListenerPort).toHaveBeenCalledWith(alpha, null);
    expect(effects.confirm).toHaveBeenCalledTimes(2);
  });

  it("still prompts and enables ports if storage reads and writes fail", async () => {
    show();
    const denied = () => { throw new Error("storage denied"); };
    const read = vi.spyOn(window.localStorage, "getItem").mockImplementation(denied);
    const write = vi.spyOn(window.localStorage, "setItem").mockImplementation(denied);
    await act(async () => { fireEvent.click(listener()); });
    expect(read).toHaveBeenCalledWith(warningKey);
    expect(write).toHaveBeenCalledWith(warningKey, "1");
    expect(effects.confirm).toHaveBeenCalledOnce();
    expect(listener().getAttribute("aria-checked")).toBe("true");
  });

  it("keeps configured ports visible and commits only valid or cleared ports", () => {
    show({ listenerPorts: { [alpha]: 7891, Beta: 7892 } });
    expect(listener().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(listener());
    expect(effects.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "已有监听端口配置", variant: "warning" }));
    fireEvent.blur(port(alpha));
    expect(store.setListenerPort).toHaveBeenCalledWith(alpha, 7891);
    enter(port("Beta"), "70000");
    expect(port("Beta").title).toBe("监听端口需为 1-65535 的整数。");
    enter(port("Beta"), "7891");
    expect(port("Beta").title).toBe("监听端口冲突：7891");
    expect(store.setListenerPort).toHaveBeenCalledOnce();
    enter(port("Beta"), "7893");
    expect(store.setListenerPort).toHaveBeenLastCalledWith("Beta", 7893);
    expect(port("Beta").title).not.toContain("冲突");
    expect(effects.listenerPortConfigured).toHaveBeenLastCalledWith({ mode: "advanced" });
    enter(port("Beta"), "");
    expect(store.setListenerPort).toHaveBeenLastCalledWith("Beta", null);
    expect(effects.listenerPortConfigured).toHaveBeenCalledTimes(2);
  });

  it("keeps unrelated drafts during allocation and ignores nonnumeric reservations", () => {
    show({ listenerPorts: { [alpha]: 7891, Other: "42000" } });
    enter(port("Beta"), "0");
    fireEvent.click(button("批量编辑"));
    change(screen.getByPlaceholderText(/A/), "Alpha");
    change(screen.getByPlaceholderText(/42000/), "42000");
    fireEvent.click(button("自动填充监听端口"));
    expect(store.bulkSetListenerPorts).toHaveBeenCalledWith({ [alpha]: 42000 });
    fireEvent.click(button("取消"));
    expect(port("Beta").value).toBe("0");
    expect(port("Beta").title).toContain("1-65535");
  });

  it("clears only listener drafts and errors affected by the bulk operation", () => {
    show({ listenerPorts: { [alpha]: 7891, Beta: 7892 } });
    enter(port(alpha), "0");
    enter(port("Beta"), "7891");
    fireEvent.click(button("批量编辑"));
    change(screen.getByPlaceholderText(/A/), "Alpha");
    fireEvent.click(button("批量删除监听端口"));
    expect(store.bulkSetListenerPorts).toHaveBeenCalledWith({ [alpha]: null });
    fireEvent.click(button("取消"));
    expect(port(alpha).value).toBe("7891");
    expect(port(alpha).title).not.toContain("1-65535");
    expect(port("Beta").value).toBe("7891");
    expect(port("Beta").title).toBe("监听端口冲突：7891");
  });
});
