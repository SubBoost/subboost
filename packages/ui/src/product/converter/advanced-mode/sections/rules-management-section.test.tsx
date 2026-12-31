// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GeneratedRuleEntry, RulesGenerateOptions } from "@subboost/core/generator/rules";
import { RulesManagementSection } from "./rules-management-section";

const mocks = vi.hoisted(() => ({
  store: vi.fn(), setRuleOrder: vi.fn(), confirmDialog: vi.fn(),
  build: vi.fn<(options: RulesGenerateOptions) => GeneratedRuleEntry[]>(),
}));
vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: mocks.store }));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: mocks.confirmDialog }));
vi.mock("@subboost/core/generator/rules", async importOriginal => ({
  ...await importOriginal<typeof import("@subboost/core/generator/rules")>(),
  buildGeneratedRuleEntries: mocks.build,
}));

const geo: GeneratedRuleEntry = {
  key: "module:geo", kind: "module", summary: "系统 GEO", sourceLabel: "系统规则", target: "DIRECT",
  text: "GEOIP,CN,DIRECT,no-resolve", noResolve: true, enabled: true, editable: false,
};
const ip: GeneratedRuleEntry = {
  key: "custom-rule:ip", kind: "custom-rule", summary: "203.0.113.0/24", sourceLabel: "自定义规则",
  target: "🚀 节点选择", text: "IP-CIDR,203.0.113.0/24,🚀 节点选择", noResolve: false, enabled: true, editable: true,
};
const match: GeneratedRuleEntry = {
  ...geo, key: "special:match", kind: "special", summary: "兜底规则", text: "MATCH,DIRECT", noResolve: false,
};
const full = [geo.key, ip.key];
const inputs = () => screen.getAllByTitle<HTMLInputElement>("最终规则行号（1=最前）");
const buttons = (direction: "上" | "下") => screen.getAllByTitle<HTMLButtonElement>(direction + "移规则");
const toggle = () => screen.getByRole<HTMLButtonElement>("switch", { name: "调整所有规则顺序" });
const edit = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });

function section(ruleOrder = [ip.key], expanded = true) {
  const onToggle = vi.fn();
  mocks.store.mockReturnValue({
    enabledProxyGroups: ["core"], customRules: [], customRuleSets: [], builtinRuleEdits: {},
    customProxyGroups: [{ id: "media", name: "🎬 影音分流", groupType: "select" }],
    proxyGroupNameOverrides: {}, cnIpNoResolve: true, experimentalCnUseCnRuleSet: true,
    ruleOrder, setRuleOrder: mocks.setRuleOrder,
  });
  render(<RulesManagementSection isExpanded={expanded} onToggle={onToggle} />);
  return onToggle;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.build.mockReturnValue([geo, ip, match]);
});
afterEach(cleanup);

it("keeps the count and toggle accessible while collapsed", () => {
  const onToggle = section([ip.key], false);
  expect(screen.getByText("可调 1 / 全部 3")).toBeTruthy();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByText(geo.summary)).toBeNull();
  fireEvent.click(screen.getByText("规则管理"));
  expect(onToggle).toHaveBeenCalledOnce();
});

it("preserves row layout and shows source, target and no-resolve separately from details", () => {
  section();
  expect(mocks.build).toHaveBeenCalledWith(expect.objectContaining({
    enabledModules: ["core"], cnIpNoResolve: true, ruleOrder: [ip.key],
  }));
  expect(screen.getByText("可调 1 / 全部 3")).toBeTruthy();
  expect(screen.getByText("默认只能调整自定义规则顺序。").parentElement?.className).not.toContain("sm:flex-row");
  expect(screen.getByText(geo.summary).parentElement?.textContent).toContain("no-resolve");
  expect(screen.queryByText("系统规则")).toBeNull();
  expect(screen.getByTitle(geo.text).textContent).toBe("GEOIP,CN");
  expect(screen.getByText(ip.summary).parentElement?.textContent).toBe("203.0.113.0/24自定义规则🚀 节点选择");
  expect(screen.getByTitle(ip.text).textContent).toBe("IP-CIDR,203.0.113.0/24");
  const controls = inputs()[1].parentElement;
  expect(controls?.className).toContain("shrink-0");
  expect(controls?.className).toContain("min-w-[8.75rem]");
  expect(controls?.parentElement?.className).toContain("grid-cols-[minmax(0,1fr)_auto]");
  expect(controls?.parentElement?.className).not.toContain("sm:grid");
  expect(controls?.parentElement?.parentElement?.className).toContain("border-ink/10 bg-ink/5");
  expect(toggle().disabled).toBe(false);
});

it("retains full custom group names and source tags with a readable empty target", () => {
  mocks.build.mockImplementation(({ customProxyGroups }) => [
    ip,
    { ...ip, key: "custom-rule-set:media", kind: "custom-rule-set", summary: "Media", sourceLabel: "自定义规则集",
      target: customProxyGroups?.[0]?.name ?? "", text: "RULE-SET,media,🎬 影音分流" },
    { ...geo, key: "module:education", summary: "Scholar", sourceLabel: "📚 教育学术", target: "💬 自定义1",
      noResolve: false, text: "RULE-SET,scholar,💬 自定义1" },
    { ...ip, key: "custom-rule-set:legacy", kind: "custom-rule-set", summary: "Legacy",
      sourceLabel: "   ", target: "   ", text: "RULE-SET,legacy," },
    match,
  ]);
  section();
  expect(screen.getByText("🎬 影音分流").className).toContain("whitespace-nowrap");
  expect(screen.getByText("Media").parentElement?.textContent).toBe("Media自定义规则集🎬 影音分流");
  expect(screen.getByText("Scholar").parentElement?.textContent).toBe("Scholar📚 教育学术💬 自定义1");
  expect(screen.getByText("Legacy").parentElement?.textContent).toBe("Legacy目标分流组不可用");
  expect(screen.queryByText(/自定义分组 ·/)).toBeNull();
});

it("confirms before enabling full order and excludes MATCH", async () => {
  section();
  mocks.confirmDialog.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => { fireEvent.click(toggle()); });
  expect(mocks.setRuleOrder).not.toHaveBeenCalled();
  expect(mocks.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
    title: "开启“调整所有规则顺序”？", cancelText: "保持默认", confirmText: "继续开启", variant: "warning",
  }));
  await act(async () => { fireEvent.click(toggle()); });
  expect(mocks.setRuleOrder.mock.calls).toEqual([[full]]);
});

it("defaults to full order and drops builtin drafts when disabling it without a prompt", () => {
  section([]);
  expect(screen.getByText(/已开启全规则排序/).parentElement?.className).not.toContain("sm:flex-row");
  expect(screen.getByText("可调 2 / 全部 3")).toBeTruthy();
  expect(inputs().map(input => input.disabled)).toEqual([false, false, true]);
  edit(inputs()[0], "2");
  expect(inputs()[0].value).toBe("2");
  fireEvent.click(toggle());
  expect(mocks.confirmDialog).not.toHaveBeenCalled();
  expect(mocks.setRuleOrder.mock.calls).toEqual([[[ip.key], false]]);
  expect(inputs()[0].value).toBe("1");
});

it("keeps locked rows and a single custom entry immovable in legacy mode", () => {
  section();
  expect(inputs().map(input => input.disabled)).toEqual([true, false, true]);
  for (const button of [...buttons("上"), ...buttons("下")]) {
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }
  for (const input of inputs()) {
    edit(input, "2");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);
  }
  expect(mocks.setRuleOrder).not.toHaveBeenCalled();
});

it("reorders only custom entries when legacy ordering has multiple movable rules", () => {
  const second = { ...ip, key: "custom-rule:two", summary: "local.subboost.test", text: "DOMAIN,local.subboost.test,🚀 节点选择" };
  mocks.build.mockReturnValue([geo, ip, second, match]);
  section([ip.key, second.key]);
  fireEvent.click(buttons("下")[1]);
  expect(mocks.setRuleOrder.mock.calls).toEqual([[[second.key, ip.key]]]);
});

it("moves in either direction and commits or discards absolute positions", () => {
  section(full);
  const [first, second] = inputs();
  edit(second, "1");
  fireEvent.keyDown(second, { key: "Escape" });
  expect(second.value).toBe("2");
  edit(second, "bad");
  fireEvent.keyDown(second, { key: "Enter" });
  expect(second.value).toBe("2");
  edit(second, "bad");
  fireEvent.blur(second);
  expect(second.value).toBe("2");
  expect(mocks.setRuleOrder).not.toHaveBeenCalled();
  edit(second, "1");
  fireEvent.keyDown(second, { key: "Enter" });
  expect(second.value).toBe("2");
  edit(first, "2");
  fireEvent.blur(first);
  expect(first.value).toBe("1");
  fireEvent.click(buttons("上")[1]);
  fireEvent.click(buttons("下")[0]);
  expect(mocks.setRuleOrder.mock.calls).toEqual(Array(4).fill([[ip.key, geo.key]]));
});

it("disables the mode switch without multiple pre-MATCH entries", () => {
  mocks.build.mockReturnValue([ip, match]);
  section();
  expect(toggle().disabled).toBe(true);
  fireEvent.click(toggle());
  expect(mocks.confirmDialog).not.toHaveBeenCalled();
});
