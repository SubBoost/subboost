"use client";

import { useState } from "react";
import {
  applyFormNodeValues, createTailscaleStateDir, formNodeFields, formNodeProtocols,
  hasDuplicateTailscaleStateDir, readFormNodeValues,
  type FormNode, type FormNodeProtocol, type FormNodeValues,
} from "@subboost/core/subscription/form-node-source";
import { Button } from "@subboost/ui/components/ui/button";
import { ChoiceChip, ChoiceGroup } from "@subboost/ui/components/ui/choice-group";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@subboost/ui/components/ui/dialog";
import { FormField } from "@subboost/ui/components/ui/form-field";
import { Input } from "@subboost/ui/components/ui/input";
import { PasswordField } from "@subboost/ui/components/ui/password-field";
import { Textarea } from "@subboost/ui/components/ui/textarea";
import { useUnappliedInputGuard } from "@subboost/ui/store/ui-store";

const protocols = Object.keys(formNodeProtocols) as FormNodeProtocol[];
const booleanChoices = [
  { value: "", label: "默认" },
  { value: "true", label: "启用" },
  { value: "false", label: "禁用" },
];
const versionChoices = [
  { value: "", label: "默认" },
  ...["1", "2", "3", "4", "5", "6"].map((value) => ({ value, label: value })),
];

export function FormNodeDialog({
  node,
  takenNames,
  tailscaleStateDirs,
  onApply,
  onClose,
}: {
  node?: FormNode;
  takenNames: readonly string[];
  tailscaleStateDirs: readonly unknown[];
  onApply: (node: FormNode) => void;
  onClose: () => void;
}) {
  const [protocol, setProtocol] = useState<FormNodeProtocol>(node?.type ?? "tailscale");
  const [initial] = useState<FormNodeValues>(() => node
    ? readFormNodeValues(node)
    : { "state-dir": createTailscaleStateDir() });
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FormNodeValues>({});
  const [confirming, setConfirming] = useState(false);

  const dirty = Object.keys(values).some((key) => values[key] !== (initial[key] ?? ""));
  useUnappliedInputGuard(dirty);
  const requestClose = () => {
    if (dirty) setConfirming(true);
    else onClose();
  };

  const apply = () => {
    const result = applyFormNodeValues(node ?? { name: "", type: protocol }, values, takenNames);
    if ("errors" in result) setErrors(result.errors);
    else onApply(result.node);
  };

  const update = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent aria-describedby={undefined} className="flex flex-col overflow-hidden sm:max-w-xl">
        <DialogHeader className="pr-6">
          <DialogTitle>{node ? `编辑节点 · ${formNodeProtocols[protocol].label}` : "添加节点"}</DialogTitle>
        </DialogHeader>

        {!node && (
          <ChoiceGroup label="协议" className="shrink-0 gap-1">
            {protocols.map((type) => (
              <ChoiceChip key={type} label={formNodeProtocols[type].label} selected={protocol === type}
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={() => {
                  setProtocol(type);
                  setErrors({});
                }} />
            ))}
          </ChoiceGroup>
        )}

        <DialogBody className="space-y-3">
          <div className="grid items-start gap-3 sm:grid-cols-2">
            {formNodeFields(protocol).map(({ key, label, kind, required }) => {
              const fieldLabel = label.toLowerCase() === key ? label : `${label} ${key}`;
              const value = values[key] ?? "";
              const props = { label: fieldLabel, required, error: errors[key] };
              if (kind === "boolean" || kind === "version") {
                return (
                  <div key={key} className="grid gap-3">
                    <p className="text-sm font-medium text-fg-70">{fieldLabel}</p>
                    <ChoiceGroup label={fieldLabel} className="gap-1">
                      {(kind === "boolean" ? booleanChoices : versionChoices).map((choice) => (
                        <ChoiceChip key={choice.value} label={choice.label} selected={choice.value === value}
                          className="min-h-8 px-2.5 py-1 text-xs" onClick={() => update(key, choice.value)} />
                      ))}
                    </ChoiceGroup>
                  </div>
                );
              }
              if (kind === "secret") {
                return <PasswordField key={key} {...props} value={value} autoComplete="off"
                  onChange={(event) => update(key, event.target.value)} className="text-xs" />;
              }
              return (
                <FormField key={key} {...props}>
                  {kind === "list" || kind === "multiline" ? (
                    <Textarea value={value} onChange={(event) => update(key, event.target.value)} className="text-xs" />
                  ) : (
                    <Input value={value} onChange={(event) => update(key, event.target.value)}
                      inputMode={kind === "port" ? "numeric" : undefined} className="text-xs" />
                  )}
                </FormField>
              );
            })}
          </div>
          {protocol === "tailscale" && (
            <div className="space-y-1 text-xs text-fg-60">
              <p>需要 Mihomo v1.19.25 或更新版本，推荐 v1.19.26 或更新版本。</p>
              {hasDuplicateTailscaleStateDir(values["state-dir"] ?? "", tailscaleStateDirs) && (
                <p role="status" className="text-amber-300">另一个 Tailscale 节点使用同一状态目录，可能共享登录状态。</p>
              )}
            </div>
          )}
        </DialogBody>

        {confirming ? (
          <div role="alert" className="flex shrink-0 flex-wrap items-center justify-end gap-2 text-xs">
            <span className="text-fg-70">表单有未应用的修改。</span>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>继续编辑</Button>
            <Button size="sm" variant="outline" onClick={onClose}>放弃修改</Button>
            <Button size="sm" onClick={apply}>应用修改</Button>
          </div>
        ) : (
          <div className="flex shrink-0 justify-end gap-2">
            <Button size="sm" variant="outline" onClick={requestClose}>取消</Button>
            <Button size="sm" onClick={apply}>{node ? "应用修改" : "添加"}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
