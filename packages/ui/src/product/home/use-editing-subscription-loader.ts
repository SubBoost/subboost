"use client";

import * as React from "react";
import type { SubscriptionSource } from "@subboost/ui/store/config-store";
import type { ParsedNode } from "@subboost/core/types/node";
import { createDeletedNodeMatcher, isDeletedNodeSnapshot } from "@subboost/core/subscription/source-node-refresh";
import { getBuiltinTemplateId, isBuiltinTemplateId } from "@subboost/core/templates/builtin";
import type { EditingSubscriptionLoaderOptions } from "./editing-subscription-types";
import { normalizePersistedRuleOrder } from "@subboost/core/generator/rules";
import { ensureCustomRulesHaveIds } from "@subboost/core/rules/custom-rule-utils";
import { normalizeRuleModelFromConfig } from "@subboost/core/rules/rule-model";
import { resolveProxyGroupAdvancedModeEnabled } from "@subboost/core/proxy-group-advanced-mode";
import { normalizeProxyGroupAdvancedConfig } from "@subboost/core/proxy-group-advanced";
import { tryNormalizeSubscriptionUrlInput } from "@subboost/core/subscription/url-input";
import {
  hasSubscriptionUserInfo,
  normalizeSubscriptionUserInfo,
  type SubscriptionUserInfo,
} from "@subboost/core/subscription/subscription-userinfo";
import {
  normalizeNodeNameFilterConfig,
  type NodeNameFilterConfig,
} from "@subboost/core/subscription/node-name-filter";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { initialState, type ConfigState } from "@subboost/ui/store/config-store/definitions";
import { captureAuthConfigHandoff } from "@subboost/ui/store/config-store/auth-handoff";
import { toast } from "@subboost/ui/components/ui/toaster";
import { markDraftSaved } from "./unsaved-prompt";
import {
  ensureNodeOriginName,
  ensureNodesHaveValidSourceIds,
  getNodeOriginName,
  getNodeSourceIds,
} from "./editing-subscription-node-sources";

function readDeletedNodes(value: unknown): ConfigState["deletedNodes"] {
  if (!Array.isArray(value)) return [];
  const result: ConfigState["deletedNodes"] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const snapshot = isDeletedNodeSnapshot(record.node) ? record.node : undefined;
    const originName = typeof record.originName === "string" && record.originName.trim()
      ? record.originName.trim()
      : snapshot && getNodeOriginName(snapshot).trim();
    if (!originName) continue;
    const name = typeof record.name === "string" && record.name.trim() ? record.name.trim() : snapshot?.name ?? originName;
    const entry: ConfigState["deletedNodes"][number] = { originName, name };
    if (snapshot) {
      entry.node = snapshot;
      if (Array.isArray(record.groupMemberships)) entry.groupMemberships = record.groupMemberships;
      const port = record.listenerPort;
      if (typeof port === "number" && Number.isInteger(port) && port > 0 && port <= 65535) entry.listenerPort = port;
      for (const key of ["dialerRelayGroupIds", "dialerTargetGroupIds"] as const) {
        const ids = record[key];
        if (Array.isArray(ids)) entry[key] = ids.filter((id): id is string => typeof id === "string");
      }
    }
    result.push(entry);
  }
  return result;
}

export function useEditingSubscriptionLoader({
  editSubscriptionId,
  hasEditingSubscription = false,
  userId,
  authChecked = true,
  loadSubscription,
  loginHref = "/login",
  setCopied,
  setEditingSubscription,
  setStoreSources,
  setSubscriptionName,
  setSubscriptionUrl,
}: EditingSubscriptionLoaderOptions): boolean {
  const [isLoadingEditingSubscription, setIsLoadingEditingSubscription] = React.useState(false);
  const previousEditId = React.useRef<string | null>(null);

  // 编辑状态以网址为准：网址没有 editSubscriptionId 时，丢弃其它页面留下的编辑记录，
  // 让保存走新建，同时保留当前配置（例如刚从模板库应用的模板）。
  // 同一页面内退出编辑由下方加载逻辑处理，那里会一并重置配置。
  React.useEffect(() => {
    if (editSubscriptionId || !hasEditingSubscription || previousEditId.current) return;
    setEditingSubscription(null);
    setSubscriptionName("");
    setSubscriptionUrl("");
    setCopied(false);
  }, [
    editSubscriptionId,
    hasEditingSubscription,
    setCopied,
    setEditingSubscription,
    setSubscriptionName,
    setSubscriptionUrl,
  ]);

  // 从“我的订阅”跳转回来时，加载订阅详情到首页编辑器
  React.useEffect(() => {
    if (!editSubscriptionId) {
      if (previousEditId.current) {
        useConfigStore.getState().reset();
        useConfigStore.getState().generateConfig();
        setEditingSubscription(null);
        setSubscriptionName("");
        setSubscriptionUrl("");
        setCopied(false);
      }
      previousEditId.current = null;
      setIsLoadingEditingSubscription(false);
      return;
    }
    if (!authChecked) return;
    previousEditId.current = editSubscriptionId;

    let cancelled = false;
    let revision = useConfigStore.getState().draftRevision;
    const isCurrent = () => !cancelled && useConfigStore.getState().draftRevision === revision;
    const run = async () => {
      setIsLoadingEditingSubscription(true);
      try {
        if (!loadSubscription) {
          throw new Error("当前应用未配置订阅加载接口");
        }
        const res = await loadSubscription(editSubscriptionId);
        if (!isCurrent()) return;
        if (res.status === 401) {
          captureAuthConfigHandoff(useConfigStore.getState());
          window.location.href = loginHref;
          return;
        }

        const data = (await res.json()) as unknown;
        if (!isCurrent()) return;
        if (!res.ok) {
          const err = (data as { error?: string })?.error || "加载订阅失败";
          throw new Error(err);
        }

        const sub = (data as { subscription?: any })?.subscription;
        if (!sub?.id || !sub?.token) {
          throw new Error("订阅数据不完整");
        }

        const urls = Array.isArray(sub.urls) ? (sub.urls.filter((u: unknown) => typeof u === "string") as string[]) : [];
        const loadedNodesRaw = Array.isArray(sub.nodes) ? (sub.nodes as ParsedNode[]) : [];
        const loadedNodes = loadedNodesRaw.map(ensureNodeOriginName);
        const nodeSourceIdSet = (() => {
          const out = new Set<string>();
          for (const node of loadedNodes) {
            for (const id of getNodeSourceIds(node)) out.add(id);
          }
          return out;
        })();
        const cfg = sub.config && typeof sub.config === "object" ? (sub.config as Record<string, unknown>) : {};
        const subscriptionInfoFromRecord = normalizeSubscriptionUserInfo((sub as any).subscriptionInfo);
        const hasSubscriptionInfoFromRecord = hasSubscriptionUserInfo(subscriptionInfoFromRecord);
        const deletedNodesFromCfg = readDeletedNodes(cfg.deletedNodes);
        const deletedNames = new Set(deletedNodesFromCfg.map((item) => item.originName));
        if (Array.isArray(cfg.deletedNodeNames)) {
          for (const name of cfg.deletedNodeNames) {
            if (typeof name === "string" && name.trim()) deletedNames.add(name.trim());
          }
        }
        const deletedNodeNamesMerged = Array.from(deletedNames);
        const isDeleted = createDeletedNodeMatcher(loadedNodes, deletedNodeNamesMerged, deletedNodesFromCfg, { saved: true });
        const filteredLoadedNodes = loadedNodes.filter((node) => !isDeleted(node));
        if (!deletedNodesFromCfg.length && deletedNames.size) {
          // Avoid turning an ambiguous legacy marker into a specific display name on the next save.
          const liveOrigins = new Set(filteredLoadedNodes.map(getNodeOriginName));
          for (const originName of deletedNames) {
            if (!liveOrigins.has(originName)) deletedNodesFromCfg.push({ originName, name: originName });
          }
        }

        // 优先从 config.sources 恢复用户当时的“输入源”（保留 YAML/节点链接/多个 URL 的顺序）
        // 若订阅记录尚未保存 sources，则仅按 urls 重建，避免插入空白 YAML/#nodes 导致顺序错乱。
        const rebuildSourcesFromConfig = (raw: unknown): SubscriptionSource[] => {
          if (!Array.isArray(raw)) return [];

          const validTypes = new Set(["url", "yaml", "nodes"]);
          const normalized = raw
            .map((item) => {
              if (!item || typeof item !== "object") return null;
              const id = (item as any).id;
              const t = (item as any).type;
              const c = (item as any).content;
              if (typeof t !== "string" || !validTypes.has(t)) return null;
              if (typeof c !== "string" || !c.trim()) return null;
              const lastParsedContent = (item as any).lastParsedContent;
              const tag = (item as any).tag;
              const nameTemplate = (item as any).nameTemplate;
              const useProxyProviders = (item as any).useProxyProviders;
              const userinfoUrl = (item as any).userinfoUrl;
              const userinfoUserAgent = (item as any).userinfoUserAgent;
              const subscriptionUserInfo = normalizeSubscriptionUserInfo((item as any).subscriptionUserInfo);
              const lastParsedTag = (item as any).lastParsedTag;
              const lastParsedNameTemplate = (item as any).lastParsedNameTemplate;
              const normalizedContent =
                t === "url" ? tryNormalizeSubscriptionUrlInput(c) ?? c.trim() : c;
              const normalizedUserinfoUrl =
                t === "url" && typeof userinfoUrl === "string" && userinfoUrl.trim()
                  ? (tryNormalizeSubscriptionUrlInput(userinfoUrl) ?? userinfoUrl.trim())
                  : undefined;
              return {
                id: typeof id === "string" && id.trim() ? id.trim() : undefined,
                type: t as "url" | "yaml" | "nodes",
                content: normalizedContent,
                formNodeSource: t === "yaml" && (item as any).formNodeSource === true,
                lastParsedContent:
                  typeof lastParsedContent === "string" && lastParsedContent.trim()
                    ? (
                        t === "url"
                          ? (tryNormalizeSubscriptionUrlInput(lastParsedContent) ?? lastParsedContent.trim())
                          : lastParsedContent.trim()
                      )
                    : undefined,
                tag: typeof tag === "string" && tag.trim() ? tag.trim() : undefined,
                nameTemplate: typeof nameTemplate === "string" && nameTemplate.trim() ? nameTemplate.trim() : undefined,
                subscriptionUserInfo: hasSubscriptionUserInfo(subscriptionUserInfo) ? subscriptionUserInfo : undefined,
                useProxyProviders: t === "url" && useProxyProviders === true ? true : undefined,
                userinfoUrl: normalizedUserinfoUrl,
                userinfoUserAgent:
                  t === "url" && typeof userinfoUserAgent === "string" && userinfoUserAgent.trim()
                    ? userinfoUserAgent.trim()
                    : undefined,
                lastParsedTag: typeof lastParsedTag === "string" && lastParsedTag.trim() ? lastParsedTag.trim() : undefined,
                lastParsedNameTemplate:
                  typeof lastParsedNameTemplate === "string" && lastParsedNameTemplate.trim()
                    ? lastParsedNameTemplate.trim()
                    : undefined,
              };
            })
            .filter(Boolean) as Array<{
              id?: string;
              type: "url" | "yaml" | "nodes";
              content: string;
              formNodeSource: boolean;
              lastParsedContent?: string;
              tag?: string;
              nameTemplate?: string;
              subscriptionUserInfo?: SubscriptionUserInfo;
              useProxyProviders?: boolean;
              userinfoUrl?: string;
              userinfoUserAgent?: string;
              lastParsedTag?: string;
              lastParsedNameTemplate?: string;
            }>;

          const hasAnyExplicitId = normalized.some((s) => typeof s.id === "string" && s.id.trim());
          const typeToStableId: Record<string, string> = { url: "1", yaml: "2", nodes: "3" };
          const canUseStableTypeIds =
            !hasAnyExplicitId &&
            normalized.length > 0 &&
            normalized.length <= 3 &&
            new Set(normalized.map((s) => s.type)).size === normalized.length;

          const candidateIds = (() => {
            const ids = Array.from(nodeSourceIdSet).filter(Boolean);
            if (ids.length !== normalized.length) return null;
            const allNumeric = ids.every((id) => /^\d+$/.test(id));
            return allNumeric
              ? [...ids].sort((a, b) => Number(a) - Number(b))
              : [...ids].sort((a, b) => a.localeCompare(b));
          })();

          const now = Date.now();
          const used = new Set<string>();
          const toUniqueId = (preferred: string) => {
            const base = preferred.trim();
            if (!base) return null;
            if (!used.has(base)) {
              used.add(base);
              return base;
            }
            let i = 2;
            let candidate = `${base}-${i}`;
            while (used.has(candidate)) {
              i += 1;
              candidate = `${base}-${i}`;
            }
            used.add(candidate);
            return candidate;
          };

          return normalized.map((s, i) => {
            const preferred =
              (typeof s.id === "string" && s.id.trim() ? s.id.trim() : null) ??
              (canUseStableTypeIds ? typeToStableId[s.type] : null) ??
              (candidateIds ? candidateIds[i] : null) ??
              `sub-src-${now}-${i}`;
            const finalId = toUniqueId(preferred) ?? `sub-src-${now}-${i}`;
            const lastParsedContent =
              s.type === "url"
                ? (typeof s.lastParsedContent === "string" && s.lastParsedContent.trim()
                  ? s.lastParsedContent.trim()
                  : s.content.trim())
                : typeof s.lastParsedContent === "string" && s.lastParsedContent.trim()
                  ? s.lastParsedContent.trim()
                  : undefined;
            return {
              id: finalId,
              type: s.type,
              ...(s.formNodeSource ? { formNodeSource: true } : {}),
              content: s.type === "url" ? (tryNormalizeSubscriptionUrlInput(s.content) ?? s.content.trim()) : s.content,
              ...(lastParsedContent ? { lastParsedContent } : {}),
              ...(typeof s.tag === "string" && s.tag.trim() ? { tag: s.tag.trim() } : {}),
              ...(typeof s.nameTemplate === "string" && s.nameTemplate.trim() ? { nameTemplate: s.nameTemplate.trim() } : {}),
              ...(hasSubscriptionUserInfo(s.subscriptionUserInfo) ? { subscriptionUserInfo: s.subscriptionUserInfo } : {}),
              ...(s.type === "url" && s.useProxyProviders ? { useProxyProviders: true } : {}),
              ...(s.type === "url" && typeof s.userinfoUrl === "string" && s.userinfoUrl.trim()
                ? { userinfoUrl: tryNormalizeSubscriptionUrlInput(s.userinfoUrl) ?? s.userinfoUrl.trim() }
                : {}),
              ...(s.type === "url" && typeof s.userinfoUserAgent === "string" && s.userinfoUserAgent.trim()
                ? { userinfoUserAgent: s.userinfoUserAgent.trim() }
                : {}),
              ...(typeof s.lastParsedTag === "string" && s.lastParsedTag.trim() ? { lastParsedTag: s.lastParsedTag.trim() } : {}),
              ...(typeof s.lastParsedNameTemplate === "string" && s.lastParsedNameTemplate.trim()
                ? { lastParsedNameTemplate: s.lastParsedNameTemplate.trim() }
                : {}),
            } as SubscriptionSource;
          });
        };

        const rebuiltSourcesFromCfg = rebuildSourcesFromConfig((cfg as { sources?: unknown }).sources);

        const normalizedUrls = urls
          .map((u) => (typeof u === "string" ? tryNormalizeSubscriptionUrlInput(u) ?? u.trim() : ""))
          .filter(Boolean);
        const rebuiltSourcesFromUrls =
          normalizedUrls.length > 0
            ? normalizedUrls.map((u, i) => {
              const stableSingleUrlId =
                normalizedUrls.length === 1 && (nodeSourceIdSet.has("1") || nodeSourceIdSet.size === 0) ? "1" : null;
              const fallbackId = stableSingleUrlId ?? `sub-url-${i + 1}`;
              return {
                id: fallbackId,
                type: "url" as const,
                content: u,
                lastParsedContent: u,
              };
            })
            : [];

        const rebuiltSourcesBase: SubscriptionSource[] =
          rebuiltSourcesFromCfg.length > 0
            ? rebuiltSourcesFromCfg
            : rebuiltSourcesFromUrls;
        const rebuiltSources = (() => {
          if (!hasSubscriptionInfoFromRecord) return rebuiltSourcesBase;
          const [only] = rebuiltSourcesBase;
          if (rebuiltSourcesBase.length !== 1 || only.type !== "url" ||
            hasSubscriptionUserInfo(only.subscriptionUserInfo)) return rebuiltSourcesBase;
          return [{ ...only, subscriptionUserInfo: subscriptionInfoFromRecord }];
        })();

        const hydratedNodes = ensureNodesHaveValidSourceIds(filteredLoadedNodes, rebuiltSources, {
          onMissingMultiUrlSourceIds: () => {
            toast({
              title: "节点来源信息缺失",
              description:
                "该订阅包含多条订阅链接，但当前记录未标明每个节点来自哪条链接。建议分别点击每条订阅右侧 ✅ 重新导入一次，以建立正确的替换关系。",
              variant: "warning",
            });
          },
        });
        const rebuiltSourcesWithStatus = (() => {
          const nodeCountBySourceId = new Map<string, number>();
          for (const node of hydratedNodes) {
            for (const sid of getNodeSourceIds(node)) {
              nodeCountBySourceId.set(sid, (nodeCountBySourceId.get(sid) || 0) + 1);
            }
          }

          return rebuiltSources.map((s) => {
            const count = nodeCountBySourceId.get(s.id) || 0;
            return {
              ...s,
              parsed: true,
              parsing: false,
              // 若该源确实有节点归属，则显示节点数；否则不显示（但 ✅ 会变绿）
              ...(count > 0 ? { nodeCount: count } : {}),
              error: undefined,
              errorInfo: undefined,
            } as SubscriptionSource;
          });
        })();

        const templateFromCfg =
          cfg.template === "minimal" || cfg.template === "standard" || cfg.template === "full"
            ? (cfg.template as "minimal" | "standard" | "full")
            : "standard";

        const enabledGroupsFromCfg = Array.isArray(cfg.enabledGroups) ? (cfg.enabledGroups as string[]) : undefined;
        const hiddenProxyGroupsFromCfg = Array.isArray((cfg as any).hiddenProxyGroups)
          ? (() => {
              const out: string[] = [];
              const seen = new Set<string>();
              for (const item of (cfg as any).hiddenProxyGroups as unknown[]) {
                if (typeof item !== "string") continue;
                const id = item.trim();
                if (!id || seen.has(id)) continue;
                seen.add(id);
                out.push(id);
              }
              return out;
            })()
          : [];
        const hiddenProxyGroupSetFromCfg = new Set(hiddenProxyGroupsFromCfg);
        const customRulesFromCfg = ensureCustomRulesHaveIds(Array.isArray(cfg.customRules) ? (cfg.customRules as any[]) : []);
        const ruleModelFromCfg = normalizeRuleModelFromConfig(cfg);
        const customProxyGroupsFromCfg = ruleModelFromCfg.customProxyGroups;
        const customRuleSetsFromCfg = ruleModelFromCfg.customRuleSets;
        const builtinRuleEditsFromCfg = ruleModelFromCfg.builtinRuleEdits;
        const proxyGroupAdvancedFromCfg =
          cfg.proxyGroupAdvanced && typeof cfg.proxyGroupAdvanced === "object" && !Array.isArray(cfg.proxyGroupAdvanced)
            ? Object.fromEntries(
                Object.entries(cfg.proxyGroupAdvanced as Record<string, unknown>)
                  .map(([id, value]) => [id.trim(), normalizeProxyGroupAdvancedConfig(value)] as const)
                  .filter(([id, advanced]) => id && Object.keys(advanced).length > 0),
              )
            : {};
        const dialerProxyGroupsFromCfg = Array.isArray(cfg.dialerProxyGroups) ? (cfg.dialerProxyGroups as any[]) : [];
        const proxyGroupNameOverridesFromCfg =
          cfg.proxyGroupNameOverrides && typeof cfg.proxyGroupNameOverrides === "object"
            ? (cfg.proxyGroupNameOverrides as Record<string, unknown>)
            : null;
        const proxyGroupOrderFromCfg = Array.isArray((cfg as any).proxyGroupOrder)
          ? (() => {
              const out: string[] = [];
              const seen = new Set<string>();
              for (const item of (cfg as any).proxyGroupOrder as unknown[]) {
                if (typeof item !== "string") continue;
                const key = item.trim();
                if (!key || seen.has(key)) continue;
                seen.add(key);
                out.push(key);
              }
              return out;
            })()
          : null;
        const nextEnabledModules = (enabledGroupsFromCfg ?? initialState.enabledProxyGroups).filter(
          (moduleId) => !hiddenProxyGroupSetFromCfg.has(moduleId)
        );
        const ruleOrderFromCfg = normalizePersistedRuleOrder({
          enabledModules: nextEnabledModules,
          customRules: customRulesFromCfg,
          customProxyGroups: customProxyGroupsFromCfg,
          customRuleSets: customRuleSetsFromCfg,
          builtinRuleEdits: builtinRuleEditsFromCfg,
          proxyGroupNameOverrides: proxyGroupNameOverridesFromCfg
            ? Object.fromEntries(
                Object.entries(proxyGroupNameOverridesFromCfg)
                  .filter(([, v]) => typeof v === "string")
                  .map(([k, v]) => [k, v as string])
              ) as Record<string, string>
            : initialState.proxyGroupNameOverrides,
          experimentalCnUseCnRuleSet:
            typeof (cfg as any).experimentalCnUseCnRuleSet === "boolean"
              ? Boolean((cfg as any).experimentalCnUseCnRuleSet)
              : initialState.experimentalCnUseCnRuleSet,
          cnIpNoResolve:
            typeof (cfg as any).cnIpNoResolve === "boolean"
              ? Boolean((cfg as any).cnIpNoResolve)
              : initialState.cnIpNoResolve,
          ruleOrder: Array.isArray((cfg as any).ruleOrder) ? ((cfg as any).ruleOrder as string[]) : [],
        });
        const listenerPortsFromCfg = (() => {
          const raw = (cfg as any).listenerPorts;
          if (!raw || typeof raw !== "object") return {};
          const activeNames = new Set(hydratedNodes.map((n) => n.name));
          const out: Record<string, number> = {};
          for (const [name, port] of Object.entries(raw as Record<string, unknown>)) {
            if (typeof name !== "string" || !name.trim()) continue;
            if (!activeNames.has(name)) continue;
            if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) continue;
            out[name] = port;
          }
          return out;
        })();
        const groupListenersFromCfg = (() => {
          const raw = (cfg as any).groupListeners;
          if (!Array.isArray(raw)) return [];
          const out: Array<{ id: string; target: { kind: "module" | "custom" | "dialer"; id: string }; port: number; enabled?: false; allowLan?: true }> = [];
          const usedTargets = new Set<string>();
          for (let index = 0; index < raw.length; index += 1) {
            const item = raw[index];
            if (!item || typeof item !== "object") continue;
            const target = (item as any).target;
            if (!target || typeof target !== "object") continue;
            const kind = target.kind;
            if (kind !== "module" && kind !== "custom" && kind !== "dialer") continue;
            const targetId = typeof target.id === "string" ? target.id.trim() : "";
            if (!targetId) continue;
            const port = (item as any).port;
            if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) continue;
            const targetKey = `${kind}:${targetId}`;
            if (usedTargets.has(targetKey)) continue;
            usedTargets.add(targetKey);
            out.push({
              id: typeof (item as any).id === "string" && (item as any).id.trim() ? (item as any).id.trim() : `group_listener_${index + 1}`,
              target: { kind, id: targetId },
              port,
              ...((item as any).enabled === false ? { enabled: false as const } : {}),
              ...((item as any).allowLan === true ? { allowLan: true as const } : {}),
            });
          }
          return out;
        })();
        const savedTemplateId = typeof cfg.appliedTemplateId === "string" ? cfg.appliedTemplateId.trim() : "";
        const appliedTemplateId = cfg.appliedTemplateId === null
          ? null
          : savedTemplateId && !isBuiltinTemplateId(savedTemplateId)
            ? savedTemplateId
            : getBuiltinTemplateId(templateFromCfg);
        const nodeNameFilterFromCfg: NodeNameFilterConfig =
          normalizeNodeNameFilterConfig(cfg.nodeNameFilter);
        const proxyGroupAdvancedModeEnabledFromCfg = resolveProxyGroupAdvancedModeEnabled({
          proxyGroupAdvancedModeEnabled: (cfg as any).proxyGroupAdvancedModeEnabled,
          customProxyGroups: customProxyGroupsFromCfg,
          proxyGroupAdvanced: proxyGroupAdvancedFromCfg,
        });

        // 重置后批量写入，避免中间状态触发重复生成
        useConfigStore.getState().reset();
        revision = useConfigStore.getState().draftRevision;

        if (rebuiltSourcesWithStatus.length > 0) {
          setStoreSources(rebuiltSourcesWithStatus);
        }

        useConfigStore.setState((state) => ({
          ...state,
          nodes: hydratedNodes,
          deletedNodeNames: deletedNodeNamesMerged,
          deletedNodes: deletedNodesFromCfg,
          parseErrors: [],
          template: templateFromCfg,
          enabledProxyGroups: nextEnabledModules,
          hiddenProxyGroups: hiddenProxyGroupsFromCfg,
          customRules: customRulesFromCfg as any,
          customProxyGroups: customProxyGroupsFromCfg as any,
          customRuleSets: customRuleSetsFromCfg,
          builtinRuleEdits: builtinRuleEditsFromCfg,
          proxyGroupAdvanced: proxyGroupAdvancedFromCfg,
          proxyGroupAdvancedModeEnabled: proxyGroupAdvancedModeEnabledFromCfg,
          moduleRuleEditWarningAccepted:
            typeof (cfg as any).moduleRuleEditWarningAccepted === "boolean"
              ? Boolean((cfg as any).moduleRuleEditWarningAccepted)
              : state.moduleRuleEditWarningAccepted,
          dialerProxyGroups: dialerProxyGroupsFromCfg as any,
          proxyGroupNameOverrides: proxyGroupNameOverridesFromCfg
            ? Object.fromEntries(
              Object.entries(proxyGroupNameOverridesFromCfg)
                .filter(([, v]) => typeof v === "string")
                .map(([k, v]) => [k, v as string])
            ) as Record<string, string>
            : state.proxyGroupNameOverrides,
          proxyGroupOrder: proxyGroupOrderFromCfg ? proxyGroupOrderFromCfg : state.proxyGroupOrder,
          ruleOrder: ruleOrderFromCfg.length > 0 ? ruleOrderFromCfg : state.ruleOrder,
          listenerPorts: listenerPortsFromCfg,
          groupListeners: groupListenersFromCfg,
          appliedTemplateId,
          nodeNameFilter: nodeNameFilterFromCfg,
          dnsYaml: typeof cfg.dnsYaml === "string" ? (cfg.dnsYaml as string) : state.dnsYaml,
          ruleProviderBaseUrl:
            typeof cfg.ruleProviderBaseUrl === "string" ? (cfg.ruleProviderBaseUrl as string) : state.ruleProviderBaseUrl,
          testUrl: typeof cfg.testUrl === "string" ? (cfg.testUrl as string) : state.testUrl,
          testInterval: typeof cfg.testInterval === "number" ? (cfg.testInterval as number) : state.testInterval,
          sharedHealthChecks: cfg.sharedHealthChecks === true,
          cnIpNoResolve: typeof (cfg as any).cnIpNoResolve === "boolean" ? Boolean((cfg as any).cnIpNoResolve) : state.cnIpNoResolve,
          experimentalCnUseCnRuleSet:
            typeof (cfg as any).experimentalCnUseCnRuleSet === "boolean"
              ? Boolean((cfg as any).experimentalCnUseCnRuleSet)
              : state.experimentalCnUseCnRuleSet,
        }));

        useConfigStore.getState().generateConfig();

        if (!cancelled) {
          const autoUpdateInterval =
            typeof sub.autoUpdateInterval === "number" &&
            Number.isFinite(sub.autoUpdateInterval) &&
            sub.autoUpdateInterval > 0
              ? Math.round(sub.autoUpdateInterval)
              : null;
          setEditingSubscription({
            id: sub.id,
            token: sub.token,
            name: sub.name || "未命名订阅",
            autoUpdateInterval,
            smartNodeMatchingEnabled: (cfg as any).smartNodeMatchingEnabled !== false,
          });
          markDraftSaved();
          setSubscriptionName(sub.name || "");
          setSubscriptionUrl("");
          setCopied(false);
        }
      } finally {
        if (!cancelled) setIsLoadingEditingSubscription(false);
      }
    };

    run().catch((e) => {
      if (isCurrent()) {
        console.error(e);
        toast({
          title: e instanceof Error ? e.message : "加载订阅失败",
          variant: "destructive",
        });
        setEditingSubscription(null);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [authChecked, userId, editSubscriptionId, loadSubscription, loginHref, setCopied, setEditingSubscription, setStoreSources, setSubscriptionName, setSubscriptionUrl]);

  return isLoadingEditingSubscription;
}
