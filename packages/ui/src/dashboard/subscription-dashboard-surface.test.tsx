// @vitest-environment happy-dom
import type { ComponentProps, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubscriptionDashboardSurface, type DashboardSurfaceAdapter } from "./subscription-dashboard-surface";
import type { RefreshSubscriptionResponse, Subscription, SubscriptionLink } from "./dashboard-types";

const user = {
  id: "user-1",
  name: "Alice",
  isAdmin: false,
  templateCount: 1,
  quota: { maxSubscriptions: 3, maxNodesPerSubscription: 100, maxCustomTemplates: 5, maxImportSourcesPerType: 2 },
};
const store = { user: user as typeof user | null, isLoading: false, fetchUser: vi.fn() };
const dialogs = vi.hoisted(() => ({
  confirm: vi.fn<() => Promise<boolean>>(),
  toast: vi.fn<(message: { title: string; variant?: string; description?: ReactNode }) => void>(),
}));

vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => store }));
vi.mock("@subboost/ui/components/ui/confirm-dialog", () => ({ confirmDialog: dialogs.confirm }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: dialogs.toast }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => <a {...props} /> }));

const primary: Subscription = {
  id: "sub-1",
  name: "Primary",
  token: "token-1",
  subscriptionUrl: "https://local.subboost.test/sub/1",
  isPrimary: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  lastAccessedAt: null,
  lastUpdatedAt: "2026-01-02T00:00:00.000Z",
  autoUpdateInterval: 86400,
  smartNodeMatchingEnabled: true,
  autoUpdateState: {
    externalFailureCount: 0, failureSourceState: null, lastFailedAt: null, lastAttemptedAt: null,
    nodeQuotaFailureCount: 0, lastNodeQuotaExceededAt: null, lastNodeQuotaActual: null, lastNodeQuotaLimit: null,
    disabledAt: null, disabledReason: null, disabledPreviousInterval: null,
  },
};
const sibling: Subscription = {
  ...primary, id: "sub-2", name: "Sibling", token: "token-2",
  subscriptionUrl: "https://local.subboost.test/sub/2", isPrimary: false,
};
const disabledAt = "2026-01-03T00:00:00.000Z";
const disabled: Subscription = {
  ...sibling, name: "Disabled", autoUpdateInterval: null,
  autoUpdateState: { ...primary.autoUpdateState, disabledAt, disabledReason: "fetch_failed", externalFailureCount: 3 },
};
const warning: Subscription = {
  ...primary,
  autoUpdateState: {
    ...primary.autoUpdateState, nodeQuotaFailureCount: 2,
    lastNodeQuotaExceededAt: disabledAt, lastNodeQuotaActual: 120, lastNodeQuotaLimit: 100,
  },
};
const quotaDisabled: Subscription = {
  ...warning, name: "Quota", autoUpdateInterval: null,
  autoUpdateState: {
    ...warning.autoUpdateState, nodeQuotaFailureCount: 3, disabledAt,
    disabledReason: "节点数连续超过配额", disabledPreviousInterval: 86400,
  },
};

function adapter(rows: Subscription[] = [primary]) {
  return {
    fetchSubscriptions: vi.fn<DashboardSurfaceAdapter["fetchSubscriptions"]>().mockResolvedValue(rows),
    refreshSubscription: vi.fn<DashboardSurfaceAdapter["refreshSubscription"]>().mockResolvedValue({ refreshableSourceCount: 1 }),
    deleteSubscription: vi.fn<DashboardSurfaceAdapter["deleteSubscription"]>().mockResolvedValue(undefined),
    duplicateSubscription: vi.fn<DashboardSurfaceAdapter["duplicateSubscription"]>().mockResolvedValue(sibling),
    updateSubscriptionSettings: vi.fn<DashboardSurfaceAdapter["updateSubscriptionSettings"]>().mockResolvedValue(undefined),
  };
}

async function load(api: DashboardSurfaceAdapter = adapter()) {
  const view = render(<SubscriptionDashboardSurface adapter={api} />);
  await screen.findAllByTitle("订阅设置（改名 / 自动更新）");
  return view;
}

function openSettings(index = 0) {
  fireEvent.click(screen.getAllByTitle("订阅设置（改名 / 自动更新）")[index]);
  return within(screen.getByRole("dialog", { name: "订阅设置" }));
}

function change(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
}

function expectFailure(title: string) {
  expect(dialogs.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title, variant: "destructive" }));
}

const originalExec = Object.getOwnPropertyDescriptor(document, "execCommand");
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(store, { user, isLoading: false });
  dialogs.confirm.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalExec) Object.defineProperty(document, "execCommand", originalExec);
  else Reflect.deleteProperty(document, "execCommand");
  localStorage.clear();
});

describe("subscription dashboard", () => {
  it("waits for identity, then prompts guests without loading subscriptions", () => {
    store.user = null;
    store.isLoading = true;
    const api = adapter();
    const view = render(<SubscriptionDashboardSurface adapter={api} />);
    expect(store.fetchUser).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("请先登录")).toBeNull();
    expect(screen.queryByText("订阅配额")).toBeNull();
    store.isLoading = false;
    view.rerender(<SubscriptionDashboardSurface adapter={api} />);
    expect(screen.getByText("请先登录")).toBeTruthy();
    expect(screen.getByRole("link", { name: "登录" }).getAttribute("href")).toBe("/login");
    view.rerender(<SubscriptionDashboardSurface adapter={{ ...api, loginHref: "/sign-in" }} />);
    expect(screen.getByRole("link", { name: "登录" }).getAttribute("href")).toBe("/sign-in");
    expect(api.fetchSubscriptions).not.toHaveBeenCalled();
  });

  it("shows empty stats and adapter slots after the list loads", async () => {
    const pending = Promise.withResolvers<Subscription[]>();
    const api = {
      ...adapter(), fetchSubscriptions: vi.fn(() => pending.promise),
      newSubscriptionHref: "/new", templatesHref: "/templates", settingsHref: "/settings",
      settingsTitle: "设置", settingsDescription: "账户选项",
      renderAnnouncement: vi.fn(() => <aside>Announcement</aside>),
      renderHeaderActions: () => <span>Header action</span>,
      beforeStatsSlot: <span>Before stats</span>,
      renderExtraQuickActions: () => <span>Extra action</span>,
    };
    render(<SubscriptionDashboardSurface adapter={api} />);
    expect(screen.queryByText("暂无订阅")).toBeNull();
    expect(store.fetchUser).toHaveBeenCalledTimes(1);
    expect(api.fetchSubscriptions).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve([]));
    expect(screen.getByText("暂无订阅")).toBeTruthy();
    expect(screen.queryByText(/完整订阅链接是持有者凭证|账号临时封禁/)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("订阅配额").nextElementSibling?.textContent).toBe("0/3");
    expect(api.renderAnnouncement).toHaveBeenCalledWith({ user });
    for (const label of ["Announcement", "Header action", "Before stats", "Extra action", "账户选项"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getAllByRole("link", { name: "新建订阅" }).map(a => a.getAttribute("href"))).toEqual(["/new", "/new"]);
    expect(screen.getByText("我的模板").closest("a")?.getAttribute("href")).toBe("/templates");
    expect(screen.getByText("设置").closest("a")?.getAttribute("href")).toBe("/settings");
  });

  it("clears stale subscriptions when reloading fails", async () => {
    const view = await load();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("offline");
    const api = adapter();
    api.fetchSubscriptions.mockRejectedValue(failure);
    view.rerender(<SubscriptionDashboardSurface adapter={api} />);
    await screen.findByText("暂无订阅");
    expect(screen.queryByText(primary.name)).toBeNull();
    expect(error).toHaveBeenCalledExactlyOnceWith("Failed to fetch subscriptions:", failure);
  });

  it("persists a source failure notice by user and subscription across mounts", async () => {
    const first = await load(adapter([disabled]));
    const key = "subboost:notice:auto_update_disabled:user-1:sub-2";
    await waitFor(() => expect(localStorage.getItem(key)).toBe(disabledAt + ":fetch_failed"));
    expect(dialogs.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "自动更新已关闭", variant: "warning" }));
    first.unmount();
    const get = vi.spyOn(localStorage, "getItem");
    await load(adapter([disabled]));
    await waitFor(() => expect(get).toHaveBeenCalledWith(key));
    expect(dialogs.toast).toHaveBeenCalledTimes(1);
  });

  it("deduplicates repeated events on the same page when storage is unavailable", async () => {
    const get = vi.spyOn(localStorage, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const view = await load(adapter([disabled]));
    await waitFor(() => expect(dialogs.toast).toHaveBeenCalledTimes(1));
    const same = { ...disabled, name: "Renamed" };
    view.rerender(<SubscriptionDashboardSurface adapter={adapter([same])} />);
    await screen.findByText("Renamed");
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(dialogs.toast).toHaveBeenCalledTimes(1);
    const next = { ...same, name: "New event", autoUpdateState: { ...same.autoUpdateState, disabledAt: "2026-02-01" } };
    view.rerender(<SubscriptionDashboardSurface adapter={adapter([next])} />);
    await screen.findByText("New event");
    await waitFor(() => expect(dialogs.toast).toHaveBeenCalledTimes(2));
  });

  it.each([
    [disabled, { ...disabled, id: "sub-3", name: "Another" }],
    [disabled, quotaDisabled],
    [quotaDisabled, { ...quotaDisabled, id: "sub-3", name: "Another" }],
  ])("separates recovery guidance for each disabled cause in batch %#", async (first, second) => {
    await load(adapter([first, second]));
    await waitFor(() => expect(dialogs.toast).toHaveBeenCalledTimes(1));
    expect(dialogs.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: "2 个订阅的自动更新已关闭", variant: "warning",
    }));
    const notice = render(<div>{dialogs.toast.mock.calls[0][0].description}</div>).container.textContent;
    const count = [first, second].filter(row => row.autoUpdateState.disabledReason === "fetch_failed").length;
    if (count) {
      expect(notice).toContain(count + " 个订阅因订阅源连续拉取失败而关闭自动更新");
      expect(notice).toContain("订阅源失败：当前可用配置仍会保留；请检查订阅 URL");
    } else expect(notice).not.toContain("订阅源失败");
    if (count < 2) {
      expect(notice).toContain((2 - count) + " 个订阅因节点数连续超过配额而关闭自动更新");
      expect(notice).toContain("节点超额：节点数超出配额：实际 120，额度 100（连续 3/3 次）");
    } else expect(notice).not.toContain("节点超额");
  });

  it("keeps the quota count visible after automatic disablement without duplicate reasons", async () => {
    const view = await load(adapter([warning]));
    expect(screen.getByText("节点数超出配额：实际 120，额度 100（连续 2/3 次）")).toBeTruthy();
    expect(screen.queryByText(/自动更新已关闭/)).toBeNull();
    expect(dialogs.toast).not.toHaveBeenCalled();
    view.rerender(<SubscriptionDashboardSurface adapter={adapter([quotaDisabled])} />);
    await screen.findByText("节点数超出配额：实际 120，额度 100（连续 3/3 次），自动更新已关闭");
    expect(screen.queryByText("自动更新已关闭：节点数连续超过配额")).toBeNull();
    expect(dialogs.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "自动更新已关闭", variant: "warning" }));
    const notice = render(<div>{dialogs.toast.mock.calls[0][0].description}</div>);
    expect(notice.container.textContent).toContain("请减少导入节点或订阅源，或提高节点额度");
  });
});

describe("dashboard actions", () => {
  it("uses default links and clears the copied state after two seconds", async () => {
    await load({ ...adapter(), settingsHref: "/settings" });
    expect(screen.getByText("新建订阅").closest("a")?.getAttribute("href")).toBe("/?newSubscription=1");
    expect(screen.getByText("编辑").closest("a")?.getAttribute("href")).toBe("/?editSubscriptionId=sub-1");
    expect(screen.getByText("账户设置")).toBeTruthy();
    expect(screen.getByText("管理您的账户和数据导出")).toBeTruthy();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    vi.useFakeTimers();
    const button = screen.getByTitle("复制订阅链接");
    await act(async () => { fireEvent.click(button); });
    expect(write).toHaveBeenCalledExactlyOnceWith(primary.subscriptionUrl);
    expect(button.textContent).toBe("已复制");
    act(() => { vi.advanceTimersByTime(2000); });
    expect(button.textContent).toBe("链接");
  });

  it.each([true, false])("selects and removes a temporary field for legacy copy (success %s)", async (success) => {
    await load();
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", success ? {} : { clipboard: { writeText } });
    const select = vi.spyOn(HTMLTextAreaElement.prototype, "select");
    const range = vi.spyOn(HTMLTextAreaElement.prototype, "setSelectionRange");
    const exec = vi.fn(() => success);
    Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
    const button = screen.getByTitle("复制订阅链接");
    await act(async () => { fireEvent.click(button); });
    expect(select).toHaveBeenCalledTimes(1);
    expect(select.mock.contexts[0]).toMatchObject({ value: primary.subscriptionUrl });
    expect(range).toHaveBeenCalledWith(0, primary.subscriptionUrl.length);
    expect(exec).toHaveBeenCalledExactlyOnceWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
    if (success) {
      expect(button.textContent).toBe("已复制");
      expect(dialogs.toast).not.toHaveBeenCalled();
    } else {
      expect(writeText).toHaveBeenCalledWith(primary.subscriptionUrl);
      expect(button.textContent).toBe("链接");
      expectFailure("复制失败，请手动复制订阅链接");
    }
  });

  it.each([
    ["Primary", "Primary.yaml", false],
    ["", "subboost-config.yaml", false],
    ["<>:*?", "subboost-config.yaml", false],
    ["Title with spaces.YML", "Title_with_spaces.yaml", true],
  ] as const)("downloads %s as %s and revokes its temporary URL", async (name, filename, resolve) => {
    const row = { ...primary, name };
    const resolvedUrl = "http://127.0.0.1/download/sub-1";
    const resolveDownloadUrl = vi.fn(() => resolvedUrl);
    const blob = new Blob(["proxies: []"], { type: "text/yaml" });
    const fetchYaml = vi.fn().mockResolvedValue({ ok: true, blob: async () => blob });
    vi.stubGlobal("fetch", fetchYaml);
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:yaml");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await load({ ...adapter([row]), resolveDownloadUrl: resolve ? resolveDownloadUrl : undefined });
    fireEvent.click(screen.getByTitle("下载订阅配置"));
    await waitFor(() => expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:yaml"));
    if (resolve) expect(resolveDownloadUrl).toHaveBeenCalledExactlyOnceWith(row);
    expect(fetchYaml).toHaveBeenCalledExactlyOnceWith(resolve ? resolvedUrl : row.subscriptionUrl);
    expect(create).toHaveBeenCalledExactlyOnceWith(blob);
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.contexts[0]).toMatchObject({
      href: "blob:yaml", download: filename, rel: "noopener noreferrer", target: "", isConnected: false,
    });
  });

  it.each(["network", "status"])("reports %s download failures without navigation", async (kind) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const fetchYaml = kind === "network"
      ? vi.fn().mockRejectedValue(new Error("cors"))
      : vi.fn().mockResolvedValue({ ok: false, status: 503 });
    vi.stubGlobal("fetch", fetchYaml);
    await load();
    await act(async () => { fireEvent.click(screen.getByTitle("下载订阅配置")); });
    expect(fetchYaml).toHaveBeenCalledExactlyOnceWith(primary.subscriptionUrl);
    expect(click).not.toHaveBeenCalled();
    expectFailure("下载失败");
    expect(error).toHaveBeenCalledExactlyOnceWith("Failed to fetch subscription YAML for download:",
      expect.objectContaining({ message: kind === "network" ? "cors" : "Download failed with status 503" }));
  });

  it("respects cancellation, keeps a failed row and removes only the confirmed subscription", async () => {
    const api = adapter([primary, sibling]);
    await load(api);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("delete failed");
    api.deleteSubscription.mockRejectedValueOnce(failure);
    dialogs.confirm.mockResolvedValueOnce(false);
    const remove = screen.getAllByTitle("删除订阅")[0];
    await act(async () => { fireEvent.click(remove); });
    expect(dialogs.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: "删除", variant: "destructive" }));
    expect(api.deleteSubscription).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(remove); });
    expect(error).toHaveBeenCalledExactlyOnceWith("Failed to delete subscription:", failure);
    expectFailure("删除失败，请稍后重试");
    expect(screen.getByText(primary.name)).toBeTruthy();
    await act(async () => { fireEvent.click(remove); });
    expect(api.deleteSubscription).toHaveBeenLastCalledWith(primary.id);
    expect(screen.queryByText(primary.name)).toBeNull();
    expect(screen.getByText(sibling.name)).toBeTruthy();
    expect(screen.getByText("订阅配额").nextElementSibling?.textContent).toBe("1/3");
  });

  it("serializes refresh across rows, reloads the list and reports the actual node count", async () => {
    const pending = Promise.withResolvers<RefreshSubscriptionResponse>();
    const api = adapter([primary, sibling]);
    api.refreshSubscription.mockReturnValue(pending.promise);
    await load(api);
    api.fetchSubscriptions.mockResolvedValue([{ ...primary, name: "Refreshed" }, sibling]);
    const [first, second] = screen.getAllByTitle("重新生成配置并刷新缓存");
    fireEvent.click(first);
    expect(first.hasAttribute("disabled")).toBe(true);
    fireEvent.click(second);
    expect(api.refreshSubscription).toHaveBeenCalledExactlyOnceWith(primary.id);
    expect(api.fetchSubscriptions).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ refreshableSourceCount: 2, nodeCount: 12 }));
    expect(api.fetchSubscriptions).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Refreshed")).toBeTruthy();
    expect(first.hasAttribute("disabled")).toBe(false);
    expect(dialogs.toast).toHaveBeenCalledWith({ title: "刷新完成：2 个源已更新，共 12 个节点", variant: "success" });
  });

  it.each([new Error("refresh failed"), "bad"])("unlocks refresh after %s", async (failure) => {
    const api = adapter();
    api.refreshSubscription.mockRejectedValue(failure);
    await load(api);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const button = screen.getByTitle("重新生成配置并刷新缓存");
    await act(async () => { fireEvent.click(button); });
    expectFailure(failure instanceof Error ? "refresh failed" : "刷新失败，请稍后重试");
    expect(error).toHaveBeenCalledExactlyOnceWith("Failed to refresh subscription:", failure);
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(api.fetchSubscriptions).toHaveBeenCalledTimes(1);
  });
});

describe("dashboard settings", () => {
  it("starts with updates off and offers the default interval for a NaN server value", async () => {
    await load(adapter([{ ...primary, autoUpdateInterval: Number.NaN }]));
    const dialog = openSettings();
    const toggle = dialog.getByRole("switch", { name: "启用自动更新" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(dialog.getByRole<HTMLInputElement>("spinbutton").valueAsNumber).toBe(24);
  });

  it.each([
    [64800, 18],
    [3600, 12],
    [Number.POSITIVE_INFINITY, 24],
    [null, 24],
  ])("opens an interval of %s seconds at %s hours", async (interval, hours) => {
    await load(adapter([{ ...primary, autoUpdateInterval: interval }]));
    const dialog = openSettings();
    const toggle = dialog.getByRole("switch", { name: "启用自动更新" });
    expect(toggle.getAttribute("aria-checked")).toBe(String(Boolean(interval)));
    if (!interval) fireEvent.click(toggle);
    const input = dialog.getByRole<HTMLInputElement>("spinbutton");
    expect(input.min).toBe("12");
    expect(input.valueAsNumber).toBe(hours);
    expect(dialog.queryByText("重置订阅")).toBeNull();
  });

  it("validates changes, prevents double save and updates only the selected subscription", async () => {
    const pending = Promise.withResolvers<void>();
    const api = adapter([warning, sibling]);
    api.updateSubscriptionSettings.mockReturnValueOnce(pending.promise);
    const edit = vi.fn((row: Subscription) => "/edit/" + row.id);
    await load({ ...api, autoUpdateIntervalPolicy: { minHours: 6 }, editSubscriptionHref: edit });
    expect(screen.getAllByText("编辑")[0].closest("a")?.getAttribute("href")).toBe("/edit/sub-1");
    const dialog = openSettings();
    const save = dialog.getByText("保存");
    const name = dialog.getByRole<HTMLInputElement>("textbox");
    const interval = dialog.getByRole<HTMLInputElement>("spinbutton");
    const matching = dialog.getByRole("switch", { name: "更新时智能匹配节点" });
    expect(name.value).toBe(primary.name);
    expect(name.maxLength).toBe(100);
    expect(interval.valueAsNumber).toBe(24);
    expect(matching.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(matching);
    change(name, "  ");
    fireEvent.click(save);
    expect(dialogs.toast).toHaveBeenLastCalledWith({ title: "订阅名称不能为空且长度不能超过 100 字符", variant: "warning" });
    change(name, "  Renamed  ");
    for (const [value, title] of [
      ["5", "自动更新最小间隔为 6 小时"],
      ["0", "自动更新间隔必须是有效小时数"],
      ["6.5", "自动更新间隔必须是整数小时"],
    ]) {
      change(interval, value);
      fireEvent.click(save);
      expect(dialogs.toast).toHaveBeenLastCalledWith({ title, variant: "warning" });
    }
    expect(api.updateSubscriptionSettings).not.toHaveBeenCalled();
    change(interval, "6");
    fireEvent.click(save);
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.click(save);
    const payload = { name: "Renamed", smartNodeMatchingEnabled: false, autoUpdateInterval: 21600 };
    expect(api.updateSubscriptionSettings).toHaveBeenCalledExactlyOnceWith(primary.id, payload);
    edit.mockClear();
    await act(async () => pending.resolve());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Renamed")).toBeTruthy();
    expect(screen.getByText("每 6 小时 刷新缓存")).toBeTruthy();
    expect(screen.getByText(/连续 2\/3 次/)).toBeTruthy();
    expect(edit).toHaveBeenCalledWith({ ...warning, ...payload });
    expect(edit.mock.calls.at(-1)?.[0]).toBe(sibling);
  });

  it("resets failure state on reactivation and saves a null interval on manual disable", async () => {
    const api = adapter([disabled]);
    const edit = vi.fn((row: Subscription) => "/edit/" + row.id);
    await load({ ...api, editSubscriptionHref: edit });
    const dialog = openSettings();
    expect(dialog.getByText(/检查订阅 URL/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("switch", { name: "启用自动更新" }));
    expect(dialog.getByRole<HTMLInputElement>("spinbutton").valueAsNumber).toBe(24);
    await act(async () => { fireEvent.click(dialog.getByText("保存")); });
    expect(api.updateSubscriptionSettings).toHaveBeenCalledWith(disabled.id, {
      name: disabled.name, smartNodeMatchingEnabled: true, autoUpdateInterval: 86400,
    });
    expect(edit).toHaveBeenLastCalledWith({ ...disabled, autoUpdateInterval: 86400, autoUpdateState: primary.autoUpdateState });
    expect(screen.queryByText(/自动更新已关闭/)).toBeNull();
    const reopened = openSettings();
    fireEvent.click(reopened.getByRole("switch", { name: "启用自动更新" }));
    change(reopened.getByRole("textbox"), "Manual");
    await act(async () => { fireEvent.click(reopened.getByText("保存")); });
    expect(api.updateSubscriptionSettings).toHaveBeenLastCalledWith(disabled.id, {
      name: "Manual", smartNodeMatchingEnabled: true, autoUpdateInterval: null,
    });
    expect(screen.getByText("Manual")).toBeTruthy();
    expect(screen.queryByText(/刷新缓存/)).toBeNull();
  });

  it.each([new Error("save failed"), "bad"])("keeps unsaved changes after %s", async (failure) => {
    const api = adapter();
    api.updateSubscriptionSettings.mockRejectedValue(failure);
    await load(api);
    const dialog = openSettings();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    change(dialog.getByRole("textbox"), "Draft");
    await act(async () => { fireEvent.click(dialog.getByText("保存")); });
    expectFailure(failure instanceof Error ? "save failed" : "保存失败，请稍后重试");
    expect(error).toHaveBeenCalledExactlyOnceWith("Failed to save subscription settings:", failure);
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("Draft");
    expect(dialog.getByText("保存").hasAttribute("disabled")).toBe(false);
    fireEvent.click(dialog.getByText("取消"));
    expect(screen.getByText(primary.name)).toBeTruthy();
  });

  it("retains the dialog on quota errors and prepends a successful copy without confirmation", async () => {
    const api = adapter();
    const message = "已达到订阅数量上限 (3)";
    api.duplicateSubscription.mockRejectedValueOnce(new Error(message)).mockRejectedValueOnce("bad");
    await load(api);
    const copy = openSettings().getByText("复制订阅");
    for (const expected of [message, "复制失败"]) {
      await act(async () => { fireEvent.click(copy); });
      expectFailure(expected);
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(copy.hasAttribute("disabled")).toBe(false);
    }
    api.duplicateSubscription.mockClear();
    await act(async () => { fireEvent.click(copy); });
    expect(api.duplicateSubscription).toHaveBeenCalledExactlyOnceWith(primary.id);
    expect(dialogs.confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByRole("heading", { name: /^(Sibling|Primary)$/ }).map(h => h.textContent))
      .toEqual([sibling.name, primary.name]);
    expect(dialogs.toast).toHaveBeenLastCalledWith({ title: "订阅已复制" });
  });

  it("confirms once, rotates both row and dialog tokens and preserves unsaved changes", async () => {
    const pending = Promise.withResolvers<SubscriptionLink>();
    const reset = vi.fn<NonNullable<DashboardSurfaceAdapter["resetSubscriptionLink"]>>().mockReturnValue(pending.promise);
    const edit = vi.fn((row: Subscription) => "/edit/" + row.id);
    await load({ ...adapter([primary, sibling]), resetSubscriptionLink: reset, editSubscriptionHref: edit });
    const dialog = openSettings();
    change(dialog.getByRole("textbox"), "Unsaved name");
    const button = dialog.getByText("重置订阅");
    dialogs.confirm.mockResolvedValueOnce(false);
    await act(async () => { fireEvent.click(button); });
    expect(reset).not.toHaveBeenCalled();
    expect(dialogs.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: "重置链接" }));
    await act(async () => { fireEvent.click(button); });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(dialog.getByText("保存").hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(dialogs.confirm).toHaveBeenCalledTimes(2);
    expect(reset).toHaveBeenCalledExactlyOnceWith(primary.id, primary.token);
    const link = { id: primary.id, token: "rotated", subscriptionUrl: "https://local.subboost.test/new" };
    await act(async () => pending.resolve(link));
    expect(dialogs.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "订阅链接已重置" }));
    expect(edit).toHaveBeenCalledWith({ ...primary, ...link });
    expect(dialog.getByRole<HTMLInputElement>("textbox").value).toBe("Unsaved name");
    reset.mockRejectedValueOnce("bad");
    await act(async () => { fireEvent.click(button); });
    expect(reset).toHaveBeenLastCalledWith(primary.id, link.token);
    expectFailure("重置失败，请稍后重试");
    fireEvent.click(dialog.getByText("取消"));
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await act(async () => { fireEvent.click(screen.getAllByTitle("复制订阅链接")[0]); });
    expect(write).toHaveBeenCalledExactlyOnceWith(link.subscriptionUrl);
    expect(screen.getByText(primary.name)).toBeTruthy();
  });

  it("keeps the original link on reset failure", async () => {
    const reset = vi.fn().mockRejectedValue(new Error("reset failed"));
    await load({ ...adapter(), resetSubscriptionLink: reset });
    const dialog = openSettings();
    await act(async () => { fireEvent.click(dialog.getByText("重置订阅")); });
    expectFailure("reset failed");
    fireEvent.click(dialog.getByText("取消"));
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await act(async () => { fireEvent.click(screen.getByTitle("复制订阅链接")); });
    expect(write).toHaveBeenCalledExactlyOnceWith(primary.subscriptionUrl);
  });
});
