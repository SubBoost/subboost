// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_META_COLORS, type ThemeName } from "@subboost/ui/theme/theme";
import { ThemeToggle } from "./theme-toggle";

const key = "subboost-theme";
const meta = document.createElement("meta");
meta.name = "theme-color";

function system(initial: ThemeName, api: "modern" | "legacy" = "modern") {
  const listeners = new Set<() => void>();
  const media = {
    matches: initial === "light",
    ...(api === "modern" ? {
      addEventListener: (name: string, callback: () => void) => {
        if (name === "change") listeners.add(callback);
      },
      removeEventListener: (name: string, callback: () => void) => {
        if (name === "change") listeners.delete(callback);
      },
    } : {
      addListener: (callback: () => void) => listeners.add(callback),
      removeListener: (callback: () => void) => listeners.delete(callback),
    }),
  };
  vi.stubGlobal("matchMedia", (query: string) => query === "(prefers-color-scheme: light)" ? media : null);
  return {
    listeners,
    change(theme: ThemeName) {
      media.matches = theme === "light";
      act(() => { for (const listener of listeners) listener(); });
    },
  };
}

function storageChange(eventKey: string | null, newValue: string | null, storageArea?: Storage) {
  fireEvent(window, new StorageEvent("storage", { key: eventKey, newValue, storageArea }));
}

function expectTheme(theme: ThemeName) {
  const button = screen.getByRole("button", { name: "浅色主题" });
  expect(button.getAttribute("aria-pressed")).toBe(String(theme === "light"));
  expect(button.title).toBe(theme === "light" ? "切换到深色" : "切换到浅色");
  expect(document.documentElement.getAttribute("data-theme")).toBe(theme);
  expect(meta.content).toBe(THEME_META_COLORS[theme]);
  return button;
}

beforeEach(() => {
  document.head.append(meta);
  meta.removeAttribute("content");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem(key);
  document.documentElement.removeAttribute("data-theme");
  meta.remove();
});

describe("ThemeToggle", () => {
  it("renders both icons and persists each explicit choice", () => {
    system("dark");
    render(<ThemeToggle />);
    const button = expectTheme("dark");
    expect(button.classList.contains("hover:bg-ink/5")).toBe(true);
    expect(button.querySelector("svg.lucide-sun.theme-when-dark")).not.toBeNull();
    expect(button.querySelector("svg.lucide-moon.theme-when-light")).not.toBeNull();
    fireEvent.click(button);
    expectTheme("light");
    expect(localStorage.getItem(key)).toBe("light");
    fireEvent.click(button);
    expectTheme("dark");
    expect(localStorage.getItem(key)).toBe("dark");
  });

  it("prefers a stored theme, then retains a new manual choice across system changes", () => {
    localStorage.setItem(key, "light");
    const media = system("dark");
    render(<ThemeToggle />);
    expectTheme("light");
    media.change("light");
    media.change("dark");
    fireEvent.click(expectTheme("light"));
    media.change("light");
    expectTheme("dark");
    expect(localStorage.getItem(key)).toBe("dark");
  });

  it.each(["light", "dark"] as const)("follows the initial and live system %s without writing", initial => {
    const media = system(initial);
    const next = initial === "light" ? "dark" : "light";
    render(<ThemeToggle />);
    expectTheme(initial);
    expect(localStorage.getItem(key)).toBeNull();
    media.change(next);
    expectTheme(next);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("ignores invalid storage on mount", () => {
    localStorage.setItem(key, "system");
    const media = system("light");
    render(<ThemeToggle />);
    expectTheme("light");
    media.change("dark");
    expectTheme("dark");
    expect(localStorage.getItem(key)).toBe("system");
  });

  it.each(["getter", "read", "write"])("keeps an in-page manual choice if storage %s fails", failure => {
    const media = system("light");
    const blocked = vi.fn(() => { throw new Error("blocked storage"); });
    if (failure === "getter") {
      vi.spyOn(window, "localStorage", "get").mockImplementation(blocked);
    } else {
      vi.stubGlobal("localStorage", {
        getItem: failure === "read" ? blocked : () => null,
        setItem: failure === "write" ? blocked : vi.fn(),
      });
    }
    render(<ThemeToggle />);
    fireEvent.click(expectTheme("light"));
    expect(blocked).toHaveBeenCalled();
    expectTheme("dark");
    media.change("dark");
    media.change("light");
    expectTheme("dark");
  });

  it("adopts a manual choice from another tab and ignores later system events", () => {
    const media = system("light");
    render(<ThemeToggle />);
    expectTheme("light");
    storageChange(key, "dark", localStorage);
    expectTheme("dark");
    media.change("dark");
    media.change("light");
    expectTheme("dark");
  });

  it.each([
    { eventKey: key, value: null },
    { eventKey: key, value: "invalid" },
    { eventKey: null, value: null },
  ])("resumes system updates for $eventKey / $value", ({ eventKey, value }) => {
    const media = system("light");
    const write = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => "dark", setItem: write });
    render(<ThemeToggle />);
    expectTheme("dark");
    storageChange(eventKey, value);
    expectTheme("light");
    media.change("dark");
    expectTheme("dark");
    expect(write).not.toHaveBeenCalled();
  });

  it("ignores unrelated, session and unverifiable storage events", () => {
    system("light");
    render(<ThemeToggle />);
    storageChange("other", "dark");
    expectTheme("light");
    storageChange(key, "dark", sessionStorage);
    expectTheme("light");
    const area = window.localStorage;
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("blocked"); });
    storageChange(key, "dark", area);
    expectTheme("light");
  });

  it.each(["modern", "legacy"] as const)("removes %s media and storage listeners on unmount", api => {
    const media = system("light", api);
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<ThemeToggle />);
    expect(media.listeners.size).toBe(1);
    media.change("dark");
    expectTheme("dark");
    unmount();
    expect(media.listeners.size).toBe(0);
    expect(remove).toHaveBeenCalledWith("storage", expect.any(Function));
    media.change("light");
    storageChange(key, "light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it.each(["missing", "throws"])("defaults to dark if matchMedia is %s", api => {
    vi.stubGlobal("matchMedia", api === "missing" ? undefined : () => { throw new Error("blocked"); });
    const { unmount } = render(<ThemeToggle />);
    fireEvent.click(expectTheme("dark"));
    expectTheme("light");
    unmount();
  });
});
