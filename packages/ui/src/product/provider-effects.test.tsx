// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProductApiAdapterProvider, getActiveProductApiAdapter, useProductApiAdapter } from "./api-adapter";
import {
  ProductInteractionAdapterProvider,
  getActiveProductInteractionAdapter,
  useProductInteractionAdapter,
} from "./interactions";

afterEach(cleanup);

const url = "https://local.subboost.test/source";

function Consumer() {
  const { sourceImport } = useProductApiAdapter();
  const { modeChanged } = useProductInteractionAdapter();
  return (
    <button disabled={!sourceImport || !modeChanged} onClick={() => {
      void sourceImport?.importSource({ url });
      modeChanged?.({ mode: "advanced" });
    }}>Import</button>
  );
}

function adapters() {
  return {
    api: { sourceImport: { importSource: vi.fn().mockResolvedValue({ content: "", headers: {} }) } },
    interactions: { modeChanged: vi.fn() },
  };
}

function Providers({ value }: { value?: ReturnType<typeof adapters> }) {
  return (
    <ProductApiAdapterProvider adapter={value?.api}>
      <ProductInteractionAdapterProvider adapter={value?.interactions}>
        <Consumer />
      </ProductInteractionAdapterProvider>
    </ProductApiAdapterProvider>
  );
}

it("updates active adapters and context consumers together and restores defaults on unmount", () => {
  const api = getActiveProductApiAdapter();
  const interactions = getActiveProductInteractionAdapter();
  const view = render(<Providers />);
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Import" });
  expect(button.disabled).toBe(true);
  const first = adapters();
  const second = adapters();
  for (const value of [first, second]) {
    view.rerender(<Providers value={value} />);
    expect(getActiveProductApiAdapter()).toBe(value.api);
    expect(getActiveProductInteractionAdapter()).toBe(value.interactions);
    fireEvent.click(button);
    expect(value.api.sourceImport.importSource).toHaveBeenCalledWith({ url });
    expect(value.interactions.modeChanged).toHaveBeenCalledWith({ mode: "advanced" });
  }
  expect(first.api.sourceImport.importSource).toHaveBeenCalledOnce();
  expect(first.interactions.modeChanged).toHaveBeenCalledOnce();
  view.unmount();
  expect(getActiveProductApiAdapter()).toBe(api);
  expect(getActiveProductInteractionAdapter()).toBe(interactions);
});

it("does not clear a newer root's active adapters when the older root unmounts", () => {
  const first = render(<Providers value={adapters()} />);
  const value = adapters();
  const second = render(<Providers value={value} />);
  first.unmount();
  expect(getActiveProductApiAdapter()).toBe(value.api);
  expect(getActiveProductInteractionAdapter()).toBe(value.interactions);
  second.unmount();
  expect(getActiveProductApiAdapter()).not.toBe(value.api);
  expect(getActiveProductInteractionAdapter()).not.toBe(value.interactions);
});
