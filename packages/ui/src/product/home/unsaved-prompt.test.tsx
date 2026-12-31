// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { useUIStore, useUnappliedInputGuard } from "@subboost/ui/store/ui-store";
import { UnsavedPrompt, markDraftSaved } from "./unsaved-prompt";

const warning = "您有未保存的配置更改，确定要离开吗？";
const node = { name: "node-1", type: "http", server: "203.0.113.1", port: 80 } as const;

beforeEach(() => {
  vi.spyOn(navigator, "webdriver", "get").mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  useConfigStore.setState(useConfigStore.getInitialState(), true);
  useUIStore.setState(useUIStore.getInitialState(), true);
  vi.restoreAllMocks();
});

function leave(shouldWarn: boolean) {
  const event = new Event("beforeunload", { cancelable: true });
  // Capture the legacy message separately from the browser's cancellation flag.
  Object.defineProperty(event, "returnValue", { writable: true, value: "" });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(shouldWarn);
  expect(event.returnValue).toBe(shouldWarn ? warning : "");
}

it("observes live edits, ignores derived fields after a save and detaches on unmount", () => {
  const view = render(<UnsavedPrompt />);
  expect(view.container.childElementCount).toBe(0);
  leave(false);
  useConfigStore.setState({ nodes: [node], generatedYaml: "proxies: [node-1]" });
  leave(true);
  markDraftSaved();
  leave(false);
  useConfigStore.setState({
    generatedYaml: "regenerated", history: ["previous"], historyIndex: 0,
    draftRevision: 1, isLoading: true, generatedYamlError: "pending", generateConfig: () => "",
  });
  leave(false);
  useConfigStore.setState({ nodes: [node, { ...node, name: "node-2" }] });
  leave(true);
  useConfigStore.setState({ nodes: [node] });
  leave(false);
  useConfigStore.setState({ proxyGroupAdvancedModeEnabled: true });
  leave(true);
  view.unmount();
  leave(false);
});

it("warns for a pending import even with a saved snapshot and no nodes", () => {
  const source = { id: "a", type: "url", content: "https://local.subboost.test/sub" } as const;
  useConfigStore.setState({ sources: [{ ...source, parsed: false }] });
  markDraftSaved();
  render(<UnsavedPrompt />);
  leave(true);
  useConfigStore.setState({ sources: [{ ...source, parsed: true, lastParsedContent: source.content }] });
  leave(false);
});

function Dialog({ label }: { label: string }) {
  const [value, setValue] = useState("");
  useUnappliedInputGuard(Boolean(value));
  return <input aria-label={label} value={value} onChange={e => setValue(e.target.value)} />;
}

it("guards unapplied input until the last edited dialog clears or closes", () => {
  useConfigStore.setState({ nodes: [node] });
  markDraftSaved();
  render(<UnsavedPrompt />);
  render(<Dialog label="first" />);
  const second = render(<Dialog label="second" />);
  leave(false);
  fireEvent.change(screen.getByLabelText("first"), { target: { value: "pending" } });
  leave(true);
  useConfigStore.setState({ nodes: [] });
  leave(true);
  fireEvent.change(screen.getByLabelText("second"), { target: { value: "other" } });
  fireEvent.change(screen.getByLabelText("first"), { target: { value: "" } });
  leave(true);
  second.unmount();
  leave(false);
});

it("does not register a beforeunload listener under automation", () => {
  vi.spyOn(navigator, "webdriver", "get").mockReturnValue(true);
  useConfigStore.setState({ nodes: [node] });
  const listen = vi.spyOn(window, "addEventListener");
  render(<UnsavedPrompt />);
  expect(listen).not.toHaveBeenCalledWith("beforeunload", expect.any(Function));
  leave(false);
});
