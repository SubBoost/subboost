// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { onTestFinished, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupListenerBinding } from "@subboost/core/types/config";
import type { ConfigActions, DialerProxyGroup } from "@subboost/ui/store/config-store";
import * as confirmation from "@subboost/ui/components/ui/confirm-dialog";
import { toast } from "@subboost/ui/components/ui/toaster";
import type { GroupAdvancedSettingsDialog } from "./group-advanced-settings-dialog";
import { DialerProxyGroupsSection } from "./dialer-proxy-groups-section";

vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: vi.fn() }));
vi.mock("@subboost/ui/product/interactions", () => ({
  useProductInteractionAdapter: () => ({ proxyGroupAdded }),
}));
vi.mock("@subboost/ui/store/config-store", async () => ({
  PRESET_RELAY_NAMES: (await import("@subboost/ui/store/config-store/definitions")).PRESET_RELAY_NAMES,
  useConfigStore: () => store,
}));

// Exercise the parent contract, including optional strategy values omitted by a caller.
vi.mock("./group-advanced-settings-dialog", () => ({
  GroupAdvancedSettingsDialog: ({
    open, onOpenChange, groupName, hidden, testUrl, listenerBinding, onSave,
  }: ComponentProps<typeof GroupAdvancedSettingsDialog>) => open && (
    <div role="dialog" aria-label={groupName}>
      <button onClick={() => onOpenChange(true)}>继续编辑</button>
      <button onClick={() => onOpenChange(false)}>取消</button>
      <button onClick={() => onSave({ groupType: "url-test", hidden: !!hidden, testUrl, listener: null })}>
        自动测速
      </button>
      <button onClick={() => onSave({
        groupType: "load-balance", strategy: "round-robin", hidden: false, listener: null,
      })}>轮询均摊</button>
      <button onClick={() => onSave({
        groupType: "load-balance", hidden: false,
        listener: listenerBinding ? { port: listenerBinding.port, enabled: false, allowLan: true } : null,
      })}>沿用策略</button>
    </div>
  ),
}));

const proxyGroupAdded = vi.fn();
const a: DialerProxyGroup = {
  id: "a", name: "Group A", enabled: true, relayNodes: ["Alpha"], targetNodes: ["Beta"], type: "select",
};
const b: DialerProxyGroup = {
  id: "b", name: "Group B", enabled: false, relayNodes: ["Beta", "DIRECT"], targetNodes: ["Beta", "Alpha"],
  type: "load-balance",
};
const target = { kind: "dialer", id: "a" } as const;

// A legacy snapshot may contain non-string names.
type StoredGroup = Omit<DialerProxyGroup, "name"> & { name: string | number };
function fixture() {
  return {
    nodes: [{ name: "Alpha", type: "ss" }, { name: "Beta", type: "vless" }, { name: "Gamma", type: "trojan" }],
    nodeNameFilter: { enabled: false, excludeRegexes: [] as string[] },
    dialerProxyGroups: [a, b] as StoredGroup[],
    customProxyGroups: [{ name: "Custom" }] as { name: string | number; enabled?: boolean }[],
    enabledProxyGroups: ["auto"],
    proxyGroupNameOverrides: { auto: "Auto Override", adult: "Disabled Adult Override" },
    groupListeners: [] as GroupListenerBinding[],
    mixedPort: 7890,
    dnsYaml: "",
    listenerPorts: {},
    addDialerProxyGroup: vi.fn<ConfigActions["addDialerProxyGroup"]>(),
    removeDialerProxyGroup: vi.fn<ConfigActions["removeDialerProxyGroup"]>(),
    updateDialerProxyGroup: vi.fn<ConfigActions["updateDialerProxyGroup"]>(),
    addNodeToDialerGroup: vi.fn<ConfigActions["addNodeToDialerGroup"]>(),
    removeNodeFromDialerGroup: vi.fn<ConfigActions["removeNodeFromDialerGroup"]>(),
    setGroupListener: vi.fn<ConfigActions["setGroupListener"]>(),
  };
}

let store: ReturnType<typeof fixture>;

beforeEach(() => {
  vi.clearAllMocks();
  store = fixture();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(isExpanded = true) {
  const onToggle = vi.fn();
  const view = render(<DialerProxyGroupsSection isExpanded={isExpanded} onToggle={onToggle} />);
  return { onToggle, ...view };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const toggle = (name: string) => screen.getByRole("switch", { name: `启用 ${name} 中转组` });
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const emoji = () => screen.getByLabelText<HTMLInputElement>("emoji");

async function openMenu() {
  fireEvent.keyDown(button("添加中转组"), { key: "Enter" });
  return screen.findByPlaceholderText<HTMLInputElement>("自定义名称");
}

function expectCreation(name: string) {
  expect(store.addDialerProxyGroup).toHaveBeenCalledExactlyOnceWith({
    name, enabled: true, relayNodes: [], targetNodes: [], type: "select",
  });
  expect(proxyGroupAdded).toHaveBeenCalledExactlyOnceWith({ groupType: "dialer_select" });
  expect(screen.queryByRole("menu")).toBeNull();
}

const duplicate = { title: "代理组名称已存在，请换一个名称。", variant: "warning" };

describe("dialer groups and members", () => {
  it("toggles the section and shows the empty configuration prompt", () => {
    const { onToggle, rerender } = mount(false);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText("添加中转组")).toBeNull();
    fireEvent.click(button(/中转代理组.*2 组/));
    expect(onToggle).toHaveBeenCalledOnce();
    store.nodes = [];
    store.dialerProxyGroups = [];
    rerender(<DialerProxyGroupsSection isExpanded onToggle={onToggle} />);
    expect(button(/中转代理组.*可选/)).toBeDefined();
    expect(screen.getByText("请先导入节点后配置中转代理组")).toBeDefined();
    expect(button("添加中转组").classList.contains("border-dashed")).toBe(true);
  });

  it("expands and collapses a single group without toggling it on other actions", () => {
    mount();
    expect(toggle(a.name).getAttribute("aria-checked")).toBe("true");
    expect(toggle(b.name).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(button("展开 Group A"));
    expect(button("收起 Group A").getAttribute("aria-expanded")).toBe("true");
    expect(button("展开 Group B").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle(a.name));
    expect(store.updateDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("a", { enabled: false });
    fireEvent.click(button("收起 Group A"));
    expect(screen.queryByPlaceholderText("搜索落地节点...")).toBeNull();
    expect(button("展开 Group A").getAttribute("aria-expanded")).toBe("false");
  });

  it("filters out disabled groups and counts only visible nodes without dropping stored references", () => {
    store.nodeNameFilter = { enabled: true, excludeRegexes: ["^alpha$"] };
    store.dialerProxyGroups = [a, { ...b, relayNodes: ["Alpha", "DIRECT"], targetNodes: ["Alpha"] }];
    store.customProxyGroups = [
      { name: " Migrated  Custom " }, { name: "Disabled Custom", enabled: false },
      { name: "⚡ Auto Override", enabled: false }, { name: 123 }, { name: " " },
    ];
    mount();
    fireEvent.click(button("展开 Group A"));
    expect(screen.getByText("0 中转")).toBeDefined();
    expect(screen.getByText("1 落地")).toBeDefined();
    expect(screen.queryByText("Alpha")).toBeNull();
    expect(screen.getByText("Beta")).toBeDefined();
    expect(screen.getByText("Migrated Custom").textContent).toBe("Migrated  Custom");
    expect(screen.getAllByText("⚡ Auto Override")).toHaveLength(1);
    expect(screen.queryByText(/Disabled Custom|Disabled Adult Override/)).toBeNull();
    expect(store.dialerProxyGroups[0].relayNodes).toEqual(["Alpha"]);
    fireEvent.click(toggle(b.name));
    expect(store.updateDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("b", {
      enabled: true, relayNodes: ["Alpha", "DIRECT"], targetNodes: ["Alpha"],
    });
    expect(toast).not.toHaveBeenCalled();
  });

  it("keeps relay and target searches independent per group and reports empty matches", () => {
    mount();
    fireEvent.click(button("展开 Group A"));
    const relay = screen.getByPlaceholderText<HTMLInputElement>("搜索中转节点...");
    const dest = screen.getByPlaceholderText<HTMLInputElement>("搜索落地节点...");
    expect(relay.disabled).toBe(false);
    expect(dest.disabled).toBe(false);
    fireEvent.click(relay);
    change(relay, "  直连 ");
    fireEvent.click(dest);
    change(dest, " GaMmA ");
    expect(screen.getByText("DIRECT（直连）")).toBeDefined();
    expect(screen.getAllByText("Gamma")).toHaveLength(1);
    expect(screen.queryByText("Beta")).toBeNull();
    expect(screen.queryByText("Alpha")).toBeNull();
    change(relay, "missing");
    change(dest, "missing");
    expect(screen.getAllByText("未找到匹配节点")).toHaveLength(2);
    change(relay, "CUSTOM");
    expect(screen.getByText("Custom")).toBeDefined();
    expect(screen.getByText("未找到匹配节点")).toBeDefined();
    fireEvent.click(button("展开 Group B"));
    expect(screen.getAllByPlaceholderText<HTMLInputElement>("搜索中转节点...").map(el => el.value))
      .toEqual(["CUSTOM", ""]);
    expect(screen.getAllByPlaceholderText<HTMLInputElement>("搜索落地节点...").map(el => el.value))
      .toEqual(["missing", ""]);
  });

  it("excludes a disabled group's own targets and disables an empty target search", () => {
    store.dialerProxyGroups = [{ ...b, targetNodes: ["Gamma"], relayNodes: ["Alpha", "Beta"] }];
    const { rerender, onToggle } = mount();
    fireEvent.click(button("展开 Group B"));
    expect(screen.getAllByText("Gamma")).toHaveLength(1);
    expect(button(/Gamma/).getAttribute("aria-pressed")).toBe("true");
    store.dialerProxyGroups = [{ ...b, targetNodes: [], relayNodes: ["Alpha", "Beta", "Gamma"] }];
    rerender(<DialerProxyGroupsSection isExpanded onToggle={onToggle} />);
    expect(screen.getByText("请先选择中转节点")).toBeDefined();
    expect(screen.getByPlaceholderText<HTMLInputElement>("搜索落地节点...").disabled).toBe(true);
  });

  it("adds and removes members with their role and blocks another group's active target", () => {
    const { rerender, onToggle } = mount();
    fireEvent.click(button("展开 Group A"));
    fireEvent.click(screen.getByRole("button", { name: /Alpha/, pressed: true }));
    fireEvent.click(screen.getByRole("button", { name: /DIRECT（直连）/, pressed: false }));
    fireEvent.click(screen.getByRole("button", { name: /Beta/, pressed: true }));
    change(screen.getByPlaceholderText("搜索中转节点..."), "direct");
    fireEvent.click(screen.getByRole("button", { name: /Gamma/, pressed: false }));
    expect(store.removeNodeFromDialerGroup.mock.calls).toEqual([["a", "Alpha", true], ["a", "Beta", false]]);
    expect(store.addNodeToDialerGroup.mock.calls).toEqual([["a", "DIRECT", true], ["a", "Gamma", false]]);
    store.dialerProxyGroups = [a, { ...b, enabled: true, targetNodes: ["Gamma"] }];
    rerender(<DialerProxyGroupsSection isExpanded onToggle={onToggle} />);
    const blocked = button(/Gamma.*已被其他组使用/);
    expect(blocked.hasAttribute("disabled")).toBe(true);
    fireEvent.click(blocked);
    expect(store.addNodeToDialerGroup).toHaveBeenCalledTimes(2);
  });
});

describe("dialer names", () => {
  it("rejects empty and duplicate names, then submits a custom name with Enter and resets the draft", async () => {
    mount();
    const input = await openMenu();
    const add = within(screen.getByRole("menu")).getByRole("button", { name: "" });
    change(input, "   ");
    expect(add.hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(store.addDialerProxyGroup).not.toHaveBeenCalled();
    change(emoji(), "");
    change(input, " Custom ");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(toast).toHaveBeenCalledWith(duplicate);
    change(input, "Group B");
    fireEvent.click(add);
    expect(toast).toHaveBeenCalledTimes(2);
    change(emoji(), "⚡");
    change(input, "Auto Override");
    fireEvent.click(add);
    expect(toast).toHaveBeenCalledTimes(3);
    expect(store.addDialerProxyGroup).not.toHaveBeenCalled();
    expect(proxyGroupAdded).not.toHaveBeenCalled();
    change(emoji(), "🧩");
    change(input, "  New Dialer ");
    fireEvent.keyDown(input, { key: "Enter" });
    expectCreation("🧩 New Dialer");
    expect((await openMenu()).value).toBe("");
    expect(emoji().value).toBe("🔗");
  });

  it("skips malformed names in old snapshots when adding a plain name", async () => {
    store.customProxyGroups = [{ name: 123 }, { name: "" }];
    store.dialerProxyGroups = [{ ...a, name: " " }, { ...b, name: 456 }];
    mount();
    const input = await openMenu();
    change(emoji(), "");
    change(input, "Brand New");
    fireEvent.click(within(screen.getByRole("menu")).getByRole("button", { name: "" }));
    expectCreation("Brand New");
  });

  it("closes the menu on Escape and resets a pending draft after choosing a preset", async () => {
    mount();
    const input = await openMenu();
    change(input, "Draft");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(store.addDialerProxyGroup).not.toHaveBeenCalled();
    expect((await openMenu()).value).toBe("Draft");
    fireEvent.click(screen.getByRole("menuitem", { name: "🇭🇰 香港中转" }));
    expectCreation("🇭🇰 香港中转");
    expect((await openMenu()).value).toBe("");
  });

  it("keeps the panel expanded while editing and handles empty, duplicate and valid renames", () => {
    store.dialerProxyGroups = [a];
    mount();
    fireEvent.click(button("展开 Group A"));
    fireEvent.click(screen.getByTitle("改名"));
    const name = screen.getByPlaceholderText<HTMLInputElement>("中转组名称");
    expect(name.value).toBe("Group A");
    expect(emoji().value).toBe("");
    expect(screen.queryByRole("button", { name: "收起 Group A" })).toBeNull();
    expect(screen.getByPlaceholderText("搜索落地节点...")).toBeDefined();
    change(name, " ");
    fireEvent.keyDown(name, { key: "Enter" });
    expect(toast).not.toHaveBeenCalled();
    change(name, "Custom");
    fireEvent.click(screen.getByTitle("保存"));
    expect(toast).toHaveBeenCalledWith(duplicate);
    expect(store.updateDialerProxyGroup).not.toHaveBeenCalled();
    change(emoji(), "🧩");
    change(name, " Renamed ");
    fireEvent.keyDown(name, { key: "Enter" });
    expect(store.updateDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("a", { name: "🧩 Renamed" });
    expect(screen.queryByPlaceholderText("中转组名称")).toBeNull();
    expect(button("收起 Group A").getAttribute("aria-expanded")).toBe("true");
  });

  it("discards edits on Escape and cancel and allows the group's existing name", () => {
    store.dialerProxyGroups = [{ ...a, name: "🧩 Original" }];
    mount();
    fireEvent.click(screen.getByTitle("改名"));
    const name = screen.getByPlaceholderText("中转组名称");
    change(name, "Changed");
    fireEvent.keyDown(name, { key: "Escape" });
    expect(screen.queryByPlaceholderText("中转组名称")).toBeNull();
    fireEvent.click(screen.getByTitle("改名"));
    expect(screen.getByDisplayValue("Original")).toBeDefined();
    expect(emoji().value).toBe("🧩");
    fireEvent.click(screen.getByTitle("取消"));
    expect(store.updateDialerProxyGroup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle("改名"));
    fireEvent.click(screen.getByTitle("保存"));
    expect(store.updateDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("a", { name: "🧩 Original" });
  });
});

describe("enabling a dialer group", () => {
  it.each([
    {
      scenario: "no conflict", relays: ["DIRECT", "Alpha"], targets: ["Gamma"],
      keptRelays: ["DIRECT", "Alpha"], keptTargets: ["Gamma"], warning: "",
    },
    {
      scenario: "relay only", relays: ["Beta", "DIRECT"], targets: ["Gamma"],
      keptRelays: ["DIRECT"], keptTargets: ["Gamma"], warning: "已移除 1 个冲突中转节点",
    },
    {
      scenario: "target only", relays: ["DIRECT", "Custom"], targets: ["Alpha"],
      keptRelays: ["DIRECT", "Custom"], keptTargets: [], warning: "已移除 1 个冲突落地节点",
    },
    {
      scenario: "one of each", relays: ["DIRECT", "Beta"], targets: ["Alpha"],
      keptRelays: ["DIRECT"], keptTargets: [], warning: "已移除 1 个冲突中转节点；已移除 1 个冲突落地节点",
    },
    {
      scenario: "both target conflicts", relays: ["Beta", "DIRECT"], targets: ["Alpha", "Beta"],
      keptRelays: ["DIRECT"], keptTargets: [], warning: "已移除 1 个冲突中转节点；已移除 2 个冲突落地节点",
    },
    {
      scenario: "stale references", relays: ["stale-target", "Beta"], targets: ["stale-relay", "Gamma"],
      keptRelays: ["stale-target"], keptTargets: ["stale-relay", "Gamma"], warning: "已移除 1 个冲突中转节点",
    },
  ])("$scenario", ({ relays, targets, keptRelays, keptTargets, warning }) => {
    store.dialerProxyGroups = [
      { ...a, relayNodes: ["Alpha", "stale-relay"], targetNodes: ["Beta", "stale-target"] },
      { ...b, relayNodes: relays, targetNodes: targets },
      { ...b, id: "other", name: "Other", targetNodes: ["Gamma"] },
    ];
    mount();
    fireEvent.click(toggle(b.name));
    expect(store.updateDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("b", {
      enabled: true, relayNodes: keptRelays, targetNodes: keptTargets,
    });
    if (warning) {
      expect(toast).toHaveBeenCalledExactlyOnceWith({
        title: "中转组已启用并自动修正冲突", description: warning, variant: "warning",
      });
    } else {
      expect(toast).not.toHaveBeenCalled();
    }
  });
});

describe("dialer settings and deletion", () => {
  it("forwards hidden and URL settings, clears them and applies an explicit load balancing strategy", () => {
    const testUrl = "https://local.subboost.test/check";
    store.dialerProxyGroups = [{ ...a, hidden: true, testUrl }];
    const parentClick = vi.fn();
    render(<DialerProxyGroupsSection isExpanded onToggle={vi.fn()} />);
    document.addEventListener("click", parentClick);
    onTestFinished(() => document.removeEventListener("click", parentClick));
    const settings = button("打开 Group A 高级设置");
    expect(settings.title).toBe("高级设置（类型：手动选择）");
    fireEvent.click(settings);
    expect(parentClick).not.toHaveBeenCalled();
    expect(button("展开 Group A").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button("继续编辑"));
    expect(screen.getByRole("dialog", { name: a.name })).toBeDefined();
    fireEvent.click(button("自动测速"));
    expect(store.updateDialerProxyGroup.mock.lastCall).toStrictEqual([
      "a", { type: "url-test", strategy: undefined, hidden: true, testUrl },
    ]);
    expect(store.setGroupListener).toHaveBeenCalledWith(target, null);
    fireEvent.click(button("取消"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(settings);
    fireEvent.click(button("轮询均摊"));
    expect(store.updateDialerProxyGroup.mock.lastCall).toStrictEqual([
      "a", { type: "load-balance", strategy: "round-robin", hidden: undefined, testUrl: undefined },
    ]);
  });

  it("shows the default load balancing label and uses the global strategy without a stored value", () => {
    mount();
    const settings = button("打开 Group B 高级设置");
    expect(settings.title).toBe("高级设置（类型：负载均衡 / 稳定分配）");
    fireEvent.click(settings);
    fireEvent.click(button("沿用策略"));
    expect(store.updateDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("b", {
      type: "load-balance", strategy: "consistent-hashing", hidden: undefined, testUrl: undefined,
    });
    expect(store.setGroupListener).toHaveBeenCalledExactlyOnceWith({ kind: "dialer", id: "b" }, null);
  });

  it("prefers the group's stored strategy and retains a paused listener", () => {
    store.dialerProxyGroups = [{ ...a, type: "load-balance", strategy: "round-robin" }];
    store.groupListeners = [{ id: "listener", target, port: 9010 }];
    mount();
    fireEvent.click(button("打开 Group A 高级设置"));
    fireEvent.click(button("沿用策略"));
    expect(store.updateDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("a", {
      type: "load-balance", strategy: "round-robin", hidden: undefined, testUrl: undefined,
    });
    expect(store.setGroupListener).toHaveBeenCalledExactlyOnceWith(target, {
      port: 9010, enabled: false, allowLan: true,
    });
  });

  it("deletes immediately if only another group has a listener", () => {
    store.groupListeners = [{ id: "listener", target: { kind: "dialer", id: "b" }, port: 7891 }];
    mount();
    fireEvent.click(button("删除 Group A 中转组"));
    expect(store.removeDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("a");
  });

  it("warns about the bound port and waits for confirmation before removal", async () => {
    store.groupListeners = [{ id: "listener", target, port: 7891 }];
    const confirm = vi.spyOn(confirmation, "confirmDialog");
    mount();
    render(<confirmation.ConfirmDialogHost />);
    const remove = button("删除 Group A 中转组");
    fireEvent.click(remove);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ variant: "warning" }));
    const dialog = await screen.findByRole("dialog", { name: /确认删除「Group A」/ });
    expect(dialog.textContent).toContain("监听端口 7891");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(store.removeDialerProxyGroup).not.toHaveBeenCalled();
    fireEvent.click(remove);
    fireEvent.click(await screen.findByRole("button", { name: "删除" }));
    await waitFor(() => expect(store.removeDialerProxyGroup).toHaveBeenCalledExactlyOnceWith("a"));
  });
});
