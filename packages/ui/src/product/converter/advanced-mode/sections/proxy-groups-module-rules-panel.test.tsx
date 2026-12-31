// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CnCandidateRulesRequest } from "@subboost/ui/product/api-adapter";
import { PROXY_GROUP_MODULES } from "@subboost/core/generator/proxy-groups";
import { EXPERIMENTAL_CN_RULE } from "@subboost/core/generator/rules";
import { ProxyGroupsModuleRulesPanel } from "./proxy-groups-module-rules-panel";

const mocks = vi.hoisted(() => ({
  confirmDialog: vi.fn(),
  api: {} as { rules?: { loadCnCandidateRules: (request: CnCandidateRulesRequest) => Promise<unknown> } },
}));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: mocks.confirmDialog }));
vi.mock("@subboost/ui/product/api-adapter", () => ({ useProductApiAdapter: () => mocks.api }));

type Props = ComponentProps<typeof ProxyGroupsModuleRulesPanel>;
const cn = PROXY_GROUP_MODULES.find(item => item.id === "cn")!;
const auto = PROXY_GROUP_MODULES.find(item => item.id === "auto")!;
const moved = cn.rules.find(item => item.id === "geolocation-cn")!;
const active = { id: "extra", name: "Extra", path: "geosite/extra.mrs", behavior: "domain" } as const;
const candidate = { id: "candidate", name: " Candidate ", behavior: "domain", path: "geosite/item.mrs", parentRuleId: "parent" };
const local = "local.subboost.test";
const autoTarget = { kind: "module", id: "auto", name: "⚡ Auto" } as const;
const custom = { kind: "custom", id: "custom-1", name: "Custom" } as const;
const load = vi.fn<(request: CnCandidateRulesRequest) => Promise<unknown>>();
const label = (name: string) => screen.getByLabelText(name);
function row(name: string) {
  const element = screen.getByTitle(name).closest<HTMLElement>(".proxy-group-rule-row");
  if (!element) throw new Error("Missing row " + name);
  return within(element);
}
function move(name: string, destination: string, suffix = "规则集") {
  fireEvent.keyDown(label("移动 " + name + " " + suffix), { key: "Enter" });
  const menu = within(screen.getByRole("menu"));
  expect(menu.getByText("🔒 CN").getAttribute("aria-disabled")).toBe("true");
  expect(menu.queryByText("🚀 节点选择")).toBeNull();
  expect(menu.queryByText("Disabled")).toBeNull();
  fireEvent.click(menu.getByText(destination));
}

function panel(extra: Partial<Props> = {}) {
  const props: Props = {
    module: cn,
    enabledProxyGroups: ["cn", "auto"], hiddenProxyGroups: ["select"],
    ruleSetsByTarget: { cn: [active], auto: [moved] },
    hiddenPresetRuleIds: { cn: [moved.id] },
    customProxyGroups: [
      { id: custom.id, name: custom.name, emoji: "", groupType: "select" },
      { id: "disabled", name: "Disabled", emoji: "", groupType: "select", enabled: false },
    ],
    manualRules: [],
    manualRuleTargets: [autoTarget, { kind: "module", id: "cn", name: "🔒 CN" }],
    proxyGroupNameOverrides: { cn: "🔒 CN", auto: autoTarget.name },
    moduleRuleEditWarningAccepted: false, acceptModuleRuleEditWarning: vi.fn(),
    onAddRules: vi.fn(), onAddRulesToModule: vi.fn(), onAddRuleToCustomGroup: vi.fn(),
    onRemoveRule: vi.fn(), onMoveRule: vi.fn(), onMoveManualRule: vi.fn(),
    onRemoveManualRule: vi.fn(), onRestoreRule: vi.fn(), onResetRuleTarget: vi.fn(),
    cnIpNoResolve: true, onChangeCnIpNoResolve: vi.fn(),
    experimentalCnUseCnRuleSet: true, onChangeExperimentalCnUseCnRuleSet: vi.fn(),
    ...extra,
  };
  const view = render(<ProxyGroupsModuleRulesPanel {...props} />);
  const update = (changes: Partial<Props>) => view.rerender(<ProxyGroupsModuleRulesPanel {...props} {...changes} />);
  return { props, update, unmount: view.unmount };
}

beforeEach(() => {
  mocks.confirmDialog.mockReset().mockResolvedValue(true);
  load.mockReset().mockResolvedValue([candidate]);
  mocks.api = {};
});
afterEach(cleanup);

describe("ProxyGroupsModuleRulesPanel", () => {
  it("renders effective and moved rules, toggles CN IP and routes manual actions by ID and index", () => {
    const { props } = panel({
      manualRules: [{ index: 4, rule: { id: "manual", value: local, type: "DOMAIN", target: "🔒 CN" } }],
    });
    expect(row("国内IP").getByText("预设")).toBeTruthy();
    expect(row("国内IP").getAllByText("no-resolve")).toHaveLength(2);
    expect(row(active.name).getByText("自定义")).toBeTruthy();
    expect(row(moved.name).getByText("已移动")).toBeTruthy();
    fireEvent.click(label("国内 IP 规则不解析域名"));
    expect(props.onChangeCnIpNoResolve).toHaveBeenCalledWith(false);
    fireEvent.click(label("恢复默认目标 " + moved.name + " 规则集"));
    expect(props.onResetRuleTarget).toHaveBeenCalledWith(moved.id);
    expect(props.onRestoreRule).not.toHaveBeenCalled();
    move(local, autoTarget.name, "规则");
    expect(props.onMoveManualRule).toHaveBeenCalledWith("manual", autoTarget);
    fireEvent.click(label("删除 " + local + " 规则"));
    expect(props.onRemoveManualRule).toHaveBeenCalledWith(4);
  });

  it.each([true, false])("respects confirmation for preset deletion and moves (accept=%s)", async accepted => {
    mocks.confirmDialog.mockResolvedValue(accepted);
    const { props } = panel();
    await act(async () => { fireEvent.click(row("国内IP").getByTitle("删除规则集")); });
    const confirmation = Promise.withResolvers<boolean>();
    mocks.confirmDialog.mockReturnValueOnce(confirmation.promise);
    move("国内IP", custom.name);
    expect(props.onMoveRule).not.toHaveBeenCalled();
    await act(async () => { confirmation.resolve(accepted); });
    expect(mocks.confirmDialog).toHaveBeenCalledTimes(2);
    expect(mocks.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: "确认修改预设规则集？" }));
    if (accepted) {
      expect(props.acceptModuleRuleEditWarning).toHaveBeenCalledTimes(2);
      expect(props.onRemoveRule).toHaveBeenCalledWith("cn-ip");
      expect(props.onMoveRule).toHaveBeenCalledWith("cn-ip", custom);
    } else {
      expect(props.acceptModuleRuleEditWarning).not.toHaveBeenCalled();
      expect(props.onRemoveRule).not.toHaveBeenCalled();
      expect(props.onMoveRule).not.toHaveBeenCalled();
    }
  });

  it("moves and removes custom rules directly", () => {
    const { props } = panel();
    move(active.name, custom.name);
    expect(props.onMoveRule).toHaveBeenCalledWith(active.id, custom);
    fireEvent.click(row(active.name).getByTitle("删除规则集"));
    expect(props.onRemoveRule).toHaveBeenCalledWith(active.id);
    expect(mocks.confirmDialog).not.toHaveBeenCalled();
  });

  it("restores removed CN IP without the active no-resolve controls", () => {
    const { props } = panel({ hiddenPresetRuleIds: { cn: ["cn-ip"] }, cnIpNoResolve: false });
    expect(row("国内IP").getByText("已移除")).toBeTruthy();
    expect(row("国内IP").queryByText("no-resolve")).toBeNull();
    expect(screen.queryByLabelText("国内 IP 规则不解析域名")).toBeNull();
    fireEvent.click(label("恢复 国内IP 规则集"));
    expect(props.onRestoreRule).toHaveBeenCalledWith("cn-ip");
    expect(props.onResetRuleTarget).not.toHaveBeenCalled();
  });

  it("moves the experimental provider to modules or custom groups and supports removal and restore", () => {
    const { props, update } = panel();
    const rule = EXPERIMENTAL_CN_RULE;
    move(rule.name, autoTarget.name);
    expect(props.onAddRulesToModule).toHaveBeenCalledWith("auto", [rule]);
    move(rule.name, custom.name);
    expect(props.onAddRuleToCustomGroup).toHaveBeenCalledWith(custom.id, rule);
    fireEvent.click(label("删除 " + rule.name + " 规则集"));
    expect(props.onChangeExperimentalCnUseCnRuleSet).toHaveBeenCalledTimes(3);
    expect(props.onChangeExperimentalCnUseCnRuleSet).toHaveBeenLastCalledWith(false);
    update({ experimentalCnUseCnRuleSet: false });
    expect(row(rule.name).getByText("已移除")).toBeTruthy();
    fireEvent.click(label("恢复 " + rule.name + " 规则集"));
    expect(props.onChangeExperimentalCnUseCnRuleSet).toHaveBeenLastCalledWith(true);
  });

  it("skips candidate loading outside CN and honors an accepted warning", async () => {
    mocks.api = { rules: { loadCnCandidateRules: load } };
    const { props, update } = panel({ module: auto, ruleSetsByTarget: {}, moduleRuleEditWarningAccepted: true });
    expect(screen.getByText("当前没有生效的规则集。")).toBeTruthy();
    expect(screen.queryByText(EXPERIMENTAL_CN_RULE.name)).toBeNull();
    update({ module: { ...auto, rules: [active] } });
    await act(async () => { fireEvent.click(screen.getByTitle("删除规则集")); });
    expect(mocks.confirmDialog).not.toHaveBeenCalled();
    expect(props.onRemoveRule).toHaveBeenCalledWith(active.id);
    expect(load).not.toHaveBeenCalled();
  });

  it("normalizes candidate requests, suppresses active IDs and invalid items and enables a clean rule", async () => {
    mocks.api = { rules: { loadCnCandidateRules: load } };
    load.mockResolvedValueOnce([
      null, "bad", { id: "missing", behavior: "domain" }, { id: "other", behavior: "ipcidr", path: "bad.mrs" },
      { ...candidate, id: active.id, name: "Duplicate" },
      { ...candidate, id: "fallback", name: " ", parentRuleId: 123, parentModuleId: "cn" }, candidate,
    ]);
    const { props, unmount } = panel({
      enabledProxyGroups: [" cn ", "", " auto "], hiddenPresetRuleIds: { cn: [" removed ", " "], auto: ["item"] },
    });
    expect(await screen.findByText("Candidate")).toBeTruthy();
    expect(load).toHaveBeenCalledWith(expect.objectContaining({
      moduleIds: ["cn", "auto"], excludedRuleKeys: ["auto:item", "cn:removed"],
    }));
    expect(screen.getAllByTitle("启用规则集")).toHaveLength(2);
    expect(row("fallback").queryByText("123")).toBeNull();
    expect(row("Candidate").getByText("parent")).toBeTruthy();
    fireEvent.click(label("启用 Candidate 规则集"));
    expect(props.onAddRules).toHaveBeenCalledWith([
      { id: "candidate", name: "Candidate", behavior: "domain", path: candidate.path },
    ]);
    unmount();
    expect(load.mock.calls[0][0].signal?.aborted).toBe(true);
  });

  it.each(["unavailable", "invalid", "offline"])("clears previous results when the API is %s", async mode => {
    mocks.api = { rules: { loadCnCandidateRules: load } };
    const { update } = panel({ enabledProxyGroups: [" ", ""], hiddenPresetRuleIds: {} });
    expect(await screen.findByText("Candidate")).toBeTruthy();
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ moduleIds: [], excludedRuleKeys: [] }));
    if (mode === "unavailable") mocks.api = {};
    if (mode === "invalid") load.mockResolvedValueOnce(undefined);
    if (mode === "offline") load.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { update({ enabledProxyGroups: ["cn"] }); });
    expect(screen.queryByText("中国相关子规则集")).toBeNull();
    expect(load).toHaveBeenCalledTimes(mode === "unavailable" ? 1 : 2);
  });

  it.each(["resolve", "reject"])("ignores stale candidate requests after a newer result (%s)", async outcome => {
    mocks.api = { rules: { loadCnCandidateRules: load } };
    const pending = Promise.withResolvers<unknown>();
    load.mockReturnValueOnce(pending.promise);
    const { update } = panel();
    update({ enabledProxyGroups: ["cn"] });
    expect(await screen.findByText("Candidate")).toBeTruthy();
    expect(load.mock.calls[0][0].signal?.aborted).toBe(true);
    expect(load.mock.calls[1][0].signal?.aborted).toBe(false);
    await act(async () => {
      if (outcome === "resolve") pending.resolve([{ ...candidate, id: "late", name: "Late" }]);
      else pending.reject(new Error("late failure"));
    });
    expect(screen.queryByText("Late")).toBeNull();
    expect(screen.getByText("Candidate")).toBeTruthy();
  });
});
