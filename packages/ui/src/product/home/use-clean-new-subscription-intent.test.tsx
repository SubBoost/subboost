// @vitest-environment happy-dom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCleanNewSubscriptionIntent } from "./use-clean-new-subscription-intent";

const store = vi.hoisted(() => ({ reset: vi.fn(), generateConfig: vi.fn() }));

vi.mock("@subboost/ui/store/config-store", () => ({ useConfigStore: { getState: () => store } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function inputs(query: string, authChecked = true) {
  return {
    authChecked, searchParams: new URLSearchParams(query),
    setEditingSubscription: vi.fn(), setSubscriptionName: vi.fn(),
    setSubscriptionUrl: vi.fn(), setCopied: vi.fn(),
  };
}

it("clears the draft once after auth, then re-arms only when the URL intent disappears", () => {
  const initialProps = inputs("newSubscription=1", false);
  const { rerender } = renderHook(useCleanNewSubscriptionIntent, { initialProps });
  expect(store.reset).not.toHaveBeenCalled();
  expect(initialProps.setEditingSubscription).not.toHaveBeenCalled();

  const ready = { ...initialProps, authChecked: true };
  rerender(ready);
  expect(store.reset).toHaveBeenCalledBefore(store.generateConfig);
  expect(ready.setEditingSubscription).toHaveBeenCalledWith(null);
  expect(ready.setSubscriptionName).toHaveBeenCalledWith("");
  expect(ready.setSubscriptionUrl).toHaveBeenCalledWith("");
  expect(ready.setCopied).toHaveBeenCalledWith(false);

  const sameIntent = inputs("newSubscription=1&tab=advanced");
  rerender(sameIntent);
  expect(store.reset).toHaveBeenCalledTimes(1);
  expect(store.generateConfig).toHaveBeenCalledTimes(1);
  expect(sameIntent.setCopied).not.toHaveBeenCalled();

  rerender(inputs(""));
  expect(store.reset).toHaveBeenCalledTimes(1);
  rerender(sameIntent);
  expect(store.reset).toHaveBeenCalledTimes(2);
  expect(store.generateConfig).toHaveBeenCalledTimes(2);
  expect(sameIntent.setCopied).toHaveBeenCalledWith(false);
});

it.each(["newSubscription=0", "newSubscription=1&editSubscriptionId=sub-1"])(
  "preserves the draft for %s",
  (query) => {
    const initialProps = inputs(query);
    renderHook(useCleanNewSubscriptionIntent, { initialProps });
    expect(store.reset).not.toHaveBeenCalled();
    expect(store.generateConfig).not.toHaveBeenCalled();
    expect(initialProps.setEditingSubscription).not.toHaveBeenCalled();
  },
);
