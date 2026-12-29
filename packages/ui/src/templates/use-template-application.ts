"use client";

import * as React from "react";
import { builtinIdToType } from "@subboost/core/templates/builtin";
import { confirmDialog } from "@subboost/ui/components/ui/confirm-dialog";
import { toast } from "@subboost/ui/components/ui/toaster";
import type { ProductInteractionAdapter } from "@subboost/ui/product/interactions";
import { useConfigStore, type SubBoostTemplateConfig } from "@subboost/ui/store/config-store";
import { selectedBuiltinTemplate, wouldReplaceRuleEdits } from "@subboost/ui/store/config-store/actions/template-actions";
import type { TabValue } from "./types";

export type TemplateDetail = {
  name?: string;
  kind?: string;
  config?: unknown;
};

type Options = {
  source: TabValue | null;
  interactions?: ProductInteractionAdapter;
  loadTemplateDetail?: (id: string) => Promise<TemplateDetail | null>;
  onApplied: (detail?: TemplateDetail) => void;
};

function confirmReplacement() {
  return confirmDialog({
    title: "要应用此模板吗？",
    description: "当前的自定义规则、对预设规则的修改和规则顺序可能会被覆盖。",
    confirmText: "应用模板",
    variant: "warning",
  });
}

export function useTemplateApplication({ source, interactions, loadTemplateDetail, onApplied }: Options) {
  const [applyingId, setApplyingId] = React.useState<string | null>(null);
  const request = React.useRef(0);

  const cancel = React.useCallback(() => {
    request.current++;
    setApplyingId(null);
  }, []);
  // A tab change or a closed picker invalidates pending details and confirmations.
  React.useEffect(() => cancel, [cancel, source]);

  const apply = async (id: string) => {
    const current = ++request.current;
    const state = useConfigStore.getState();
    const isCurrent = () => current === request.current && state.draftRevision === useConfigStore.getState().draftRevision;
    const builtin = builtinIdToType(id);
    if (builtin) {
      setApplyingId(null);
      if (selectedBuiltinTemplate(state) !== builtin) {
        if (wouldReplaceRuleEdits(state) && !(await confirmReplacement())) return;
        if (!isCurrent()) return;
        state.setTemplate(builtin);
        interactions?.templateSelected?.({ source: "builtin", templateType: builtin });
      }
      onApplied();
      return;
    }

    if (!source || !loadTemplateDetail) return;
    setApplyingId(id);
    try {
      const detail = await loadTemplateDetail(id);
      if (!isCurrent()) return;
      if (!detail) {
        interactions?.templateApplied?.({ source, kind: "unknown", result: "runtimeError" });
        toast({ title: "获取模板失败", variant: "destructive" });
        return;
      }
      if (detail.kind !== "config" || !detail.config || typeof detail.config !== "object" || Array.isArray(detail.config)) {
        interactions?.templateApplied?.({
          source,
          kind: detail.kind === "yaml" ? "yaml" : "unknown",
          result: "validationError",
        });
        toast({ title: "YAML 模板无法一键应用到配置器。请使用“配置模板”重新发布。", variant: "warning" });
        return;
      }

      const config = detail.config as SubBoostTemplateConfig;
      if (wouldReplaceRuleEdits(useConfigStore.getState(), config) && !(await confirmReplacement())) return;
      if (!isCurrent()) return;
      state.applyTemplateConfig(config, id);
      interactions?.templateApplied?.({ source, kind: "config", result: "success" });
      onApplied(detail);
    } catch (error) {
      if (!isCurrent()) return;
      console.error("Apply template error:", error);
      interactions?.templateApplied?.({ source, kind: "unknown", result: "runtimeError" });
      toast({ title: "应用模板失败，请稍后重试", variant: "destructive" });
    } finally {
      if (current === request.current) setApplyingId(null);
    }
  };

  return { applyingId, apply };
}
