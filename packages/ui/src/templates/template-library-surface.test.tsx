// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TemplateLibrarySurface, type TemplateLibraryAdapter } from "./template-library-surface";
import type { Template } from "./types";
import type { TemplateDetail } from "./use-template-application";

const env = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
  params: new URLSearchParams(),
  user: { id: "author", isAdmin: true } as { id: string; isAdmin: boolean } | null,
  fetchUser: vi.fn(), confirm: vi.fn(), toast: vi.fn(),
  store: {
    template: "minimal", appliedTemplateId: "mine", draftRevision: 0,
    enabledProxyGroups: ["Auto"], hiddenProxyGroups: [], customProxyGroups: [],
    proxyGroupAdvanced: { auto: { sourceIds: ["a"] } }, proxyGroupAdvancedModeEnabled: false,
    customRules: [] as { id: string }[], customRuleSets: [] as { id: string }[],
    builtinRuleEdits: {}, ruleOrder: [] as string[], dialerProxyGroups: [],
    proxyGroupNameOverrides: {}, dnsYaml: "", mixedPort: 7890, allowLan: false,
    testUrl: "https://local.subboost.test", testInterval: 300, sharedHealthChecks: true,
    ruleProviderBaseUrl: "", cnIpNoResolve: false, experimentalCnUseCnRuleSet: false,
    setTemplate: vi.fn(), applyTemplateConfig: vi.fn(), nodes: [{ name: "private-node" }],
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => env.router, useSearchParams: () => env.params }));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: env.confirm }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: env.toast }));
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => env }));
vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: Object.assign(() => env.store, { getState: () => env.store }),
}));

const common = { downloads: 1500, createdAt: "2026-01-01T18:00:00Z", isEngaged: false };
const builtin = { ...common, id: "builtin-minimal", name: "Minimal", description: "Light", tags: ["basic"], engagementCount: 0 };
const work = { ...common, id: "work", name: "Work", description: "Proxy groups", tags: ["basic", "office"], engagementCount: 12 };
const raw = { ...common, id: "raw", name: "YAML", description: "Raw", tags: ["yaml"], engagementCount: 1, isPublic: true };
const config = { template: "minimal" };

function createAdapter() {
  return {
    interactions: {
      templateSelected: vi.fn(), templateApplied: vi.fn(), templateSearchCompleted: vi.fn(),
      templateEngagementToggled: vi.fn(), templateUploadOpened: vi.fn(),
    },
    loadTemplates: vi.fn<TemplateLibraryAdapter["loadTemplates"]>().mockResolvedValue([builtin, work, raw]),
    loadTemplateDetail: vi.fn<TemplateLibraryAdapter["loadTemplateDetail"]>().mockResolvedValue({ kind: "config", config }),
    deleteTemplate: vi.fn<NonNullable<TemplateLibraryAdapter["deleteTemplate"]>>().mockResolvedValue(undefined),
    toggleTemplateEngagement: vi.fn().mockResolvedValue({ engagementCount: 13, isEngaged: true }),
    uploadTemplate: vi.fn<NonNullable<TemplateLibraryAdapter["uploadTemplate"]>>().mockResolvedValue(undefined),
  } satisfies TemplateLibraryAdapter;
}

const button = (name: string) => screen.getByRole("button", { name });
const tab = (name: string) => screen.getByRole("tab", { name });
const select = (name: string) => fireEvent.mouseDown(tab(name), { button: 0 });
const change = (control: HTMLElement, value: string) => fireEvent.change(control, { target: { value } });
const search = (value: string) => change(screen.getByPlaceholderText("搜索模板..."), value);
const dialog = () => within(screen.getByRole("dialog"));
const submit = () => dialog().getByRole("button", { name: "上传" });
const nameField = () => dialog().getByPlaceholderText("例如：流媒体优化配置");
const notify = (title: string, variant = "destructive") =>
  expect(env.toast).toHaveBeenLastCalledWith({ title, variant });

beforeEach(() => {
  vi.clearAllMocks();
  env.confirm.mockReset().mockResolvedValue(true);
  env.user = { id: "author", isAdmin: true };
  env.params.delete("upload");
  env.store = { ...env.store, draftRevision: 0, appliedTemplateId: "mine", customRules: [], customRuleSets: [], ruleOrder: [] };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("combines tags with text and reports only settled searches for the selected tab", async () => {
  const adapter = createAdapter();
  render(<TemplateLibrarySurface adapter={{ ...adapter, labels: { catalogTab: "公开模板", engagementAction: "喜欢" } }} />);
  await screen.findByText("Work");
  expect(env.fetchUser).toHaveBeenCalledOnce();
  expect(screen.getAllByRole("tab").map(t => t.textContent)).toEqual(["默认模板", "公开模板", "我的模板"]);
  expect(adapter.loadTemplates).toHaveBeenCalledWith("default");
  vi.useFakeTimers();
  search("WORK");
  fireEvent.click(button("office"));
  expect(screen.getAllByRole("heading", { level: 4 }).map(h => h.textContent)).toEqual(["Work"]);
  expect(screen.getByTitle("喜欢").textContent).toBe("12");
  expect(screen.getByText("1.5k")).toBeTruthy();
  expect(screen.getByText("2026/01/02")).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(adapter.interactions.templateSearchCompleted).toHaveBeenCalledWith({ source: "default", resultCount: 1 });
  search("yaml");
  expect(screen.getByText("暂无模板")).toBeTruthy();
  fireEvent.click(button("全部"));
  expect(screen.getByText("YAML")).toBeTruthy();
  search("proxy");
  await act(async () => { select("公开模板"); });
  expect(screen.getByText("Work")).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(adapter.interactions.templateSearchCompleted).toHaveBeenCalledTimes(2);
  expect(adapter.interactions.templateSearchCompleted).toHaveBeenLastCalledWith({ source: "catalog", resultCount: 1 });
});

it("shows catalog empty copy and recovers from a failed load with a new tab", async () => {
  const error = new Error("offline");
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const adapter = createAdapter();
  adapter.loadTemplates.mockRejectedValueOnce(error).mockResolvedValueOnce([]);
  render(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("暂无模板");
  expect(log.mock.calls).toEqual([["Load templates error:", error]]);
  select("模板目录");
  await screen.findByText("没有找到模板");
  select("我的模板");
  await screen.findByText("Work");
  expect(adapter.loadTemplates.mock.calls).toEqual([["default"], ["catalog"], ["my"]]);
});

it("ignores stale list successes while loading and stale failures after a newer result", async () => {
  const initial = Promise.withResolvers<Template[]>();
  const catalog = Promise.withResolvers<Template[]>();
  const mine = Promise.withResolvers<Template[]>();
  const adapter = createAdapter();
  adapter.loadTemplates.mockReturnValueOnce(initial.promise).mockReturnValueOnce(catalog.promise).mockReturnValueOnce(mine.promise);
  render(<TemplateLibrarySurface adapter={adapter} />);
  select("模板目录");
  await act(async () => initial.resolve([builtin]));
  expect(screen.queryByText("Minimal")).toBeNull();
  expect(screen.queryByText("没有找到模板")).toBeNull();
  expect(screen.getByRole("tabpanel").querySelector("svg.animate-spin")).toBeTruthy();
  select("我的模板");
  await act(async () => mine.resolve([work]));
  await act(async () => catalog.reject(new Error("stale")));
  expect(screen.getByText("Work")).toBeTruthy();
  expect(tab("我的模板").getAttribute("aria-selected")).toBe("true");
});

it("guards guest operations and falls back to default when access to my templates ends", async () => {
  const adapter = createAdapter();
  const view = render(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("Work");
  select("我的模板");
  await screen.findByText("公开");
  expect(screen.getAllByRole("button", { name: "删除模板" })).toHaveLength(3);
  env.params.set("upload", "1");
  env.user = null;
  view.rerender(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("Work");
  expect(tab("默认模板").getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByRole("tab", { name: "我的模板" })).toBeNull();
  expect(screen.queryByRole("button", { name: "删除模板" })).toBeNull();
  expect(screen.queryByRole("button", { name: "上传模板" })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  const disabled = screen.getAllByTitle("登录后可收藏")[0];
  expect(disabled.hasAttribute("disabled")).toBe(true);
  fireEvent.click(disabled);
  expect(adapter.toggleTemplateEngagement).not.toHaveBeenCalled();
  expect(adapter.deleteTemplate).not.toHaveBeenCalled();
  expect(env.confirm).not.toHaveBeenCalled();
  expect(env.router.replace).not.toHaveBeenCalled();
});

it("respects disabled tabs, upload, query and engagement controls", async () => {
  env.params.set("upload", "1");
  const adapter = { ...createAdapter(), uploadSearchParam: false, allowEngagement: false, allowDelete: false };
  const view = render(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("Work");
  expect(env.router.replace).not.toHaveBeenCalled();
  expect(button("上传模板")).toBeTruthy();
  expect(screen.queryByTitle("收藏")).toBeNull();
  select("我的模板");
  await screen.findByText("Work");
  expect(screen.queryByRole("button", { name: "删除模板" })).toBeNull();
  view.rerender(<TemplateLibrarySurface adapter={{ ...adapter, allowUpload: false, enabledTabs: { catalog: false, my: false } }} />);
  await screen.findByText("Work");
  expect(screen.getAllByRole("tab")).toEqual([tab("默认模板")]);
  expect(screen.queryByRole("button", { name: "上传模板" })).toBeNull();
});

it("applies config, handles missing details, validation and network errors", async () => {
  const adapter = createAdapter();
  const error = new Error("offline");
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  render(<TemplateLibrarySurface adapter={adapter} />);
  select("模板目录");
  await screen.findByText("Work");
  search("work");
  const apply = () => act(async () => { fireEvent.click(button("使用")); });
  await apply();
  expect(adapter.loadTemplateDetail).toHaveBeenCalledWith("work");
  expect(env.store.applyTemplateConfig).toHaveBeenCalledWith(config, "work");
  expect(env.router.push).toHaveBeenCalledWith("/");
  for (const kind of ["yaml", "markdown", "config"]) {
    adapter.loadTemplateDetail.mockResolvedValueOnce({ kind, config: [] });
    await apply();
    notify("YAML 模板无法一键应用到配置器。请使用“配置模板”重新发布。", "warning");
  }
  adapter.loadTemplateDetail.mockResolvedValueOnce(null);
  await apply();
  notify("获取模板失败");
  adapter.loadTemplateDetail.mockRejectedValueOnce(error);
  await apply();
  notify("应用模板失败，请稍后重试");
  expect(log.mock.calls).toEqual([["Apply template error:", error]]);
  expect(adapter.interactions.templateApplied.mock.calls.map(([event]) => event)).toEqual([
    { source: "catalog", kind: "config", result: "success" },
    { source: "catalog", kind: "yaml", result: "validationError" },
    ...Array(2).fill({ source: "catalog", kind: "unknown", result: "validationError" }),
    ...Array(2).fill({ source: "catalog", kind: "unknown", result: "runtimeError" }),
  ]);
  expect(env.store.applyTemplateConfig).toHaveBeenCalledOnce();
  expect(env.router.push).toHaveBeenCalledOnce();
});

it("invalidates pending details after a newer builtin selection or draft revision", async () => {
  const adapter = createAdapter();
  const first = Promise.withResolvers<TemplateDetail>();
  const second = Promise.withResolvers<TemplateDetail>();
  adapter.loadTemplateDetail.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  render(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("Work");
  fireEvent.click(screen.getAllByText("使用")[1]);
  expect(button("应用中").hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getAllByText("使用")[0]);
  await act(async () => first.resolve({ kind: "config", config }));
  expect(env.store.setTemplate).toHaveBeenCalledWith("minimal");
  expect(adapter.interactions.templateSelected).toHaveBeenCalledWith({ source: "builtin", templateType: "minimal" });
  fireEvent.click(screen.getAllByText("使用")[1]);
  env.store = { ...env.store, draftRevision: 1 };
  await act(async () => second.resolve({ kind: "config", config }));
  expect(adapter.loadTemplateDetail.mock.calls).toEqual([["work"], ["work"]]);
  expect(env.store.applyTemplateConfig).not.toHaveBeenCalled();
  expect(adapter.interactions.templateApplied).not.toHaveBeenCalled();
  expect(env.router.push.mock.calls).toEqual([["/"]]);
  expect(screen.queryByText("应用中")).toBeNull();
});

it("checks edits made while loading and waits for explicit approval", async () => {
  const adapter = createAdapter();
  const response = Promise.withResolvers<TemplateDetail>();
  const decision = Promise.withResolvers<boolean>();
  env.confirm.mockReturnValueOnce(decision.promise);
  adapter.loadTemplateDetail.mockReturnValueOnce(response.promise);
  render(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("Work");
  fireEvent.click(screen.getAllByText("使用")[1]);
  env.store = { ...env.store, customRuleSets: [{ id: "user-set" }] };
  await act(async () => response.resolve({ kind: "config", config: { customRuleSets: [] } }));
  expect(env.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: "应用模板" }));
  expect(env.store.applyTemplateConfig).not.toHaveBeenCalled();
  await act(async () => decision.resolve(true));
  expect(env.store.applyTemplateConfig).toHaveBeenCalledWith({ customRuleSets: [] }, "work");
  expect(env.router.push).toHaveBeenCalledWith("/");
});

it("returns without resetting an active builtin", async () => {
  env.store.appliedTemplateId = builtin.id;
  env.store.customRules = [{ id: "keep" }];
  render(<TemplateLibrarySurface adapter={createAdapter()} />);
  await screen.findByText("Minimal");
  fireEvent.click(screen.getAllByText("使用")[0]);
  expect(env.confirm).not.toHaveBeenCalled();
  expect(env.store.setTemplate).not.toHaveBeenCalled();
  expect(env.router.push).toHaveBeenCalledWith("/");
});

it("leaves draft, tracking and navigation alone after cancelling either replacement", async () => {
  const adapter = createAdapter();
  adapter.loadTemplateDetail.mockResolvedValue({ kind: "config", config: { ruleOrder: [] } });
  env.store.ruleOrder = ["module:ai:openai"];
  env.confirm.mockResolvedValue(false);
  render(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("Work");
  for (const index of [0, 1]) await act(async () => { fireEvent.click(screen.getAllByText("使用")[index]); });
  expect(env.confirm).toHaveBeenCalledTimes(2);
  expect(env.store.setTemplate).not.toHaveBeenCalled();
  expect(env.store.applyTemplateConfig).not.toHaveBeenCalled();
  expect(env.store.appliedTemplateId).toBe("mine");
  expect(adapter.interactions.templateApplied).not.toHaveBeenCalled();
  expect(adapter.interactions.templateSelected).not.toHaveBeenCalled();
  expect(env.router.push).not.toHaveBeenCalled();
});

it("updates only the engaged card and removes only a confirmed deletion", async () => {
  const adapter = createAdapter();
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  render(<TemplateLibrarySurface adapter={adapter} />);
  select("我的模板");
  await screen.findByText("Work");
  fireEvent.click(button("12"));
  await screen.findByText("13");
  expect(adapter.toggleTemplateEngagement).toHaveBeenCalledWith("work");
  expect(adapter.interactions.templateEngagementToggled).toHaveBeenCalledWith({ source: "my", engaged: true });
  const error = new Error("engage failed");
  adapter.toggleTemplateEngagement.mockRejectedValueOnce(error);
  await act(async () => { fireEvent.click(button("13")); });
  expect(log.mock.calls).toEqual([["Template engagement error:", error]]);
  expect(screen.getAllByTitle("收藏").map(t => t.textContent)).toEqual(["0", "13", "1"]);
  search("work");
  const remove = () => act(async () => { fireEvent.click(button("删除模板")); });
  env.confirm.mockResolvedValueOnce(false);
  await remove();
  expect(env.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: "删除", variant: "destructive" }));
  expect(adapter.deleteTemplate).not.toHaveBeenCalled();
  adapter.deleteTemplate.mockRejectedValueOnce(new Error("delete failed")).mockRejectedValueOnce("offline");
  await remove();
  notify("delete failed");
  await remove();
  notify("删除失败");
  await remove();
  expect(adapter.deleteTemplate.mock.calls).toEqual([["work"], ["work"], ["work"]]);
  search("");
  expect(screen.queryByText("Work")).toBeNull();
  expect(screen.getByText("YAML")).toBeTruthy();
});

it.each([true, false])("uploads an official config from the query with public sharing allowed = %s", async allowPublicTemplates => {
  env.params.set("upload", "1");
  const adapter = createAdapter();
  const pending = Promise.withResolvers<void>();
  adapter.uploadTemplate.mockReturnValueOnce(pending.promise);
  render(<TemplateLibrarySurface adapter={{ ...adapter, allowPublicTemplates }} />);
  await screen.findByRole("dialog");
  expect(env.router.replace).toHaveBeenCalledWith("/templates");
  expect(adapter.loadTemplates).toHaveBeenLastCalledWith("my");
  expect(adapter.interactions.templateUploadOpened).not.toHaveBeenCalled();
  change(nameField(), "My Template");
  change(dialog().getByPlaceholderText("简要描述模板的特点和适用场景..."), "Description");
  fireEvent.click(dialog().getByRole("switch", { name: "作为默认模板" }));
  if (allowPublicTemplates) {
    expect(dialog().getByRole("switch", { name: "默认模板" }).hasAttribute("disabled")).toBe(true);
  } else {
    expect(dialog().queryByRole("switch", { name: "默认模板" })).toBeNull();
  }
  fireEvent.click(submit());
  expect(submit().hasAttribute("disabled")).toBe(true);
  const payload = adapter.uploadTemplate.mock.calls[0][0];
  expect(payload).toMatchObject({
    name: "My Template", description: "Description", isPublic: allowPublicTemplates, isOfficial: true,
    config: {
      schema: "subboost-template-config/v1", template: "minimal", mixedPort: 7890,
      proxyGroupAdvanced: { auto: { sourceIds: ["a"] } }, proxyGroupAdvancedModeEnabled: false,
      sharedHealthChecks: true,
    },
  });
  expect(payload.config).not.toHaveProperty("nodes");
  await act(async () => pending.resolve());
  notify("模板上传成功！", "success");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(tab("默认模板").getAttribute("aria-selected")).toBe("true");
  expect(adapter.loadTemplates.mock.calls).toEqual([["default"], ["my"], ["default"]]);
});

it("resets header inputs, disables blank and YAML submissions and preserves failed uploads for retry", async () => {
  const adapter = createAdapter();
  adapter.uploadTemplate.mockRejectedValueOnce(new Error("upload failed")).mockRejectedValueOnce("failed");
  render(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("Work");
  fireEvent.click(button("上传模板"));
  expect(adapter.interactions.templateUploadOpened).toHaveBeenCalledWith({ entry: "templatesPage" });
  change(nameField(), "old");
  fireEvent.click(button("取消"));
  fireEvent.click(button("上传模板"));
  expect(nameField()).toHaveProperty("value", "");
  expect(button("配置模板").getAttribute("aria-pressed")).toBe("true");
  expect(button("YAML（开发中）").hasAttribute("disabled")).toBe(true);
  change(nameField(), "   ");
  expect(submit().hasAttribute("disabled")).toBe(true);
  fireEvent.click(submit());
  expect(adapter.uploadTemplate).not.toHaveBeenCalled();
  change(nameField(), "Retry");
  await act(async () => { fireEvent.click(submit()); });
  notify("upload failed");
  await act(async () => { fireEvent.click(submit()); });
  notify("上传失败");
  expect(nameField()).toHaveProperty("value", "Retry");
  expect(submit().hasAttribute("disabled")).toBe(false);
});

it.each([true, false])("creates from the empty personal tab with public sharing allowed = %s", async allowPublicTemplates => {
  env.user = { id: "member", isAdmin: false };
  const adapter = { ...createAdapter(), allowPublicTemplates };
  adapter.loadTemplates.mockResolvedValueOnce([builtin]).mockResolvedValueOnce([]).mockResolvedValueOnce([work]);
  render(<TemplateLibrarySurface adapter={adapter} />);
  await screen.findByText("Minimal");
  select("我的模板");
  fireEvent.click(await screen.findByRole("button", { name: "创建模板" }));
  expect(adapter.interactions.templateUploadOpened).toHaveBeenCalledWith({ entry: "templatesPage" });
  expect(dialog().queryByText("作为默认模板")).toBeNull();
  if (allowPublicTemplates) fireEvent.click(dialog().getByRole("switch", { name: "私有模板" }));
  else expect(dialog().queryByRole("switch")).toBeNull();
  change(nameField(), "Saved");
  fireEvent.click(submit());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await screen.findByText("Work");
  expect(adapter.uploadTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: "Saved", isPublic: allowPublicTemplates }));
  expect(adapter.uploadTemplate.mock.calls[0][0]).not.toHaveProperty("isOfficial");
  expect(adapter.loadTemplates.mock.calls).toEqual([["default"], ["my"], ["my"]]);
  expect(tab("我的模板").getAttribute("aria-selected")).toBe("true");
});
