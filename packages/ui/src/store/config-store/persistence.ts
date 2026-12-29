import type { ConfigState } from "./definitions";
import { getBuiltinTemplateId } from "@subboost/core/templates/builtin";
import { safeParseJsonObject } from "@subboost/core/json";
import { normalizeNodeNameFilterConfig } from "@subboost/core/subscription/node-name-filter";
import { getConfigDraftStorageNameForUser } from "./draft-storage";

export {
  CONFIG_DRAFT_GUEST_STORAGE_NAME,
  getConfigDraftStorageNameForUser,
} from "./draft-storage";

export const CONFIG_DRAFT_STORAGE_VERSION = 13;

export type ConfigDraft = Partial<Omit<ConfigState, "appliedTemplateId">> & {
  builtinTemplateSelected?: boolean;
};

export function isCompatibleConfigDraftVersion(version: unknown): boolean {
  return version === 11 || version === 12 || version === CONFIG_DRAFT_STORAGE_VERSION;
}

type ConfigDraftStorage = Pick<Storage, "getItem" | "setItem">;

export function createSafeConfigDraftStorage(
  getStorage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | null = () =>
    typeof window === "undefined" ? null : window.localStorage
) {
  return {
    getItem(key: string): string | null {
      try {
        return getStorage()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        getStorage()?.setItem(key, value);
      } catch {
        // Keep the current in-memory draft editable when storage is unavailable.
      }
    },
    removeItem(key: string): void {
      try {
        getStorage()?.removeItem(key);
      } catch {
        // Storage availability must not block clearing the persisted draft.
      }
    },
  };
}

type PersistedEnvelope = {
  state?: unknown;
  version?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function normalizePersistedConfigState(
  persistedState: unknown,
  options: { discardDraft?: boolean } = {}
): ConfigDraft {
  if (options.discardDraft) return {};
  const state = (isRecord(persistedState) ? persistedState : {}) as ConfigDraft;

  return {
    ...(state.template === "minimal" || state.template === "standard" || state.template === "full"
      ? { template: state.template }
      : {}),
    ...(typeof state.builtinTemplateSelected === "boolean"
      ? { builtinTemplateSelected: state.builtinTemplateSelected }
      : {}),
    ...(Array.isArray(state.enabledProxyGroups)
      ? { enabledProxyGroups: state.enabledProxyGroups.filter((item): item is string => typeof item === "string") }
      : {}),
    hiddenProxyGroups: normalizeStringArray(state.hiddenProxyGroups),
    ...(typeof state.dnsYaml === "string" ? { dnsYaml: state.dnsYaml } : {}),
    ...(typeof state.mixedPort === "number" ? { mixedPort: state.mixedPort } : {}),
    ...(typeof state.allowLan === "boolean" ? { allowLan: state.allowLan } : {}),
    ...(typeof state.testUrl === "string" ? { testUrl: state.testUrl } : {}),
    ...(typeof state.testInterval === "number" ? { testInterval: state.testInterval } : {}),
    sharedHealthChecks: state.sharedHealthChecks === true,
    ...(typeof state.ruleProviderBaseUrl === "string" ? { ruleProviderBaseUrl: state.ruleProviderBaseUrl } : {}),
    ...(typeof state.proxyGroupAdvancedModeEnabled === "boolean"
      ? { proxyGroupAdvancedModeEnabled: state.proxyGroupAdvancedModeEnabled }
      : {}),
    nodeNameFilter: normalizeNodeNameFilterConfig(state.nodeNameFilter),
    cnIpNoResolve: typeof state.cnIpNoResolve === "boolean" ? state.cnIpNoResolve : true,
    experimentalCnUseCnRuleSet:
      typeof state.experimentalCnUseCnRuleSet === "boolean" ? state.experimentalCnUseCnRuleSet : true,
  };
}

// Older drafts stored only the base template. Long-term drafts omit custom template IDs.
export function restoreConfigDraft({ builtinTemplateSelected, ...draft }: ConfigDraft): Partial<ConfigState> {
  if (!draft.template) return draft;
  return {
    ...draft,
    appliedTemplateId: builtinTemplateSelected === false ? null : getBuiltinTemplateId(draft.template),
  };
}

export function partializeConfigState(state: ConfigState): ConfigDraft {
  return {
    template: state.template,
    builtinTemplateSelected: state.appliedTemplateId === getBuiltinTemplateId(state.template),
    enabledProxyGroups: state.enabledProxyGroups,
    hiddenProxyGroups: state.hiddenProxyGroups,
    dnsYaml: state.dnsYaml,
    mixedPort: state.mixedPort,
    allowLan: state.allowLan,
    testUrl: state.testUrl,
    testInterval: state.testInterval,
    sharedHealthChecks: state.sharedHealthChecks,
    ruleProviderBaseUrl: state.ruleProviderBaseUrl,
    proxyGroupAdvancedModeEnabled: state.proxyGroupAdvancedModeEnabled,
    nodeNameFilter: normalizeNodeNameFilterConfig(state.nodeNameFilter),
    cnIpNoResolve: state.cnIpNoResolve,
    experimentalCnUseCnRuleSet: state.experimentalCnUseCnRuleSet,
  };
}

function parsePersistedEnvelope(raw: string | null): PersistedEnvelope | null {
  if (!raw) return null;
  return safeParseJsonObject(raw) as PersistedEnvelope | null;
}

function readPersistedConfigState(storage: ConfigDraftStorage, storageName: string): ConfigDraft | null {
  const envelope = parsePersistedEnvelope(storage.getItem(storageName));
  if (!envelope) return null;
  return normalizePersistedConfigState(envelope.state, {
    discardDraft: !isCompatibleConfigDraftVersion(envelope.version),
  });
}

export function prepareConfigDraftScope(storage: ConfigDraftStorage, userId: string | null | undefined) {
  const storageName = getConfigDraftStorageNameForUser(userId);

  return {
    storageName,
    state: readPersistedConfigState(storage, storageName) ?? {},
  };
}
