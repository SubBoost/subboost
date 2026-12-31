// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { useUIStore } from "@subboost/ui/store/ui-store";
import { getActiveProductApiAdapter } from "@subboost/ui/product/api-adapter";
import { getActiveProductInteractionAdapter } from "@subboost/ui/product/interactions";
import type { HomeLayout } from "./home-layout";
import { HomeSurface, type HomeSurfaceAdapter } from "./home-surface";

const mocks = vi.hoisted(() => ({
  user: null as { id: string; aiAssistantEnabled: boolean; saveRequirementSatisfied: boolean } | null,
  fetchUser: vi.fn<() => Promise<void>>(),
  scope: vi.fn(), consume: vi.fn(), load: vi.fn(() => false),
  params: new URLSearchParams(),
  generate: vi.fn(() => "mode: rule"), reset: vi.fn(), toast: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useSearchParams: () => mocks.params }));
vi.mock("@subboost/ui/store/user-store", () => ({
  useUserStore: () => ({ user: mocks.user, fetchUser: mocks.fetchUser, clearUser: vi.fn() }),
}));
vi.mock("@subboost/ui/store/config-store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@subboost/ui/store/config-store")>(),
  setConfigDraftUserScope: mocks.scope,
}));
vi.mock("@subboost/ui/store/config-store/auth-handoff", () => ({ consumeAuthConfigHandoff: mocks.consume }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));
vi.mock("./use-editing-subscription-loader", () => ({ useEditingSubscriptionLoader: mocks.load }));
vi.mock("./home-layout", () => ({
  HomeLayout: (p: ComponentProps<typeof HomeLayout>) => (
    <section>
      {p.noticeSlot}
      {p.renderAnnouncement?.({ placement: "home", authChecked: p.authChecked, user: p.user })}
      {p.saveRequirementSlot}
      <p>{p.generatedYaml}</p>
      <p>{p.authChecked ? "checked" : "checking"}</p>
      <p>{p.showAiColumn ? "AI" : "basic"}</p>
      <p>{p.editSubscriptionId}</p>
      {p.subscription.subscriptionDialog && <p>{p.subscription.subscriptionName}</p>}
      <button disabled={!p.hasValidSources} onClick={() => p.handleGenerate("quick")}>Generate</button>
      <button onClick={() => p.handleDownload("advanced")}>Download</button>
      <button onClick={() => p.subscription.handleGenerateSubscription("quick")}>Save</button>
      <a href={p.templateUploadHref ?? undefined} onClick={(event) => {
        event.preventDefault();
        p.onTemplateUploadOpen?.();
      }}>Upload</a>
    </section>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: "user-1", aiAssistantEnabled: true, saveRequirementSatisfied: false };
  mocks.params = new URLSearchParams("editSubscriptionId=sub-1");
  mocks.fetchUser.mockResolvedValue(undefined);
  mocks.consume.mockReturnValue(null);
  useUIStore.getState().setEditingSubscription({
    id: "sub-1", name: "Existing", token: "sample", autoUpdateInterval: null, smartNodeMatchingEnabled: true,
  });
  useConfigStore.setState({
    generatedYaml: "proxies: []", nodes: [{ name: "Edited", type: "direct" }],
    sources: [{ id: "s1", type: "url", content: "https://local.subboost.test/sub" }],
    appliedTemplateId: "builtin:minimal", template: "minimal", generateConfig: mocks.generate, reset: mocks.reset,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useUIStore.setState(useUIStore.getInitialState());
  useConfigStore.setState(useConfigStore.getInitialState());
  useConfigStore.persist.clearStorage();
});

it("checks auth before opening save and passes the edited subscription through the adapter", async () => {
  const update = vi.spyOn(useConfigStore, "setState");
  const productApi = { sourceImport: { importSource: vi.fn() } };
  const interactions = { configGenerated: vi.fn(), subscriptionLinkIntent: vi.fn(), saveRequirementAccepted: vi.fn() };
  const acceptSaveRequirement = vi.fn(async () => new Response(null, { status: 204 }));
  const ready = vi.fn();
  const upload = vi.fn();
  const loadSubscription = vi.fn();
  const adapter: HomeSurfaceAdapter = {
    productApi, interactions, onAuthenticatedUserReady: ready,
    loadSubscription, loginHref: "/main-login", subscription: { loginHref: "/login", acceptSaveRequirement },
    templateUploadHref: "/templates/upload", onTemplateUploadOpen: upload,
    renderNotice: ({ user, showAiColumn }) => <p>{user?.id} {String(showAiColumn)}</p>,
    renderAnnouncement: ({ placement, authChecked }) => authChecked && <p>{placement}</p>,
    renderSaveRequirementDialog: ({ open, onOpenChange, onAccept }) => open && (
      <div role="dialog">
        <button onClick={onAccept}>Accept</button>
        <button onClick={() => onOpenChange(false)}>Cancel</button>
      </div>
    ),
  };
  const { unmount } = render(<HomeSurface adapter={adapter} />);
  expect(screen.getByText("checking")).toBeTruthy();
  expect(ready).not.toHaveBeenCalled();
  expect(mocks.load).toHaveBeenCalledWith(expect.objectContaining({ authChecked: false }));
  fireEvent.click(screen.getByText("Save"));
  expect(interactions.subscriptionLinkIntent).toHaveBeenCalledWith({ mode: "quick", result: "blockedAuth" });
  expect(screen.queryByRole("dialog")).toBeNull();

  await screen.findByText("checked");
  expect(mocks.fetchUser).toHaveBeenCalledTimes(1);
  expect(ready).toHaveBeenCalledWith({ user: mocks.user });
  expect(mocks.scope).toHaveBeenCalledWith("user-1");
  expect(mocks.consume).toHaveBeenCalledTimes(1);
  expect(update).not.toHaveBeenCalled();
  expect(getActiveProductApiAdapter()).toBe(productApi);
  expect(getActiveProductInteractionAdapter()).toBe(interactions);
  expect(mocks.load).toHaveBeenLastCalledWith(expect.objectContaining({
    editSubscriptionId: "sub-1", hasEditingSubscription: true, loginHref: "/main-login",
    loadSubscription, authChecked: true, userId: "user-1",
  }));
  for (const text of ["user-1 true", "AI", "sub-1", "home", "proxies: []"]) expect(screen.getByText(text)).toBeTruthy();
  const link = screen.getByRole("link", { name: "Upload" });
  expect(link.getAttribute("href")).toBe("/templates/upload");
  fireEvent.click(link);
  expect(upload).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Generate"));
  expect(mocks.generate).toHaveBeenCalledTimes(1);
  expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "已生成配置（存在待导入源）" }));
  expect(interactions.configGenerated).toHaveBeenCalledWith(expect.objectContaining({
    mode: "quick", result: "success", sourceCount: 1, nodeCount: 1,
  }));
  fireEvent.click(screen.getByText("Save"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(acceptSaveRequirement).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Save"));
  fireEvent.click(screen.getByText("Accept"));
  await screen.findByText("Existing");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(acceptSaveRequirement).toHaveBeenCalledTimes(1);
  expect(interactions.saveRequirementAccepted).toHaveBeenCalledTimes(1);
  expect(mocks.fetchUser).toHaveBeenCalledTimes(2);
  unmount();
  expect(getActiveProductApiAdapter()).not.toBe(productApi);
  expect(getActiveProductInteractionAdapter()).not.toBe(interactions);
});

it("records the applied template when downloading from the layout", async () => {
  const recordConfigDownload = vi.fn();
  render(<HomeSurface adapter={{ recordConfigDownload }} />);
  await screen.findByText("checked");
  vi.useFakeTimers();
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  fireEvent.click(screen.getByText("Download"));
  expect(recordConfigDownload).toHaveBeenCalledWith("builtin:minimal");
  vi.advanceTimersByTime(100);
});

it("keeps guest scope and uses the subscription login fallback after a failed auth check", async () => {
  mocks.user = null;
  mocks.fetchUser.mockRejectedValueOnce(new Error("offline"));
  const ready = vi.fn();
  const update = vi.spyOn(useConfigStore, "setState");
  render(<HomeSurface adapter={{
    subscription: { loginHref: "/subscription-login" }, onAuthenticatedUserReady: ready,
    renderNotice: ({ user, showAiColumn }) => <p>{String(user)} {String(showAiColumn)}</p>,
  }} />);
  await screen.findByText("checked");
  expect(screen.getByText("null false")).toBeTruthy();
  expect(screen.getByText("basic")).toBeTruthy();
  expect(mocks.load).toHaveBeenLastCalledWith(expect.objectContaining({
    loginHref: "/subscription-login", authChecked: true, userId: null,
  }));
  expect(mocks.scope).toHaveBeenCalledWith(null);
  expect(ready).not.toHaveBeenCalled();
  expect(mocks.consume).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

it("restores the signed-in draft after selecting its scope and discards transient data", async () => {
  const nodes = [{ name: "Restored", type: "direct" }];
  useConfigStore.setState({
    testInterval: 123, parseErrors: ["old"], isLoading: true, generatedYamlError: "old", history: ["old"], historyIndex: 0,
  });
  mocks.consume.mockReturnValueOnce({ nodes, generatedYaml: "old" });
  render(<HomeSurface />);
  await screen.findByText("checked");
  expect(mocks.scope).toHaveBeenCalledBefore(mocks.consume);
  expect(useConfigStore.getState()).toMatchObject({
    nodes, testInterval: 123, parseErrors: [], isLoading: false, generatedYaml: "",
    generatedYamlError: null, history: [], historyIndex: -1,
  });
  expect(mocks.generate).toHaveBeenCalledTimes(1);
  expect(mocks.consume).toHaveBeenCalledTimes(1);
});

it("waits for auth before clearing a new draft and its edit context", async () => {
  mocks.params = new URLSearchParams("newSubscription=1");
  render(<HomeSurface />);
  expect(mocks.reset).not.toHaveBeenCalled();
  expect(useUIStore.getState().editingSubscription?.name).toBe("Existing");
  await waitFor(() => expect(useUIStore.getState().editingSubscription).toBeNull());
  expect(mocks.reset).toHaveBeenCalledTimes(1);
  expect(mocks.generate).toHaveBeenCalledTimes(1);
});

it("ignores a superseded auth check until the replacement finishes", async () => {
  let finish = () => {};
  const first = new Promise<void>((resolve) => { finish = resolve; });
  mocks.fetchUser.mockReturnValueOnce(first);
  const ready = vi.fn();
  const adapter = { onAuthenticatedUserReady: ready };
  const view = render(<HomeSurface adapter={adapter} />);
  let complete = () => {};
  const second = new Promise<void>((resolve) => { complete = resolve; });
  const original = mocks.fetchUser;
  mocks.fetchUser = vi.fn(() => second);
  try {
    view.rerender(<HomeSurface adapter={adapter} />);
    await act(async () => { finish(); await first; });
    expect(screen.getByText("checking")).toBeTruthy();
    expect(ready).not.toHaveBeenCalled();
    await act(async () => { complete(); await second; });
    expect(ready).toHaveBeenCalledTimes(1);
  } finally {
    mocks.fetchUser = original;
  }
});
