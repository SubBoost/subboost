"use client";

import * as React from "react";
import { Check, Trash2 } from "lucide-react";
import { Button } from "@subboost/ui/components/ui/button";
import { confirmDialog } from "@subboost/ui/components/ui/confirm-dialog";
import { Input } from "@subboost/ui/components/ui/input";
import { toast } from "@subboost/ui/components/ui/toaster";
import { PROXY_GROUP_MODULES, type ProxyGroupModule } from "@subboost/core/generator/proxy-groups";
import { resolveProxyGroupModuleName } from "@subboost/core/proxy-group-name";
import { resolveProxyGroupTargetContainer } from "@subboost/core/proxy-group-targets";
import { DEFAULT_LOAD_BALANCE_STRATEGY, type LoadBalanceStrategy, type ProxyGroupGroupType, type ProxyGroupRuleTarget } from "@subboost/core/types/config";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { getGeneratedPolicyTargetContext } from "@subboost/ui/store/config-store/generated-policy-targets";
import { useProductInteractionAdapter } from "@subboost/ui/product/interactions";
import {
  buildManualRuleTargets,
  listCustomRulesForTarget,
  type ProxyGroupRuleTargetOption,
} from "./proxy-group-rule-targets";
import {
  ProxyGroupManualRuleRow,
  ProxyGroupRuleMoveMenu,
  ProxyGroupRuleSetRow,
  isRuleSetMoveTarget,
  type RuleSetMoveTarget,
} from "./proxy-group-rule-row";
import type { ProxyGroupTypeMenuValue } from "./proxy-group-type-menu";
import { ProxyGroupAdvancedPanel } from "./proxy-group-advanced-panel";
import {
  buildProxyGroupName,
  parseProxyGroupNameDraft,
  pickRandomEmoji,
  ProxyGroupNameEditor,
  toProxyGroupNameDraft,
  type ProxyGroupNameDraft,
} from "./proxy-group-name-editor";
import { ProxyGroupsModuleCard } from "./proxy-groups-module-card";
import { GroupAdvancedSettingsDialog } from "./group-advanced-settings-dialog";
import { findGroupListenerBinding } from "./group-listener-settings";

export function ProxyGroupsCustomGroupsPanel({
  advancedMode = false,
  nodeCounts,
}: {
  advancedMode?: boolean;
  nodeCounts?: Map<string, number>;
}) {
  const {
    enabledProxyGroups,
    hiddenProxyGroups,
    proxyGroupNameOverrides = {},
    customRules = [],
    customRuleSets = [],
    builtinRuleEdits = {},
    cnIpNoResolve,
    customProxyGroups = [],
    addCustomProxyGroup,
    removeCustomProxyGroup,
    updateCustomProxyGroup,
    updateCustomRule,
    removeCustomRule,
    moveModuleRule,
    removeModuleRule,
    dialerProxyGroups = [],
    groupListeners = [],
    setGroupListener,
    dnsYaml,
    mixedPort,
    listenerPorts = {},
    generatedYaml,
    nodes,
  } = useConfigStore();

  const [expandedCustomGroups, setExpandedCustomGroups] = React.useState<Set<string>>(new Set());
  const [newCustomGroupDraft, setNewCustomGroupDraft] = React.useState<ProxyGroupNameDraft>(() => ({
    emoji: pickRandomEmoji(),
    name: "",
  }));
  const [newCustomGroupDescription, setNewCustomGroupDescription] = React.useState("");
  const [editingCustomGroupId, setEditingCustomGroupId] = React.useState<string | null>(null);
  const [editingCustomGroupName, setEditingCustomGroupName] = React.useState<ProxyGroupNameDraft | null>(null);
  const [editingCustomGroupDescription, setEditingCustomGroupDescription] = React.useState("");
  // 注意：新增 useState 追加在末尾，保持既有测试的 setter 索引稳定
  const [settingsGroupId, setSettingsGroupId] = React.useState<string | null>(null);
  const interactions = useProductInteractionAdapter();
  const policyContext = React.useMemo(() => getGeneratedPolicyTargetContext(generatedYaml, nodes), [generatedYaml, nodes]);
  const literalTargetNames = React.useMemo(() => [
    ...customProxyGroups.map((group) => group.name), ...(policyContext?.availablePolicyTargets || []),
  ], [customProxyGroups, policyContext]);
  const listenerConflictState = React.useMemo(
    () => ({ dnsYaml, mixedPort, listenerPorts, groupListeners }),
    [dnsYaml, mixedPort, listenerPorts, groupListeners]
  );

  const getAllGroupNamesForUniqCheck = React.useCallback(() => {
    const names: string[] = [];
    for (const m of PROXY_GROUP_MODULES) {
      names.push(resolveProxyGroupModuleName(m, proxyGroupNameOverrides?.[m.id]));
    }
    for (const g of customProxyGroups) {
      names.push(g.name);
    }
    for (const g of dialerProxyGroups) {
      const name = g && typeof g.name === "string" ? g.name.trim() : "";
      if (name) names.push(name);
    }
    return names;
  }, [customProxyGroups, dialerProxyGroups, proxyGroupNameOverrides]);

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
  const belongsToGroup = React.useCallback((target: ProxyGroupRuleTarget, id: string) => {
    const container = resolveProxyGroupTargetContainer(target, { moduleNames, customProxyGroups, literalTargetNames,
      enabledModules: enabledProxyGroups, availablePolicyTargets: policyContext?.availablePolicyTargets });
    return container?.kind === "custom" && container.id === id;
  }, [customProxyGroups, enabledProxyGroups, literalTargetNames, moduleNames, policyContext]);

  const manualRuleTargets = React.useMemo(
    () =>
      buildManualRuleTargets({
        enabledProxyGroups,
        hiddenProxyGroups,
        customProxyGroups,
        proxyGroupNameOverrides,
      }),
    [customProxyGroups, enabledProxyGroups, hiddenProxyGroups, proxyGroupNameOverrides],
  );

  const ruleSetMoveTargets = React.useMemo<RuleSetMoveTarget[]>(() => {
    const hidden = new Set(hiddenProxyGroups);
    return [
      ...PROXY_GROUP_MODULES.filter((module) => !hidden.has(module.id)).map((module) => ({
        kind: "module" as const,
        id: module.id,
        name: resolveProxyGroupModuleName(module, proxyGroupNameOverrides?.[module.id]),
      })),
      ...customProxyGroups.filter((group) => group.enabled !== false).map((group) => ({
        kind: "custom" as const,
        id: group.id,
        name: group.name,
      })),
    ];
  }, [customProxyGroups, hiddenProxyGroups, proxyGroupNameOverrides]);

  const moveManualRule = React.useCallback(
    (item: { rule: { id: string }; index: number }, target: ProxyGroupRuleTargetOption) => {
      updateCustomRule(item.rule.id, { target: { kind: target.kind, id: target.id } });
    },
    [updateCustomRule],
  );

  const moveCustomGroupRuleSet = React.useCallback(
    (sourceGroupId: string, ruleId: string, target: RuleSetMoveTarget) => {
      if (target.kind === "custom" && target.id === sourceGroupId) return;

      const state = useConfigStore.getState();
      const sourceGroup = state.customProxyGroups.find((group) => group.id === sourceGroupId);
      const sourceRule = sourceGroup
        ? state.customRuleSets.find(
            (rule) =>
              rule.id === ruleId &&
              belongsToGroup(rule.target, sourceGroup.id),
          )
        : null;
      if (!sourceGroup || !sourceRule) return;

      if (target.kind === "custom") {
        const targetGroup = state.customProxyGroups.find((group) => group && group.id === target.id);
        if (!targetGroup) return;
        const targetName = targetGroup.name.trim();
        if (!targetName) return;
        if (
          state.customRuleSets.some(
            (rule) =>
              rule.id === sourceRule.id &&
              belongsToGroup(rule.target, targetGroup.id),
          )
        ) {
          toast({
            title: "规则集已存在",
            description: "目标分流组里已经有同名规则集，请先移除重复项。",
            variant: "warning",
          });
          return;
        }
      }

      moveModuleRule({ kind: "custom", id: sourceGroup.id }, ruleId, target);
    },
    [belongsToGroup, moveModuleRule],
  );

  return (
    <div className="space-y-2">
      {/* 新建自定义分组 */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
        <div className="grid min-w-0 grid-cols-[minmax(5.75rem,1fr)_minmax(0,1.47fr)] gap-1.5">
          <ProxyGroupNameEditor
            value={newCustomGroupDraft}
            onChange={setNewCustomGroupDraft}
            namePlaceholder="自定义分组名称"
          />
          <Input
            value={newCustomGroupDescription}
            onChange={(event) => setNewCustomGroupDescription(event.target.value)}
            placeholder="描述文本（默认: 自定义代理组）"
            className="h-7 min-w-0 border-ink/10 bg-ink/5 text-xs"
          />
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2"
          onClick={() => {
            const draft = toProxyGroupNameDraft(newCustomGroupDraft);
            const full = buildProxyGroupName(draft);
            if (!full) return;
            const emoji = draft.emoji.trim();

            const all = new Set(getAllGroupNamesForUniqCheck());
            if (all.has(full)) {
              toast({
                title: "代理组名称已存在，请换一个名称。",
                variant: "warning",
              });
              return;
            }

            addCustomProxyGroup({
              name: full,
              emoji,
              description: newCustomGroupDescription.trim(),
              groupType: "select",
            });
            interactions.proxyGroupAdded?.({ groupType: "select" });
            setNewCustomGroupDraft({ emoji: pickRandomEmoji(emoji), name: "" });
            setNewCustomGroupDescription("");
          }}
          title="新增"
        >
          <Check className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* 自定义分组列表 */}
      {customProxyGroups.length === 0 ? (
        <div className="text-xs text-fg-40 py-3 text-center">暂无自定义分组</div>
      ) : (
        <div className="space-y-1">
          {customProxyGroups.map((group) => {
            const isExpanded = expandedCustomGroups.has(group.id);
            const isEditing = editingCustomGroupId === group.id;
            const manualRules = listCustomRulesForTarget(customRules, group.name, {
              moduleNames,
              customProxyGroups,
              literalTargetNames,
              enabledModules: enabledProxyGroups,
              availablePolicyTargets: policyContext?.availablePolicyTargets,
              container: { kind: "custom", id: group.id },
            });
            const groupRuleSets = customRuleSets.filter(
              (ruleSet) => belongsToGroup(ruleSet.target, group.id),
            );
            const movedBuiltinRules = Object.entries(builtinRuleEdits).flatMap(([key, edit]) => {
              if (edit?.enabled === false || !edit?.target) return [];
              const match = key.match(/^module:([^:]+):(.+)$/);
              if (!match) return [];
              const sourceModule = PROXY_GROUP_MODULES.find((module) => module.id === match[1]);
              const rule = sourceModule?.rules.find((item) => item.id === match[2]);
              if (!sourceModule || !rule) return [];
              return belongsToGroup(edit.target, group.id) ? [{ sourceModule, rule }] : [];
            });
            const totalRules = groupRuleSets.length + movedBuiltinRules.length + manualRules.length;
            const description = group.description?.trim() || "自定义代理组";
            const nodeCount = nodeCounts?.get(group.name) ?? 0;

            const toggleExpand = () => {
              setExpandedCustomGroups((prev) => {
                const next = new Set(prev);
                if (next.has(group.id)) next.delete(group.id);
                else next.add(group.id);
                return next;
              });
            };

            const commitCustomRename = () => {
              const draft = editingCustomGroupName;
              if (!draft) return;
              const nextFull = buildProxyGroupName(draft);
              if (!nextFull) return;
              const emoji = draft.emoji.trim();
              const all = new Set(getAllGroupNamesForUniqCheck());
              all.delete(group.name);
              if (all.has(nextFull)) {
                toast({
                  title: "代理组名称已存在，请换一个名称。",
                  variant: "warning",
                });
                return;
              }

              updateCustomProxyGroup(group.id, {
                name: nextFull,
                emoji,
                description: editingCustomGroupDescription,
              });
              setEditingCustomGroupId(null);
              setEditingCustomGroupName(null);
              setEditingCustomGroupDescription("");
            };

            const rulesContent =
              totalRules === 0 ? null : (
                <>
                  {groupRuleSets.map((r) => (
                    <ProxyGroupRuleSetRow
                      key={`ruleset:${r.id}`}
                      name={r.name}
                      path={r.path}
                      source="custom"
                      behavior={r.behavior}
                      noResolve={r.noResolve}
                      actions={
                        <>
                          <ProxyGroupRuleMoveMenu
                            title="移动规则集"
                            ariaLabel={`移动 ${r.name} 规则集`}
                            targets={ruleSetMoveTargets}
                            kinds={["module", "custom"]}
                            currentTarget={{ kind: "custom", id: group.id, name: group.name }}
                            onMove={(target) => {
                              if (isRuleSetMoveTarget(target)) {
                                moveCustomGroupRuleSet(group.id, r.id, target);
                              }
                            }}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-fg-35 hover:text-red-300"
                            onClick={() => removeModuleRule({ kind: "custom", id: group.id }, r.id)}
                            title="删除规则集"
                            aria-label={`删除 ${r.name} 规则集`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      }
                    />
                  ))}
                  {movedBuiltinRules.map(({ sourceModule, rule }) => (
                    <ProxyGroupRuleSetRow
                      key={`builtin:${sourceModule.id}:${rule.id}`}
                      name={rule.name}
                      path={rule.path}
                      source="preset"
                      behavior={rule.behavior}
                      noResolve={sourceModule.id === "cn" && rule.id === "cn-ip" ? cnIpNoResolve : rule.noResolve}
                      state="active"
                      actions={
                        <>
                          <ProxyGroupRuleMoveMenu
                            title="移动规则集"
                            ariaLabel={`移动 ${rule.name} 规则集`}
                            targets={ruleSetMoveTargets}
                            kinds={["module", "custom"]}
                            currentTarget={{ kind: "custom", id: group.id, name: group.name }}
                            onMove={(target) => {
                              if (isRuleSetMoveTarget(target)) {
                                moveModuleRule({ kind: "custom", id: group.id }, rule.id, target);
                              }
                            }}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-fg-35 hover:text-red-300"
                            onClick={() => removeModuleRule({ kind: "custom", id: group.id }, rule.id)}
                            title="删除规则集"
                            aria-label={`删除 ${rule.name} 规则集`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      }
                    />
                  ))}
                  {manualRules.map((item) => (
                    <ProxyGroupManualRuleRow
                      key={`manual:${item.rule.id}`}
                      item={item}
                      targets={manualRuleTargets}
                      currentTargetName={group.name}
                      currentTarget={{ kind: "custom", id: group.id, name: group.name }}
                      onMove={moveManualRule}
                      onRemove={({ index }) => removeCustomRule(index)}
                    />
                  ))}
                </>
              );
            const cardModule: ProxyGroupModule = {
              id: group.id,
              name: group.name,
              emoji: group.emoji || "🧩",
              category: "other",
              description,
              groupType: group.groupType,
              rules: [],
            };

            return (
              <ProxyGroupsModuleCard
                key={group.id}
                module={cardModule}
                display={{ full: group.name }}
                isCore={false}
                isEnabled={group.enabled !== false}
                onToggleEnabled={() => updateCustomProxyGroup(group.id, { enabled: group.enabled === false })}
                isEditing={isEditing}
                editingName={editingCustomGroupName}
                editingDescription={editingCustomGroupDescription}
                onChangeEditingName={setEditingCustomGroupName}
                onChangeEditingDescription={setEditingCustomGroupDescription}
                onStartEditing={() => {
                  setEditingCustomGroupId(group.id);
                  setEditingCustomGroupName(parseProxyGroupNameDraft(group.name, cardModule.emoji));
                  setEditingCustomGroupDescription(group.description ?? "");
                }}
                onCancelEditing={() => {
                  setEditingCustomGroupId(null);
                  setEditingCustomGroupName(null);
                  setEditingCustomGroupDescription("");
                }}
                onCommitEditing={commitCustomRename}
                onHide={async () => {
                  const listenerBinding = findGroupListenerBinding(groupListeners, { kind: "custom", id: group.id });
                  if (listenerBinding) {
                    const ok = await confirmDialog({
                      title: `确认删除「${group.name}」？`,
                      description: (
                        <span className="block pt-2">
                          <span className="block rounded-xl border border-amber-500/20 bg-amber-500/10 px-3 py-2 leading-6 text-amber-100/90">
                            <span className="font-medium text-amber-200">警告：</span>
                            该分组已绑定监听端口 {listenerBinding.port}，删除分组会一并移除该监听端口。
                          </span>
                        </span>
                      ),
                      confirmText: "删除",
                      variant: "warning",
                    });
                    if (!ok) return;
                  }
                  removeCustomProxyGroup(group.id);
                }}
                extraRules={[]}
                ruleSetsByTarget={{}}
                hiddenPresetRuleIds={{}}
                customProxyGroups={customProxyGroups}
                manualRules={manualRules}
                manualRuleTargets={manualRuleTargets}
                enabledProxyGroups={enabledProxyGroups}
                hiddenProxyGroups={hiddenProxyGroups}
                proxyGroupNameOverrides={proxyGroupNameOverrides}
                moduleRuleEditWarningAccepted
                acceptModuleRuleEditWarning={() => undefined}
                isRulesExpanded={isExpanded}
                onToggleRulesExpanded={toggleExpand}
                onAddRules={() => undefined}
                onAddRulesToModule={() => undefined}
                onAddRuleToCustomGroup={() => undefined}
                onRemoveExtraRule={() => undefined}
                onMoveRule={() => undefined}
                onMoveManualRule={(ruleId, target) =>
                  updateCustomRule(ruleId, { target: { kind: target.kind, id: target.id } })
                }
                onRemoveManualRule={removeCustomRule}
                onRestoreRule={() => undefined}
                onResetRuleTarget={() => undefined}
                cnIpNoResolve={false}
                onChangeCnIpNoResolve={() => undefined}
                experimentalCnUseCnRuleSet={false}
                onChangeExperimentalCnUseCnRuleSet={() => undefined}
                description={description}
                groupType={group.groupType as ProxyGroupTypeMenuValue}
                strategy={group.strategy}
                onOpenAdvancedSettings={() => setSettingsGroupId(group.id)}
                advancedSettingsActive={
                  group.groupType !== "select" ||
                  Boolean(findGroupListenerBinding(groupListeners, { kind: "custom", id: group.id }))
                }
                rulesContentOverride={
                  totalRules === 0 ? (
                    <p className="px-2 py-3 text-center text-[11px] text-fg-40">
                      还没有规则集。可在“搜索规则库”中选择规则后添加到该分组。
                    </p>
                  ) : (
                    <div className="space-y-1 p-2">{rulesContent}</div>
                  )
                }
                rulesCountOverride={totalRules}
                advancedMode={advancedMode}
                nodeCount={nodeCount}
                renderAdvancedContent={(content, count) => (
                  <ProxyGroupAdvancedPanel
                    target={{ kind: "custom", id: group.id, name: group.name }}
                    advanced={group.advanced || {}}
                    onChange={(patch) =>
                      updateCustomProxyGroup(group.id, {
                        advanced: { ...(group.advanced || {}), ...patch },
                      })
                    }
                    rulesCount={count}
                    rulesContent={count > 0 ? content : null}
                  />
                )}
              />
            );
          })}
        </div>
      )}

      {(() => {
        const settingsGroup = settingsGroupId
          ? customProxyGroups.find((group) => group.id === settingsGroupId)
          : undefined;
        if (!settingsGroup) return null;
        const target = { kind: "custom" as const, id: settingsGroup.id };
        return (
          <GroupAdvancedSettingsDialog
            open
            onOpenChange={(open) => {
              if (!open) setSettingsGroupId(null);
            }}
            groupName={settingsGroup.name}
            groupType={settingsGroup.groupType}
            strategy={settingsGroup.strategy}
            testUrl={settingsGroup.advanced?.testUrl}
            hidden={settingsGroup.advanced?.hidden}
            listenerTarget={target}
            listenerBinding={findGroupListenerBinding(groupListeners, target)}
            conflictState={listenerConflictState}
            onSave={({ groupType, strategy, listener, testUrl, hidden }) => {
              const advanced = settingsGroup.advanced;
              updateCustomProxyGroup(settingsGroup.id, {
                ...(testUrl !== advanced?.testUrl || hidden !== (advanced?.hidden === true)
                  ? { advanced: { ...advanced, testUrl, hidden } }
                  : {}),
                groupType: groupType as ProxyGroupGroupType,
                ...(groupType === "load-balance"
                  ? { strategy: strategy ?? settingsGroup.strategy ?? DEFAULT_LOAD_BALANCE_STRATEGY }
                  : { strategy: undefined }),
              });
              setGroupListener(
                target,
                listener ? { port: listener.port, enabled: listener.enabled, allowLan: listener.allowLan } : null
              );
            }}
          />
        );
      })()}
    </div>
  );
}
