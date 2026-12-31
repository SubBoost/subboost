// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Header } from "./header";

const account = {
  name: "Alice", username: "alice", isAdmin: true, isBanned: false,
  trustLevel: 1, subscriptionCount: 1, quota: { maxSubscriptions: 5 },
};
const mocks = vi.hoisted(() => ({
  pathname: "/",
  user: null as null | typeof account,
  fetchUser: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("next/link", () => ({
  default: ({ onClick, ...props }: ComponentProps<"a">) => (
    <a {...props} href={props.href} onClick={(event) => { event.preventDefault(); onClick?.(event); }} />
  ),
}));
vi.mock("next/image", () => ({
  default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} />,
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => mocks }));
vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: { getState: () => ({ draft: "state" }) },
}));
vi.mock("@subboost/ui/store/config-store/auth-handoff", () => ({ captureAuthConfigHandoff: mocks.capture }));
vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: vi.fn() }));

const privileged = { href: "/ops", label: "管理" };
const panelId = "subboost-mobile-navigation";

function openMobile() {
  const toggle = screen.getByRole("button", { name: "打开导航菜单", expanded: false });
  expect(toggle.getAttribute("aria-controls")).toBe(panelId);
  expect(toggle.querySelector("svg.lucide-menu")).not.toBeNull();
  fireEvent.click(toggle);
  expect(toggle.querySelector("svg.lucide-x")).not.toBeNull();
  expect(screen.getByRole("button", { name: "关闭导航菜单", expanded: true })).toBe(toggle);
  const panel = document.getElementById(panelId);
  if (!panel) throw new Error("Missing mobile navigation");
  return { toggle, panel, links: within(panel) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pathname = "/";
  mocks.user = null;
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-theme");
});

describe("Header", () => {
  it("shows guest navigation and captures the draft before mobile login", () => {
    render(<Header />);
    expect(screen.getByRole("img", { name: "SubBoost" }).closest("a")?.getAttribute("href")).toBe("/");
    expect(screen.getByTitle("在线入口").textContent).toBe("online");
    const desktop = within(screen.getByRole("navigation"));
    expect(desktop.getAllByRole("link").map(link => link.textContent)).toEqual(["首页", "模板库", "FAQ"]);
    expect(desktop.getByText("首页").classList.contains("bg-seg-active")).toBe(true);
    const { toggle, links } = openMobile();
    expect(links.queryByText("我的订阅")).toBeNull();
    const login = links.getByRole("link", { name: "登录" });
    expect(login.getAttribute("href")).toBe("/login");
    expect(mocks.capture).not.toHaveBeenCalled();
    fireEvent.click(login);
    expect(mocks.capture).toHaveBeenCalledWith({ draft: "state" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(panelId)).toBeNull();
  });

  it("places the theme toggle before the compact account name and allows hiding it", () => {
    mocks.user = account;
    const { rerender } = render(<Header />);
    const theme = screen.getByRole("button", { name: "浅色主题" });
    const menu = screen.getByRole("button", { name: "用户菜单" });
    expect(theme.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(menu).getByText("Alice").classList.contains("md:hidden")).toBe(true);
    rerender(<Header themeToggle={false} />);
    expect(screen.queryByRole("button", { name: "浅色主题" })).toBeNull();
    expect(screen.getByText("Alice").classList.contains("md:hidden")).toBe(false);
  });

  it("keeps privileged actions inside the account menu in local mode and omits FAQ", async () => {
    mocks.user = account;
    mocks.pathname = "/dashboard";
    render(<Header mode="local" privilegedMenuItem={privileged} />);
    expect(screen.getByTitle("自部署入口").textContent).toBe("self-host");
    expect(screen.getByText("我的订阅").classList.contains("bg-seg-active")).toBe(true);
    const { links, toggle } = openMobile();
    expect(links.getByText("我的订阅").classList.contains("bg-ink/5")).toBe(true);
    expect(screen.queryByText("FAQ")).toBeNull();
    expect(screen.queryByText("管理")).toBeNull();
    expect(links.queryByText("登录")).toBeNull();
    fireEvent.click(toggle);
    expect(document.getElementById(panelId)).toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: "用户菜单" }), { key: "Enter" });
    const action = await screen.findByRole("menuitem", { name: "管理" });
    expect(action.getAttribute("href")).toBe("/ops");
  });

  it("separates the external release badge from the home link and keeps internal badges in the tab", () => {
    const href = "https://local.subboost.test/release";
    const { rerender } = render(<Header mode="local" extraBrandBadge={{ label: "new", href, external: true }} />);
    const home = screen.getByRole("img", { name: "SubBoost" }).closest("a");
    const release = screen.getByRole("link", { name: "new" });
    expect(home?.contains(release)).toBe(false);
    expect(release.getAttribute("href")).toBe(href);
    expect(release.getAttribute("target")).toBe("_blank");
    expect(release.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("self-host")).toBeTruthy();
    rerender(<Header extraBrandBadge={{ label: "preview", href: "/preview" }} />);
    const internal = screen.getByRole("link", { name: "preview" });
    expect(internal.getAttribute("href")).toBe("/preview");
    expect(internal.hasAttribute("target")).toBe(false);
  });

  it.each([
    { mode: "default", user: account, tablet: true },
    { mode: "default", user: { ...account, isAdmin: false }, tablet: false },
    { mode: "default", user: { ...account, isBanned: true }, tablet: false },
    { mode: "local", user: account, tablet: false },
    { mode: "default", user: null, tablet: false },
  ] as const)("uses the tablet breakpoint only for a visible privileged link ($mode / $user)", ({ mode, user, tablet }) => {
    mocks.user = user;
    const { rerender } = render(<Header mode={mode} privilegedMenuItem={privileged} />);
    const desktop = screen.getByRole("navigation");
    const { panel, toggle, links } = openMobile();
    expect(desktop.classList.contains("lg:flex")).toBe(tablet);
    expect(desktop.classList.contains("md:flex")).toBe(!tablet);
    for (const node of [panel, toggle]) {
      expect(node.classList.contains(tablet ? "lg:hidden" : "md:hidden")).toBe(true);
    }
    for (const nav of [within(desktop), links]) {
      expect(Boolean(nav.queryByRole("link", { name: "管理" }))).toBe(tablet);
    }
    if (tablet) {
      rerender(<Header mode={mode} />);
      expect(screen.queryByText("管理")).toBeNull();
      expect(toggle.classList.contains("md:hidden")).toBe(true);
    }
  });

  it("highlights a privileged subpage and closes on either mobile destination", () => {
    mocks.user = account;
    mocks.pathname = "/ops/settings";
    render(<Header privilegedMenuItem={privileged} />);
    expect(screen.getByText("管理").classList.contains("bg-indigo-500/15")).toBe(true);
    for (const name of ["我的订阅", "管理"]) {
      const { links, toggle } = openMobile();
      const link = links.getByRole("link", { name });
      expect(link.getAttribute("href")).toBe(name === "管理" ? "/ops" : "/dashboard");
      expect(links.getByText("管理").classList.contains("bg-indigo-500/10")).toBe(true);
      fireEvent.click(link);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(document.getElementById(panelId)).toBeNull();
    }
  });
});
