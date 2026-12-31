// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFormNodes, type FormNode } from "@subboost/core/subscription/form-node-source";
import { useUIStore } from "@subboost/ui/store/ui-store";
import { FormNodeDialog } from "./form-node-dialog";
import { FormNodeSourceList } from "./form-node-source-list";

afterEach(cleanup);

const ssh = { type: "ssh", name: "Demo", server: "203.0.113.2", port: 22, username: "demo" } as const;

function openDialog(node?: FormNode, tailscaleStateDirs: string[] = []) {
  const onApply = vi.fn<(node: FormNode) => void>();
  const onClose = vi.fn<() => void>();
  render(
    <FormNodeDialog node={node} takenNames={["Existing"]} tailscaleStateDirs={tailscaleStateDirs}
      onApply={onApply} onClose={onClose} />,
  );
  return { onApply, onClose };
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function field(label: RegExp) {
  return screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label);
}

function change(label: RegExp, value: string) {
  const input = field(label);
  act(() => input.focus());
  fireEvent.change(input, { target: { value } });
}

function enterEndpoint(name: string, server: string, port: string) {
  change(/^节点名称/, name);
  change(/^服务器 server/, server);
  change(/^端口/, port);
}

describe("form node dialog", () => {
  it("requests a close immediately when nothing changed", () => {
    const { onClose, onApply } = openDialog();
    expect(screen.getByRole("dialog", { name: "添加节点" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    click("关闭");
    expect(onClose).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("validates the HTTPS endpoint and applies the corrected draft from the close prompt", () => {
    const { onClose, onApply } = openDialog();
    click("HTTP(S)");
    enterEndpoint("Existing", "local.subboost.test", "65536");
    const form = field(/^节点名称/).closest("form");
    if (!form) throw new Error("Missing node form");
    expect(fireEvent.submit(form)).toBe(false);
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    click("添加");
    expect(screen.getByText("同一来源内的节点名称不能重复")).toBeTruthy();
    expect(screen.getByText("请输入 1–65535 之间的端口")).toBeTruthy();
    expect(document.activeElement).toBe(field(/^节点名称/));
    expect(onApply).not.toHaveBeenCalled();

    change(/^节点名称/, "HTTPS #1");
    expect(screen.getByRole("alert").textContent).toContain("1–65535");
    change(/^端口/, "443");
    expect(screen.queryByRole("alert")).toBeNull();
    click("启用");
    click("取消");
    expect(screen.getByRole("alert").textContent).toContain("表单有未应用的修改");
    click("继续编辑");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field(/^节点名称/).value).toBe("HTTPS #1");
    click("关闭");
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "应用修改" }));
    expect(onApply.mock.calls).toEqual([[
      { name: "HTTPS #1", type: "http", server: "local.subboost.test", port: 443, tls: true },
    ]]);
  });

  it("locks the protocol, warns about reused Tailscale state and allows discarding edits", () => {
    const { onApply, onClose } = openDialog(
      { type: "tailscale", name: "Tailnet", "state-dir": "tailscale/shared" },
      ["tailscale/shared"],
    );
    expect(screen.getByRole("dialog", { name: "编辑节点 · Tailscale" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "协议" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("可能共享登录状态");
    change(/^状态目录/, "tailscale/unique");
    expect(screen.queryByRole("status")).toBeNull();
    change(/^节点名称/, "Renamed");
    click("取消");
    expect(onClose).not.toHaveBeenCalled();
    click("放弃修改");
    expect(onClose).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("presents protocol-specific controls and restores the selected transport", () => {
    openDialog();
    expect(field(/^设备标签 advertise-tags/)).toBeInstanceOf(HTMLTextAreaElement);
    click("Naive");
    const udp = screen.getByRole("group", { name: "UDP over TCP udp-over-tcp" });
    fireEvent.click(within(udp).getByRole("button", { name: "禁用" }));
    click("QUIC");
    click("SSH");
    expect(screen.queryByLabelText(/^私钥/)).toBeNull();
    click("私钥");
    expect(field(/^私钥 private-key/)).toBeInstanceOf(HTMLTextAreaElement);
    click("WireGuard");
    expect(field(/^转发网段 allowed-ips/)).toBeInstanceOf(HTMLTextAreaElement);
    click("Naive");
    expect(screen.getByRole("button", { name: "QUIC", pressed: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "禁用", pressed: true })).toBeTruthy();
  });

  it("checks the Snell 6 pre-shared key and saves the numeric version", () => {
    const { onApply } = openDialog();
    click("Snell");
    enterEndpoint("Snell #1", "local.subboost.test", "443");
    expect(field(/^预共享密钥 psk/).type).toBe("password");
    change(/^预共享密钥 psk/, "short");
    change(/^用户密钥 userkey/, "sample");
    click("6");
    click("添加");
    expect(screen.getByRole("alert").textContent).toContain("12–255");
    expect(onApply).not.toHaveBeenCalled();
    change(/^预共享密钥 psk/, "sample-psk-123");
    click("添加");
    expect(onApply).toHaveBeenCalledWith({
      type: "snell", name: "Snell #1", server: "local.subboost.test", port: 443,
      psk: "sample-psk-123", userkey: "sample", version: 6,
    });
  });

  it("ignores background login fills and keeps the original node credentials when editing", () => {
    const { onApply } = openDialog({ ...ssh, password: "node-secret" });
    const user = field(/^用户名/);
    const password = field(/^密码 password/);
    expect(user.readOnly).toBe(true);
    expect(password.readOnly).toBe(true);
    fireEvent.input(user, { target: { value: "site-account" } });
    fireEvent.input(password, { target: { value: "site-password" } });
    expect(user.value).toBe(ssh.username);
    expect(password.value).toBe("node-secret");
    click("应用修改");
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ ...ssh, password: "node-secret" });
  });

  it("rejects browser-marked autofill even on a focused node field, then allows manual input", () => {
    openDialog();
    click("SOCKS5");
    const user = field(/^用户名/);
    act(() => user.focus());
    const matches = vi.spyOn(user, "matches").mockReturnValueOnce(true);
    fireEvent.input(user, { target: { value: "site-account" } });
    expect(matches).toHaveBeenCalledWith(expect.stringContaining(":autofill"));
    matches.mockRestore();
    expect(user.value).toBe("");
    change(/^用户名/, "node-account");
    expect(user.value).toBe("node-account");
  });

  it("shares endpoints but keeps drafts and credentials separate across protocols", () => {
    const { onApply } = openDialog();
    click("WireGuard");
    enterEndpoint(ssh.name, ssh.server, String(ssh.port));
    change(/^私钥 private-key/, "wg-key");
    click("SSH");
    expect(field(/^节点名称/).closest("form")?.getAttribute("autocomplete")).toBe("off");
    for (const [label, value] of [
      [/^节点名称/, ssh.name], [/^服务器 server/, ssh.server], [/^端口/, "22"], [/^用户名/, ""],
    ] as const) {
      expect(field(label).value).toBe(value);
      expect(field(label).getAttribute("autocomplete")).toBe("off");
    }
    expect(field(/^密码 password/).value).toBe("");
    expect(field(/^密码 password/).getAttribute("autocomplete")).toBe("new-password");
    change(/^用户名/, ssh.username);
    change(/^密码 password/, "ssh-password");
    click("私钥");
    expect(field(/^私钥 private-key/).value).toBe("");
    click("添加");
    expect(screen.getByRole("alert").textContent).toBe("请填写此项");
    expect(document.activeElement).toBe(field(/^私钥 private-key/));
    expect(onApply).not.toHaveBeenCalled();
    change(/^私钥 private-key/, "ssh-key");
    click("HTTP(S)");
    expect(field(/^用户名/).value).toBe("");
    expect(field(/^密码 password/).value).toBe("");
    click("WireGuard");
    expect(field(/^私钥 private-key/).value).toBe("wg-key");
    click("SSH");
    click("添加");
    expect(onApply.mock.calls).toEqual([[{ ...ssh, "private-key": "ssh-key" }]]);
  });

  it("replaces both an existing SSH key and its passphrase when saving a password", () => {
    const { onApply } = openDialog({ ...ssh, "private-key": "key", "private-key-passphrase": "phrase" });
    expect(field(/^私钥 private-key/).value).toBe("key");
    expect(field(/^私钥口令 private-key-passphrase/).value).toBe("phrase");
    click("密码");
    expect(screen.queryByLabelText(/^私钥/)).toBeNull();
    change(/^密码 password/, "replacement");
    click("应用修改");
    expect(onApply.mock.calls).toEqual([[{ ...ssh, password: "replacement" }]]);
  });

  it.each([
    { choice: "密码", keep: { password: "old-password" } },
    { choice: "私钥", keep: { "private-key": "old-key", "private-key-passphrase": "phrase" } },
  ])("requires an explicit choice to keep $choice on a legacy SSH node", ({ choice, keep }) => {
    const { onApply } = openDialog({
      ...ssh, password: "old-password", "private-key": "old-key", "private-key-passphrase": "phrase",
    });
    change(/^节点名称/, "Rename");
    click("应用修改");
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("请选择要保留的认证方式");
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "认证方式" }));
    click(choice);
    expect(screen.queryByRole("alert")).toBeNull();
    click("应用修改");
    expect(onApply.mock.calls).toEqual([[{ ...ssh, name: "Rename", ...keep }]]);
  });
});

describe("form node source list", () => {
  it("emits complete YAML and releases the unsaved-input guard after applying a new node", () => {
    const onChange = vi.fn<(content: string) => void>();
    const list = (nodes: FormNode[], compact = false) => (
      <FormNodeSourceList nodes={nodes} compact={compact} tailscaleStateDirs={[]} onChange={onChange} />
    );
    const { rerender } = render(list([], true));
    expect(screen.queryByRole("listitem")).toBeNull();
    click("添加节点");
    expect(useUIStore.getState().unappliedInputCount).toBe(0);
    change(/^节点名称/, "Tailnet");
    expect(useUIStore.getState().unappliedInputCount).toBe(1);
    click("添加");
    expect(onChange).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useUIStore.getState().unappliedInputCount).toBe(0);
    const nodes = readFormNodes(onChange.mock.calls[0][0]);
    expect(nodes).toEqual([
      { name: "Tailnet", type: "tailscale", "state-dir": expect.stringMatching(/^tailscale\/subboost-/) },
    ]);
    rerender(list(nodes));
    expect(screen.getByRole("listitem").textContent).toContain("Tailnet");
    click("添加节点");
    click("取消");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onChange).toHaveBeenCalledOnce();
    click("删除 Tailnet");
    expect(readFormNodes(onChange.mock.calls[1][0])).toEqual([]);
  });

  it("excludes the edited node from duplicate checks and preserves extra YAML fields and siblings", () => {
    const onChange = vi.fn<(content: string) => void>();
    const tail = { type: "tailscale", name: "Tailnet", "state-dir": "tailscale/shared", "routing-mark": 117 } as const;
    const other = { type: "tailscale", name: "Other", "state-dir": "tailscale/other" } as const;
    const sibling = { ...ssh, password: "sample" };
    const list = (nodes: FormNode[]) => (
      <FormNodeSourceList nodes={nodes} tailscaleStateDirs={[]} onChange={onChange} />
    );
    const { rerender } = render(list([other, tail, sibling]));
    click("编辑 Tailnet");
    expect(screen.queryByRole("status")).toBeNull();
    change(/^状态目录/, other["state-dir"]);
    expect(screen.getByRole("status").textContent).toContain("可能共享登录状态");
    change(/^状态目录/, tail["state-dir"]);
    change(/^节点名称/, other.name);
    click("应用修改");
    expect(screen.getByRole("alert").textContent).toContain("同一来源内的节点名称不能重复");
    expect(onChange).not.toHaveBeenCalled();
    change(/^节点名称/, "Tailnet #2");
    click("应用修改");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onChange).toHaveBeenCalledOnce();
    const updated = readFormNodes(onChange.mock.calls[0][0]);
    expect(updated).toEqual([other, { ...tail, name: "Tailnet #2" }, sibling]);
    rerender(list(updated));
    click("删除 Tailnet #2");
    expect(readFormNodes(onChange.mock.calls[1][0])).toEqual([other, sibling]);
  });
});
