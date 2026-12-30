import { stripImportedNodeControlFieldsFromList } from "@subboost/core/subscription/imported-node-controls";
import { parseNodeNameFilterConfig } from "@subboost/core/subscription/node-name-filter";
import { normalizeSubscriptionResponseInfo } from "@subboost/core/subscription/subscription-response-info";
import { tryNormalizeSubscriptionUrlInput } from "@subboost/core/subscription/url-input";
import type { ParsedNode } from "@subboost/core/types/node";
import { getNodeEndpointError } from "@subboost/core/node-endpoint";
import { MIHOMO_STRING_SCALAR_FIELDS, normalizeMihomoStringScalar } from "@subboost/core/mihomo/string-scalar";
import { normalizeProtocolFields } from "@subboost/core/mihomo/protocol-fields";
import { resolveSubscriptionAutoUpdateState, type SubscriptionAutoUpdateStateFields } from "./auto-update-state";
import { normalizeSavedSourcesForPersistence, type NormalizeSavedSourcesForPersistenceOptions } from "./saved-sources";
import { resolveSmartNodeMatchingEnabled } from "./refresh-node-snapshot";

export type SubscriptionConfigInput = {
  config?: unknown;
  smartNodeMatchingEnabled?: unknown;
};

export type NormalizeSubscriptionConfigOptions = NormalizeSavedSourcesForPersistenceOptions & {
  existingConfig?: Record<string, unknown>;
  mergeExistingConfig?: boolean;
  defaultSmartNodeMatchingEnabled?: boolean;
};

export type SubscriptionSummaryDataSource = {
  id: string;
  name: string;
  token: string;
  isPrimary: boolean;
  autoUpdateInterval?: number | null;
  autoUpdateState?: Partial<SubscriptionAutoUpdateStateFields> | null;
  lastUpdatedAt?: Date | string | null;
  lastAccessedAt?: Date | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  cacheExpiresAt?: Date | string | null;
};

export type SubscriptionSecretsData = {
  urls: string[];
  nodes: unknown[];
  config: Record<string, unknown>;
  subscriptionInfo: Record<string, unknown>;
};

export type SerializeSubscriptionOptions = {
  subscriptionUrl: string;
  dateMode?: "preserve" | "iso";
  yamlUrl?: string;
  includeCounts?: boolean;
  includeFailureSourceState?: boolean;
  includeLastAttemptedAt?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function maybeIso(value: Date | string | null | undefined, mode: "preserve" | "iso") {
  if (value === null || value === undefined) return value ?? null;
  return mode === "iso" && value instanceof Date ? value.toISOString() : value;
}

export function normalizeSubscriptionName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export const MAX_SUBSCRIPTION_NAME_LENGTH = 100;

export function buildDuplicateSubscriptionInput(
  source: { name: string; autoUpdateInterval: number | null },
  secrets: SubscriptionSecretsData
) {
  const suffix = " 副本";
  const name = source.name.slice(0, MAX_SUBSCRIPTION_NAME_LENGTH - suffix.length)
    .replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
  return {
    name: name + suffix,
    urls: secrets.urls,
    nodes: secrets.nodes,
    config: secrets.config,
    subscriptionInfo: secrets.subscriptionInfo,
    autoUpdateInterval: source.autoUpdateInterval,
  };
}

export function normalizeSubscriptionUrlList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => tryNormalizeSubscriptionUrlInput(item) ?? item.trim())
    .filter(Boolean);
}

export function normalizeSubscriptionNodeList(value: unknown): ParsedNode[] {
  return Array.isArray(value) ? stripImportedNodeControlFieldsFromList(value as ParsedNode[]) : [];
}

export function validateSubscriptionNodeList(value: unknown): ParsedNode[] {
  if (!Array.isArray(value)) throw new Error("节点列表必须是数组");

  const admitted: unknown[] = [];
  for (let index = 0; index < value.length; index += 1) {
    let item = value[index];
    admitted.push(item);
    if (!isRecord(item)) throw new Error(`节点 #${index + 1} 必须是对象`);

    const name = typeof item.name === "string" ? item.name.trim() : "";
    const type = typeof item.type === "string" ? item.type.trim().toLowerCase() : "";
    if (!name) throw new Error(`节点 #${index + 1} 缺少有效名称`);
    if (!type) throw new Error(`节点 #${index + 1} 缺少有效类型`);

    if (type === "relay") {
      if (!Array.isArray(item.proxies) || item.proxies.length === 0 || item.proxies.some((proxy) => typeof proxy !== "string" || !proxy.trim())) {
        throw new Error(`节点 #${index + 1} 的 relay proxies 必须是非空字符串数组`);
      }
      continue;
    }

    if (["vless", "tailscale", "snell", "naive", "tsubasa", "sudoku", "gost-relay", "zerotier", "easytier", "rematch"].includes(type)) {
      try {
        // Store the canonical type: the endpoint exemption matches any casing, Mihomo does not.
        item = normalizeProtocolFields({ ...item, type });
      } catch (error) {
        throw new Error(`节点 #${index + 1} 的 ${error instanceof Error ? error.message : "节点字段无效"}`);
      }
      admitted[index] = item;
    }

    const endpointError = getNodeEndpointError(item);
    if (endpointError) throw new Error(`节点 #${index + 1} ${endpointError.startsWith("端口") ? "的" : ""}${endpointError}`);
    for (const field of MIHOMO_STRING_SCALAR_FIELDS) {
      if (item[field] === undefined || item[field] === null) continue;
      if (normalizeMihomoStringScalar(item[field]) === undefined) {
        throw new Error(`节点 #${index + 1} 的 ${field} 必须是字符串或可无损表示的整数`);
      }
    }
  }

  return stripImportedNodeControlFieldsFromList(admitted as ParsedNode[]);
}

export function normalizeSubscriptionInfoForPersistence(value: unknown): Record<string, unknown> | null {
  return normalizeSubscriptionResponseInfo(value);
}

export function areSubscriptionUrlListsEquivalent(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const a = left.slice().sort();
  const b = right.slice().sort();
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function normalizeSubscriptionConfigForPersistence(
  input: SubscriptionConfigInput,
  options: NormalizeSubscriptionConfigOptions = {}
): Record<string, unknown> {
  const existingConfig = options.existingConfig ?? {};
  const submittedConfig = isRecord(input.config) ? input.config : {};
  const baseConfig =
    input.config === undefined
      ? { ...existingConfig }
      : options.mergeExistingConfig === false
        ? { ...submittedConfig }
        : { ...existingConfig, ...submittedConfig };

  if ("sources" in baseConfig || options.fallbackUrls) {
    const sources = normalizeSavedSourcesForPersistence(baseConfig.sources, options);
    if (sources.length > 0) {
      baseConfig.sources = sources;
    } else {
      delete baseConfig.sources;
    }
  }

  if ("nodeNameFilter" in baseConfig) {
    baseConfig.nodeNameFilter = parseNodeNameFilterConfig(baseConfig.nodeNameFilter);
  }

  if (typeof input.smartNodeMatchingEnabled === "boolean") {
    baseConfig.smartNodeMatchingEnabled = input.smartNodeMatchingEnabled;
  } else if (typeof baseConfig.smartNodeMatchingEnabled !== "boolean" && options.defaultSmartNodeMatchingEnabled !== undefined) {
    baseConfig.smartNodeMatchingEnabled = options.defaultSmartNodeMatchingEnabled;
  }

  return baseConfig;
}

export function serializeSubscriptionAutoUpdateState(
  source: { autoUpdateState?: Partial<SubscriptionAutoUpdateStateFields> | null },
  mode: "preserve" | "iso" = "preserve",
  options: { includeFailureSourceState?: boolean; includeLastAttemptedAt?: boolean } = {}
) {
  const state = resolveSubscriptionAutoUpdateState(source);
  return {
    externalFailureCount: state.externalFailureCount,
    ...(options.includeFailureSourceState === false ? {} : { failureSourceState: state.failureSourceState }),
    lastFailedAt: maybeIso(state.lastFailedAt, mode),
    ...(options.includeLastAttemptedAt === false ? {} : { lastAttemptedAt: maybeIso(state.lastAttemptedAt, mode) }),
    nodeQuotaFailureCount: state.nodeQuotaFailureCount,
    lastNodeQuotaExceededAt: maybeIso(state.lastNodeQuotaExceededAt, mode),
    lastNodeQuotaActual: state.lastNodeQuotaActual,
    lastNodeQuotaLimit: state.lastNodeQuotaLimit,
    disabledAt: maybeIso(state.disabledAt, mode),
    disabledReason: state.disabledReason,
    disabledPreviousInterval: state.disabledPreviousInterval,
  };
}

export function serializeSubscriptionSummaryData(
  subscription: SubscriptionSummaryDataSource,
  secrets: Pick<SubscriptionSecretsData, "config" | "nodes">,
  options: SerializeSubscriptionOptions
) {
  const dateMode = options.dateMode ?? "preserve";
  const sources = Array.isArray(secrets.config.sources) ? secrets.config.sources : [];
  return {
    id: subscription.id,
    name: subscription.name,
    token: subscription.token,
    subscriptionUrl: options.subscriptionUrl,
    ...(options.yamlUrl ? { yamlUrl: options.yamlUrl } : {}),
    ...(options.includeCounts ? { nodeCount: secrets.nodes.length, sourceCount: sources.length } : {}),
    isPrimary: subscription.isPrimary,
    autoUpdateInterval: subscription.autoUpdateInterval ?? null,
    smartNodeMatchingEnabled: resolveSmartNodeMatchingEnabled(secrets.config),
    ...("cacheExpiresAt" in subscription ? { cacheExpiresAt: maybeIso(subscription.cacheExpiresAt, dateMode) } : {}),
    ...("lastAccessedAt" in subscription ? { lastAccessedAt: maybeIso(subscription.lastAccessedAt, dateMode) } : {}),
    ...("lastUpdatedAt" in subscription ? { lastUpdatedAt: maybeIso(subscription.lastUpdatedAt, dateMode) } : {}),
    ...(subscription.createdAt !== undefined ? { createdAt: maybeIso(subscription.createdAt, dateMode) } : {}),
    ...(subscription.updatedAt !== undefined ? { updatedAt: maybeIso(subscription.updatedAt, dateMode) } : {}),
    autoUpdateState: serializeSubscriptionAutoUpdateState(subscription, dateMode, {
      includeFailureSourceState: options.includeFailureSourceState,
      includeLastAttemptedAt: options.includeLastAttemptedAt,
    }),
  };
}

export function serializeSubscriptionDetailData(
  subscription: SubscriptionSummaryDataSource,
  secrets: SubscriptionSecretsData,
  options: SerializeSubscriptionOptions
) {
  return {
    ...serializeSubscriptionSummaryData(subscription, secrets, options),
    urls: secrets.urls,
    nodes: secrets.nodes,
    config: secrets.config,
    subscriptionInfo: secrets.subscriptionInfo,
  };
}
