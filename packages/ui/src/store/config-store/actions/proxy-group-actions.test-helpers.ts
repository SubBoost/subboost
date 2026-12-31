import { initialState, type ConfigState } from "../definitions";
import type { SetAndGenerateConfig, StoreState } from "../store-types";
import { createProxyGroupActions } from "./proxy-group-actions";

type HarnessState = ConfigState & Record<string, unknown>;

export function createHarness(overrides: Record<string, unknown> = {}) {
  let state: HarnessState = {
    ...structuredClone(initialState),
    ...overrides,
  };

  const applyPatch = (patch?: Partial<StoreState> | StoreState | void) => {
    if (!patch || patch === state) return;
    state = { ...state, ...patch } as HarnessState;
  };

  const setAndGenerateConfig: SetAndGenerateConfig = (updater) => {
    // createProxyGroupActions only reads ConfigState fields; actions are outside this test harness.
    applyPatch(updater(state as unknown as StoreState));
  };

  const actions = createProxyGroupActions(() => undefined, () => state as unknown as StoreState, setAndGenerateConfig);
  return { actions, getState: () => state };
}
