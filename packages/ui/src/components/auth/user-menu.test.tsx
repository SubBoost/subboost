// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserMenu } from "./user-menu";

const account = {
  avatarUrl: null as string | null, name: "Alice", username: "alice",
  isAdmin: false, isBanned: false, trustLevel: 4, subscriptionCount: 2,
  quota: { maxSubscriptions: 5 },
};
const mocks = vi.hoisted(() => ({
  user: null as typeof account | null,
  isLoading: false,
  fetchUser: vi.fn(), logout: vi.fn(), capture: vi.fn(), toast: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({ onClick, ...props }: ComponentProps<"a">) => (
    <a {...props} href={props.href} onClick={(event) => { event.preventDefault(); onClick?.(event); }} />
  ),
}));
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => mocks }));
vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: { getState: () => ({ sources: [] }) },
}));
vi.mock("@subboost/ui/store/config-store/auth-handoff", () => ({ captureAuthConfigHandoff: mocks.capture }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: mocks.toast }));

const privileged = { href: "/ops", label: "Privileged" };
function trigger() {
  return screen.getByRole("button", { name: "用户菜单" });
}

async function openMenu() {
  const button = trigger();
  fireEvent.keyDown(button, { key: "Enter" });
  const menu = await screen.findByRole("menu");
  expect(button.getAttribute("aria-expanded")).toBe("true");
  return within(menu);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isLoading = false;
  mocks.user = { ...account };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("UserMenu", () => {
  it("loads the user before showing the guest login link and hands off the draft on click", () => {
    mocks.isLoading = true;
    mocks.user = null;
    const { container, rerender } = render(<UserMenu />);
    expect(mocks.fetchUser).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".animate-pulse")).not.toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    mocks.isLoading = false;
    rerender(<UserMenu />);
    const login = screen.getByRole("link", { name: "登录" });
    expect(login.getAttribute("href")).toBe("/login");
    expect(mocks.capture).not.toHaveBeenCalled();
    fireEvent.click(login);
    expect(mocks.capture).toHaveBeenCalledWith({ sources: [] });
  });

  it("opens the account menu and closes it on Escape", async () => {
    mocks.user = { ...account, isAdmin: true };
    render(<UserMenu privilegedMenuItem={privileged} />);
    const button = trigger();
    const menu = await openMenu();
    for (const text of ["Alice", "@alice", "管理员", "Lv.4", "2/5 订阅"]) {
      expect(menu.getByText(text)).toBeTruthy();
    }
    for (const [name, href] of [["Privileged", "/ops"], ["我的订阅", "/dashboard"], ["账户设置", "/dashboard/settings"]]) {
      expect(menu.getByRole("menuitem", { name }).getAttribute("href")).toBe(href);
    }
    expect(button.querySelector(".rotate-180")).not.toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.querySelector(".rotate-180")).toBeNull();
    expect(mocks.logout).not.toHaveBeenCalled();
  });

  it.each([{ isAdmin: false, isBanned: false }, { isAdmin: true, isBanned: true }])(
    "hides privileged actions for $isAdmin / $isBanned", async (flags) => {
      mocks.user = { ...account, ...flags };
      render(<UserMenu privilegedMenuItem={privileged} />);
      const menu = await openMenu();
      expect(menu.queryByText("管理员")).toBeNull();
      expect(menu.queryByText("Privileged")).toBeNull();
      expect(menu.getByRole("menuitem", { name: "退出登录" })).toBeTruthy();
    },
  );

  it.each([undefined, false, true])("compacts the tablet name only on request (%s)", (compactAtTablet) => {
    render(<UserMenu compactAtTablet={compactAtTablet} />);
    const classes = within(trigger()).getByText("Alice").classList;
    expect(classes.contains("sm:block")).toBe(true);
    expect(classes.contains("md:hidden")).toBe(Boolean(compactAtTablet));
    expect(classes.contains("lg:block")).toBe(Boolean(compactAtTablet));
  });

  it.each(["", "/avatar.png"])("uses the username while refreshing a nameless account with avatar %s", async (avatarUrl) => {
    mocks.isLoading = true;
    mocks.user = { ...account, name: "", username: "fallback-user", avatarUrl };
    render(<UserMenu />);
    expect(mocks.fetchUser).toHaveBeenCalledTimes(1);
    const button = trigger();
    expect(button.querySelector(".rotate-180")).toBeNull();
    expect(within(button).getByText("fallback-user")).toBeTruthy();
    const menu = await openMenu();
    expect(menu.getByText("fallback-user")).toBeTruthy();
    expect(menu.getByText("@fallback-user")).toBeTruthy();
    for (const section of [within(button), menu]) {
      if (avatarUrl) {
        const image = section.getByAltText("fallback-user");
        expect(image.getAttribute("src")).toBe(avatarUrl);
        fireEvent.error(image);
      }
      expect(section.queryByRole("img", { hidden: true })).toBeNull();
    }
    expect(button.querySelector("svg.lucide-user")).not.toBeNull();
    expect(screen.getByRole("menu").querySelector("svg.lucide-user")).not.toBeNull();
  });

  it("closes and navigates home after logout succeeds", async () => {
    const navigate = vi.spyOn(window.location, "href", "set").mockImplementation(() => {});
    render(<UserMenu />);
    const menu = await openMenu();
    fireEvent.click(menu.getByRole("menuitem", { name: "退出登录" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it.each([
    { reason: new Error("offline"), description: "offline" },
    { reason: null, description: "会话服务暂时不可用，请稍后重试。" },
  ])("stays on the page and reports $description", async ({ reason, description }) => {
    const navigate = vi.spyOn(window.location, "href", "set").mockImplementation(() => {});
    mocks.logout.mockRejectedValueOnce(reason);
    render(<UserMenu />);
    const menu = await openMenu();
    fireEvent.click(menu.getByRole("menuitem", { name: "退出登录" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({
      title: "退出登录失败", variant: "destructive", description,
    }));
    expect(navigate).not.toHaveBeenCalled();
  });
});
