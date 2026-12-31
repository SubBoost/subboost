// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NODE_NAME_TEMPLATE } from "@subboost/core/node-name-template";
import { ProductInteractionAdapterProvider } from "@subboost/ui/product/interactions";
import { useSubscriptionSourcesController } from "@subboost/ui/product/converter/use-subscription-sources-controller";
import { useConfigStore, type SubscriptionSource } from "@subboost/ui/store/config-store";
import { InputSection } from "./input-section";

vi.mock("@subboost/ui/components/ui/dialog", async (importOriginal) => {
  const dialog = await importOriginal<typeof import("@subboost/ui/components/ui/dialog")>();
  return {
    ...dialog,
    DialogContent: (props: ComponentProps<typeof dialog.DialogContent>) => (
      <dialog.DialogContent aria-describedby={undefined} {...props} />
    ),
  };
});

type Account = { isAdmin: boolean; quota: { maxImportSourcesPerType: unknown } };
const session = vi.hoisted(() => ({ user: null as Account | null, toast: vi.fn() }));
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => session }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: session.toast }));

const adapter = { sourceAdded: vi.fn(), sourceImported: vi.fn() };
const parse = vi.fn<(id: string) => Promise<void>>();
const url: SubscriptionSource = {
  id: "s1", type: "url", content: "https://local.subboost.test/sub", tag: "HK",
  nameTemplate: "[{tag}] {name}", useProxyProviders: false,
  userinfoUrl: "https://local.subboost.test/info", userinfoUserAgent: "clash",
  parsed: true, nodeCount: 2, subscriptionUserInfo: { upload: 1 },
};
const pasted: SubscriptionSource = {
  id: "s2", type: "nodes", content: "ss://node", error: "parse failed",
  parsed: false, parsing: false,
};

function show(sources: SubscriptionSource[] = [url, pasted], expanded = true) {
  useConfigStore.setState({ sources, parseSingleSource: parse });
  const onToggle = vi.fn();
  const view = render(
    <ProductInteractionAdapterProvider adapter={adapter}>
      <InputSection isExpanded={expanded} onToggle={onToggle} />
    </ProductInteractionAdapterProvider>,
  );
  return { onToggle, ...view };
}

function add(name: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: "添加订阅/节点源" }), { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name }));
  expect(screen.queryByRole("menu")).toBeNull();
}

const sources = () => useConfigStore.getState().sources;
const button = (name: string) => screen.getByRole("button", { name });
const change = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const choice = (index: number, name: string) => within(
  screen.getAllByRole("group", { name: "导入源类型" })[index],
).getByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  parse.mockReset().mockResolvedValue(undefined);
  session.user = { isAdmin: false, quota: { maxImportSourcesPerType: 2 } };
});

afterEach(() => {
  cleanup();
  useConfigStore.setState(useConfigStore.getInitialState(), true);
});

describe("advanced source import", () => {
  it("reports the source count and delegates expansion while collapsed", () => {
    const { onToggle } = show([url, pasted], false);
    expect(screen.getByText("2 个导入源")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByText("节点导入"));
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("starts with an empty URL for guests and prevents empty imports or deleting the last source", () => {
    session.user = null;
    show([]);
    expect(sources()).toEqual([{ id: "1", type: "url", content: "", nameTemplate: DEFAULT_NODE_NAME_TEMPLATE }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "删除导入源" })).toBeNull();
    for (const name of ["上移", "下移", "导入此源"]) {
      expect(button(name).hasAttribute("disabled")).toBe(true);
      fireEvent.click(button(name));
    }
    expect(parse).not.toHaveBeenCalled();
    expect(sources()).toHaveLength(1);
  });

  it("displays parser and source-specific errors and clears stale results on edits", () => {
    useConfigStore.setState({ parseErrors: ["bad subscription"] });
    show();
    expect(screen.getByText("bad subscription")).toBeTruthy();
    fireEvent.click(button("查看错误详情"));
    expect(screen.getByRole("dialog").textContent).toContain("parse failed");
    fireEvent.click(button("关闭"));
    change(screen.getByDisplayValue(url.content), "https://local.subboost.test/new");
    expect(sources()[0]).toMatchObject({
      content: "https://local.subboost.test/new", parsed: false, parsing: false,
      nodeCount: undefined, subscriptionUserInfo: undefined,
    });
    change(screen.getByDisplayValue(pasted.content), "trojan://node");
    expect(sources()[1]).toMatchObject({ content: "trojan://node", parsed: false, error: undefined });
    expect(screen.queryByRole("button", { name: "查看错误详情" })).toBeNull();
    expect(parse).not.toHaveBeenCalled();
  });

  it("shows partial traffic information only for the selected source", () => {
    useConfigStore.setState({ nodes: [
      { name: "Alpha", type: "tailscale", _sourceIds: ["s1"] },
      { name: "Beta", type: "tailscale", _sourceIds: ["s1"] },
    ] });
    show();
    expect(button("查看流量/到期").textContent).toContain("2 节点");
    fireEvent.click(button("查看流量/到期"));
    expect(screen.getByText("已用流量：1 B")).toBeTruthy();
    expect(screen.queryByText(/到期时间：/)).toBeNull();
  });

  it("explains missing usage details", () => {
    show([{ ...url, subscriptionUserInfo: undefined }]);
    fireEvent.click(button("查看流量/到期"));
    expect(screen.getByText("暂无已用流量/到期时间信息")).toBeTruthy();
  });

  it("leaves unedited sources alone, including those with missing metadata", () => {
    show([{ id: "missing", type: "url", content: url.content }]);
    fireEvent.click(button("高级编辑"));
    expect(screen.getByRole("textbox", { name: "标签（tag）" })).toHaveProperty("value", "");
    fireEvent.click(button("完成"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(parse).not.toHaveBeenCalled();
  });

  it.each([
    ["content", url.content, "https://local.subboost.test/edit"],
    ["tag", "HK", "JP"],
    ["nameTemplate", "[{tag}] {name}", "{name}"],
    ["userinfoUrl", "https://local.subboost.test/info", "https://local.subboost.test/meta"],
    ["userinfoUserAgent", "clash", "mihomo"],
  ])("keeps a snapshot and imports only on close after changing %s", (key, previous, next) => {
    show();
    fireEvent.click(screen.getAllByRole("button", { name: "高级编辑" })[0]);
    const editor = within(screen.getByRole("dialog"));
    expect(editor.getByDisplayValue("[HK] 节点名称")).toBeTruthy();
    change(editor.getByDisplayValue(previous), next);
    if (key === "tag") expect(editor.getByDisplayValue("[JP] 节点名称")).toBeTruthy();
    expect(sources()[0]).toMatchObject({ [key]: next, parsed: false, nodeCount: undefined });
    expect(sources()[1]).toEqual(pasted);
    expect(parse).not.toHaveBeenCalled();
    fireEvent.click(editor.getByRole("button", { name: "完成" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(parse).toHaveBeenCalledExactlyOnceWith("s1");
  });

  it("reimports when provider mode changes but not after reverting a change", () => {
    show([url]);
    fireEvent.click(button("高级编辑"));
    change(screen.getByLabelText("标签（tag）"), "JP");
    change(screen.getByLabelText("标签（tag）"), "HK");
    fireEvent.click(button("完成"));
    expect(parse).not.toHaveBeenCalled();
    fireEvent.click(button("高级编辑"));
    fireEvent.click(screen.getByRole("switch", { name: "使用 proxy-providers 模式" }));
    expect(sources()[0]).toMatchObject({ useProxyProviders: true, parsed: false });
    fireEvent.click(button("完成"));
    expect(parse).toHaveBeenCalledExactlyOnceWith("s1");
  });

  it("retains parsed results on redundant changes or display-only metadata patches", () => {
    useConfigStore.setState({ sources: [url], parseSingleSource: parse });
    const { result } = renderHook(() => useSubscriptionSourcesController({ mode: "advanced" }));
    act(() => result.current.updateSource("s1", url.content));
    act(() => result.current.updateSourceMeta("s1", { tag: "HK" }));
    expect(sources()[0]).toBe(url);
    act(() => result.current.updateSourceMeta("s1", { nodeCount: 9 }));
    expect(sources()[0]).toEqual({ ...url, nodeCount: 9 });
    expect(parse).not.toHaveBeenCalled();
  });

  it("ignores stale or unavailable actions at the controller boundary", async () => {
    const initial = [{ ...url, parsing: true }];
    useConfigStore.setState({ sources: initial, parseSingleSource: parse });
    const { result } = renderHook(() => useSubscriptionSourcesController({ mode: "advanced" }));
    act(() => {
      result.current.removeSource("s1");
      result.current.moveSource("s1", "down");
      result.current.updateSourceType("s1", "url");
      result.current.updateSourceType("removed", "form");
      result.current.updateSourceMeta("removed", { tag: "JP" });
    });
    expect(sources()).toEqual(initial);
    await act(async () => {
      await result.current.handleImportSource("removed");
      await result.current.handleImportSource("s1");
    });
    expect(parse).not.toHaveBeenCalled();
  });

  it("adds pasted sources and reports the new count", () => {
    show();
    add("粘贴节点");
    expect(sources()).toEqual([url, pasted, {
      id: expect.stringMatching(/^\d+$/), type: "yaml", content: "", nameTemplate: DEFAULT_NODE_NAME_TEMPLATE,
    }]);
    expect(adapter.sourceAdded).toHaveBeenCalledWith({ mode: "advanced", sourceType: "yaml", sourceCount: 3 });
    add("订阅链接");
    expect(sources()[3]).toMatchObject({ type: "url", content: "" });
    expect(session.toast).not.toHaveBeenCalled();
  });

  it("creates an empty form source and reimports it after deleting its last node", () => {
    show([url]);
    add("表单节点");
    const form = sources()[1];
    expect(form).toMatchObject({ type: "yaml", formNodeSource: true, parsed: true, content: "proxies: []\n" });
    act(() => useConfigStore.setState({
      sources: [{ ...form, content: "proxies:\n  - {name: Tailnet, type: tailscale}\n" }],
      nodes: [
        { name: "Tailnet", type: "tailscale", _sourceIds: [form.id] },
        { name: "Other", type: "tailscale", _sourceIds: ["other"], "state-dir": "other/state" },
      ],
    }));
    expect(choice(0, "表单节点").getAttribute("aria-pressed")).toBe("true");
    expect(choice(0, "订阅链接").hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "高级编辑" })).toBeNull();
    fireEvent.click(button("删除 Tailnet"));
    expect(sources()[0]).toMatchObject({ content: "proxies: []\n", parsed: false });
    expect(choice(0, "订阅链接").hasAttribute("disabled")).toBe(false);
    expect(parse).toHaveBeenCalledExactlyOnceWith(form.id);
  });

  it.each([
    [1, "这种导入方式最多 1 个", 1],
    [null, "未登录用户这种导入方式最多 2 个（登录后可提升）", 2],
    ["bad", "这种导入方式最多 5 个", 5],
  ] as const)("applies the URL limit for quota %s", (quota, title, count) => {
    session.user = quota === null ? null : { isAdmin: false, quota: { maxImportSourcesPerType: quota } };
    const initial = Array.from({ length: count }, (_, i) => ({ ...url, id: String(i) }));
    show(initial);
    add("订阅链接");
    expect(session.toast).toHaveBeenCalledWith({ title, variant: "warning" });
    expect(sources()).toBe(initial);
    expect(adapter.sourceAdded).not.toHaveBeenCalled();
  });

  it("checks quotas on conversion and shares the doubled text allowance across YAML and links", () => {
    session.user = { isAdmin: false, quota: { maxImportSourcesPerType: 1 } };
    show();
    fireEvent.click(choice(1, "订阅链接"));
    expect(session.toast).toHaveBeenCalledWith({ title: "这种导入方式最多 1 个", variant: "warning" });
    expect(sources()[1]).toBe(pasted);
    add("粘贴节点");
    expect(sources()).toHaveLength(3);
    add("粘贴节点");
    expect(sources()).toHaveLength(3);
    expect(session.toast).toHaveBeenLastCalledWith({ title: "这种导入方式最多 2 个", variant: "warning" });
  });

  it("resets URL-only and stale parsed fields, and imports when switching to a form", () => {
    const initial = [{ ...url, lastParsedContent: url.content, lastParsedTag: "HK", lastParsedNameTemplate: "{name}" }, pasted];
    show(initial);
    fireEvent.click(choice(0, "订阅链接"));
    expect(sources()).toBe(initial);
    fireEvent.click(choice(0, "粘贴节点"));
    expect(sources()[0]).toMatchObject({
      type: "yaml", content: "", parsed: false, useProxyProviders: undefined,
      userinfoUrl: undefined, userinfoUserAgent: undefined, lastParsedContent: undefined,
      lastParsedTag: undefined, lastParsedNameTemplate: undefined,
    });
    expect(sources()[1]).toBe(pasted);
    fireEvent.click(choice(0, "表单节点"));
    expect(sources()[0]).toMatchObject({ formNodeSource: true, content: "proxies: []\n" });
    expect(parse).toHaveBeenCalledExactlyOnceWith(url.id);
  });

  it("restores provider and metadata settings carried by a legacy text source", () => {
    show([{ ...url, type: "yaml", useProxyProviders: true }]);
    fireEvent.click(choice(0, "订阅链接"));
    expect(sources()[0]).toMatchObject({
      type: "url", useProxyProviders: true, content: "",
      userinfoUrl: url.userinfoUrl, userinfoUserAgent: "clash",
    });
  });

  it("moves in both directions and removes only the chosen source", () => {
    show();
    fireEvent.click(screen.getAllByRole("button", { name: "下移" })[0]);
    expect(sources()).toEqual([pasted, url]);
    fireEvent.click(screen.getAllByRole("button", { name: "上移" })[1]);
    expect(sources()).toEqual([url, pasted]);
    fireEvent.click(screen.getAllByRole("button", { name: "删除导入源" })[0]);
    expect(sources()).toEqual([pasted]);
    expect(screen.queryByRole("button", { name: "删除导入源" })).toBeNull();
  });

  it("uses the latest import result and only counts non-empty sources", async () => {
    show([url, pasted, { id: "empty", type: "yaml", content: " " }]);
    parse.mockImplementationOnce(async () => {
      useConfigStore.setState({ sources: [{ ...url, nodeCount: 3, useProxyProviders: true }, ...sources().slice(1)] });
    });
    fireEvent.click(button("重新导入"));
    await waitFor(() => expect(adapter.sourceImported).toHaveBeenCalledWith({
      mode: "advanced", sourceType: "url", result: "success",
      sourceCount: 2, nodeCount: 3, usesProxyProvider: true,
    }));
    expect(parse).toHaveBeenCalledExactlyOnceWith("s1");
  });

  it.each([
    ["runtimeError", "failed", false],
    ["validationError", undefined, false],
    ["runtimeError", "removed during import", true],
  ] as const)("reports %s with error %s", async (result, error, removed) => {
    show([{ ...url, parsed: false, error, nodeCount: undefined }]);
    if (removed) parse.mockImplementationOnce(async () => {
      useConfigStore.setState({ sources: [] });
    });
    fireEvent.click(button("导入此源"));
    await waitFor(() => expect(adapter.sourceImported).toHaveBeenCalledWith({
      mode: "advanced", sourceType: "url", result,
      sourceCount: removed ? 0 : 1, nodeCount: 0, usesProxyProvider: false,
    }));
    expect(parse).toHaveBeenCalledExactlyOnceWith("s1");
  });

  it("prevents duplicate imports while parsing and lets administrators exceed quotas", () => {
    session.user = { isAdmin: true, quota: { maxImportSourcesPerType: 0 } };
    show([{ ...url, parsing: true }]);
    expect(button("导入中").hasAttribute("disabled")).toBe(true);
    fireEvent.click(button("导入中"));
    fireEvent.click(button("高级编辑"));
    fireEvent.click(button("完成"));
    expect(parse).not.toHaveBeenCalled();
    add("订阅链接");
    expect(sources()).toHaveLength(2);
    expect(adapter.sourceAdded).toHaveBeenCalledWith({ mode: "advanced", sourceType: "url", sourceCount: 2 });
  });
});
