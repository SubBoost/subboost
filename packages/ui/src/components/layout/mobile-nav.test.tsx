// @vitest-environment happy-dom
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileNav } from "./mobile-nav";

const route = vi.hoisted(() => ({
  pathname: "/", user: null as null | { id: string }, navigate: vi.fn(),
}));
vi.mock("next/link", () => ({
  default: ({ onClick, ...props }: ComponentProps<"a">) => (
    <a {...props} href={props.href} onClick={(event) => {
      onClick?.(event);
      if (!event.defaultPrevented) route.navigate(props.href);
      event.preventDefault();
    }} />
  ),
}));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => route }));

function link(name: string) {
  return screen.getByRole("link", { name });
}
function active(name: string) {
  return link(name).classList.contains("text-indigo-400");
}

beforeEach(() => {
  vi.clearAllMocks();
  route.pathname = "/";
  route.user = null;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("MobileNav", () => {
  it("scrolls to a home section and updates the active hash even if the next section is absent", () => {
    render(<><section id="config" aria-label="Editor" /><MobileNav /></>);
    const scroll = vi.spyOn(screen.getByRole("region"), "scrollIntoView");
    const replace = vi.spyOn(window.history, "replaceState");
    expect(screen.queryByText("AI")).toBeNull();
    expect(screen.queryByText("我的")).toBeNull();
    expect(link("配置").getAttribute("href")).toBe("/#config");
    fireEvent.click(link("配置"));
    expect(scroll).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(replace).toHaveBeenCalledWith(null, "", "/#config");
    expect(active("配置")).toBe(true);
    fireEvent.click(link("预览"));
    expect(window.location.hash).toBe("#preview");
    expect(active("预览")).toBe(true);
    expect(active("配置")).toBe(false);
    expect(route.navigate).not.toHaveBeenCalled();
  });

  it("allows regular navigation to home anchors from the dashboard", () => {
    route.pathname = "/dashboard";
    route.user = { id: "u1" };
    render(<MobileNav />);
    expect(active("我的")).toBe(true);
    expect(active("AI")).toBe(false);
    fireEvent.click(link("AI"));
    expect(route.navigate).toHaveBeenCalledWith("/#ai");
    expect(window.location.hash).toBe("");
  });

  it("shows the local subscription destination only for a signed-in account", () => {
    const { rerender } = render(<MobileNav mode="local" />);
    expect(active("首页")).toBe(true);
    expect(link("模板").getAttribute("href")).toBe("/templates");
    expect(screen.queryByText("订阅")).toBeNull();
    route.user = { id: "u1" };
    route.pathname = "/dashboard/settings";
    rerender(<MobileNav mode="local" />);
    expect(active("首页")).toBe(false);
    expect(active("订阅")).toBe(true);
    fireEvent.click(link("订阅"));
    expect(route.navigate).toHaveBeenCalledWith("/dashboard");
  });

  it("tracks initial and changed hashes and removes its listener on unmount", () => {
    window.history.replaceState(null, "", "/#preview");
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<MobileNav />);
    expect(active("预览")).toBe(true);
    window.history.replaceState(null, "", "/#config");
    fireEvent(window, new Event("hashchange"));
    expect(active("配置")).toBe(true);
    expect(active("预览")).toBe(false);
    const listener = add.mock.calls.find(([name]) => name === "hashchange")?.[1];
    expect(listener).toBeTypeOf("function");
    unmount();
    expect(remove).toHaveBeenCalledWith("hashchange", listener);
  });
});
