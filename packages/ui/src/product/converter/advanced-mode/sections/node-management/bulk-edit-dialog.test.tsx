// @vitest-environment happy-dom
import type { ComponentProps, ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NodeManagementBulkEditDialog } from "./bulk-edit-dialog";

const effects = vi.hoisted(() => ({ toast: vi.fn(), listenerPortConfigured: vi.fn() }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: effects.toast }));
vi.mock("@subboost/ui/product/interactions", () => ({ useProductInteractionAdapter: () => effects }));
vi.mock("@subboost/ui/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: "div", DialogBody: "div", DialogHeader: "header", DialogTitle: "h2",
}));

type Props = ComponentProps<typeof NodeManagementBulkEditDialog>;
const alpha = "[HK] Alpha  One";
const beta = "Beta  Two";
const locked = "[JP] Locked";
const fill = "自动填充监听端口";
const remove = "批量删除监听端口";

function openEditor(overrides: Partial<Props> = {}) {
  const props = {
    open: true,
    nodes: [alpha, beta, locked, ""].map((name) => ({
      name, type: "ss" as const, server: "local.subboost.test", port: 443, cipher: "aes-128-gcm", password: "example",
    })),
    onOpenChange: vi.fn(),
    bulkRenameNodes: vi.fn(),
    listenerPortEnabled: true,
    listenerPorts: {},
    bulkSetListenerPorts: vi.fn(),
    onClearListenerPortUiState: vi.fn(),
    resolveNodeNameParts: ({ name }: { name: string }) => {
      if (name === alpha) {
        return { tags: ["HK"], tag: "HK", template: "[{tag}] {name}", baseName: "Alpha  One", canEditBase: true };
      }
      if (name === locked) {
        return { tags: ["JP"], tag: "JP", template: "literal", baseName: name, canEditBase: false };
      }
      return { tags: [], tag: "", baseName: name, canEditBase: true };
    },
    ...overrides,
  } satisfies Props;
  render(<NodeManagementBulkEditDialog {...props} />);
  return props;
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string) => fireEvent.click(button(name));
function input(placeholder: RegExp, value: string) {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
}
const include = (value: string) => input(/A/, value);
const exclude = (value: string) => input(/过期/, value);
const find = (value: string) => input(/s\+/, value);
const replace = (value: string) => input(/: -$/, value);
const start = (value: string) => input(/42000/, value);

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

describe("Bulk node editor", () => {
  it("normalizes whitespace without changing the source tag or editing empty and locked names", () => {
    const props = openEditor();
    expect(screen.getByText("匹配 3 · 将修改 2 · 跳过 1")).toBeTruthy();
    expect(screen.getByTitle("[HK] Alpha One", { collapseWhitespace: false })).toBeTruthy();
    expect(screen.getByTitle("Beta Two", { collapseWhitespace: false })).toBeTruthy();
    expect(screen.queryByTitle(locked)).toBeNull();
    click("完成");
    expect(props.bulkRenameNodes).toHaveBeenCalledWith([
      { oldName: alpha, newName: "[HK] Alpha One" },
      { oldName: beta, newName: "Beta Two" },
    ]);
    expect(effects.toast).toHaveBeenCalledWith({
      title: "已批量重命名 2 个节点", description: "跳过 1 个无法解析的节点", variant: "success",
    });
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("filters by full names, applies capture groups to base names, and reports skips", () => {
    const props = openEditor();
    include("hk|Beta|Locked");
    exclude("alpha");
    expect(screen.queryByTitle(alpha, { collapseWhitespace: false })).toBeNull();
    expect(screen.getByTitle(beta, { collapseWhitespace: false })).toBeTruthy();
    exclude("Beta");
    find("(one)");
    replace("$1-Two");
    expect(screen.getByText("跳过：当前节点命名模板无法解析 {name}")).toBeTruthy();
    expect(screen.getByTitle("[HK] Alpha One-Two")).toBeTruthy();
    expect(screen.getByText("匹配 2 · 将修改 1 · 跳过 1")).toBeTruthy();
    click("完成");
    expect(props.bulkRenameNodes).toHaveBeenCalledWith([{ oldName: alpha, newName: "[HK] Alpha One-Two" }]);
    expect(effects.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "跳过 1 个无法解析的节点" }));
  });

  it("disables all writes on an invalid include, exclude or substitution expression", () => {
    const props = openEditor();
    for (const set of [include, exclude, find]) {
      set("[");
      expect(screen.getByText("无效正则")).toBeTruthy();
      for (const action of [fill, remove, "完成"]) expect(button(action).disabled).toBe(true);
      set("");
      expect(screen.queryByText("无效正则")).toBeNull();
      expect(button("完成").disabled).toBe(false);
    }
    click("取消");
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(props.bulkRenameNodes).not.toHaveBeenCalled();
    expect(props.bulkSetListenerPorts).not.toHaveBeenCalled();
  });

  it("previews unchanged matches separately from empty results and dismisses without writing", () => {
    const props = openEditor();
    for (const name of ["去除首尾空格", "空白归一化"]) {
      const toggle = screen.getByRole("switch", { name });
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-checked")).toBe("false");
    }
    expect(screen.getByText("暂无可预览的变更")).toBeTruthy();
    include("Beta");
    expect(screen.getByText("无变更")).toBeTruthy();
    find(".*");
    expect(screen.getByText("跳过：新名称为空")).toBeTruthy();
    include("Missing");
    expect(screen.getByText("暂无匹配节点")).toBeTruthy();
    expect(button(fill).disabled).toBe(true);
    expect(button(remove).disabled).toBe(true);
    click("完成");
    expect(props.bulkRenameNodes).not.toHaveBeenCalled();
    expect(props.bulkSetListenerPorts).not.toHaveBeenCalled();
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(effects.toast).not.toHaveBeenCalled();
  });

  it("falls back to the original name for a noneditable untagged node and hides unavailable ports", () => {
    const props = openEditor({
      listenerPortEnabled: false,
      resolveNodeNameParts: () => ({ tags: [], tag: "", baseName: "Ignored", canEditBase: false }),
    });
    expect(screen.queryByText("监听端口批量操作")).toBeNull();
    include("Beta");
    find("Beta Two");
    expect(screen.getByText("跳过：新名称为空")).toBeTruthy();
    replace("New");
    click("完成");
    expect(props.bulkRenameNodes).toHaveBeenCalledWith([{ oldName: beta, newName: "New" }]);
    expect(effects.toast).toHaveBeenCalledWith({ title: "已批量重命名 1 个节点", variant: "success", description: undefined });
  });

  it("allocates consecutive ports in match order, reuses target reservations and deletes only matches", () => {
    const props = openEditor({ listenerPorts: { [beta]: 42000, Other: 42002 } });
    include("Alpha|Beta");
    start(" 42000 ");
    click(fill);
    expect(props.bulkSetListenerPorts).toHaveBeenCalledWith({ [alpha]: 42000, [beta]: 42001 });
    expect(effects.listenerPortConfigured).toHaveBeenCalledWith({ mode: "advanced" });
    expect(props.onClearListenerPortUiState).toHaveBeenCalledWith([alpha, beta]);
    expect(effects.toast).toHaveBeenCalledWith({ title: "已自动填充监听端口 2 个节点", variant: "success" });
    click(remove);
    expect(props.bulkSetListenerPorts).toHaveBeenLastCalledWith({ [alpha]: null, [beta]: null });
    expect(props.onClearListenerPortUiState).toHaveBeenCalledTimes(2);
    expect(props.onClearListenerPortUiState).toHaveBeenLastCalledWith([alpha, beta]);
    expect(effects.listenerPortConfigured).toHaveBeenCalledOnce();
    expect(effects.toast).toHaveBeenLastCalledWith({ title: "已批量删除监听端口 2 个节点", variant: "success" });
    expect(props.onOpenChange).not.toHaveBeenCalled();
    expect(props.bulkRenameNodes).not.toHaveBeenCalled();
  });

  it("rejects invalid starts, overflow and conflicts without partial writes or draft resets", () => {
    const props = openEditor({ listenerPorts: { Other: 42001 } });
    include("Alpha|Beta");
    for (const raw of ["", "0", "70000", "1.5", "abc"]) {
      effects.toast.mockClear();
      start(raw);
      click(fill);
      expect(effects.toast).toHaveBeenCalledWith({ title: "起始监听端口需为 1-65535 的整数", variant: "warning" });
    }
    start("65535");
    click(fill);
    expect(effects.toast).toHaveBeenLastCalledWith({
      title: "监听端口超出范围", description: "命中 2 个节点时，最大监听端口将达到 65536", variant: "warning",
    });
    start("42000");
    click(fill);
    expect(effects.toast).toHaveBeenLastCalledWith({
      title: "监听端口冲突：42001", description: "已被节点占用：Other", variant: "destructive",
    });
    expect(props.bulkSetListenerPorts).not.toHaveBeenCalled();
    expect(props.onClearListenerPortUiState).not.toHaveBeenCalled();
    expect(effects.listenerPortConfigured).not.toHaveBeenCalled();
    include("Beta");
    start("65535");
    click(fill);
    expect(props.bulkSetListenerPorts).toHaveBeenCalledWith({ [beta]: 65535 });
  });
});
