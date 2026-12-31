// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withNodeSourceId } from "@subboost/core/subscription/node-source-state";
import type { ProxyGroupAdvancedConfig } from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";
import * as bulk from "./proxy-group-member-bulk";
import { ProxyGroupAdvancedPanel } from "./proxy-group-advanced-panel";

const mocks = vi.hoisted(() => ({
  store: vi.fn(), confirmDialog: vi.fn(), toast: vi.fn(), generate: vi.fn(),
}));
vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: mocks.store }));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: mocks.confirmDialog }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));
vi.mock("@subboost/core/generator/proxy-groups", () => ({
  PROXY_GROUP_MODULES: [{ id: "select", name: "Select" }, { id: "auto", name: "Auto" }],
  generateProxyGroups: mocks.generate,
}));

const direct = { kind: "direct" } as const;
const reject = { kind: "reject" } as const;
const us = { kind: "node", name: "US Source" } as const;
const jp = { kind: "node", name: "Japan Source" } as const;
const extra = { kind: "node", name: "Extra Node" } as const;
const auto = { kind: "module", id: "auto" } as const;
const select = { kind: "module", id: "select" } as const;
const other = { kind: "custom", id: "other" } as const;
const target = { kind: "custom", id: "media", name: "Media" } as const;

function node(name: string): ParsedNode {
  return { name, type: "http", server: "local.subboost.test", port: 443 };
}

function store() {
  return {
    nodes: [withNodeSourceId(node(us.name), "a"), withNodeSourceId(node(jp.name), "b"), node(extra.name)],
    sources: [{ id: "a", tag: " Primary " }, { id: "b", lastParsedTag: " YAML Feed " }],
    enabledProxyGroups: ["select", "auto"],
    customProxyGroups: [{ id: "media", name: "Media" }, { id: "other", name: "Other" }],
    customRuleSets: [], proxyGroupAdvanced: {}, builtinRuleEdits: {}, proxyGroupNameOverrides: {},
  };
}

function preview(proxies: string[], cyclic: string[] = []) {
  mocks.generate.mockReturnValue([
    { name: "Media", proxies },
    ...["Select", "Auto", "Other"].map(name => ({ name, proxies: [cyclic.includes(name) ? "Media" : us.name] })),
  ]);
}

function panel(advanced: ProxyGroupAdvancedConfig = {}, rulesCount = 0) {
  const onChange = vi.fn();
  const element = () => <ProxyGroupAdvancedPanel target={target} advanced={advanced} onChange={onChange}
    rulesCount={rulesCount} rulesContent={rulesCount ? <span>Media rules</span> : null} />;
  const { rerender } = render(element());
  return { onChange, refresh: () => rerender(element()) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.store.mockReturnValue(store());
  preview(["DIRECT", us.name, jp.name]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("uses shared field spacing and emits each filter independently", () => {
  const { onChange } = panel({ sourceIds: ["a"], regions: ["us"], includeRegex: "Source", excludeRegex: "Japan" }, 1);
  const include = screen.getByLabelText("包含正则（可选）");
  const exclude = screen.getByLabelText("排除正则（可选）");
  expect([include, exclude].map(field => field.parentElement?.className)).toEqual(["grid gap-3", "grid gap-3"]);
  expect(screen.getByLabelText<HTMLInputElement>("Primary").checked).toBe(true);
  expect(screen.getByText("Media rules")).toBeTruthy();
  expect(screen.getByText("1 条")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("YAML Feed"));
  fireEvent.click(screen.getByLabelText("Primary"));
  fireEvent.click(screen.getByRole("button", { name: /香港/, pressed: false }));
  fireEvent.click(screen.getByRole("button", { name: /美国/, pressed: true }));
  fireEvent.change(include, { target: { value: "IEPL" } });
  fireEvent.change(exclude, { target: { value: "Test" } });
  expect(onChange.mock.calls).toEqual([
    [{ sourceIds: ["a", "b"] }], [{ sourceIds: [] }], [{ regions: ["us", "hk"] }], [{ regions: [] }],
    [{ includeRegex: "IEPL" }], [{ excludeRegex: "Test" }],
  ]);
});

it("excludes and restores individual policies without duplicating them", () => {
  const { onChange } = panel({ excludedMembers: [reject] });
  fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByTitle("排除"));
  fireEvent.click(screen.getByTitle("REJECT"));
  expect(onChange.mock.calls).toEqual([
    [{ extraMembers: [], excludedMembers: [reject, direct], memberOrder: [] }],
    [{ extraMembers: [reject], excludedMembers: [], memberOrder: [direct, reject, us, jp] }],
  ]);
});

it("moves the dragged row once and clears the drag on drop or cancellation", () => {
  const { onChange, refresh } = panel();
  const [first, second, last] = screen.getAllByRole("listitem");
  fireEvent.drop(first);
  fireEvent.dragStart(first);
  fireEvent.drop(first);
  fireEvent.drop(second);
  fireEvent.dragStart(first);
  fireEvent.dragEnd(first);
  fireEvent.drop(last);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.dragStart(first);
  expect(first.classList.contains("opacity-50")).toBe(true);
  expect(fireEvent.dragOver(last)).toBe(false);
  fireEvent.drop(last);
  expect(first.classList.contains("opacity-50")).toBe(false);
  fireEvent.dragStart(second);
  preview(["DIRECT", jp.name]);
  mocks.store.mockReturnValue(store());
  refresh();
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  fireEvent.drop(first);
  expect(onChange.mock.calls).toEqual([[{ memberOrder: [us, jp, direct] }]]);
});

it("deduplicates policies and groups, skips malformed candidates and omits self from additions", () => {
  mocks.store.mockReturnValue({
    ...store(), nodes: [node("DIRECT"), node(us.name)], sources: [],
    customProxyGroups: [target, { id: "other", name: "Auto" }, { id: "blank", name: "" }, { id: "bad", name: null }],
  });
  preview(["DIRECT", "DIRECT", "Missing", "Media"]);
  panel();
  expect(screen.getAllByRole("listitem").map(row => row.textContent)).toEqual(["DIRECT直连", "Media自定义组"]);
  expect(screen.queryByText("Missing")).toBeNull();
  expect(screen.queryByRole("button", { name: "Media" })).toBeNull();
  expect(screen.getByTitle("Auto").textContent).toBe("Auto");
  expect(screen.getByTitle("未启用代理组：2 个，不含 DIRECT 和 REJECT")).toBeTruthy();
  expect(screen.getByText("暂无可匹配的导入源")).toBeTruthy();
  expect(screen.getByText("还没有分流规则")).toBeTruthy();
  expect(screen.getByTitle<HTMLButtonElement>("恢复默认成员").disabled).toBe(true);
});

it("adds or removes all nodes while keeping policies", () => {
  const { onChange } = panel({ excludedMembers: [reject] });
  fireEvent.click(screen.getByTitle("添加全部节点"));
  fireEvent.click(screen.getByTitle("移除全部节点"));
  expect(onChange.mock.calls).toEqual([
    [{ extraMembers: [extra], excludedMembers: [reject], memberOrder: [direct, extra, us, jp] }],
    [{ extraMembers: [], excludedMembers: [reject, us, jp, extra], memberOrder: [] }],
  ]);
});

it.each([
  { cyclic: [], safe: [select, auto, other] },
  { cyclic: ["Other"], safe: [select, auto] },
  { cyclic: ["Other", "Select", "Auto"], safe: [] },
])("adds only safe groups and reports cycles for $cyclic", ({ cyclic, safe }) => {
  preview(["DIRECT", us.name], cyclic);
  const { onChange } = panel();
  fireEvent.click(screen.getByTitle("添加全部代理组"));
  expect(onChange.mock.calls).toEqual(safe.length
    ? [[{ extraMembers: safe, excludedMembers: [], memberOrder: [direct, ...safe, us] }]] : []);
  expect(mocks.toast.mock.calls).toEqual(cyclic.length
    ? [[{ title: `已跳过 ${cyclic.length} 个会形成循环的代理组`, variant: "warning" }]] : []);
});

it.each(["添加全部节点", "添加全部代理组"])("normalizes absent order for %s", title => {
  vi.spyOn(bulk, "buildAddAllMembersPatch").mockReturnValueOnce({});
  const { onChange } = panel();
  fireEvent.click(screen.getByTitle(title));
  expect(onChange.mock.calls).toEqual([[{ memberOrder: [] }]]);
});

it("removes groups without losing fixed policies or node order", () => {
  preview(["DIRECT", "Auto", "Other", us.name]);
  const { onChange } = panel({ extraMembers: [other, us], memberOrder: [direct, auto, other, us] });
  fireEvent.click(screen.getByTitle("移除全部代理组"));
  expect(onChange).toHaveBeenCalledWith({
    extraMembers: [us], excludedMembers: [select, auto, other], memberOrder: [direct, us],
  });
});

it("resets only member overrides after confirmation", async () => {
  const { onChange } = panel({
    sourceIds: ["a"], includeRegex: "Source", extraMembers: [extra],
    excludedMembers: [reject], memberOrder: [direct, extra],
  });
  const reset = screen.getByTitle("恢复默认成员");
  mocks.confirmDialog.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => { fireEvent.click(reset); });
  expect(onChange).not.toHaveBeenCalled();
  expect(mocks.confirmDialog).toHaveBeenCalledWith({
    title: "恢复默认成员？", confirmText: "恢复", variant: "warning",
    description: "将清除当前代理组的手动添加、排除和排序。导入源、地区、正则筛选及分流规则不会改变。",
  });
  await act(async () => { fireEvent.click(reset); });
  expect(onChange.mock.calls).toEqual([[{ extraMembers: [], excludedMembers: [], memberOrder: [] }]]);
});
