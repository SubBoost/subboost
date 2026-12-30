import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFormNodes, type FormNode } from "@subboost/core/subscription/form-node-source";
import { FormNodeDialog } from "./form-node-dialog";
import { FormNodeSourceList } from "./form-node-source-list";

const state = vi.hoisted(() => ({
  cursor: 0,
  values: [] as unknown[],
  actions: new Map<string, () => void>(),
  inputs: [] as Array<{ value: string; autoComplete?: string; onChange: (event: { target: { value: string } }) => void }>,
  close: (_open: boolean) => {},
}));

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = typeof initial === "function" ? initial() : initial;
    return [state.values[index], (next: unknown) => {
      state.values[index] = typeof next === "function" ? next(state.values[index]) : next;
    }];
  },
}));

vi.mock("@subboost/ui/store/ui-store", () => ({ useUnappliedInputGuard: vi.fn() }));
vi.mock("@subboost/ui/components/ui/dialog", () => {
  const container = ({ children }: { children: ReactNode }) => children;
  return {
    Dialog: ({ children, onOpenChange }: { children: ReactNode; onOpenChange: typeof state.close }) => {
      state.close = onOpenChange;
      return children;
    },
    DialogBody: container, DialogContent: container, DialogHeader: container, DialogTitle: container,
  };
});
vi.mock("@subboost/ui/components/ui/form-field", () => ({
  FormField: ({ children, label, description, error }: {
    children: ReactNode; label: ReactNode; description?: ReactNode; error?: string;
  }) => createElement("div", null, label, children, description, error),
}));
vi.mock("@subboost/ui/components/ui/button", () => ({
  Button: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => {
    const label = Array.isArray(children) ? children.filter((child) => typeof child === "string").join("") : String(children);
    state.actions.set(label, onClick);
    return createElement("button", null, children);
  },
}));
vi.mock("@subboost/ui/components/ui/icon-button", () => ({
  IconButton: ({ label, onClick }: { label: string; onClick: () => void }) => {
    state.actions.set(label, onClick);
    return createElement("button", null, label);
  },
}));
vi.mock("@subboost/ui/components/ui/choice-group", () => ({
  ChoiceGroup: ({ children }: { children: ReactNode }) => children,
  ChoiceChip: ({ label, onClick }: { label: string; onClick: () => void }) => {
    state.actions.set(label, onClick);
    return createElement("button", null, label);
  },
}));
vi.mock("@subboost/ui/components/ui/input", () => ({
  Input: (props: (typeof state.inputs)[number]) => {
    state.inputs.push(props);
    return createElement("input", { readOnly: true, value: props.value });
  },
}));
vi.mock("@subboost/ui/components/ui/textarea", () => ({
  Textarea: (props: (typeof state.inputs)[number]) => {
    state.inputs.push(props);
    return createElement("textarea", { readOnly: true, value: props.value });
  },
}));
vi.mock("@subboost/ui/components/ui/password-field", () => ({
  PasswordField: (props: (typeof state.inputs)[number] & { label: ReactNode }) => {
    state.inputs.push(props);
    return createElement("span", null, props.label);
  },
}));

function render(element: ReactNode) {
  state.cursor = 0;
  state.inputs.length = 0;
  state.actions.clear();
  return renderToStaticMarkup(element);
}

function click(label: string) {
  state.actions.get(label)!();
}

function input(index: number, value: string) {
  state.inputs[index].onChange({ target: { value } });
}

describe("form node source", () => {
  beforeEach(() => { state.values = []; });

  it("validates, then adds an HTTPS node after confirmation", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    const dialog = () => render(createElement(FormNodeDialog, {
      takenNames: ["Existing"], tailscaleStateDirs: [], onApply, onClose,
    }));

    expect(dialog()).toContain("添加节点");
    state.close(true);
    expect(onClose).not.toHaveBeenCalled();
    state.close(false);
    expect(onClose).toHaveBeenCalledOnce();
    click("HTTP(S)");
    dialog();
    input(0, "Existing");
    input(1, "example.com");
    input(2, "65536");
    dialog();
    click("添加");
    expect(dialog()).toContain("同一来源内的节点名称不能重复");
    expect(dialog()).toContain("1–65535");
    expect(onApply).not.toHaveBeenCalled();

    input(0, "HTTPS #1");
    input(2, "443");
    click("启用");
    dialog();
    click("取消");
    expect(dialog()).toContain("表单有未应用的修改");
    click("继续编辑");
    expect(dialog()).not.toContain("表单有未应用的修改");
    state.close(false);
    dialog();
    click("应用修改");
    expect(onApply).toHaveBeenCalledWith({
      name: "HTTPS #1", type: "http", server: "example.com", port: 443, tls: true,
    });
  });

  it("keeps the protocol fixed and lets the user discard an edit", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    const dialog = () => render(createElement(FormNodeDialog, {
      node: { type: "tailscale", name: "Tailnet", "state-dir": "tailscale/shared" },
      takenNames: [], tailscaleStateDirs: ["tailscale/shared"], onApply, onClose,
    }));

    expect(dialog()).toContain("可能共享登录状态");
    expect(state.actions.has("WireGuard")).toBe(false);
    input(0, "Renamed");
    dialog();
    click("取消");
    dialog();
    click("放弃修改");
    expect(onClose).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("renders the empty list and replaces the whole YAML on add, edit and delete", () => {
    const onChange = vi.fn<(content: string) => void>();
    let nodes: FormNode[] = [];
    const list = (compact = false) => render(createElement(FormNodeSourceList, { nodes, compact, tailscaleStateDirs: [], onChange }));
    expect(list(true)).not.toContain("<li");
    click("添加节点");
    list();
    input(0, "Tailnet");
    list();
    click("添加");
    nodes = readFormNodes(onChange.mock.calls.at(-1)![0]);
    expect(nodes).toEqual([
      expect.objectContaining({ name: "Tailnet", type: "tailscale", "state-dir": expect.stringMatching(/^tailscale\/subboost-/) }),
    ]);

    nodes[0]["routing-mark"] = 117;
    state.values = [];
    expect(list()).toContain("Tailnet");
    click("添加节点");
    list();
    click("取消");
    list();
    click("编辑 Tailnet");
    list();
    input(0, "Tailnet #2");
    list();
    click("应用修改");
    nodes = readFormNodes(onChange.mock.calls.at(-1)![0]);
    expect(nodes[0]).toMatchObject({ name: "Tailnet #2", "routing-mark": 117 });

    list();
    click("删除 Tailnet #2");
    expect(readFormNodes(onChange.mock.calls.at(-1)![0])).toEqual([]);
  });

  it("uses documented input shapes for Snell, SSH and WireGuard", () => {
    const dialog = () => render(createElement(FormNodeDialog, {
      takenNames: [], tailscaleStateDirs: [], onApply: vi.fn(), onClose: vi.fn(),
    }));
    dialog();
    expect(dialog()).toContain("advertise-tags");
    click("Naive");
    expect(dialog()).toContain("udp-over-tcp");
    click("QUIC");
    click("Snell");
    expect(dialog()).toContain("userkey");
    expect(dialog()).toMatch(/预共享密钥 <span[^>]*>psk<\/span>/);
    click("6");
    click("SSH");
    expect(dialog()).not.toContain("private-key");
    click("私钥");
    expect(dialog()).toMatch(/私钥 <span[^>]*>private-key<\/span>/);
    click("WireGuard");
    expect(dialog()).toMatch(/转发网段 <span[^>]*>allowed-ips<\/span>/);
  });

  it("shares the endpoint but isolates credentials and preserves drafts across protocol switches", () => {
    const onApply = vi.fn();
    const dialog = () => render(createElement(FormNodeDialog, {
      takenNames: [], tailscaleStateDirs: [], onApply, onClose: vi.fn(),
    }));
    dialog();
    click("WireGuard");
    dialog();
    input(0, "Demo");
    input(1, "203.0.113.2");
    input(2, "22");
    input(5, "wg-key");
    click("SSH");
    expect(dialog()).toContain('autoComplete="off"');
    expect(state.inputs.map((item) => item.value)).toEqual(["Demo", "203.0.113.2", "22", "", ""]);
    expect(state.inputs.map((item) => item.autoComplete)).toEqual(["off", "off", "off", "off", "new-password"]);
    input(3, "demo");
    input(4, "ssh-password");
    click("私钥");
    dialog();
    expect(state.inputs[5].value).toBe("");
    click("添加");
    expect(dialog()).toContain("请填写此项");
    expect(onApply).not.toHaveBeenCalled();
    input(5, "ssh-key");
    click("HTTP(S)");
    dialog();
    expect(state.inputs.slice(3, 5).map((item) => item.value)).toEqual(["", ""]);
    click("WireGuard");
    dialog();
    expect(state.inputs[5].value).toBe("wg-key");
    click("SSH");
    dialog();
    click("添加");
    expect(onApply).toHaveBeenCalledWith({
      type: "ssh", name: "Demo", server: "203.0.113.2", port: 22, username: "demo", "private-key": "ssh-key",
    });
  });

  it("opens an existing key in key mode and removes the key and passphrase on password save", () => {
    const onApply = vi.fn();
    const dialog = () => render(createElement(FormNodeDialog, {
      node: { name: "Demo", type: "ssh", server: "203.0.113.2", port: 22, username: "demo",
        "private-key": "key", "private-key-passphrase": "phrase" },
      takenNames: [], tailscaleStateDirs: [], onApply, onClose: vi.fn(),
    }));
    expect(dialog()).toContain("private-key-passphrase");
    click("密码");
    expect(dialog()).not.toContain("private-key");
    input(4, "replacement");
    dialog();
    click("应用修改");
    expect(onApply).toHaveBeenCalledWith({
      type: "ssh", name: "Demo", server: "203.0.113.2", port: 22, username: "demo", password: "replacement",
    });
  });

  it("requires an explicit choice before dropping either credential from a legacy SSH node", () => {
    const onApply = vi.fn();
    const dialog = () => render(createElement(FormNodeDialog, {
      node: { name: "Demo", type: "ssh", server: "203.0.113.2", port: 22, username: "demo",
        "private-key": "old-key", password: "old-password" },
      takenNames: [], tailscaleStateDirs: [], onApply, onClose: vi.fn(),
    }));
    dialog();
    input(0, "Rename");
    dialog();
    click("应用修改");
    expect(onApply).not.toHaveBeenCalled();
    expect(dialog()).toContain("请选择要保留的认证方式");
    click("密码");
    expect(dialog()).not.toContain("请选择要保留的认证方式");
    click("应用修改");
    expect(onApply).toHaveBeenCalledWith({
      name: "Rename", type: "ssh", server: "203.0.113.2", port: 22, username: "demo", password: "old-password",
    });
  });
});
