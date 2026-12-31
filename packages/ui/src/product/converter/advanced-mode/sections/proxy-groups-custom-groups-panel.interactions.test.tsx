// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomProxyGroup, GroupListenerBinding } from "@subboost/core/types/config";
import type { GroupAdvancedSettingsDialog } from "@subboost/ui/product/converter/advanced-mode/sections/group-advanced-settings-dialog";
import { ProxyGroupsCustomGroupsPanel } from "@subboost/ui/product/converter/advanced-mode/sections/proxy-groups-custom-groups-panel";

type DialogProps = ComponentProps<typeof GroupAdvancedSettingsDialog>;
const group: CustomProxyGroup = { id: "source", name: "Source", emoji: "", groupType: "select" };
const target = { kind: "custom", id: group.id } as const;
const listener = { port: 9020, enabled: true, allowLan: true };
function makeStore() {
  return {
    enabledProxyGroups: ["ad"],
    hiddenProxyGroups: [],
    customProxyGroups: [group],
    customRuleSets: [{ id: "rule", name: "Rule", behavior: "domain", path: "geosite/custom.mrs", target }],
    builtinRuleEdits: { "module:ad:category-ads-all": { target } },
    groupListeners: [] as GroupListenerBinding[],
    updateCustomProxyGroup: vi.fn(),
    setGroupListener: vi.fn(),
    moveModuleRule: vi.fn(),
  };
}
let store: ReturnType<typeof makeStore>;
vi.mock("@subboost/ui/store/config-store", () => {
  const getState = () => store;
  return { useConfigStore: Object.assign(getState, { getState }) };
});
vi.mock("@subboost/ui/product/interactions", () => ({ useProductInteractionAdapter: () => ({}) }));

vi.mock("@subboost/ui/product/converter/advanced-mode/sections/proxy-group-rule-row", async (original) => ({
  ...await original<typeof import("@subboost/ui/product/converter/advanced-mode/sections/proxy-group-rule-row")>(),
  // Exercise bad adapter input that the real menu cannot emit.
  ProxyGroupRuleMoveMenu: ({ ariaLabel, currentTarget, onMove }: {
    ariaLabel: string;
    currentTarget: { id: string; name: string; kind: "custom" };
    onMove: (option: unknown) => void;
  }) => (
    <div role="group" aria-label={ariaLabel}>
      <button onClick={() => onMove({ kind: "listener", id: "invalid" })}>Invalid</button>
      <button onClick={() => onMove(currentTarget)}>Same group</button>
      <button onClick={() => onMove({ kind: "module", id: "ad", name: "🛑 广告拦截" })}>Ads</button>
    </div>
  ),
}));
vi.mock("@subboost/ui/product/converter/advanced-mode/sections/group-advanced-settings-dialog", () => ({
  GroupAdvancedSettingsDialog: ({ open, groupName, onOpenChange, onSave, hidden, listenerBinding }: DialogProps) =>
    open ? (
      <div role="dialog" aria-label={groupName}>
        <span>{hidden ? "Hidden" : "Visible"}</span>
        <span>{listenerBinding?.port}</span>
        <button onClick={() => onOpenChange(true)}>Keep open</button>
        <button onClick={() => onOpenChange(false)}>Close</button>
        <button onClick={() => onSave({ groupType: "load-balance", hidden: false, listener: null })}>
          Default strategy
        </button>
        <button onClick={() => onSave({
          groupType: "load-balance", strategy: "round-robin", hidden: false, listener,
        })}>Round robin</button>
        <button onClick={() => onSave({
          groupType: "select", strategy: "round-robin", hidden: false, listener: { ...listener, enabled: false },
        })}>Pause</button>
        <button onClick={() => onSave({
          groupType: "url-test", hidden: true, testUrl: "https://local.subboost.test/ping", listener: null,
        })}>Test URL</button>
      </div>
    ) : null,
}));

beforeEach(() => { store = makeStore(); });
afterEach(cleanup);

function settings() {
  fireEvent.click(screen.getByLabelText("打开 Source 高级设置"));
  return within(screen.getByRole("dialog", { name: group.name }));
}

describe("custom group child callbacks", () => {
  it("ignores invalid kinds for both rule sources and self moves for custom rules", () => {
    render(<ProxyGroupsCustomGroupsPanel />);
    fireEvent.click(screen.getByLabelText("展开 Source"));
    const custom = within(screen.getByRole("group", { name: "移动 Rule 规则集" }));
    const preset = within(screen.getByRole("group", { name: "移动 广告域名 规则集" }));
    fireEvent.click(custom.getByText("Invalid"));
    fireEvent.click(preset.getByText("Invalid"));
    fireEvent.click(custom.getByText("Same group"));
    expect(store.moveModuleRule).not.toHaveBeenCalled();
    fireEvent.click(custom.getByText("Ads"));
    fireEvent.click(preset.getByText("Ads"));
    const ads = { kind: "module", id: "ad", name: "🛑 广告拦截" };
    expect(store.moveModuleRule.mock.calls).toEqual([[target, "rule", ads], [target, "category-ads-all", ads]]);
  });

  it("keeps an open dialog on a repeated open notification and discards it on close", () => {
    render(<ProxyGroupsCustomGroupsPanel />);
    const dialog = settings();
    fireEvent.click(dialog.getByText("Keep open"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(dialog.getByText("Close"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("展开 Source")).toBeTruthy();
    expect(store.updateCustomProxyGroup).not.toHaveBeenCalled();
    expect(store.setGroupListener).not.toHaveBeenCalled();
  });

  it.each([undefined, "sticky-sessions"] as const)("falls back to saved strategy %s or the default", strategy => {
    store.customProxyGroups = [{ ...group, strategy }];
    store.groupListeners = [{ id: "port", target, ...listener }];
    render(<ProxyGroupsCustomGroupsPanel />);
    const dialog = settings();
    expect(dialog.getByText("9020")).toBeTruthy();
    fireEvent.click(dialog.getByText("Default strategy"));
    expect(store.updateCustomProxyGroup).toHaveBeenCalledWith(group.id, {
      groupType: "load-balance", strategy: strategy ?? "consistent-hashing",
    });
    expect(store.setGroupListener).toHaveBeenCalledWith(target, null);
  });

  it("preserves filters while changing visibility, strategy and listener", () => {
    store.customProxyGroups = [{
      ...group, strategy: "sticky-sessions", advanced: { hidden: true, includeRegex: "Fast" },
    }];
    render(<ProxyGroupsCustomGroupsPanel />);
    const dialog = settings();
    expect(dialog.getByText("Hidden")).toBeTruthy();
    fireEvent.click(dialog.getByText("Round robin"));
    expect(store.updateCustomProxyGroup).toHaveBeenCalledWith(group.id, {
      groupType: "load-balance", strategy: "round-robin", advanced: { hidden: false, includeRegex: "Fast" },
    });
    expect(store.setGroupListener).toHaveBeenCalledWith(target, listener);
  });

  it("removes a stale strategy and retains a paused listener", () => {
    store.customProxyGroups = [{ ...group, groupType: "load-balance", strategy: "round-robin" }];
    render(<ProxyGroupsCustomGroupsPanel />);
    fireEvent.click(settings().getByText("Pause"));
    expect(store.updateCustomProxyGroup.mock.calls).toStrictEqual([[group.id, {
      groupType: "select", strategy: undefined,
    }]]);
    expect(store.setGroupListener).toHaveBeenCalledWith(target, { ...listener, enabled: false });
  });

  it("updates a changed health check URL without discarding existing filters", () => {
    store.customProxyGroups = [{ ...group, advanced: { hidden: true, excludeRegex: "Slow" } }];
    render(<ProxyGroupsCustomGroupsPanel />);
    fireEvent.click(settings().getByText("Test URL"));
    expect(store.updateCustomProxyGroup).toHaveBeenCalledWith(group.id, {
      groupType: "url-test", strategy: undefined,
      advanced: { hidden: true, excludeRegex: "Slow", testUrl: "https://local.subboost.test/ping" },
    });
    expect(store.setGroupListener).toHaveBeenCalledWith(target, null);
  });
});
