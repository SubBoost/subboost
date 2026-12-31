// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ScrollLockStabilizer } from "./scroll-lock-stabilizer";

const variable = "--removed-body-scroll-bar-size";
const lock = "data-scroll-locked";

function expectGap(px: number) {
  for (const element of [document.documentElement, document.body]) {
    expect(element.style.getPropertyValue(variable)).toBe(`${px}px`);
    expect(element.style.getPropertyPriority(variable)).toBe("important");
  }
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.removeAttribute(lock);
  document.documentElement.style.removeProperty(variable);
  document.body.style.removeProperty(variable);
});

it("stabilizes both scrollbar gaps through resize, scroll locking and teardown", async () => {
  const root = document.documentElement;
  let width = 980;
  vi.stubGlobal("innerWidth", 1000);
  vi.spyOn(root, "clientWidth", "get").mockImplementation(() => width);
  const writes = vi.spyOn(root.style, "setProperty");
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  const remove = vi.spyOn(window, "removeEventListener");
  const resize = () => fireEvent(window, new Event("resize"));
  const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  const { unmount } = render(<ScrollLockStabilizer />);
  expectGap(20);

  width = 990;
  resize();
  resize();
  expect(cancel).toHaveBeenCalled();
  await nextFrame();
  expectGap(10);
  writes.mockClear();
  resize();
  await nextFrame();
  expect(writes).not.toHaveBeenCalled();

  width = 970;
  document.body.style.removeProperty(variable);
  document.body.setAttribute(lock, "1");
  await waitFor(() => expectGap(10));
  resize();
  await nextFrame();
  expectGap(10);
  document.body.removeAttribute(lock);
  await waitFor(() => expectGap(30));

  width = 1001;
  resize();
  await nextFrame();
  expectGap(0);
  width = 980;
  resize();
  cancel.mockClear();
  unmount();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith("resize", expect.any(Function));
  writes.mockClear();
  document.body.setAttribute(lock, "1");
  resize();
  await nextFrame();
  expect(writes).not.toHaveBeenCalled();
  expectGap(0);
});
