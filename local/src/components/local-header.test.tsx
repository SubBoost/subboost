// @vitest-environment happy-dom
import { StrictMode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useUserStore } from "@subboost/ui/store/user-store";
import { LocalHeader } from "./local-header";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@subboost/ui/components/auth/user-menu", () => ({ UserMenu: () => null }));
vi.mock("@subboost/ui/components/layout/theme-toggle", () => ({ ThemeToggle: () => null }));

const releaseUrl = "https://local.subboost.test/releases/latest";
const available = { hasUpdate: true, latestTag: " v9.8.7 ", releaseUrl };

afterEach(() => {
  cleanup();
  useUserStore.getState().clearUser();
  vi.unstubAllGlobals();
});

it("shows the release link for visitors and sends signed-in users to system updates", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(available))
    .mockResolvedValueOnce(Response.json({ user: { id: "local" } }));
  vi.stubGlobal("fetch", request);
  render(<LocalHeader />);
  expect(screen.getByText("self-host")).toBeTruthy();
  expect(screen.queryByText("new")).toBeNull();
  expect(request).toHaveBeenCalledWith("/api/releases/latest", {
    cache: "no-store", headers: { "Cache-Control": "no-cache" }, signal: expect.any(AbortSignal),
  });
  const name = "SubBoost v9.8.7 已发布";
  const link = await screen.findByRole("link", { name });
  expect(link.textContent).toBe("new");
  expect(link.title).toBe(name);
  expect(link.getAttribute("href")).toBe(releaseUrl);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toContain("noopener");
  await act(() => useUserStore.getState().fetchUser());
  const internal = screen.getByRole("link", { name });
  expect(internal.getAttribute("href")).toBe("/dashboard/settings#system-update");
  expect(internal.hasAttribute("target")).toBe(false);
  act(() => useUserStore.getState().clearUser());
  expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(releaseUrl);
  expect(request).toHaveBeenCalledTimes(2);
});

it("uses a generic accessible name for a blank tag and trims the release URL", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    ...available, latestTag: " ", releaseUrl: " " + releaseUrl + " ",
  })));
  render(<LocalHeader />);
  const link = await screen.findByRole("link", { name: "SubBoost 有新版本" });
  expect(link.title).toBe("SubBoost 有新版本");
  expect(link.textContent).toBe("new");
  expect(link.getAttribute("href")).toBe(releaseUrl);
  expect(link.getAttribute("target")).toBe("_blank");
});

it.each([
  { reason: "current", respond: () => Response.json({ ...available, hasUpdate: false }) },
  { reason: "invalid flag", respond: () => Response.json({ ...available, hasUpdate: 1 }) },
  { reason: "blank URL", respond: () => Response.json({ ...available, releaseUrl: " " }) },
  { reason: "invalid URL type", respond: () => Response.json({ ...available, releaseUrl: 123 }) },
  { reason: "missing URL", respond: () => Response.json({ hasUpdate: true }) },
  { reason: "invalid JSON", respond: () => new Response("{") },
  { reason: "unavailable", respond: () => Response.json(available, { status: 503 }) },
  { reason: "offline", respond: () => { throw new Error("network down"); } },
  { reason: "aborted", respond: () => { throw new DOMException("aborted", "AbortError"); } },
])("keeps the header usable without a badge when the check is $reason", async ({ respond }) => {
  const request = vi.fn(async () => respond());
  vi.stubGlobal("fetch", request);
  await act(async () => { render(<LocalHeader />); });
  expect(request).toHaveBeenCalledOnce();
  expect(screen.getByText("self-host")).toBeTruthy();
  expect(screen.queryByText("new")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each(["success", "error"])("ignores a late %s after effect cleanup", async (result) => {
  const old = Promise.withResolvers<Response>();
  const request = vi.fn<typeof fetch>().mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(Response.json(available));
  vi.stubGlobal("fetch", request);
  const view = render(<StrictMode><LocalHeader /></StrictMode>);
  const name = "SubBoost v9.8.7 已发布";
  await screen.findByRole("link", { name });
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  const signal = request.mock.calls[1][1]?.signal;
  expect(signal?.aborted).toBe(false);
  await act(async () => {
    if (result === "success") old.resolve(Response.json({ ...available, latestTag: "v1" }));
    else old.reject(new Error("offline"));
  });
  expect(screen.getByRole("link", { name }).title).toBe(name);
  view.unmount();
  expect(signal?.aborted).toBe(true);
});
