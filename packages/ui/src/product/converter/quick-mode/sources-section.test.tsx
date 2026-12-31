// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import { DEFAULT_NODE_NAME_TEMPLATE } from "@subboost/core/node-name-template";
import type { SubscriptionSource as Source } from "@subboost/ui/store/config-store";
import { SourcesSection } from "./sources-section";

type User = { isAdmin: boolean; quota: { maxImportSourcesPerType: number } };
type NodeStub = { name: string; sourceIds: string[] };
const parseSingleSource = vi.fn<(id: string) => Promise<void>>();
const setSources = vi.fn<(sources: Source[]) => void>();
const useSources = create(() => ({
  sources: [] as Source[],
  parseErrors: [] as { category: string; message: string }[],
  nodes: [] as NodeStub[],
  parseSingleSource,
  setSources,
}));
const sourceAdded = vi.fn();
const sourceImported = vi.fn();
const toast = vi.fn();
let user: User | null;

vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: Object.assign(() => useSources(), { getState: () => useSources.getState() }),
  getNodeSourceIds: (node: NodeStub) => node.sourceIds,
}));
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => ({ user }) }));
vi.mock("@subboost/ui/product/interactions", () => ({
  useProductInteractionAdapter: () => ({ sourceAdded, sourceImported }),
}));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: (value: unknown) => toast(value) }));

const base = "https://local.subboost.test";
const link: Source = {
  id: "link", type: "url", content: base + "/sub", tag: "A", nameTemplate: "{tag}-{name}",
  useProxyProviders: true, userinfoUrl: base + "/info", userinfoUserAgent: "app",
  parsed: true, nodeCount: 2, subscriptionUserInfo: { upload: 2048, download: 3072, total: 10240 },
};
const paste: Source = { id: "paste", type: "yaml", content: "proxies: []" };
const form: Source = {
  id: "form", type: "yaml", formNodeSource: true, content: "proxies: []\n", parsed: true, nodeCount: 0,
};
const pending = { parsed: false, parsing: false, nodeCount: undefined, subscriptionUserInfo: undefined };
const account = (limit: number, isAdmin = false) => ({ isAdmin, quota: { maxImportSourcesPerType: limit } });
const sources = () => useSources.getState().sources;
const buttons = (name: string) => screen.getAllByRole("button", { name });
const click = (name: string, index = 0) => fireEvent.click(buttons(name)[index]);
const change = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

function mount(items: Source[], currentUser: User | null = null) {
  user = currentUser;
  useSources.setState({ sources: items });
  render(<SourcesSection />);
}

function add(label: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: "添加订阅/节点源" }), { key: "Enter" });
  fireEvent.click(within(screen.getByRole("menu")).getByText(label));
  expect(screen.queryByRole("menu")).toBeNull();
}

function edit(index = 0) {
  click("高级编辑", index);
  return within(screen.getByRole("dialog"));
}

beforeEach(() => {
  vi.clearAllMocks();
  setSources.mockImplementation((sources) => useSources.setState({ sources }));
  parseSingleSource.mockReset().mockResolvedValue(undefined);
  useSources.setState({ nodes: [], parseErrors: [] });
});
afterEach(cleanup);

describe("quick source list", () => {
  it("shows parsed totals, the first parse error and the failing source's details", () => {
    useSources.setState({
      nodes: [{ name: "Alpha", sourceIds: ["link"] }, { name: "Beta", sourceIds: ["link"] }],
      parseErrors: [{ category: "parse", message: "解析内容无效" }],
    });
    mount([link, { ...paste, error: "节点格式错误" }]);
    expect(screen.getByText("2 个节点已解析")).toBeTruthy();
    expect(screen.getByText("解析内容无效")).toBeTruthy();
    expect(screen.getAllByRole("group", { name: "导入源类型" })).toHaveLength(2);
    expect(screen.getByText("✓ 2 节点")).toBeTruthy();
    click("查看错误详情");
    expect(within(screen.getByRole("dialog")).getByText("节点格式错误")).toBeTruthy();
  });

  it.each([
    { info: undefined, expected: "暂无已用流量/到期时间信息" },
    { info: link.subscriptionUserInfo, expected: "已用流量：5.00 KB/10.0 KB" },
    { info: { expire: new Date(2030, 5, 1, 12).getTime() / 1000 }, expected: "到期时间：2030-06-01" },
  ])("shows subscription details: $expected", ({ info, expected }) => {
    mount([{ ...link, subscriptionUserInfo: info }]);
    click("查看流量/到期");
    expect(screen.getByText(expected)).toBeTruthy();
  });

  it("derives missing usage only from nodes of the selected source", () => {
    useSources.setState({ nodes: [
      { name: "已用流量：8 GB", sourceIds: [paste.id] },
      { name: "已用流量：1 GB", sourceIds: [link.id] },
      { name: "总流量：4 GB", sourceIds: [link.id] },
    ] });
    mount([{ ...link, subscriptionUserInfo: undefined }, paste]);
    click("查看流量/到期");
    expect(screen.getByText("已用流量：1.00 GB/4.00 GB")).toBeTruthy();
  });

  it("hides missing counts and clears stale status when either inline field changes", () => {
    mount([{ ...link, nodeCount: undefined }, { ...paste, error: "导入失败" }]);
    expect(screen.queryByRole("button", { name: "查看流量/到期" })).toBeNull();
    expect(screen.queryByText(/个节点已解析/)).toBeNull();
    change(screen.getByDisplayValue(link.content), base + "/new");
    expect(sources()[0]).toMatchObject({ ...pending, content: base + "/new" });
    change(screen.getByDisplayValue(paste.content), "proxies: [ ]");
    expect(sources()[1]).toMatchObject({ ...pending, error: undefined, content: "proxies: [ ]" });
    expect(screen.queryByRole("button", { name: "查看错误详情" })).toBeNull();
    expect(parseSingleSource).not.toHaveBeenCalled();
  });

  it("moves only the adjacent source, respects both ends and preserves the last row", () => {
    mount([link, paste, form]);
    expect(buttons("上移")[0].hasAttribute("disabled")).toBe(true);
    expect(buttons("下移")[2].hasAttribute("disabled")).toBe(true);
    click("下移");
    expect(sources()).toEqual([paste, link, form]);
    click("上移", 1);
    expect(sources()).toEqual([link, paste, form]);
    click("删除导入源");
    expect(sources()).toEqual([paste, form]);
    click("删除导入源");
    expect(sources()).toEqual([form]);
    expect(screen.queryByRole("button", { name: "删除导入源" })).toBeNull();
  });

  it("resets URL-only fields and old import data on a kind change", () => {
    mount([{ ...link, lastParsedContent: link.content, lastParsedTag: "A", lastParsedNameTemplate: "{name}" }, paste]);
    click("订阅链接");
    expect(setSources).not.toHaveBeenCalled();
    click("粘贴节点");
    expect(sources()[0]).toMatchObject({
      ...pending, id: link.id, type: "yaml", content: "", useProxyProviders: undefined,
      userinfoUrl: undefined, userinfoUserAgent: undefined, lastParsedContent: undefined,
      lastParsedTag: undefined, lastParsedNameTemplate: undefined,
    });
    expect(sources()[1]).toEqual(paste);
    click("订阅链接", 1);
    expect(sources()[1]).toMatchObject({
      ...pending, id: paste.id, type: "url", content: "", useProxyProviders: false,
      userinfoUrl: undefined, userinfoUserAgent: undefined,
    });
  });

  it("reparses a switch to an empty form and allows switching back", () => {
    mount([paste]);
    click("表单节点");
    expect(sources()[0]).toMatchObject({ id: paste.id, type: "yaml", formNodeSource: true, content: form.content });
    expect(parseSingleSource).toHaveBeenCalledWith(paste.id);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "添加节点" })).toBeTruthy();
    click("粘贴节点");
    expect(sources()[0]).toMatchObject({ id: paste.id, content: "", type: "yaml", formNodeSource: undefined });
    expect(screen.getByRole("textbox").tagName).toBe("TEXTAREA");
    expect(parseSingleSource).toHaveBeenCalledTimes(1);
  });

  it("locks a populated form until its last node is removed and reparses immediately", () => {
    mount([{ ...form, content: "proxies:\n  - {name: Tailnet, type: tailscale}\n" }]);
    expect(buttons("表单节点")[0].getAttribute("aria-pressed")).toBe("true");
    for (const kind of ["订阅链接", "粘贴节点"]) {
      expect(buttons(kind)[0].hasAttribute("disabled")).toBe(true);
    }
    expect(screen.queryByRole("button", { name: /高级编辑|重新导入|导入此源|查看流量/ })).toBeNull();
    expect(screen.queryByText(/0 节点/)).toBeNull();
    click("删除 Tailnet");
    expect(sources()[0].content).toBe(form.content);
    expect(parseSingleSource).toHaveBeenCalledWith(form.id);
    expect(buttons("订阅链接")[0].hasAttribute("disabled")).toBe(false);
    click("订阅链接");
    expect(sources()[0].type).toBe("url");
  });
});

describe("quick source menu and limits", () => {
  it.each([
    { label: "订阅链接", type: "url", content: "" },
    { label: "粘贴节点", type: "yaml", content: "" },
    { label: "表单节点", type: "yaml", content: form.content },
  ])("adds $label with the default naming template and reports the stored type", ({ label, type, content }) => {
    mount([link, paste]);
    add(label);
    expect(sources()).toEqual([link, paste, {
      id: expect.stringMatching(/^\d+$/), type, content, nameTemplate: DEFAULT_NODE_NAME_TEMPLATE,
      ...(label === "表单节点" ? { formNodeSource: true, parsed: true } : {}),
    }]);
    expect(sourceAdded).toHaveBeenCalledWith({ mode: "quick", sourceType: type, sourceCount: 3 });
    expect(toast).not.toHaveBeenCalled();
  });

  it("enforces the guest URL limit independently of pasted nodes", () => {
    mount([link, { ...link, id: "second" }, paste]);
    add("订阅链接");
    expect(toast).toHaveBeenCalledWith({ title: "未登录用户这种导入方式最多 2 个（登录后可提升）", variant: "warning" });
    expect(setSources).not.toHaveBeenCalled();
    expect(sourceAdded).not.toHaveBeenCalled();
    add("粘贴节点");
    expect(sources()).toHaveLength(4);
  });

  it("counts both stored text types in the guest allowance when switching", () => {
    mount([link, paste, { ...paste, id: "y2" }, { ...paste, type: "nodes", id: "n1" }, { ...paste, type: "nodes", id: "n2" }]);
    click("粘贴节点");
    expect(toast).toHaveBeenCalledWith({ title: "未登录用户这种导入方式最多 4 个（登录后可提升）", variant: "warning" });
    expect(setSources).not.toHaveBeenCalled();
  });

  it("checks each signed-in limit independently for adding and switching", () => {
    mount([link, paste, { ...paste, id: "n", type: "nodes" }], account(1));
    add("订阅链接");
    expect(toast).toHaveBeenCalledWith({ title: "这种导入方式最多 1 个", variant: "warning" });
    toast.mockClear();
    click("粘贴节点");
    expect(toast).toHaveBeenCalledWith({ title: "这种导入方式最多 2 个", variant: "warning" });
    expect(setSources).not.toHaveBeenCalled();
  });

  it("defaults an invalid quota to five", () => {
    mount(Array.from({ length: 4 }, (_, index) => ({ ...link, id: String(index) })), account(NaN));
    add("订阅链接");
    expect(sources()).toHaveLength(5);
    add("订阅链接");
    expect(toast).toHaveBeenCalledWith({ title: "这种导入方式最多 5 个", variant: "warning" });
    expect(sources()).toHaveLength(5);
  });

  it("lets admins bypass the configured quota", () => {
    mount([link, { ...link, id: "second" }, paste], account(0, true));
    add("订阅链接");
    expect(sources()).toHaveLength(4);
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("quick source editor", () => {
  it.each([
    { key: "content", label: "", value: base + "/next" },
    { key: "tag", label: "标签（tag）", value: "JP" },
    { key: "nameTemplate", label: "节点命名模板", value: "{name}/{tag}" },
    { key: "userinfoUrl", label: "流量/到期信息 URL（可选）", value: base + "/traffic" },
    { key: "userinfoUserAgent", label: "流量信息 User-Agent（可选）", value: "app/1" },
  ])("marks a change to $key pending and reimports only on Finish", ({ key, label, value }) => {
    mount([link, paste]);
    const dialog = edit();
    const input = label ? dialog.getByLabelText(label) : dialog.getByDisplayValue(link.content);
    change(input, value);
    expect(sources()[0]).toMatchObject({ ...pending, [key]: value });
    expect(sources()[1]).toEqual(paste);
    if (key === "tag") expect(dialog.getByDisplayValue("JP-节点名称")).toBeTruthy();
    expect(parseSingleSource).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "完成" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(parseSingleSource).toHaveBeenCalledTimes(1);
    expect(parseSingleSource).toHaveBeenCalledWith(link.id);
  });

  it("reimports a changed proxy-provider switch when dismissed with the close button", () => {
    mount([link]);
    const dialog = edit();
    fireEvent.click(dialog.getByRole("switch", { name: "使用 proxy-providers 模式" }));
    expect(sources()[0]).toMatchObject({ ...pending, useProxyProviders: false });
    fireEvent.click(dialog.getByRole("button", { name: "关闭" }));
    expect(parseSingleSource).toHaveBeenCalledWith(link.id);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a sparse source, ignores trimmed metadata and restored content, then edits a different row", () => {
    mount([{ id: "sparse", type: "url", content: link.content }, paste]);
    expect(screen.queryByRole("dialog")).toBeNull();
    const dialog = edit();
    expect(dialog.getByDisplayValue(DEFAULT_NODE_NAME_TEMPLATE)).toBeTruthy();
    change(dialog.getByLabelText("标签（tag）"), "   ");
    change(dialog.getByDisplayValue(link.content), base + "/temporary");
    change(dialog.getByDisplayValue(base + "/temporary"), link.content);
    click("完成");
    expect(parseSingleSource).not.toHaveBeenCalled();
    const text = edit(1);
    expect(text.queryByRole("switch")).toBeNull();
    change(text.getByDisplayValue(paste.content), "proxies: [ ]");
    expect(sources()[1]).toMatchObject({ ...pending, content: "proxies: [ ]" });
    click("完成");
    expect(parseSingleSource).toHaveBeenCalledWith(paste.id);
  });

  it("skips unchanged and already parsing sources on close", () => {
    mount([link]);
    edit();
    click("完成");
    expect(setSources).not.toHaveBeenCalled();
    expect(parseSingleSource).not.toHaveBeenCalled();
    const dialog = edit();
    change(dialog.getByLabelText("标签（tag）"), "B");
    act(() => useSources.setState({ sources: [{ ...sources()[0], parsing: true }] }));
    click("完成");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(parseSingleSource).not.toHaveBeenCalled();
  });
});

describe("quick source import", () => {
  it("starts with a single empty URL and reports the first successful import", async () => {
    mount([{ id: "first", type: "url", content: "" }]);
    expect(buttons("导入此源")[0].hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "删除导入源" })).toBeNull();
    change(screen.getByRole("textbox"), link.content);
    parseSingleSource.mockImplementationOnce(async () => {
      useSources.setState({ sources: [{ ...sources()[0], parsed: true, nodeCount: 1 }] });
    });
    click("导入此源");
    await waitFor(() => expect(sourceImported).toHaveBeenCalledWith({
      mode: "quick", sourceType: "url", result: "success", nodeCount: 1, sourceCount: 1, usesProxyProvider: false,
    }));
    expect(screen.getByText("✓ 1 节点")).toBeTruthy();
  });

  it("disables empty and busy imports", () => {
    mount([{ ...link, content: "  ", parsed: false }, { ...paste, parsing: true, type: "nodes" }]);
    for (const name of ["导入此源", "导入中"]) {
      expect(buttons(name)[0].hasAttribute("disabled")).toBe(true);
      click(name);
    }
    expect(parseSingleSource).not.toHaveBeenCalled();
    expect(sourceImported).not.toHaveBeenCalled();
  });

  it("reports the latest result and counts only nonempty rows", async () => {
    mount([link, paste, { ...paste, id: "blank", content: " " }]);
    click("重新导入");
    await waitFor(() => expect(sourceImported).toHaveBeenCalledWith({
      mode: "quick", sourceType: "url", result: "success", nodeCount: 2, sourceCount: 2, usesProxyProvider: true,
    }));
    expect(parseSingleSource).toHaveBeenCalledWith(link.id);
    parseSingleSource.mockImplementationOnce(async () => {
      useSources.setState({ sources: [link, { ...paste, error: "导入失败" }] });
    });
    click("导入此源");
    await waitFor(() => expect(sourceImported).toHaveBeenLastCalledWith({
      mode: "quick", sourceType: "yaml", result: "runtimeError", nodeCount: 0, sourceCount: 2, usesProxyProvider: false,
    }));
    expect(parseSingleSource).toHaveBeenCalledWith(paste.id);
  });

  it("reports validation failure when parsing returns no nodes and no error", async () => {
    mount([paste]);
    click("导入此源");
    await waitFor(() => expect(sourceImported).toHaveBeenCalledWith({
      mode: "quick", sourceType: "yaml", result: "validationError", nodeCount: 0, sourceCount: 1, usesProxyProvider: false,
    }));
  });

  it("uses the original source for telemetry if it disappears while parsing", async () => {
    let finish!: () => void;
    parseSingleSource.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    mount([{ id: "gone", type: "url", content: link.content }, { ...paste, content: "" }]);
    click("导入此源");
    expect(parseSingleSource).toHaveBeenCalledWith("gone");
    click("删除导入源");
    expect(sourceImported).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(sourceImported).toHaveBeenCalledWith({
      mode: "quick", sourceType: "url", result: "validationError", nodeCount: 0, sourceCount: 0, usesProxyProvider: false,
    });
  });
});
