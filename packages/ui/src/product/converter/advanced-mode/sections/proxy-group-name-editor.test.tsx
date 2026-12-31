// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  ProxyGroupNameEditor, PROXY_GROUP_EMOJI_LIBRARY, buildProxyGroupName,
  parseProxyGroupNameDraft, toProxyGroupNameDraft,
} from "./proxy-group-name-editor";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("normalizes strings, malformed drafts, and optional emoji", () => {
  expect(PROXY_GROUP_EMOJI_LIBRARY.length).toBeGreaterThan(300);
  expect(PROXY_GROUP_EMOJI_LIBRARY).toEqual(expect.arrayContaining(["😀", "🧠", "🚀", "🇺🇸"]));
  expect(parseProxyGroupNameDraft("🤖 AI 服务", "🧩")).toEqual({ emoji: "🤖", name: "AI 服务" });
  expect(parseProxyGroupNameDraft(" Group A ", "")).toEqual({ emoji: "", name: "Group A" });
  // @ts-expect-error Exercise a non-string value from an invalid saved draft.
  expect(parseProxyGroupNameDraft(123, "🔗")).toEqual({ emoji: "🔗", name: "" });
  expect(toProxyGroupNameDraft("⚡ 快速选择", "🔗")).toEqual({ emoji: "⚡", name: "快速选择" });
  expect(toProxyGroupNameDraft(null)).toEqual({ emoji: "🧩", name: "" });
  expect(toProxyGroupNameDraft({ emoji: "", name: "" }, "🔗")).toEqual({ emoji: "", name: "" });
  // @ts-expect-error Both saved fields can be malformed.
  expect(toProxyGroupNameDraft({ emoji: 1, name: 2 }, "🔗")).toEqual({ emoji: "🔗", name: "" });
  expect(buildProxyGroupName({ emoji: "🧩", name: "自定义" })).toBe("🧩 自定义");
  expect(buildProxyGroupName("🔗 链路")).toBe("🔗 链路");
  expect(buildProxyGroupName({ emoji: "", name: "自定义" })).toBe("自定义");
  expect(buildProxyGroupName({ emoji: "🧩", name: "   " })).toBe("");
});

it("keeps a required emoji and forwards only completed input-method keystrokes", () => {
  const onChange = vi.fn();
  const onKeyDown = vi.fn();
  render(<ProxyGroupNameEditor value={{ emoji: "🧩", name: "旧名称" }} allowEmptyEmoji={false}
    onChange={onChange} autoFocus onKeyDown={onKeyDown} />);
  const emoji = screen.getByLabelText<HTMLInputElement>("emoji");
  const name = screen.getByPlaceholderText<HTMLInputElement>("代理组名称");
  expect(document.activeElement).toBe(name);
  expect(name.value).toBe("旧名称");
  expect(emoji.value).toBe("🧩");
  expect(emoji.parentElement?.className).toContain("w-[51px]");
  expect([...emoji.classList]).toEqual(expect.arrayContaining(["pl-2", "pr-5"]));
  expect(screen.getByTitle("选择 emoji").className).toContain("right-1");
  expect(screen.queryByTitle("随机 emoji")).toBeNull();
  fireEvent.change(emoji, { target: { value: "" } });
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.change(emoji, { target: { value: " 🤖 " } });
  fireEvent.change(name, { target: { value: "新名称" } });
  expect(onChange.mock.calls).toEqual([[{ emoji: "🤖", name: "旧名称" }], [{ emoji: "🧩", name: "新名称" }]]);
  fireEvent.keyDown(name, { key: "Enter", isComposing: true });
  fireEvent.keyDown(name, { key: "Escape", keyCode: 229 });
  expect(onKeyDown).not.toHaveBeenCalled();
  fireEvent.keyDown(name, { key: "Enter" });
  expect(onKeyDown).toHaveBeenCalledWith(expect.objectContaining({ key: "Enter" }));
});

it("filters the menu while keeping random selection available", () => {
  const onChange = vi.fn();
  render(<ProxyGroupNameEditor value="🧩 自动选择" onChange={onChange} />);
  fireEvent.change(screen.getByLabelText("emoji"), { target: { value: "" } });
  expect(onChange).toHaveBeenCalledWith({ emoji: "", name: "自动选择" });
  const open = () => fireEvent.keyDown(screen.getByTitle("选择 emoji"), { key: "Enter" });
  open();
  const random = screen.getByTitle("随机 emoji");
  expect(random.className).toContain("justify-center");
  expect(random.nextElementSibling?.textContent).toBe("🧩");
  const search = screen.getByPlaceholderText("搜索 emoji");
  fireEvent.change(search, { target: { value: "🚀" } });
  expect(screen.getAllByRole("menuitem").map(item => item.textContent)).toEqual(["", "🚀"]);
  fireEvent.change(search, { target: { value: "🤖" } });
  expect(screen.getAllByRole("menuitem").map(item => item.textContent)).toEqual(["", "🤖"]);
  fireEvent.click(screen.getByText("🤖"));
  expect(onChange).toHaveBeenLastCalledWith({ emoji: "🤖", name: "自动选择" });
  open();
  vi.spyOn(Math, "random").mockReturnValue(0);
  fireEvent.click(screen.getByTitle("随机 emoji"));
  expect(onChange).toHaveBeenLastCalledWith({ emoji: "🚀", name: "自动选择" });
});
