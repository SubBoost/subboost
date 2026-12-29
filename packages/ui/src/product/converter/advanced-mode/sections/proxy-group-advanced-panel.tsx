"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";
import { getSourceTypeLabel } from "@subboost/ui/product/converter/source-type-info";
import { Badge } from "@subboost/ui/components/ui/badge";
import { Button } from "@subboost/ui/components/ui/button";
import { ChoiceChip, ChoiceGroup } from "@subboost/ui/components/ui/choice-group";
import { confirmDialog } from "@subboost/ui/components/ui/confirm-dialog";
import { FormField } from "@subboost/ui/components/ui/form-field";
import { Input } from "@subboost/ui/components/ui/input";
import { toast } from "@subboost/ui/components/ui/toaster";
import { cn } from "@subboost/ui/lib/utils";
import { PROXY_GROUP_MODULES, generateProxyGroups } from "@subboost/core/generator/proxy-groups";
import { resolveProxyGroupModuleName } from "@subboost/core/proxy-group-name";
import { REGION_PRESETS } from "@subboost/core/proxy-group-advanced";
import { getProxyGroupMemberKey } from "@subboost/core/proxy-group-targets";
import { resolveNodeNameFilter } from "@subboost/core/subscription/node-name-filter";
import { getNodeSourceIds } from "@subboost/core/subscription/node-source-state";
import { isSubscriptionInfoNode } from "@subboost/core/subscription/info-node-name";
import type {
  CustomProxyGroup,
  NodeRegion,
  ProxyGroupAdvancedConfig,
  ProxyGroupMemberRef,
} from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";
import { useConfigStore } from "@subboost/ui/store/config-store";
import {
  buildAddAllMembersPatch,
  buildRemoveAllMembersPatch,
  findCycleCreatingProxyGroupKeys,
  insertMemberAfterProtected,
  isNodeMember,
  isProxyGroupMember,
  mergeVisibleMemberOrder,
  normalizeList,
  withMember,
  withoutMember,
  type ResolvedMember,
} from "./proxy-group-member-bulk";
import { ProxyGroupMemberSectionHeader } from "./proxy-group-member-section-header";

export {
  insertMemberAfterProtected,
  normalizeList,
  withMember,
  withoutMember,
} from "./proxy-group-member-bulk";
export type { ResolvedMember } from "./proxy-group-member-bulk";
type AdvancedTarget = {
  kind: "module" | "custom";
  id: string;
  name: string;
};
export function memberLabel(member: ResolvedMember): string {
  if (member.kind === "direct") return "DIRECT";
  if (member.kind === "reject") return "REJECT";
  return member.name;
}

export function memberKindLabel(member: ResolvedMember): string {
  switch (member.kind) {
    case "node":
      return "节点";
    case "module":
      return "内置组";
    case "custom":
      return "自定义组";
    case "direct":
      return "直连";
    case "reject":
      return "拒绝";
  }
}

export function buildMemberFromName(
  name: string,
  options: {
    nodes: ParsedNode[];
    moduleNames: Record<string, string>;
    customProxyGroups: CustomProxyGroup[];
  },
): ResolvedMember | null {
  const trimmed = name.trim();
  if (!trimmed) return null;

  let ref: ProxyGroupMemberRef | null = null;
  if (trimmed === "DIRECT") ref = { kind: "direct" };
  else if (trimmed === "REJECT") ref = { kind: "reject" };
  else if (options.nodes.some((node) => node.name === trimmed)) ref = { kind: "node", name: trimmed };
  else {
    const moduleEntry = Object.entries(options.moduleNames).find(([, moduleName]) => moduleName === trimmed);
    const customEntry = options.customProxyGroups.find((group) => group.name === trimmed);
    if (moduleEntry) ref = { kind: "module", id: moduleEntry[0] };
    else if (customEntry) ref = { kind: "custom", id: customEntry.id };
  }

  if (!ref) return null;
  return {
    key: getProxyGroupMemberKey(ref),
    ref,
    name: trimmed,
    kind: ref.kind,
  };
}

export function toggleValue<T extends string>(list: readonly T[] | undefined, value: T): T[] {
  const next = new Set(normalizeList(list));
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return Array.from(next);
}
function DragHandle() {
  return (
    <span className="grid grid-cols-2 gap-0.5 text-fg-35">
      {Array.from({ length: 6 }).map((_, index) => (
        <span key={index} className="h-0.5 w-0.5 rounded-full bg-current" />
      ))}
    </span>
  );
}

const ADVANCED_PANEL_TITLE_CLASS = "mb-2 block text-[11px] font-medium text-fg-50";
const ADVANCED_PANEL_TITLE_ROW_CLASS = "mb-2 flex min-h-5 items-center gap-2";

export function ProxyGroupAdvancedPanel({
  target,
  advanced,
  onChange,
  rulesCount,
  rulesContent,
}: {
  target: AdvancedTarget;
  advanced: ProxyGroupAdvancedConfig;
  onChange: (patch: Partial<ProxyGroupAdvancedConfig>) => void;
  rulesCount: number;
  rulesContent: React.ReactNode;
}) {
  const {
    nodes,
    nodeNameFilter,
    sources,
    enabledProxyGroups,
    customProxyGroups,
    customRuleSets,
    proxyGroupAdvanced,
    builtinRuleEdits,
    proxyGroupNameOverrides,
    testUrl,
    testInterval,
    ruleProviderBaseUrl,
  } = useConfigStore();
  const [draggingKey, setDraggingKey] = React.useState<string | null>(null);
  const effectiveNodes = React.useMemo(
    () => resolveNodeNameFilter(nodes, nodeNameFilter).effectiveNodes,
    [nodeNameFilter, nodes],
  );
  const effectiveNodeNameSet = React.useMemo(
    () => new Set(effectiveNodes.map((node) => node.name)),
    [effectiveNodes],
  );
  const filteredNodeMemberKeys = React.useMemo(
    () =>
      new Set(
        nodes
          .filter((node) => !effectiveNodeNameSet.has(node.name))
          .map((node) => getProxyGroupMemberKey({ kind: "node", name: node.name })),
      ),
    [effectiveNodeNameSet, nodes],
  );
  const preserveFilteredMemberOrder = React.useCallback(
    (nextVisibleOrder: readonly ProxyGroupMemberRef[]) =>
      mergeVisibleMemberOrder(
        advanced.memberOrder,
        nextVisibleOrder,
        filteredNodeMemberKeys,
      ),
    [advanced.memberOrder, filteredNodeMemberKeys],
  );
  const activeCustomProxyGroups = React.useMemo(
    () => customProxyGroups.filter((group) => group.enabled !== false),
    [customProxyGroups],
  );
  const previewEnabledProxyGroups = React.useMemo(() => {
    if (target.kind !== "module" || enabledProxyGroups.includes(target.id)) return enabledProxyGroups;
    return [...enabledProxyGroups, target.id];
  }, [enabledProxyGroups, target.id, target.kind]);
  const previewCustomProxyGroups = React.useMemo(() => {
    if (target.kind !== "custom") return customProxyGroups;
    return customProxyGroups.map((group) =>
      group.id === target.id && group.enabled === false ? { ...group, enabled: true } : group,
    );
  }, [customProxyGroups, target.id, target.kind]);

  const mainSelector = target.kind === "module" && target.id === "select" && (advanced.groupType ?? "select") === "select";
  const activeNodes = React.useMemo(
    () => mainSelector ? effectiveNodes : effectiveNodes.filter((node) => !isSubscriptionInfoNode(node)),
    [effectiveNodes, mainSelector],
  );
  const moduleNames = React.useMemo(
    () =>
      Object.fromEntries(
        PROXY_GROUP_MODULES.map((module) => [
          module.id,
          resolveProxyGroupModuleName(module, proxyGroupNameOverrides?.[module.id]),
        ]),
      ),
    [proxyGroupNameOverrides],
  );

  const generatedProxyGroups = React.useMemo(() => {
    return generateProxyGroups({
      nodes: effectiveNodes,
      enabledModules: previewEnabledProxyGroups,
      ruleProviderBaseUrl,
      testUrl,
      testInterval,
      customProxyGroups: previewCustomProxyGroups,
      customRuleSets,
      proxyGroupAdvanced,
      builtinRuleEdits,
      proxyGroupNameOverrides,
    });
  }, [
    effectiveNodes,
    previewEnabledProxyGroups,
    ruleProviderBaseUrl,
    testUrl,
    testInterval,
    previewCustomProxyGroups,
    customRuleSets,
    proxyGroupAdvanced,
    builtinRuleEdits,
    proxyGroupNameOverrides,
  ]);
  const generatedProxyNames = React.useMemo(() => {
    if (effectiveNodes.length === 0) return [];
    return generatedProxyGroups.find((group) => group.name === target.name)?.proxies ?? [];
  }, [effectiveNodes.length, generatedProxyGroups, target.name]);

  const candidateMembers = React.useMemo(() => {
    const rawNames = [
      "DIRECT",
      "REJECT",
      ...activeNodes.map((node) => node.name),
      ...PROXY_GROUP_MODULES.filter((module) => enabledProxyGroups.includes(module.id)).map((module) => moduleNames[module.id]),
      ...activeCustomProxyGroups.map((group) => group.name),
    ];
    const out: ResolvedMember[] = [];
    const seen = new Set<string>();
    for (const rawName of rawNames) {
      if (typeof rawName !== "string" || !rawName.trim()) continue;
      const member = buildMemberFromName(rawName, { nodes: activeNodes, moduleNames, customProxyGroups: activeCustomProxyGroups });
      if (!member || seen.has(member.key)) continue;
      if (member.key === `${target.kind}:${target.id}`) continue;
      seen.add(member.key);
      out.push(member);
    }
    return out;
  }, [activeCustomProxyGroups, activeNodes, enabledProxyGroups, moduleNames, target.id, target.kind]);

  const includedMembers = React.useMemo(() => {
    const out: ResolvedMember[] = [];
    const seen = new Set<string>();
    for (const name of generatedProxyNames) {
      const member = buildMemberFromName(name, { nodes: activeNodes, moduleNames, customProxyGroups: activeCustomProxyGroups });
      if (!member || seen.has(member.key)) continue;
      seen.add(member.key);
      out.push(member);
    }
    return out;
  }, [activeCustomProxyGroups, activeNodes, generatedProxyNames, moduleNames]);

  const excludedMembers = React.useMemo(() => {
    const included = new Set(includedMembers.map((member) => member.key));
    return candidateMembers.filter((member) => !included.has(member.key));
  }, [candidateMembers, includedMembers]);
  const nodeMembers = React.useMemo(
    () => candidateMembers.filter(isNodeMember),
    [candidateMembers],
  );
  const includedNodeMembers = React.useMemo(
    () => includedMembers.filter(isNodeMember),
    [includedMembers],
  );
  const excludedNodeMembers = React.useMemo(
    () => excludedMembers.filter(isNodeMember),
    [excludedMembers],
  );
  const proxyGroupMembers = React.useMemo(
    () => candidateMembers.filter(isProxyGroupMember),
    [candidateMembers],
  );
  const includedProxyGroupMembers = React.useMemo(
    () => includedMembers.filter(isProxyGroupMember),
    [includedMembers],
  );
  const excludedProxyGroupMembers = React.useMemo(
    () => excludedMembers.filter(isProxyGroupMember),
    [excludedMembers],
  );
  const cycleCreatingProxyGroupKeys = React.useMemo(
    () =>
      findCycleCreatingProxyGroupKeys({
        candidates: excludedProxyGroupMembers,
        generatedGroups: generatedProxyGroups,
        targetName: target.name,
      }),
    [excludedProxyGroupMembers, generatedProxyGroups, target.name],
  );
  const addableProxyGroupMembers = React.useMemo(
    () =>
      excludedProxyGroupMembers.filter(
        (member) => !cycleCreatingProxyGroupKeys.has(member.key),
      ),
    [cycleCreatingProxyGroupKeys, excludedProxyGroupMembers],
  );

  const sourceOptions = React.useMemo(() => {
    const sourceIdsInNodes = new Set<string>();
    for (const node of activeNodes) {
      for (const id of getNodeSourceIds(node)) sourceIdsInNodes.add(id);
    }
    return sources
      .filter((source) => sourceIdsInNodes.has(source.id))
      .map((source, index) => ({
        id: source.id,
        label: source.tag?.trim() || source.lastParsedTag?.trim() || `#${index + 1} ${getSourceTypeLabel(source)}`,
      }));
  }, [activeNodes, sources]);

  const moveMember = React.useCallback(
    (fromKey: string, toKey: string) => {
      if (fromKey === toKey) return;
      const current = includedMembers.map((member) => member.ref);
      const from = current.findIndex((member) => getProxyGroupMemberKey(member) === fromKey);
      const to = current.findIndex((member) => getProxyGroupMemberKey(member) === toKey);
      if (from < 0 || to < 0) return;
      const next = [...current];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      onChange({ memberOrder: preserveFilteredMemberOrder(next) });
    },
    [includedMembers, onChange, preserveFilteredMemberOrder],
  );

  const sourceIds = normalizeList(advanced.sourceIds);
  const regions = normalizeList(advanced.regions);
  const extraRefs = normalizeList(advanced.extraMembers);
  const excludedRefs = normalizeList(advanced.excludedMembers);
  const memberOrderRefs = normalizeList(advanced.memberOrder);
  const hasMemberOverrides =
    extraRefs.length > 0 || excludedRefs.length > 0 || memberOrderRefs.length > 0;

  const disableMember = React.useCallback(
    (member: ResolvedMember) => {
      onChange({
        extraMembers: withoutMember(extraRefs, member.key),
        excludedMembers: withMember(excludedRefs, member.ref),
        memberOrder: withoutMember(advanced.memberOrder, member.key),
      });
    },
    [advanced.memberOrder, excludedRefs, extraRefs, onChange],
  );

  const enableMember = React.useCallback(
    (member: ResolvedMember) => {
      onChange({
        extraMembers: withMember(extraRefs, member.ref),
        excludedMembers: withoutMember(excludedRefs, member.key),
        memberOrder: preserveFilteredMemberOrder(
          insertMemberAfterProtected(includedMembers, member.ref),
        ),
      });
    },
    [
      excludedRefs,
      extraRefs,
      includedMembers,
      onChange,
      preserveFilteredMemberOrder,
    ],
  );

  const addAllNodes = React.useCallback(() => {
    const patch = buildAddAllMembersPatch({
      advanced,
      currentMembers: includedMembers,
      membersToAdd: excludedNodeMembers,
    });
    onChange({
      ...patch,
      memberOrder: preserveFilteredMemberOrder(patch.memberOrder ?? []),
    });
  }, [
    advanced,
    excludedNodeMembers,
    includedMembers,
    onChange,
    preserveFilteredMemberOrder,
  ]);

  const removeAllNodes = React.useCallback(() => {
    onChange(
      buildRemoveAllMembersPatch({
        advanced,
        membersToRemove: nodeMembers,
      }),
    );
  }, [advanced, nodeMembers, onChange]);

  const addAllProxyGroups = React.useCallback(() => {
    if (addableProxyGroupMembers.length > 0) {
      const patch = buildAddAllMembersPatch({
        advanced,
        currentMembers: includedMembers,
        membersToAdd: addableProxyGroupMembers,
      });
      onChange({
        ...patch,
        memberOrder: preserveFilteredMemberOrder(patch.memberOrder ?? []),
      });
    }
    const skippedCount =
      excludedProxyGroupMembers.length - addableProxyGroupMembers.length;
    if (skippedCount > 0) {
      toast({
        title: `已跳过 ${skippedCount} 个会形成循环的代理组`,
        variant: "warning",
      });
    }
  }, [
    addableProxyGroupMembers,
    advanced,
    excludedProxyGroupMembers.length,
    includedMembers,
    onChange,
    preserveFilteredMemberOrder,
  ]);

  const removeAllProxyGroups = React.useCallback(() => {
    onChange(
      buildRemoveAllMembersPatch({
        advanced,
        membersToRemove: proxyGroupMembers,
      }),
    );
  }, [advanced, onChange, proxyGroupMembers]);

  const restoreDefaultMembers = React.useCallback(async () => {
    const confirmed = await confirmDialog({
      title: "恢复默认成员？",
      description: "将清除当前代理组的手动添加、排除和排序。导入源、地区、正则筛选及分流规则不会改变。",
      confirmText: "恢复",
      variant: "warning",
    });
    if (!confirmed) return;
    onChange({ extraMembers: [], excludedMembers: [], memberOrder: [] });
  }, [onChange]);

  return (
    <div className="border-t border-ink/10">
      <div className="grid gap-0 md:grid-cols-[1fr_1fr_1fr]">
        <div className="p-3">
          <div className={ADVANCED_PANEL_TITLE_CLASS}>导入源</div>
          <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1 custom-scrollbar">
            {sourceOptions.length === 0 ? (
              <div className="text-[11px] text-fg-35">暂无可匹配的导入源</div>
            ) : (
              sourceOptions.map((source) => (
                <label key={source.id} className="flex min-w-0 items-center gap-2 text-[11px] text-fg-65">
                  <input
                    type="checkbox"
                    checked={sourceIds.includes(source.id)}
                    onChange={() => onChange({ sourceIds: toggleValue(sourceIds, source.id) })}
                    className="h-3 w-3 accent-indigo-500"
                  />
                  <span className="truncate">{source.label}</span>
                </label>
              ))
            )}
          </div>
          <div className="mt-1 text-[10px] text-fg-35">不选择表示匹配所有导入源</div>
        </div>

        <div className="relative p-3 before:absolute before:bottom-3 before:left-0 before:top-3 before:w-px before:bg-ink/10">
          <div className={ADVANCED_PANEL_TITLE_CLASS}>地区</div>
          <ChoiceGroup label="地区筛选" className="gap-1.5">
            {REGION_PRESETS.map((region) => {
              const active = regions.includes(region.id);
              return (
                <ChoiceChip
                  key={region.id}
                  label={`${region.emoji} ${region.label}`}
                  selected={active}
                  onClick={() => onChange({ regions: toggleValue(regions, region.id as NodeRegion) })}
                  className={cn(
                    "min-h-0 rounded px-2 py-1 text-[10px]",
                    active && "border-indigo-400/40 bg-indigo-500/20 text-indigo-100",
                  )}
                />
              );
            })}
          </ChoiceGroup>
          <div className="mt-1 text-[10px] text-fg-35">不选择表示匹配所有地区</div>
        </div>

        <div className="relative space-y-3 p-3 before:absolute before:bottom-3 before:left-0 before:top-3 before:w-px before:bg-ink/10">
          <FormField
            label={<span className="text-[11px] font-medium text-fg-50">包含正则（可选）</span>}
          >
            <Input
              value={advanced.includeRegex ?? ""}
              onChange={(event) => onChange({ includeRegex: event.target.value })}
              placeholder="例如: IEPL|专线|家宽"
              className="h-8 border-ink/10 bg-ink/5 text-xs"
            />
          </FormField>
          <FormField
            label={<span className="text-[11px] font-medium text-fg-50">排除正则（可选）</span>}
          >
            <Input
              value={advanced.excludeRegex ?? ""}
              onChange={(event) => onChange({ excludeRegex: event.target.value })}
              placeholder="例如: 测试|过期"
              className="h-8 border-ink/10 bg-ink/5 text-xs"
            />
          </FormField>
        </div>
      </div>

      <div className="mx-3 h-px bg-ink/10" />

      <div className="p-3">
        <ProxyGroupMemberSectionHeader
          mode="included"
          nodeCount={includedNodeMembers.length}
          proxyGroupCount={includedProxyGroupMembers.length}
          onNodeAction={removeAllNodes}
          onProxyGroupAction={removeAllProxyGroups}
          nodeActionDisabled={includedNodeMembers.length === 0}
          proxyGroupActionDisabled={includedProxyGroupMembers.length === 0}
          onRestore={restoreDefaultMembers}
          restoreDisabled={!hasMemberOverrides}
        />
        {includedMembers.length === 0 ? (
          <div className="rounded border border-ink/10 bg-ink/[0.03] px-3 py-3 text-[11px] text-fg-35">
            暂无已启用成员
          </div>
        ) : (
          <div role="list" className="max-h-52 space-y-1 overflow-y-auto pr-1 custom-scrollbar">
            {includedMembers.map((member) => (
              <div
                key={member.key}
                role="listitem"
                draggable
                onDragStart={() => setDraggingKey(member.key)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => {
                  if (draggingKey) moveMember(draggingKey, member.key);
                  setDraggingKey(null);
                }}
                onDragEnd={() => setDraggingKey(null)}
                className={cn(
                  "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded border border-ink/10 bg-ink/[0.04] px-2 py-1.5 text-xs",
                  draggingKey === member.key && "opacity-50",
                )}
              >
                <span className="flex h-5 w-4 cursor-grab items-center justify-center">
                  <DragHandle />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-fg-75" title={memberLabel(member)}>
                    {memberLabel(member)}
                  </div>
                  <div className="text-[10px] text-fg-35">{memberKindLabel(member)}</div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-fg-35 hover:text-red-300"
                  title="排除"
                  onClick={() => disableMember(member)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-3">
          <ProxyGroupMemberSectionHeader
            mode="excluded"
            nodeCount={excludedNodeMembers.length}
            proxyGroupCount={excludedProxyGroupMembers.length}
            onNodeAction={addAllNodes}
            onProxyGroupAction={addAllProxyGroups}
            nodeActionDisabled={excludedNodeMembers.length === 0}
            proxyGroupActionDisabled={excludedProxyGroupMembers.length === 0}
          />
          {excludedMembers.length === 0 ? (
            <div className="text-[11px] text-fg-35">暂无未启用成员</div>
          ) : (
            <div className="max-h-52 overflow-y-auto pr-1 custom-scrollbar flex flex-wrap gap-1.5">
              {excludedMembers.map((member) => {
                return (
                  <Button
                    key={member.key}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-auto max-w-full gap-1 rounded px-2 py-1 text-[10px] text-fg-55 hover:border-emerald-400/30 hover:bg-emerald-500/10 hover:text-emerald-100"
                    title={memberLabel(member)}
                    onClick={() => enableMember(member)}
                  >
                    <Plus className="h-3 w-3" />
                    <span className="truncate">{memberLabel(member)}</span>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="mx-3 h-px bg-ink/10" />

      <div className="p-3">
        <div className={ADVANCED_PANEL_TITLE_ROW_CLASS}>
          <div className="text-[11px] font-medium text-fg-50">分流规则</div>
          <Badge variant="outline" className="ml-auto border-ink/10 bg-ink/5 text-[10px] text-fg-45">
            {rulesCount} 条
          </Badge>
        </div>
        {rulesContent}
        {rulesCount === 0 && (
          <div className="rounded border border-ink/10 bg-ink/[0.03] px-3 py-3 text-center text-[11px] text-fg-35">
            还没有分流规则
          </div>
        )}
      </div>
    </div>
  );
}
