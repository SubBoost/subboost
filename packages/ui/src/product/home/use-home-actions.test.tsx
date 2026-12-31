// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProductInteractionAdapterProvider } from "@subboost/ui/product/interactions";
import type { SubscriptionSource } from "@subboost/ui/store/config-store";
import { useHomeActions } from "./use-home-actions";

const mocks = vi.hoisted(() => ({ getState: vi.fn(), toast: vi.fn() }));
vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: { getState: mocks.getState } }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));

type Options = Parameters<typeof useHomeActions>[0];
const edited = { name: "Edited", type: "direct" } as const;
const pending: SubscriptionSource = { id: "draft", type: "yaml", content: "proxies: []", parsed: false };
const imported = { ...pending, parsed: true, lastParsedContent: pending.content };
const empty = { ...pending, id: "empty", content: "  " };

function setup(overrides: Partial<Options> = {}) {
  const events = { configDownloaded: vi.fn(), configGenerated: vi.fn(), sourceImported: vi.fn() };
  const options: Options = {
    generatedYaml: "mode: rule", generatedYamlError: null, appliedTemplateId: "template-1",
    recordConfigDownload: vi.fn(), storeSources: [], nodes: [], clearNodes: vi.fn(),
    parseMultipleSources: vi.fn(async () => {}), generateConfig: vi.fn(() => "mode: changed"),
    ...overrides,
  };
  const state = {
    sources: options.storeSources, nodes: options.nodes, template: "minimal", generatedYamlError: options.generatedYamlError,
    customRules: [] as { id: string }[], customProxyGroups: [] as { id: string }[],
    dnsYaml: "", listenerPorts: {} as Record<string, unknown>,
  };
  mocks.getState.mockReturnValue(state);
  const view = renderHook(useHomeActions, {
    initialProps: options,
    wrapper: ({ children }) => (
      <ProductInteractionAdapterProvider adapter={events}>{children}</ProductInteractionAdapterProvider>
    ),
  });
  return { ...view, state, events, options };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("uses the latest YAML and template, then removes the temporary download link", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-05T17:00:00Z"));
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:config");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const { state, result, rerender, options, events } = setup({ generatedYaml: "" });
  act(() => result.current.handleDownload("quick"));
  rerender({ ...options, generatedYaml: "invalid", generatedYamlError: "bad yaml" });
  act(() => result.current.handleDownload("advanced"));
  expect(create).not.toHaveBeenCalled();
  expect(options.recordConfigDownload).not.toHaveBeenCalled();
  expect(events.configDownloaded).not.toHaveBeenCalled();

  state.nodes = [edited, { name: "Another", type: "direct" }];
  rerender({ ...options, generatedYaml: "mode: rule", appliedTemplateId: "template-2" });
  act(() => result.current.handleDownload("quick"));
  expect(options.recordConfigDownload).toHaveBeenCalledWith("template-2");
  expect(events.configDownloaded).toHaveBeenCalledWith({ mode: "quick", nodeCount: 2, templateType: "minimal" });
  const file = create.mock.calls[0][0];
  if (!(file instanceof File)) throw new Error("Expected a YAML file");
  expect(file.name).toBe("clash-config-20260606.yaml");
  expect(await file.text()).toBe("mode: rule");
  const link = document.querySelector("a[download]");
  expect(link?.getAttribute("href")).toBe("blob:config");
  expect(link?.getAttribute("download")).toBe(file.name);
  expect(click.mock.contexts[0]).toBe(link);
  vi.advanceTimersByTime(99);
  expect(link?.isConnected).toBe(true);
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(link?.isConnected).toBe(false);
  expect(revoke).toHaveBeenCalledWith("blob:config");
});

it("protects edited nodes instead of automatically re-importing changed sources", async () => {
  const { result, options, events } = setup({ nodes: [edited], storeSources: [pending] });
  expect(result.current.hasValidSources).toBe(true);
  await act(() => result.current.handleGenerate("advanced"));
  expect(options.generateConfig).toHaveBeenCalledTimes(1);
  expect(options.clearNodes).not.toHaveBeenCalled();
  expect(options.parseMultipleSources).not.toHaveBeenCalled();
  expect(mocks.toast).toHaveBeenCalledWith({
    title: "已生成配置（存在待导入源）",
    description: "当前配置仅基于已导入的节点生成。请先点击每条源右侧 ✅ 导入，再重新生成配置。",
    variant: "info",
  });
  expect(events.configGenerated).toHaveBeenCalledWith(expect.objectContaining({ mode: "advanced", result: "success" }));
});

it("counts nonblank sources and tracks the current settings for changed and unchanged drafts", async () => {
  const { result, rerender, events, options, state } = setup({ nodes: [edited], storeSources: [imported, empty] });
  state.template = "full";
  state.nodes = [edited, { name: "Second", type: "direct" }];
  state.customRules = [{ id: "rule" }];
  state.customProxyGroups = [{ id: "group" }];
  state.dnsYaml = "nameserver: []";
  state.listenerPorts = { mixed: 7890, invalid: "7891" };
  await act(() => result.current.handleGenerate("quick"));
  expect(mocks.toast).toHaveBeenCalledWith({ title: "已生成配置", variant: "success" });
  expect(events.configGenerated).toHaveBeenCalledWith({
    mode: "quick", result: "success", sourceCount: 1, nodeCount: 2, templateType: "full",
    hasCustomRules: true, hasCustomProxyGroups: true, hasDnsYaml: true, hasListenerPorts: true,
  });
  rerender({ ...options, generatedYaml: "mode: changed" });
  await act(() => result.current.handleGenerate("advanced"));
  expect(mocks.toast).toHaveBeenLastCalledWith({ title: "配置未变化", variant: "info" });
  expect(options.parseMultipleSources).not.toHaveBeenCalled();
});

it.each([true, false])("reports validation errors after generation with existing nodes = %s", async (hasNodes) => {
  const { result, state, events, options } = setup({ nodes: hasNodes ? [edited] : [] });
  state.generatedYamlError = "dns yaml invalid";
  await act(() => result.current.handleGenerate("quick"));
  expect(options.generateConfig).toHaveBeenCalledTimes(1);
  expect(mocks.toast).toHaveBeenCalledWith({
    title: "基础和 DNS 配置有错误", description: "dns yaml invalid", variant: "destructive",
  });
  expect(events.configGenerated).toHaveBeenCalledWith(expect.objectContaining({ mode: "quick", result: "validationError" }));
});

it("imports only pending sources and matches results by id even when the store changes order", async () => {
  const remote: SubscriptionSource = {
    id: "remote", type: "url", content: "https://local.subboost.test/sub", useProxyProviders: true,
  };
  const failed = { ...pending, id: "failed" };
  const removed = { ...pending, id: "removed" };
  const parse = vi.fn(async (): Promise<void> => {
    state.sources = [
      { ...failed, error: "fetch failed" }, { ...remote, parsed: true, nodeCount: 0 },
      { ...pending, parsed: true, nodeCount: 2 }, empty,
    ];
    state.nodes = [edited, { name: "Another", type: "direct" }];
  });
  const { result, events, state, options } = setup({
    storeSources: [pending, empty, remote, failed, removed], parseMultipleSources: parse,
  });
  await act(() => result.current.handleGenerate("quick"));
  expect(options.clearNodes).toHaveBeenCalledBefore(parse);
  expect(parse).toHaveBeenCalledWith([pending, remote, failed, removed]);
  const base = { mode: "quick", sourceType: "yaml", sourceCount: 3, nodeCount: 0, usesProxyProvider: false };
  expect(events.sourceImported.mock.calls).toEqual([
    [{ ...base, result: "success", nodeCount: 2 }],
    [{ ...base, result: "success", sourceType: "url", usesProxyProvider: true }],
    [{ ...base, result: "runtimeError" }],
    [{ ...base, result: "validationError" }],
  ]);
  expect(mocks.toast).toHaveBeenCalledWith({ title: "已导入并生成配置（2 节点）", variant: "success" });
  expect(events.configGenerated).toHaveBeenCalledWith(expect.objectContaining({ mode: "quick", result: "success" }));
});

it("warns when importing yields no nodes", async () => {
  const { result, events } = setup({ storeSources: [pending] });
  await act(() => result.current.handleGenerate("quick"));
  expect(mocks.toast).toHaveBeenCalledWith({ title: "未解析到有效节点", variant: "warning" });
  expect(events.configGenerated).toHaveBeenCalledWith(expect.objectContaining({ mode: "quick", result: "runtimeError" }));
});

it("records the latest source state and propagates the import failure", async () => {
  const error = new Error("fetch failed");
  const parse = vi.fn(async (): Promise<void> => {
    state.sources = [{ ...pending, content: " " }];
    throw error;
  });
  const { result, events, state } = setup({ storeSources: [pending], parseMultipleSources: parse });
  await expect(result.current.handleGenerate("advanced")).rejects.toBe(error);
  expect(events.sourceImported).toHaveBeenCalledWith(expect.objectContaining({ mode: "advanced", result: "noInput" }));
  expect(events.configGenerated).toHaveBeenCalledWith(expect.objectContaining({ mode: "advanced", result: "runtimeError" }));
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("allows generation without nodes and distinguishes empty drafts from already imported sources", async () => {
  const { result, options, rerender, events, state } = setup({ storeSources: [empty], generatedYaml: "mode: changed" });
  expect(result.current.hasValidSources).toBe(false);
  await act(() => result.current.handleGenerate("advanced"));
  expect(mocks.toast).toHaveBeenCalledWith({ title: "配置未变化", variant: "info" });
  expect(events.configGenerated).toHaveBeenCalledWith(expect.objectContaining({ mode: "advanced", result: "noInput" }));
  state.sources = [imported];
  rerender({ ...options, storeSources: state.sources, generatedYaml: "mode: old" });
  expect(result.current.hasValidSources).toBe(true);
  await act(() => result.current.handleGenerate("quick"));
  expect(mocks.toast).toHaveBeenLastCalledWith({ title: "已生成配置", variant: "success" });
  expect(events.configGenerated).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "quick", result: "success" }));
  expect(options.generateConfig).toHaveBeenCalledTimes(2);
  expect(options.parseMultipleSources).not.toHaveBeenCalled();
});
