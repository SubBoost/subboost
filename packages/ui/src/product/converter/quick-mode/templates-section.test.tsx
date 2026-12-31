// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ProductApiAdapterProvider, type ProductTemplateApi, type QuickTemplateSummary,
} from "@subboost/ui/product/api-adapter";
import { ProductInteractionAdapterProvider } from "@subboost/ui/product/interactions";
import { TemplatesSection, type QuickTemplateUploadEntry } from "./templates-section";

const env = vi.hoisted(() => ({
  user: { id: "alice" } as { id: string } | null,
  store: {
    template: "minimal", appliedTemplateId: "builtin-minimal", draftRevision: 0,
    customRules: [] as { id: string }[], customRuleSets: [], builtinRuleEdits: {}, ruleOrder: [],
    setTemplate: vi.fn(), applyTemplateConfig: vi.fn(),
  },
  confirm: vi.fn(), toast: vi.fn(),
}));
vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: Object.assign(() => env.store, { getState: () => env.store }),
}));
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => env }));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: env.confirm }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: env.toast }));

const events = {
  templateApplied: vi.fn(), templateCatalogOpened: vi.fn(), templateEngagementToggled: vi.fn(),
  templateSearchCompleted: vi.fn(), templateSelected: vi.fn(),
};
const work = { id: "work", name: "VPN Config", description: "Proxy groups" };
const yaml = { id: "raw", name: "Raw YAML", description: "Text" };
const mine = { id: "my-config", name: "Home Rules", description: "Saved by me" };
const minimal = { id: "builtin-minimal", engagementCount: 7, isEngaged: true };

function createApi() {
  return {
    labels: {
      catalogName: "Catalog", catalogDescription: "Pick one", catalogSelectAction: "Browse",
      engagementAction: "Like", engagementLoginRequired: "Login first",
    },
    loadCatalogTemplates: vi.fn<() => Promise<QuickTemplateSummary[]>>().mockResolvedValue([work, yaml]),
    loadMyTemplates: vi.fn<() => Promise<QuickTemplateSummary[]>>().mockResolvedValue([mine]),
    loadTemplateDetail: vi.fn<NonNullable<ProductTemplateApi["loadTemplateDetail"]>>()
      .mockResolvedValue({ kind: "config", name: work.name, config: { template: "full" } }),
    loadBuiltinTemplateEngagement: vi.fn().mockResolvedValue({}),
    toggleTemplateEngagement: vi.fn().mockResolvedValue({ isEngaged: true, engagementCount: 8 }),
  } satisfies ProductTemplateApi;
}

function section(templates?: ProductTemplateApi, templateUpload?: QuickTemplateUploadEntry) {
  return (
    <ProductApiAdapterProvider adapter={{ templates }}>
      <ProductInteractionAdapterProvider adapter={events}>
        <TemplatesSection templateUpload={templateUpload} />
      </ProductInteractionAdapterProvider>
    </ProductApiAdapterProvider>
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const open = (source: "catalog" | "my") => fireEvent.click(button(source === "my" ? "打开我的模板" : "打开Catalog"));
const close = () => fireEvent.click(button("关闭"));
const query = () => screen.getByPlaceholderText("搜索模板...");
const search = (value: string) => fireEvent.change(query(), { target: { value } });
const apply = () => act(async () => { fireEvent.click(button("使用")); });
const like = () => screen.getAllByTitle("Like")[0];
const counts = () => screen.getAllByTitle("Like").map(control => control.textContent);
const toggle = () => act(async () => { fireEvent.click(like()); });
const failureText = "加载模板失败，请稍后重试";
const uploadHint = "暂无模板，可将当前配置上传为模板";

beforeEach(() => {
  vi.clearAllMocks();
  env.confirm.mockReset().mockResolvedValue(true);
  env.user = { id: "alice" };
  env.store.appliedTemplateId = "builtin-minimal";
  env.store.customRules = [];
  env.store.builtinRuleEdits = {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps the active builtin intact, selects another and allows a custom draft to cancel", async () => {
  const view = render(section());
  expect(screen.getByText("选择模板")).toBeTruthy();
  expect(screen.getAllByRole("button")).toHaveLength(3);
  const light = button("选择 精简版 模板");
  expect(light.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(light);
  expect(env.store.setTemplate).not.toHaveBeenCalled();
  expect(events.templateSelected).not.toHaveBeenCalled();
  fireEvent.click(button("选择 标准版 模板"));
  expect(env.store.setTemplate).toHaveBeenCalledWith("standard");
  expect(events.templateSelected).toHaveBeenCalledWith({ source: "builtin", templateType: "standard" });
  env.store.appliedTemplateId = "mine";
  env.store.customRules = [{ id: "rule" }];
  env.confirm.mockResolvedValueOnce(false);
  view.rerender(section());
  expect(screen.queryByRole("button", { pressed: true })).toBeNull();
  await act(async () => { fireEvent.click(button("选择 精简版 模板")); });
  expect(env.confirm).toHaveBeenCalledOnce();
  expect(env.store.setTemplate).toHaveBeenCalledOnce();
  expect(events.templateSelected).toHaveBeenCalledOnce();
});

it("gates the personal entry independently from the catalog and uses fallback labels", async () => {
  const api = createApi();
  const view = render(section({ ...api, catalogEnabled: false, builtinEngagementEnabled: false }));
  expect(screen.getAllByRole("button")).toHaveLength(4);
  expect(button("打开我的模板")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "打开Catalog" })).toBeNull();
  expect(screen.queryByTitle("Like")).toBeNull();
  env.user = null;
  view.rerender(section(api));
  expect(screen.queryByRole("button", { name: "打开我的模板" })).toBeNull();
  env.user = { id: "bob" };
  view.rerender(section({ ...api, labels: undefined, loadMyTemplates: undefined }));
  expect(screen.queryByRole("button", { name: "打开我的模板" })).toBeNull();
  expect(screen.getByText("从目录选择")).toBeTruthy();
  expect(screen.getAllByTitle("收藏")).toHaveLength(3);
  fireEvent.click(button("打开模板目录"));
  await screen.findByText(work.name);
  expect(screen.getByRole("dialog", { name: "模板目录" })).toBeTruthy();
  close();
  view.rerender(section({ ...api, loadTemplateDetail: undefined }));
  expect(screen.queryByRole("button", { name: /^打开/ })).toBeNull();
});

it("distinguishes loading, failure, empty and fresh results across catalog openings", async () => {
  const api = createApi();
  const pending = Promise.withResolvers<QuickTemplateSummary[]>();
  const error = new Error("offline");
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  api.loadCatalogTemplates.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([]);
  render(section(api));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Pick one")).toBeTruthy();
  expect(screen.getByText("Browse")).toBeTruthy();
  open("catalog");
  expect(events.templateCatalogOpened).toHaveBeenCalledWith({ mode: "quick" });
  expect(screen.getByRole("dialog", { name: "Catalog" }).querySelector("svg.animate-spin")).toBeTruthy();
  expect(screen.queryByText("暂无可用模板")).toBeNull();
  await act(async () => pending.reject(error));
  expect(log.mock.calls).toEqual([[error]]);
  expect(screen.getByText(failureText)).toBeTruthy();
  expect(screen.queryByText("暂无可用模板")).toBeNull();
  close();
  expect(screen.queryByRole("dialog")).toBeNull();
  open("catalog");
  await screen.findByText("暂无可用模板");
  expect(screen.queryByText(failureText)).toBeNull();
  close();
  open("catalog");
  await screen.findByText(work.name);
  expect(screen.getAllByText("使用")).toHaveLength(2);
  expect(api.loadCatalogTemplates).toHaveBeenCalledTimes(3);
});

it.each(["catalog", "my"] as const)("searches and applies a %s result with source-specific reporting", async source => {
  const api = createApi();
  const selected = source === "catalog" ? work : mine;
  const config = { template: source === "catalog" ? "full" : "standard" };
  const detail = Promise.withResolvers<{ name: string; kind: "config"; config: typeof config }>();
  api.loadTemplateDetail.mockReturnValueOnce(detail.promise);
  render(section(api));
  expect(screen.getAllByRole("button", { name: /^打开/ }).map(b => b.getAttribute("aria-label")))
    .toEqual(["打开Catalog", "打开我的模板"]);
  expect(screen.getByText("选择并应用您上传的配置模板")).toBeTruthy();
  expect(screen.getByText("从我的模板选择")).toBeTruthy();
  open(source);
  await screen.findByText(selected.name);
  expect(api.loadMyTemplates).toHaveBeenCalledTimes(source === "my" ? 1 : 0);
  expect(api.loadCatalogTemplates).toHaveBeenCalledTimes(source === "catalog" ? 1 : 0);
  expect(events.templateCatalogOpened).toHaveBeenCalledTimes(source === "catalog" ? 1 : 0);
  vi.useFakeTimers();
  search("missing");
  expect(screen.getByText("暂无可用模板")).toBeTruthy();
  expect(screen.queryByText(uploadHint)).toBeNull();
  search(source === "catalog" ? " VPN " : " saved ");
  expect(screen.getByText(selected.name)).toBeTruthy();
  expect(screen.queryByText(yaml.name)).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(events.templateSearchCompleted.mock.calls).toEqual([[{ source, resultCount: 1 }]]);
  vi.useRealTimers();
  const use = button("使用");
  fireEvent.click(use);
  expect(use.hasAttribute("disabled")).toBe(true);
  expect(api.loadTemplateDetail).toHaveBeenCalledWith(selected.id);
  await act(async () => detail.resolve({ kind: "config", name: selected.name, config }));
  expect(env.store.applyTemplateConfig).toHaveBeenCalledWith(config, selected.id);
  expect(events.templateApplied).toHaveBeenCalledWith({ source, kind: "config", result: "success" });
  expect(env.toast).toHaveBeenCalledWith({ title: "已应用模板：" + selected.name, variant: "success" });
  expect(screen.queryByRole("dialog")).toBeNull();
  open(source);
  await screen.findByText(selected.name);
  expect(query()).toHaveProperty("value", "");
  expect(screen.getAllByText("使用").every(btn => !btn.hasAttribute("disabled"))).toBe(true);
});

it.each(["catalog", "my"] as const)("keeps %s open for unsupported formats, missing details and network errors", async source => {
  const api = createApi();
  const error = new Error("offline");
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  api.loadCatalogTemplates.mockResolvedValue([yaml]);
  api.loadTemplateDetail.mockResolvedValueOnce({ kind: "yaml" }).mockResolvedValueOnce({ kind: "unknown" })
    .mockResolvedValueOnce(null).mockRejectedValueOnce(error);
  render(section(api));
  open(source);
  await screen.findByText("使用");
  for (const kind of ["yaml", "unknown"]) {
    await apply();
    expect(events.templateApplied).toHaveBeenLastCalledWith({ source, kind, result: "validationError" });
    expect(env.toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "warning" }));
  }
  await apply();
  expect(events.templateApplied).toHaveBeenLastCalledWith({ source, kind: "unknown", result: "runtimeError" });
  expect(env.toast).toHaveBeenLastCalledWith({ title: "获取模板失败", variant: "destructive" });
  await apply();
  expect(env.toast).toHaveBeenLastCalledWith({ title: "应用模板失败，请稍后重试", variant: "destructive" });
  expect(log.mock.calls).toEqual([["Apply template error:", error]]);
  expect(env.store.applyTemplateConfig).not.toHaveBeenCalled();
  expect(button("使用").hasAttribute("disabled")).toBe(false);
});

it("accepts unnamed results, filters absent descriptions and stops if the detail loader disappears", async () => {
  const api = createApi();
  const loadCatalogTemplates = vi.fn().mockResolvedValue([work, { id: "blank", name: "" }]);
  const templates = { ...api, loadCatalogTemplates };
  api.loadTemplateDetail.mockResolvedValueOnce({ kind: "config", name: "", config: { template: "full" } });
  const view = render(section(templates));
  open("catalog");
  await screen.findByText(work.name);
  search("groups");
  expect(screen.getAllByText("使用")).toHaveLength(1);
  view.rerender(section({ ...templates, loadTemplateDetail: undefined }));
  await apply();
  expect(api.loadTemplateDetail).not.toHaveBeenCalled();
  expect(env.store.applyTemplateConfig).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).toBeTruthy();
  view.rerender(section(templates));
  search("");
  fireEvent.click(screen.getAllByText("使用")[1]);
  expect(screen.getAllByText("使用")).toHaveLength(1);
  await screen.findByRole("button", { name: "打开Catalog" });
  expect(env.store.applyTemplateConfig).toHaveBeenCalledWith({ template: "full" }, "blank");
  expect(env.toast).toHaveBeenCalledWith({ title: "已应用模板：未命名模板", variant: "success" });
});

it("leaves the personal picker usable after cancelling replacement of local edits", async () => {
  env.store.builtinRuleEdits = { "module:ai:openai": { enabled: false } };
  env.confirm.mockResolvedValueOnce(false);
  const api = createApi();
  api.loadTemplateDetail.mockResolvedValueOnce({ kind: "config", config: { builtinRuleEdits: {} } });
  render(section(api));
  open("my");
  await screen.findByText(mine.name);
  await apply();
  expect(env.confirm).toHaveBeenCalledOnce();
  expect(env.store.applyTemplateConfig).not.toHaveBeenCalled();
  expect(events.templateApplied).not.toHaveBeenCalled();
  expect(env.toast).not.toHaveBeenCalled();
  expect(button("使用").hasAttribute("disabled")).toBe(false);
});

it("shows the upload link only for an empty personal list with a configured destination", async () => {
  const api = createApi();
  const error = new Error("offline");
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  api.loadMyTemplates.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockRejectedValueOnce(error);
  const view = render(section(api));
  open("my");
  await screen.findByText(uploadHint);
  expect(screen.queryByRole("link")).toBeNull();
  close();
  const upload = { href: "/templates?upload=1", onOpen: vi.fn() };
  view.rerender(section(api, upload));
  open("my");
  await screen.findByText(uploadHint);
  expect(screen.queryByText("暂无可用模板")).toBeNull();
  const link = screen.getByRole("link", { name: "上传模板" });
  expect(link.getAttribute("href")).toBe(upload.href);
  expect(link.classList.contains("bg-btn-outline")).toBe(true);
  expect(link.classList.contains("h-8")).toBe(true);
  link.addEventListener("click", e => e.preventDefault(), { once: true });
  fireEvent.click(link);
  expect(upload.onOpen).toHaveBeenCalledOnce();
  close();
  open("my");
  await screen.findByText(failureText);
  expect(log.mock.calls).toEqual([[error]]);
  expect(screen.queryByText(uploadHint)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});

it("drops late success and failure after closing and ignores late details", async () => {
  const api = createApi();
  const original = Promise.withResolvers<QuickTemplateSummary[]>();
  const retry = Promise.withResolvers<QuickTemplateSummary[]>();
  const detail = Promise.withResolvers<{ kind: "config"; config: object }>();
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const late = new Error("late");
  api.loadCatalogTemplates.mockReturnValueOnce(original.promise).mockReturnValueOnce(retry.promise);
  api.loadTemplateDetail.mockReturnValueOnce(detail.promise);
  render(section(api));
  open("catalog");
  close();
  open("catalog");
  close();
  open("my");
  await screen.findByText(mine.name);
  await act(async () => original.resolve([work]));
  expect(screen.queryByText(work.name)).toBeNull();
  await act(async () => retry.reject(late));
  expect(log.mock.calls).toEqual([[late]]);
  expect(screen.queryByText(failureText)).toBeNull();
  expect(screen.getByText(mine.name)).toBeTruthy();
  fireEvent.click(button("使用"));
  expect(api.loadTemplateDetail).toHaveBeenCalledWith(mine.id);
  close();
  await act(async () => detail.resolve({ kind: "config", config: {} }));
  expect(env.store.applyTemplateConfig).not.toHaveBeenCalled();
  expect(events.templateApplied).not.toHaveBeenCalled();
  expect(env.toast).not.toHaveBeenCalled();
});

it("uses default stats, updates the target only and preserves counts on a malformed toggle", async () => {
  const api = createApi();
  api.loadBuiltinTemplateEngagement.mockResolvedValue({ minimal });
  api.toggleTemplateEngagement.mockResolvedValueOnce({ isEngaged: false, engagementCount: "bad" });
  render(section(api));
  await screen.findByText("7");
  expect(api.loadBuiltinTemplateEngagement).toHaveBeenCalledWith(["builtin-minimal", "builtin-standard", "builtin-full"]);
  expect(counts()).toEqual(["7", "0", "0"]);
  expect(like().querySelector("svg.fill-current")).toBeTruthy();
  await toggle();
  expect(like().querySelector("svg.fill-current")).toBeNull();
  expect(counts()).toEqual(["7", "0", "0"]);
  await toggle();
  expect(counts()).toEqual(["8", "0", "0"]);
  expect(api.toggleTemplateEngagement.mock.calls).toEqual([["builtin-minimal"], ["builtin-minimal"]]);
  expect(events.templateEngagementToggled.mock.calls).toEqual([
    [{ source: "builtin", engaged: false }], [{ source: "builtin", engaged: true }],
  ]);
  expect(env.store.setTemplate).not.toHaveBeenCalled();
});

it("keeps the current user's stats on a late result or failure and blocks missing ids and guest clicks", async () => {
  const api = createApi();
  const pending = Promise.withResolvers<object>();
  api.loadBuiltinTemplateEngagement.mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ minimal: { ...minimal, id: "" } }).mockRejectedValueOnce(new Error("offline"));
  const view = render(section(api));
  env.user = { id: "bob" };
  view.rerender(section(api));
  await screen.findByText("7");
  await act(async () => pending.resolve({}));
  expect(counts()).toEqual(["7", "0", "0"]);
  await toggle();
  expect(api.toggleTemplateEngagement).not.toHaveBeenCalled();
  env.user = null;
  await act(async () => { view.rerender(section(api)); });
  const disabled = screen.getAllByTitle("Login first")[0];
  expect(disabled.hasAttribute("disabled")).toBe(true);
  expect(disabled.textContent).toBe("7");
  fireEvent.click(disabled);
  expect(api.toggleTemplateEngagement).not.toHaveBeenCalled();
  expect(api.loadBuiltinTemplateEngagement).toHaveBeenCalledTimes(3);
  expect(env.toast).not.toHaveBeenCalled();
});

it("preserves zero defaults and reports a failed engagement action", async () => {
  const api = createApi();
  api.toggleTemplateEngagement.mockRejectedValueOnce(new Error("failed"));
  render(section(api));
  await toggle();
  expect(counts()).toEqual(["0", "0", "0"]);
  expect(api.toggleTemplateEngagement).toHaveBeenCalledWith("builtin-minimal");
  expect(events.templateEngagementToggled).not.toHaveBeenCalled();
  expect(env.toast).toHaveBeenCalledWith({ title: "操作失败", variant: "destructive" });
});
