// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./page";

const admin = { username: "admin", subscriptionCount: 2, quota: { maxSubscriptions: 9 } };
const store = {
  user: null as typeof admin | null,
  fetchUser: vi.fn(async () => undefined),
  logout: vi.fn<() => Promise<void>>(),
};
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => store }));
vi.mock("@local/components/local-update-card", () => ({
  LocalUpdateCard: () => <section aria-label="本地更新" />,
}));

const request = vi.fn<typeof fetch>();
const endpoint = "/api/settings/source-import";
const value = (allowed: boolean) => ({ allowUnsafeSubscriptionSources: allowed });
const toggle = () => screen.getByRole<HTMLButtonElement>("switch", { name: "允许本机和局域网订阅" });
const logout = () => screen.getByRole<HTMLButtonElement>("button", { name: "退出登录" });

beforeEach(() => {
  store.user = admin;
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  request.mockReset();
  store.fetchUser.mockClear();
  store.logout.mockReset();
});

describe("local source-import settings", () => {
  it("refreshes the visitor identity and keeps anonymous controls disabled", () => {
    store.user = null;
    render(<SettingsPage />);
    expect(screen.getByText("未登录")).toBeTruthy();
    expect(screen.getByText("-")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "本地更新" })).toBeNull();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(toggle().disabled).toBe(true);
    expect(logout().disabled).toBe(true);
    expect(store.fetchUser).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it("displays admin usage and loads the persisted switch before enabling edits", async () => {
    const pending = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(pending.promise);
    render(<SettingsPage />);
    expect(store.fetchUser).toHaveBeenCalledTimes(1);
    expect(screen.getByText("admin")).toBeTruthy();
    expect(screen.getByText("2 / 9")).toBeTruthy();
    expect(screen.getByRole("region", { name: "本地更新" })).toBeTruthy();
    expect(request).toHaveBeenCalledWith(endpoint, { cache: "no-store" });
    expect(toggle().disabled).toBe(true);
    await act(async () => { pending.resolve(Response.json(value(true))); });
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(toggle().disabled).toBe(false);
    expect(screen.queryByText("加载失败，请刷新重试")).toBeNull();
  });

  it.each(["success", "failure"])("ignores a previous user's late %s while the next load runs", async outcome => {
    const stale = Promise.withResolvers<Response>();
    const current = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(stale.promise).mockReturnValueOnce(current.promise);
    store.user = { ...admin, username: "" };
    const view = render(<SettingsPage />);
    expect(screen.getByText("未登录")).toBeTruthy();
    store.user = admin;
    view.rerender(<SettingsPage />);
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => {
      if (outcome === "success") stale.resolve(Response.json(value(true)));
      else stale.reject(new Error("cancelled"));
    });
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(toggle().disabled).toBe(true);
    expect(screen.queryByText("加载失败，请刷新重试")).toBeNull();
    await act(async () => { current.resolve(Response.json(value(false))); });
    expect(toggle().disabled).toBe(false);
  });

  it.each([true, false])("uses the server's saved value (%s) and waits for logout before redirecting", async saved => {
    const patch = Promise.withResolvers<Response>();
    const session = Promise.withResolvers<void>();
    const navigate = vi.spyOn(window.location, "href", "set").mockImplementation(() => {});
    store.logout.mockReturnValueOnce(session.promise);
    request.mockResolvedValueOnce(Response.json(value(false))).mockReturnValueOnce(patch.promise);
    render(<SettingsPage />);
    await waitFor(() => expect(toggle().disabled).toBe(false));
    fireEvent.click(toggle());
    expect(toggle().disabled).toBe(true);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(request).toHaveBeenLastCalledWith(endpoint, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value(true)),
    });
    await act(async () => { patch.resolve(Response.json(value(saved))); });
    expect(toggle().disabled).toBe(false);
    expect(toggle().getAttribute("aria-checked")).toBe(String(saved));
    fireEvent.click(logout());
    expect(store.logout).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => { session.resolve(); });
    expect(navigate).toHaveBeenCalledWith("/login");
  });

  describe.each([
    { reason: "HTTP error", failedResponse: () => new Response("", { status: 503 }) },
    { reason: "invalid value", failedResponse: () => Response.json({ allowUnsafeSubscriptionSources: "yes" }) },
    { reason: "empty body", failedResponse: () => new Response("") },
  ])("$reason", ({ failedResponse }) => {
    it("reports a failed load and clears the error on a new load", async () => {
      request.mockResolvedValueOnce(failedResponse()).mockResolvedValueOnce(Response.json(value(true)));
      const view = render(<SettingsPage />);
      expect(await screen.findByText("加载失败，请刷新重试")).toBeTruthy();
      expect(toggle().disabled).toBe(false);
      store.user = { ...admin, username: "other" };
      view.rerender(<SettingsPage />);
      expect(screen.queryByText("加载失败，请刷新重试")).toBeNull();
      await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("true"));
    });

    it("rolls back the optimistic change and allows a successful retry", async () => {
      const patch = Promise.withResolvers<Response>();
      request.mockResolvedValueOnce(Response.json(value(true))).mockReturnValueOnce(patch.promise)
        .mockResolvedValueOnce(Response.json(value(false)));
      render(<SettingsPage />);
      await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("true"));
      fireEvent.click(toggle());
      expect(toggle().getAttribute("aria-checked")).toBe("false");
      expect(toggle().disabled).toBe(true);
      await act(async () => { patch.resolve(failedResponse()); });
      expect(screen.getByText("保存失败，请重试")).toBeTruthy();
      expect(toggle().getAttribute("aria-checked")).toBe("true");
      expect(toggle().disabled).toBe(false);
      fireEvent.click(toggle());
      expect(screen.queryByText("保存失败，请重试")).toBeNull();
      await waitFor(() => expect(toggle().disabled).toBe(false));
      expect(toggle().getAttribute("aria-checked")).toBe("false");
    });
  });
});
