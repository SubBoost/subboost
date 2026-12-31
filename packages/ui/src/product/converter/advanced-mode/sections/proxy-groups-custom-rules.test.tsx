// @vitest-environment happy-dom
import type { ComponentProps, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomProxyGroup, CustomRule, CustomRuleSet, RuleSetMetadata } from "@subboost/core/types/config";
import { CUSTOM_RULE_TYPES, getCustomRuleDefinition, supportsNoResolve } from "@subboost/core/rules/custom-rule-types";
import { ProxyGroupsCustomRules } from "./proxy-groups-custom-rules";
import { ProxyGroupsCustomRulesBatchDialog } from "./proxy-groups-custom-rules-batch-dialog";
import {
  RULE_ADD_ROW_FRAME_CLASS, RULE_EDIT_ACTIONS_CLASS, RULE_EDIT_PRIMARY_GROUP_CLASS,
  RULE_EDIT_ROW_CLASS, RULE_EDIT_TARGET_SELECT_TRIGGER_CLASS, RULE_EDIT_TRAILING_CONTROLS_CLASS,
  RULE_HEADER_ACTION_BUTTON_CLASS, RULE_HEADER_ROW_CLASS, RULE_TEXT_ACTION_BUTTON_CLASS, RULE_TYPE_BADGE_CLASS,
} from "./proxy-groups-rule-editor-layout";

const mocks = vi.hoisted(() => ({
  rules: {} as { detectRuleSet?: (request: { url: string; signal?: AbortSignal }) => Promise<unknown> },
  ruleAdded: vi.fn(), customRuleBatchImported: vi.fn(), toast: vi.fn(),
  store: {
    customRules: [] as CustomRule[], customRuleSets: [] as CustomRuleSet[],
    enabledProxyGroups: ["select"], customProxyGroups: [] as CustomProxyGroup[],
    proxyGroupNameOverrides: {} as Record<string, string>,
    addCustomRule: vi.fn(), addCustomRules: vi.fn(), addModuleRules: vi.fn(),
    removeCustomRule: vi.fn(), updateCustomRule: vi.fn(),
  },
}));
vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: () => mocks.store }));
vi.mock("@subboost/ui/product/api-adapter", () => ({ useProductApiAdapter: () => ({ rules: mocks.rules }) }));
vi.mock("@subboost/ui/product/interactions", () => ({ useProductInteractionAdapter: () => mocks }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));
vi.mock("@subboost/ui/components/ui/dialog", () => ({
  Dialog: ({ children, open, onOpenChange }: {
    children: ReactNode; open: boolean; onOpenChange: (value: boolean) => void;
  }) => open ? (
    <section role="dialog">
      {children}
      <button onClick={() => onOpenChange(false)}>关闭</button>
    </section>
  ) : null,
  DialogContent: "div", DialogBody: "div", DialogHeader: "header", DialogTitle: "h2",
}));

const { store } = mocks;
const group = { kind: "custom", id: "custom-1" } as const;
const domain = "local.subboost.test";
const base = "https://local.subboost.test/";
const provider = base + "geosite/sample.mrs";
const existing: CustomRule = { id: "edit", type: "DOMAIN", value: domain, target: "DIRECT" };
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const click = (text: string) => fireEvent.click(screen.getByText(text));
const input = (edit = false) => screen.getAllByLabelText<HTMLInputElement>("规则值")[edit ? 1 : 0];
const add = () => click("添加规则");
const editFirst = () => fireEvent.click(screen.getAllByLabelText("编辑规则")[0]);
const save = () => fireEvent.click(screen.getByTitle("保存规则"));
const noResolve = (edit = false) => screen.getByLabelText(edit ? "编辑规则时不解析域名" : "新规则不解析域名");
const selectors = () => screen.getAllByRole("combobox");
function choose(index: number, text: string) {
  fireEvent.keyDown(selectors()[index], { key: "Enter" });
  fireEvent.click(within(screen.getByRole("listbox")).getByText(text));
}
function typeRule(type: CustomRule["type"] | "RULE-SET", edit = false) {
  const label = type === "RULE-SET" ? "规则集" : getCustomRuleDefinition(type).label;
  choose(edit ? 2 : 0, label + " (" + type + ")");
}
function startProvider(url = provider) {
  render(<ProxyGroupsCustomRules />);
  typeRule("RULE-SET");
  choose(1, "Custom Group");
  change(input(), url);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rules = {};
  store.customRules = [];
  store.customRuleSets = [];
  store.enabledProxyGroups = ["select"];
  store.proxyGroupNameOverrides = {};
  store.customProxyGroups = [{ id: group.id, name: "Custom Group", emoji: "", groupType: "select" }];
});
afterEach(cleanup);

describe("ProxyGroupsCustomRules", () => {
  it("adds the selected group provider by filename and clears the input", () => {
    startProvider();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    fireEvent.click(noResolve());
    add();
    expect(store.addModuleRules).toHaveBeenCalledWith(group, [{
      name: "sample", id: "sample", path: provider, behavior: "domain", noResolve: true,
    }]);
    expect(store.addCustomRule).not.toHaveBeenCalled();
    expect(input().value).toBe("");
  });

  it("reserves existing IDs and resolves stored group references in the batch dialog", () => {
    store.customRuleSets = [{ id: "sample", name: "sample", behavior: "domain", path: provider, target: group }];
    startProvider(base + "other/geosite/sample.mrs");
    add();
    expect(store.addModuleRules).toHaveBeenCalledWith(group, [expect.objectContaining({ name: "sample-2", id: "sample-2" })]);
    click("批量导入");
    const text = within(screen.getByRole("dialog")).getByRole("textbox");
    change(text, provider);
    expect(screen.getByText("与现有规则重复")).toBeTruthy();
    change(text, base + "geosite/udemy.mrs");
    click("导入");
    expect(store.addModuleRules).toHaveBeenLastCalledWith(group, [
      expect.objectContaining({ id: "udemy-2", name: "udemy-2", target: "Custom Group" }),
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["DIRECT", "REJECT"])("replaces %s with the first enabled group when selecting a rule set", (target) => {
    store.proxyGroupNameOverrides = { select: "🚀 Main" };
    render(<ProxyGroupsCustomRules />);
    choose(1, target);
    typeRule("RULE-SET");
    expect(selectors()[1].textContent).toBe("🚀 Main");
    change(input(), provider);
    add();
    expect(store.addModuleRules).toHaveBeenCalledWith({ kind: "module", id: "select" }, [expect.objectContaining({ path: provider })]);
    fireEvent.keyDown(selectors()[1], { key: "Enter" });
    expect(screen.getAllByRole("option").map(item => item.textContent)).toEqual(["🚀 Main", "Custom Group"]);
  });

  it("does not submit when switching from DIRECT with no available target", () => {
    store.enabledProxyGroups = [];
    store.customProxyGroups = [];
    render(<ProxyGroupsCustomRules />);
    choose(1, "DIRECT");
    typeRule("RULE-SET");
    change(input(), provider);
    add();
    expect(store.addModuleRules).not.toHaveBeenCalled();
    expect(screen.getByText("批量导入").hasAttribute("disabled")).toBe(true);
  });

  it("warns when a selected group has disappeared", () => {
    const view = render(<ProxyGroupsCustomRules />);
    choose(1, "Custom Group");
    store.customProxyGroups = [];
    view.rerender(<ProxyGroupsCustomRules />);
    typeRule("RULE-SET");
    change(input(), provider);
    add();
    expect(mocks.toast).toHaveBeenCalledWith({ title: "请选择规则集使用的代理组", variant: "warning" });
    expect(store.addModuleRules).not.toHaveBeenCalled();
  });

  it.each(["invalid", base + "geosite/sample.yaml"])("retains unsupported input %s", url => {
    startProvider(url);
    add();
    expect(store.addModuleRules).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "warning" }));
    expect(input().value).toBe(url);
  });

  it("retains the URL on unexpected provider save failures", () => {
    store.addModuleRules.mockImplementationOnce(() => { throw "failed"; });
    startProvider();
    add();
    expect(mocks.toast).toHaveBeenCalledWith({ title: "规则集链接无效", variant: "warning" });
    expect(input().value).toBe(provider);
  });

  it.each(["success", "error", "edit", "unmount"])("handles a single pending detection on %s", async outcome => {
    const url = base + "remote.txt";
    const pending = Promise.withResolvers<RuleSetMetadata>();
    const detect = vi.fn<NonNullable<typeof mocks.rules.detectRuleSet>>().mockReturnValue(pending.promise);
    mocks.rules = { detectRuleSet: detect };
    startProvider(url);
    add();
    add();
    expect(detect).toHaveBeenCalledTimes(1);
    const request = detect.mock.calls[0][0];
    expect(request.url).toBe(url);
    expect(input().value).toBe(url);
    expect(store.addModuleRules).not.toHaveBeenCalled();
    if (outcome === "edit") change(input(), provider);
    if (outcome === "unmount") cleanup();
    expect(request.signal?.aborted).toBe(["edit", "unmount"].includes(outcome));
    await act(async () => {
      if (outcome === "error") pending.reject(new Error("无法识别规则文件"));
      else pending.resolve({ name: "remote", path: url, format: "yaml", behavior: "classical" });
    });
    if (outcome === "success") {
      expect(store.addModuleRules).toHaveBeenCalledExactlyOnceWith(group, [
        expect.objectContaining({ path: url, format: "yaml", behavior: "classical" }),
      ]);
      expect(input().value).toBe("");
    } else {
      expect(store.addModuleRules).not.toHaveBeenCalled();
      if (outcome === "error") expect(mocks.toast).toHaveBeenCalledWith({ title: "无法识别规则文件", variant: "warning" });
      else expect(mocks.toast).not.toHaveBeenCalled();
      if (outcome !== "unmount") expect(input().value).toBe(outcome === "edit" ? provider : url);
    }
  });

  it("renders compact labels, aligned controls and all enabled manual targets", () => {
    store.customRules = [existing, { ...existing, id: "ip", type: "IP-CIDR", value: "203.0.113.0/24", noResolve: true }];
    const { container } = render(<ProxyGroupsCustomRules />);
    expect(screen.getByText("已添加 2")).toBeTruthy();
    expect(screen.queryByText("自定义")).toBeNull();
    expect(screen.getByText("DOMAIN").className).toBe(RULE_TYPE_BADGE_CLASS);
    editFirst();
    const [type, target, editType, editTarget] = selectors();
    for (const trigger of [type, editType]) {
      expect(trigger.textContent).toBe("域名");
      expect(trigger.className).toContain("w-[112px]");
      expect(trigger.parentElement?.className).toBe(RULE_EDIT_PRIMARY_GROUP_CLASS);
      expect(trigger.parentElement?.className).not.toContain("flex-wrap");
      expect(trigger.parentElement?.className).toContain("min-w-[min(9rem,100%)]");
      expect(trigger.parentElement?.className).toContain("flex-[999_1_11rem]");
      expect(trigger.parentElement?.parentElement?.className).toBe(RULE_EDIT_ROW_CLASS);
    }
    for (const trigger of [target, editTarget]) {
      for (const name of RULE_EDIT_TARGET_SELECT_TRIGGER_CLASS.split(" ")) expect(trigger.classList.contains(name)).toBe(true);
      expect(trigger.parentElement?.className).toBe(RULE_EDIT_TRAILING_CONTROLS_CLASS);
      expect(trigger.parentElement?.className).toContain("grid");
      expect(trigger.parentElement?.className).not.toContain("flex-wrap");
    }
    expect(type.closest(".proxy-group-custom-rule-editor-row")?.parentElement?.className).toBe(RULE_ADD_ROW_FRAME_CLASS);
    expect(container.getElementsByClassName("proxy-group-rule-no-resolve-label")).toHaveLength(2);
    expect(screen.getByTitle("保存规则").parentElement?.className).toBe(RULE_EDIT_ACTIONS_CLASS);
    expect(screen.getByText("批量导入").parentElement?.className).toBe(RULE_HEADER_ROW_CLASS);
    for (const [name, list] of [["添加规则", RULE_TEXT_ACTION_BUTTON_CLASS], ["批量导入", RULE_HEADER_ACTION_BUTTON_CLASS]]) {
      for (const token of list.split(" ")) expect(screen.getByText(name).classList.contains(token)).toBe(true);
      expect(screen.getByText(name).className).toContain("w-[92px]");
    }
    fireEvent.keyDown(target, { key: "Enter" });
    expect(screen.getAllByRole("option").map(item => item.textContent)).toEqual(["DIRECT", "REJECT", "🚀 节点选择", "Custom Group"]);
  });

  it("resets the IP rule switch after manually disabling it for one rule", () => {
    render(<ProxyGroupsCustomRules />);
    typeRule("IP-CIDR");
    expect(noResolve().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(noResolve());
    change(input(), "203.0.113.0/24");
    add();
    expect(store.addCustomRule).toHaveBeenCalledWith(expect.objectContaining({
      target: { kind: "module", id: "select" }, noResolve: false,
    }));
    expect(noResolve().getAttribute("aria-checked")).toBe("true");
  });

  it("passes type, no-resolve and a stable target through batch import", () => {
    render(<ProxyGroupsCustomRules />);
    typeRule("IP-CIDR");
    choose(1, "Custom Group");
    click("批量导入");
    change(within(screen.getByRole("dialog")).getByRole("textbox"), "203.0.113.0/24");
    click("导入");
    expect(store.addCustomRules).toHaveBeenCalledWith([
      { id: "", type: "IP-CIDR", value: "203.0.113.0/24", target: group, noResolve: true },
    ]);
  });

  it.each(CUSTOM_RULE_TYPES)("adds and edits %s with its example, parameter rules and event kind", type => {
    const { example, hint } = getCustomRuleDefinition(type);
    const allowed = supportsNoResolve(type);
    store.customRules = [{ ...existing, type, value: example, noResolve: true }];
    render(<ProxyGroupsCustomRules />);
    typeRule(type);
    expect(input().placeholder).toContain(example);
    if (hint) expect(screen.getByText(hint)).toBeTruthy();
    choose(1, "DIRECT");
    change(input(), " " + example + " ");
    expect(noResolve().hasAttribute("disabled")).toBe(!allowed);
    if (allowed && noResolve().getAttribute("aria-checked") === "false") fireEvent.click(noResolve());
    add();
    const rule = { type, value: example, target: "DIRECT", noResolve: allowed };
    expect(store.addCustomRule).toHaveBeenCalledWith({ ...rule, id: expect.stringMatching(/^custom-rule-/) });
    const kinds: Partial<Record<CustomRule["type"], string>> = {
      DOMAIN: "domain", "IP-CIDR": "ipcidr", "IP-CIDR6": "ipcidr", GEOIP: "geo",
      "PROCESS-NAME": "process", "DST-PORT": "port", NETWORK: "unknown",
    };
    if (kinds[type]) expect(mocks.ruleAdded).toHaveBeenCalledWith({ source: "manual", kind: kinds[type] });
    expect(input().value).toBe("");
    expect(noResolve().getAttribute("aria-checked")).toBe(String(type.startsWith("IP-CIDR")));
    editFirst();
    expect(noResolve(true).hasAttribute("disabled")).toBe(!allowed);
    expect(noResolve(true).getAttribute("aria-checked")).toBe(String(allowed));
    save();
    expect(store.updateCustomRule).toHaveBeenCalledWith("edit", rule);
    expect(screen.queryByTitle("保存规则")).toBeNull();
  });

  it("changes type, target and switch before saving, cancelling or deleting", () => {
    store.customRules = [existing];
    render(<ProxyGroupsCustomRules />);
    editFirst();
    typeRule("IP-CIDR", true);
    fireEvent.click(noResolve(true));
    expect(noResolve(true).getAttribute("aria-checked")).toBe("true");
    typeRule("DOMAIN-SUFFIX", true);
    change(input(true), "  " + domain + "  ");
    choose(3, "Custom Group");
    save();
    expect(store.updateCustomRule).toHaveBeenCalledWith("edit", {
      type: "DOMAIN-SUFFIX", value: domain, target: group, noResolve: false,
    });
    editFirst();
    choose(3, "REJECT");
    fireEvent.click(screen.getByTitle("取消编辑"));
    expect(store.updateCustomRule).toHaveBeenCalledTimes(1);
    editFirst();
    expect(selectors()[3].textContent).toBe("DIRECT");
    fireEvent.click(screen.getByTitle("删除规则"));
    expect(store.removeCustomRule).toHaveBeenCalledWith(0);
    expect(screen.queryByTitle("保存规则")).toBeNull();
    fireEvent.click(screen.getByLabelText("删除规则"));
    expect(store.removeCustomRule).toHaveBeenCalledTimes(2);
  });

  it("discards a draft only after the edited rule disappears", () => {
    store.customRules = [existing];
    const view = render(<ProxyGroupsCustomRules />);
    editFirst();
    change(input(true), "draft");
    store.customRules = [{ ...existing }];
    view.rerender(<ProxyGroupsCustomRules />);
    expect(input(true).value).toBe("draft");
    store.customRules = [];
    view.rerender(<ProxyGroupsCustomRules />);
    store.customRules = [existing];
    view.rerender(<ProxyGroupsCustomRules />);
    expect(screen.queryByTitle("保存规则")).toBeNull();
    expect(screen.getByTitle(domain)).toBeTruthy();
  });

  it("disables blank actions and preserves malformed logic drafts", () => {
    store.customRules = [{ ...existing, type: "AND", value: "broken" }];
    render(<ProxyGroupsCustomRules />);
    change(input(), "   ");
    expect(screen.getByText("添加规则").hasAttribute("disabled")).toBe(true);
    typeRule("AND");
    change(input(), "((UNKNOWN,x))");
    add();
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "warning" }));
    expect(input().value).toBe("((UNKNOWN,x))");
    expect(store.addCustomRule).not.toHaveBeenCalled();
    editFirst();
    save();
    expect(mocks.toast).toHaveBeenCalledTimes(2);
    expect(input(true).value).toBe("broken");
    change(input(true), "   ");
    expect(screen.getByTitle("保存规则").hasAttribute("disabled")).toBe(true);
    expect(store.updateCustomRule).not.toHaveBeenCalled();
  });

  it("labels unavailable targets and waits for a replacement before saving", () => {
    store.customRules = [
      { ...existing, target: { kind: "custom", id: "missing" } },
      { ...existing, id: "blank", target: "   " },
    ];
    render(<ProxyGroupsCustomRules />);
    expect(screen.getAllByTitle("目标分流组不可用")).toHaveLength(2);
    expect(screen.queryByTitle("")).toBeNull();
    editFirst();
    save();
    expect(store.updateCustomRule).not.toHaveBeenCalled();
    choose(3, "DIRECT");
    save();
    expect(store.updateCustomRule).toHaveBeenCalledWith("edit", expect.objectContaining({ target: "DIRECT" }));
  });
});

function openBatch(text = "", extra: Partial<ComponentProps<typeof ProxyGroupsCustomRulesBatchDialog>> = {}) {
  const props = {
    open: true, defaultType: "DOMAIN-SUFFIX" as const, defaultTarget: "Proxy", defaultNoResolve: false,
    targetOptions: ["Proxy", "DIRECT"], existingRules: [],
    onOpenChange: vi.fn(), onImport: vi.fn(), onImportRuleSets: vi.fn(), ...extra,
  };
  const view = render(<ProxyGroupsCustomRulesBatchDialog {...props} />);
  const area = screen.getByRole<HTMLTextAreaElement>("textbox");
  if (text) change(area, text);
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "导入" });
  return { ...props, area, submit, ...view };
}

describe("ProxyGroupsCustomRulesBatchDialog", () => {
  it.each(["关闭", "取消"])("clears the draft on %s", action => {
    const { area, submit, onOpenChange } = openBatch();
    expect(screen.getByText("批量导入规则")).toBeTruthy();
    expect(screen.getByText("等待输入")).toBeTruthy();
    expect(screen.getByText("粘贴规则后会在这里预览。")).toBeTruthy();
    expect(submit.disabled).toBe(true);
    change(area, "# ignored");
    expect(screen.getByText("暂无可预览的规则行")).toBeTruthy();
    change(area, domain);
    expect(submit.disabled).toBe(false);
    click(action);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(area.value).toBe("");
    expect(submit.disabled).toBe(true);
  });

  it("previews and commits rules with explicit parameters", () => {
    const { onImport, onImportRuleSets, onOpenChange } = openBatch(
      "DOMAIN-SUFFIX," + domain + ",Proxy\nIP-CIDR,203.0.113.0/24,DIRECT,no-resolve",
    );
    expect(screen.getByText("可导入 2")).toBeTruthy();
    expect(screen.getByText("DOMAIN-SUFFIX")).toBeTruthy();
    expect(screen.getByText("no-resolve")).toBeTruthy();
    click("导入");
    expect(onImport).toHaveBeenCalledWith([
      { id: "", type: "DOMAIN-SUFFIX", value: domain, target: "Proxy", noResolve: false },
      { id: "", type: "IP-CIDR", value: "203.0.113.0/24", target: "DIRECT", noResolve: true },
    ]);
    expect(onImportRuleSets).not.toHaveBeenCalled();
    expect(mocks.customRuleBatchImported).toHaveBeenCalledWith({ result: "success", ruleCount: 2 });
    expect(mocks.toast).toHaveBeenCalledWith({ title: "已导入 2 条规则", variant: "success" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("imports a plain URL as a provider using the selected default", () => {
    const { onImportRuleSets, onImport } = openBatch(provider, { defaultType: "RULE-SET" });
    expect(screen.getByText("RULE-SET")).toBeTruthy();
    click("导入");
    expect(onImportRuleSets).toHaveBeenCalledWith([
      expect.objectContaining({ id: "sample", name: "sample", target: "Proxy", path: provider }),
    ]);
    expect(onImport).not.toHaveBeenCalled();
  });

  it("disables the entire batch for invalid or duplicate rows, including valid siblings", () => {
    const { onImport, submit, onOpenChange } = openBatch(
      "DOMAIN," + domain + ",DIRECT\nBAD,thing,Proxy\n# ignored\nNETWORK,tcp,Proxy", { existingRules: [existing] },
    );
    expect(screen.getByText("可导入 1 · 错误 1 · 重复 1 · 跳过 1")).toBeTruthy();
    expect(screen.getByText(/存在无效或重复规则/)).toBeTruthy();
    expect(screen.getByText("与现有规则重复")).toBeTruthy();
    expect(screen.getByText("未知规则类型：BAD")).toBeTruthy();
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(onImport).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(mocks.customRuleBatchImported).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject", "unexpected", "edit"])("commits a mixed batch only after all detections succeed (%s)", async outcome => {
    const url = base + "remote";
    const text = "DOMAIN," + domain + ",DIRECT\nRULE-SET," + url + ",Proxy\nRULE-SET," + url + "2,Proxy";
    const pending = Promise.withResolvers<RuleSetMetadata>();
    const first = { path: url, format: "text", name: "remote", behavior: "domain" } as const;
    const detect = vi.fn().mockResolvedValueOnce(first).mockReturnValueOnce(pending.promise);
    mocks.rules = { detectRuleSet: detect };
    const { onImport, onImportRuleSets, onOpenChange, area } = openBatch(text);
    click("导入");
    click("导入");
    await waitFor(() => expect(detect).toHaveBeenCalledTimes(2));
    expect(detect.mock.calls.map(([request]) => request.url)).toEqual([url, url + "2"]);
    expect(onImport).not.toHaveBeenCalled();
    expect(onImportRuleSets).not.toHaveBeenCalled();
    if (outcome === "edit") change(area, domain);
    await act(async () => {
      if (outcome === "reject") pending.reject(new Error("无法识别规则文件"));
      else if (outcome === "unexpected") pending.reject("offline");
      else pending.resolve({ ...first, name: "remote2", path: url + "2" });
    });
    if (outcome === "resolve") {
      expect(onImport).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ value: domain, target: "DIRECT" })]);
      expect(onImportRuleSets).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ path: url, format: "text" }),
        expect.objectContaining({ path: url + "2", format: "text" }),
      ]);
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(area.value).toBe("");
    } else {
      expect(onImport).not.toHaveBeenCalled();
      expect(onImportRuleSets).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(area.value).toBe(outcome === "edit" ? domain : text);
      if (outcome === "edit") expect(mocks.toast).not.toHaveBeenCalled();
      else expect(mocks.toast).toHaveBeenCalledWith({
        title: outcome === "unexpected" ? "规则识别失败" : "无法识别规则文件", variant: "warning",
      });
    }
  });

  it.each([
    { format: "unknown", behavior: "domain" }, { format: "mrs", behavior: "classical" },
    { format: "text", behavior: "unknown" }, { behavior: "domain" },
  ])("keeps a draft on invalid provider metadata %j", async metadata => {
    mocks.rules = { detectRuleSet: vi.fn().mockResolvedValue(metadata) };
    const url = base + "remote";
    const { onImportRuleSets, onOpenChange, area } = openBatch(url, { defaultType: "RULE-SET" });
    click("导入");
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ title: "无法识别规则文件", variant: "warning" }));
    expect(area.value).toBe(url);
    expect(onImportRuleSets).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
