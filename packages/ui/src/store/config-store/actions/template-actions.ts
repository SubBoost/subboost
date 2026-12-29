import { getBuiltinTemplateId } from "@subboost/core/templates/builtin";
import { TEMPLATES } from "@subboost/core/templates";
import { ensureCustomRulesHaveIds } from "@subboost/core/rules/custom-rule-utils";
import { normalizePersistedRuleOrder } from "@subboost/core/generator/rules";
import { PROXY_GROUP_MODULES } from "@subboost/core/generator/proxy-groups";
import { normalizeRuleModelFromConfig } from "@subboost/core/rules/rule-model";
import { resolveProxyGroupAdvancedModeEnabled } from "@subboost/core/proxy-group-advanced-mode";
import type { ConfigActions, ConfigState, SubBoostTemplateConfig } from "../definitions";
import type { GetState, SetAndGenerateConfig, SetState } from "../store-types";

type TemplateActions = Pick<
  ConfigActions,
  | "setTemplate"
  | "setAppliedTemplateId"
  | "setEnabledProxyGroups"
  | "toggleProxyGroup"
  | "applyTemplateConfig"
>;

export function selectedBuiltinTemplate(state: ConfigState) {
  return state.appliedTemplateId === getBuiltinTemplateId(state.template) ? state.template : null;
}

function replacedRuleFields(config: SubBoostTemplateConfig) {
  const rules = Array.isArray(config.customRules);
  const sets = Array.isArray(config.customRuleSets);
  const edits = Boolean(config.builtinRuleEdits && typeof config.builtinRuleEdits === "object");
  const groups = Array.isArray(config.customProxyGroups);
  return { rules, sets, edits, groups, order: Array.isArray(config.ruleOrder) || rules || sets || edits || groups };
}

export function wouldReplaceRuleEdits(state: ConfigState, config?: SubBoostTemplateConfig) {
  // Builtins reset all four fields. Older config templates can omit individual fields.
  const fields = config && replacedRuleFields(config);
  return (
    ((!fields || fields.rules) && state.customRules.length > 0) ||
    ((!fields || fields.sets) && state.customRuleSets.length > 0) ||
    ((!fields || fields.edits) && Object.keys(state.builtinRuleEdits).length > 0) ||
    ((!fields || fields.order) && state.ruleOrder.length > 0)
  );
}

function normalizeHiddenProxyGroups(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const builtinIds = new Set(PROXY_GROUP_MODULES.map((module) => module.id));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || !builtinIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function createTemplateActions(
  set: SetState,
  get: GetState,
  setAndGenerateConfig: SetAndGenerateConfig
): TemplateActions {
  return {
    setTemplate: (template) => {
      if (selectedBuiltinTemplate(get()) === template) return;
      const templateConfig = TEMPLATES[template];
      setAndGenerateConfig(() => ({
        template,
        enabledProxyGroups: templateConfig.groups,
        hiddenProxyGroups: [],
        appliedTemplateId: getBuiltinTemplateId(template),
        customRules: [],
        customRuleSets: [],
        builtinRuleEdits: {},
        ruleOrder: [],
        moduleRuleEditWarningAccepted: false,
      }));
    },

    setAppliedTemplateId: (templateId) => {
      set({ appliedTemplateId: templateId });
    },

    setEnabledProxyGroups: (groups) => {
      setAndGenerateConfig(() => ({ enabledProxyGroups: groups }));
    },

    toggleProxyGroup: (groupId) => {
      setAndGenerateConfig((state) => {
        const isEnabled = state.enabledProxyGroups.includes(groupId);
        const groups = isEnabled
          ? state.enabledProxyGroups.filter((g) => g !== groupId)
          : [...state.enabledProxyGroups, groupId];
        return {
          enabledProxyGroups: groups,
          hiddenProxyGroups: isEnabled
            ? state.hiddenProxyGroups
            : state.hiddenProxyGroups.filter((id) => id !== groupId),
        };
      });
    },

    // 应用模板配置（从模板库应用）
    applyTemplateConfig: (config, templateId) => {
      if (!config || typeof config !== "object") return;
      setAndGenerateConfig((state) => {
        const ruleModel = normalizeRuleModelFromConfig(config);
        const fields = replacedRuleFields(config);
        const nextCustomProxyGroups =
          fields.groups || ruleModel.customProxyGroups.length > 0
            ? ruleModel.customProxyGroups
            : state.customProxyGroups;
        const nextCustomRuleSets =
          fields.sets
            ? ruleModel.customRuleSets
            : state.customRuleSets;
        const nextBuiltinRuleEdits =
          fields.edits ? ruleModel.builtinRuleEdits : state.builtinRuleEdits;
        const nextCustomRules = fields.rules
          ? ensureCustomRulesHaveIds(config.customRules)
          : state.customRules;
        const nextProxyGroupAdvanced =
          config.proxyGroupAdvanced && typeof config.proxyGroupAdvanced === "object"
            ? config.proxyGroupAdvanced
            : state.proxyGroupAdvanced;
        const nextHiddenProxyGroups = normalizeHiddenProxyGroups(config.hiddenProxyGroups);
        const nextHiddenProxyGroupSet = new Set(nextHiddenProxyGroups);
        const nextEnabledModulesRaw = Array.isArray(config.enabledProxyGroups)
          ? config.enabledProxyGroups
          : state.enabledProxyGroups;
        const nextEnabledModules = nextEnabledModulesRaw.filter(
          (moduleId) => !nextHiddenProxyGroupSet.has(moduleId)
        );
        const nextRuleOrder = fields.order
          ? normalizePersistedRuleOrder({
              enabledModules: nextEnabledModules,
              customRules: nextCustomRules,
              customRuleSets: nextCustomRuleSets,
              customProxyGroups: nextCustomProxyGroups,
              builtinRuleEdits: nextBuiltinRuleEdits,
              proxyGroupNameOverrides:
                config.proxyGroupNameOverrides && typeof config.proxyGroupNameOverrides === "object"
                  ? (config.proxyGroupNameOverrides as Record<string, string>)
                  : state.proxyGroupNameOverrides,
              experimentalCnUseCnRuleSet:
                typeof config.experimentalCnUseCnRuleSet === "boolean"
                  ? config.experimentalCnUseCnRuleSet
                  : state.experimentalCnUseCnRuleSet,
              cnIpNoResolve:
                typeof config.cnIpNoResolve === "boolean" ? config.cnIpNoResolve : state.cnIpNoResolve,
              ruleOrder: config.ruleOrder,
            })
          : state.ruleOrder;
        return {
          // 不触碰 nodes/sources：模板只描述“生成策略”，节点仍由用户导入
          template: config.template ?? state.template,
          appliedTemplateId: templateId ?? state.appliedTemplateId,
          enabledProxyGroups: nextEnabledModules,
          hiddenProxyGroups: nextHiddenProxyGroups,
          customProxyGroups: nextCustomProxyGroups,
          proxyGroupAdvanced: nextProxyGroupAdvanced,
          proxyGroupAdvancedModeEnabled: resolveProxyGroupAdvancedModeEnabled({
            proxyGroupAdvancedModeEnabled: config.proxyGroupAdvancedModeEnabled,
            customProxyGroups: nextCustomProxyGroups,
            proxyGroupAdvanced: nextProxyGroupAdvanced,
          }),
          customRuleSets: nextCustomRuleSets,
          builtinRuleEdits: nextBuiltinRuleEdits,
          moduleRuleEditWarningAccepted: false,
          customRules: nextCustomRules,
          ruleOrder: nextRuleOrder,
          cnIpNoResolve:
            typeof config.cnIpNoResolve === "boolean" ? config.cnIpNoResolve : state.cnIpNoResolve,
          experimentalCnUseCnRuleSet:
            typeof config.experimentalCnUseCnRuleSet === "boolean"
              ? config.experimentalCnUseCnRuleSet
              : state.experimentalCnUseCnRuleSet,
          dialerProxyGroups: Array.isArray(config.dialerProxyGroups)
            ? config.dialerProxyGroups
            : state.dialerProxyGroups,
          proxyGroupNameOverrides:
            config.proxyGroupNameOverrides && typeof config.proxyGroupNameOverrides === "object"
              ? (config.proxyGroupNameOverrides as Record<string, string>)
              : state.proxyGroupNameOverrides,
          dnsYaml: typeof config.dnsYaml === "string" ? config.dnsYaml : state.dnsYaml,
          mixedPort: typeof config.mixedPort === "number" ? config.mixedPort : state.mixedPort,
          allowLan: typeof config.allowLan === "boolean" ? config.allowLan : state.allowLan,
          testUrl: typeof config.testUrl === "string" ? config.testUrl : state.testUrl,
          sharedHealthChecks: config.sharedHealthChecks === true,
          testInterval:
            typeof config.testInterval === "number" ? config.testInterval : state.testInterval,
          ruleProviderBaseUrl:
            typeof config.ruleProviderBaseUrl === "string"
              ? config.ruleProviderBaseUrl
              : state.ruleProviderBaseUrl,
        };
      });
    },
  };
}
