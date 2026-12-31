// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { GroupAdvancedSettingsDialog } from "./group-advanced-settings-dialog";

vi.mock("@subboost/ui/components/ui/dialog", async (importOriginal) => {
  const dialog = await importOriginal<typeof import("@subboost/ui/components/ui/dialog")>();
  return {
    ...dialog,
    DialogContent: (props: ComponentProps<typeof dialog.DialogContent>) => (
      <dialog.DialogContent aria-describedby={undefined} {...props} />
    ),
  };
});

const target = { kind: "module", id: "auto" } as const;
const binding = { id: "active", target, port: 9010 };
const button = (name: string) => screen.getByRole("button", { name });
const toggle = (name: string) => screen.getByRole("switch", { name });
const save = () => fireEvent.click(button("保存"));
const change = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

type Props = ComponentProps<typeof GroupAdvancedSettingsDialog>;

function show(initial: Partial<Props> = {}) {
  const onSave = vi.fn<Props["onSave"]>();
  const onOpenChange = vi.fn<Props["onOpenChange"]>();
  const props: Props = {
    open: true,
    groupName: "测试组",
    groupType: "select",
    listenerTarget: target,
    conflictState: {
      dnsYaml: "",
      mixedPort: 7890,
      listenerPorts: { Node: 9200 },
      groupListeners: [binding, { id: "other", target: { kind: "custom", id: "c1" }, port: 9300 }],
    },
    onSave,
    onOpenChange,
    ...initial,
  };
  const view = render(<GroupAdvancedSettingsDialog {...props} />);
  const update = (changes: Partial<Props>) => {
    view.rerender(<GroupAdvancedSettingsDialog {...props} {...changes} />);
  };
  return { onSave, onOpenChange, update };
}

afterEach(() => {
  cleanup();
  useConfigStore.setState(useConfigStore.getInitialState(), true);
});

describe("GroupAdvancedSettingsDialog", () => {
  it("discards unsaved edits and rebuilds all fields from the next group", () => {
    const { onSave, onOpenChange, update } = show({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    update({ open: true });
    expect(screen.getByRole("dialog").className).toContain("w-[calc(100vw-2rem)]");
    expect(screen.getByText(/需客户端支持/)).toBeTruthy();
    expect(toggle("在客户端隐藏").getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByLabelText("端口")).toBeNull();
    fireEvent.click(toggle("在客户端隐藏"));
    fireEvent.click(toggle("监听端口"));
    change("端口", "7891");
    fireEvent.click(button("取消"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSave).not.toHaveBeenCalled();
    update({ open: false });
    update({
      open: true, groupName: "恢复组", groupType: "load-balance", strategy: "round-robin",
      listenerBinding: { ...binding, enabled: true, allowLan: true },
    });
    expect(screen.getByRole("dialog", { name: /恢复组/ })).toBeTruthy();
    expect(button("负载均衡 / 轮询均摊")).toBeTruthy();
    expect(toggle("在客户端隐藏").getAttribute("aria-checked")).toBe("false");
    expect(toggle("监听端口").getAttribute("aria-checked")).toBe("true");
    expect(toggle("允许其他设备访问").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByDisplayValue("9010")).toBeTruthy();
    save();
    expect(onSave).toHaveBeenCalledWith({
      groupType: "load-balance", strategy: "round-robin", hidden: false,
      listener: { port: 9010, enabled: true, allowLan: true },
    });
  });

  it("commits both visibility changes while preserving a test URL for manual selection", () => {
    const testUrl = "https://local.subboost.test/204";
    const { onSave, update } = show({ testUrl });
    expect(screen.queryByLabelText("测速地址")).toBeNull();
    expect(screen.queryByText("共享健康检查")).toBeNull();
    fireEvent.click(toggle("在客户端隐藏"));
    expect(onSave).not.toHaveBeenCalled();
    save();
    expect(onSave).toHaveBeenCalledWith({ hidden: true, groupType: "select", testUrl, listener: null });
    update({ open: false });
    update({ hidden: true });
    expect(toggle("在客户端隐藏").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle("在客户端隐藏"));
    save();
    expect(onSave).toHaveBeenLastCalledWith({ hidden: false, groupType: "select", testUrl, listener: null });
  });

  it("checks the URL before committing the shared health check preference", () => {
    useConfigStore.setState({ sharedHealthChecks: false });
    const { onSave, update } = show({ groupType: "url-test" });
    expect(toggle("共享健康检查").hasAttribute("aria-describedby")).toBe(false);
    fireEvent.click(toggle("共享健康检查"));
    fireEvent.click(button("取消"));
    expect(useConfigStore.getState().sharedHealthChecks).toBe(false);
    update({ open: false });
    update({ open: true });
    expect(toggle("共享健康检查").getAttribute("aria-checked")).toBe("false");
    change("测速地址", "ftp://local.subboost.test/204");
    expect(screen.getByRole("alert").textContent).toContain("HTTP/HTTPS");
    expect(button("保存").hasAttribute("disabled")).toBe(true);
    save();
    expect(onSave).not.toHaveBeenCalled();
    change("测速地址", " https://local.subboost.test/204 ");
    fireEvent.click(toggle("共享健康检查"));
    save();
    expect(onSave).toHaveBeenCalledWith({
      hidden: false, groupType: "url-test", testUrl: "https://local.subboost.test/204", listener: null,
    });
    expect(useConfigStore.getState().sharedHealthChecks).toBe(true);
    update({ open: false });
    update({ groupName: "另一组" });
    expect(toggle("共享健康检查").getAttribute("aria-checked")).toBe("true");
  });

  it("selects a nested strategy and warns only when LAN access is enabled", () => {
    const { onSave, onOpenChange } = show();
    fireEvent.keyDown(button("手动选择"), { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "负载均衡" }), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("menuitem", { name: "轮询均摊" }));
    expect(button("负载均衡 / 轮询均摊")).toBeTruthy();
    fireEvent.click(toggle("监听端口"));
    expect(screen.getByRole("alert").textContent).toContain("请输入监听端口");
    change("端口", "7891");
    for (const label of ["代理组类型", "端口"]) {
      expect(screen.getByText(label).parentElement?.classList.contains("gap-3")).toBe(true);
    }
    expect(screen.queryByText(/任何人都可以使用你的节点/)).toBeNull();
    fireEvent.click(toggle("允许其他设备访问"));
    expect(screen.getByText(/任何人都可以使用你的节点/).className).toContain("amber");
    expect(onSave).not.toHaveBeenCalled();
    save();
    expect(onSave).toHaveBeenCalledWith({
      hidden: false, groupType: "load-balance", strategy: "round-robin",
      listener: { port: 7891, enabled: true, allowLan: true },
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("defaults the strategy and omits it when switching to fallback", () => {
    const { onSave, onOpenChange } = show({ groupType: "load-balance" });
    fireEvent.keyDown(button("负载均衡 / 稳定分配"), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "故障切换" }));
    save();
    expect(onSave).toHaveBeenCalledWith({ groupType: "fallback", hidden: false, listener: null });
    expect(onSave.mock.calls[0][0]).not.toHaveProperty("strategy");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("checks active conflicts and still validates the format of paused ports", () => {
    const { onSave } = show({ listenerBinding: binding });
    for (const [port, reason] of [["7890", "mixed-port"], ["9300", "其他策略组"], ["9200", "节点监听端口"]]) {
      change("端口", port);
      expect(screen.getByRole("alert").textContent).toContain(reason);
      expect(button("保存").hasAttribute("disabled")).toBe(true);
      save();
    }
    fireEvent.click(toggle("监听端口"));
    expect(screen.queryByRole("alert")).toBeNull();
    change("端口", "abc");
    expect(screen.getByRole("alert").textContent).toContain("1-65535");
    expect(button("保存").hasAttribute("disabled")).toBe(true);
    save();
    expect(onSave).not.toHaveBeenCalled();
    change("端口", "9200");
    save();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      listener: { port: 9200, enabled: false, allowLan: false },
    }));
  });

  it("keeps a paused binding until its port is cleared", () => {
    const { onSave, update } = show({ listenerBinding: { ...binding, enabled: false } });
    expect(toggle("监听端口").getAttribute("aria-checked")).toBe("false");
    save();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      listener: { port: 9010, enabled: false, allowLan: false },
    }));
    update({ open: false });
    update({ open: true });
    change("端口", "");
    expect(screen.queryByLabelText("端口")).toBeNull();
    save();
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ listener: null }));
  });
});
