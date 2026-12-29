"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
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
import { cn } from "@subboost/ui/lib/utils";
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

// Segmented choices sit in a field-styled track so they line up with the text inputs.
const trackClassName = "grid items-stretch gap-1 rounded-xl border border-field-border bg-field p-1";
const segmentClassName = (selected: boolean) =>
  cn("min-h-0 rounded-lg px-1 py-0 text-xs", !selected && "border-transparent bg-transparent shadow-none");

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
  const fields = useRef<HTMLDivElement>(null);
  const focusError = useRef(false);

  useEffect(() => {
    if (!focusError.current) return;
    focusError.current = false;
    const invalid = fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    invalid?.focus({ preventScroll: true });
    invalid?.scrollIntoView({ block: "center" });
  }, [errors]);

  const dirty = Object.keys(values).some((key) => values[key] !== (initial[key] ?? ""));
  useUnappliedInputGuard(dirty);
  const requestClose = () => {
    if (dirty) setConfirming(true);
    else onClose();
  };

  const apply = () => {
    const result = applyFormNodeValues(node ?? { name: "", type: protocol }, values, takenNames);
    if ("errors" in result) {
      focusError.current = true;
      setErrors(result.errors);
    } else onApply(result.node);
  };

  const update = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent aria-describedby={undefined} className="flex h-[min(42rem,85dvh)] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{node ? `编辑节点 · ${formNodeProtocols[protocol].label}` : "添加节点"}</DialogTitle>
        </DialogHeader>

        {!node && (
          <ChoiceGroup label="协议" className={cn(trackClassName, "shrink-0 grid-cols-3 sm:grid-cols-6")}>
            {protocols.map((type) => (
              <ChoiceChip key={type} label={formNodeProtocols[type].label} selected={protocol === type}
                className={cn(segmentClassName(protocol === type), "min-h-8")}
                onClick={() => {
                  setProtocol(type);
                  setErrors({});
                }} />
            ))}
          </ChoiceGroup>
        )}

        <DialogBody key={protocol}>
          <div ref={fields} className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
            {formNodeFields(protocol).map(({ key, label, kind, required }) => {
              const hint = label.toLowerCase() === key ? "" : key;
              const name = hint ? `${label} ${hint}` : label;
              const fieldLabel: ReactNode = hint
                ? <>{label} <span className="inline-block font-mono text-[11px] font-normal text-fg-45">{hint}</span></>
                : label;
              const value = values[key] ?? "";
              if (kind === "boolean" || kind === "version") {
                return (
                  <div key={key} className="grid min-w-0 gap-3 self-end">
                    <p aria-hidden="true" className="text-sm font-medium leading-none text-fg-70">{fieldLabel}</p>
                    <ChoiceGroup label={name}
                      className={cn(trackClassName, "h-10", kind === "boolean"
                        ? "grid-cols-3" : "grid-cols-[minmax(3rem,1fr)_repeat(6,minmax(0,1fr))]")}>
                      {(kind === "boolean" ? booleanChoices : versionChoices).map((choice) => (
                        <ChoiceChip key={choice.value} label={choice.label} selected={choice.value === value}
                          className={segmentClassName(choice.value === value)} onClick={() => update(key, choice.value)} />
                      ))}
                    </ChoiceGroup>
                  </div>
                );
              }
              if (kind === "secret") {
                return <PasswordField key={key} label={fieldLabel} required={required} error={errors[key]}
                  value={value} autoComplete="off" onChange={(event) => update(key, event.target.value)} className="text-xs" />;
              }
              const multiline = kind === "list" || kind === "multiline";
              const sharedStateDir = key === "state-dir" && hasDuplicateTailscaleStateDir(value, tailscaleStateDirs);
              return (
                <FormField key={key} label={fieldLabel} required={required} error={errors[key]}
                  className={key === "name" || multiline ? "sm:col-span-2" : undefined}
                  description={sharedStateDir ? (
                    <span role="status" className="text-amber-300">另一个 Tailscale 节点使用同一状态目录，可能共享登录状态。</span>
                  ) : undefined}>
                  {multiline ? (
                    <Textarea value={value} onChange={(event) => update(key, event.target.value)} className="min-h-24 text-xs" />
                  ) : (
                    <Input value={value} onChange={(event) => update(key, event.target.value)}
                      inputMode={kind === "port" ? "numeric" : undefined} className="text-xs" />
                  )}
                </FormField>
              );
            })}
          </div>
        </DialogBody>

        {confirming ? (
          <div role="alert" className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <span className="basis-full text-xs text-fg-70 sm:mr-auto sm:basis-auto">表单有未应用的修改。</span>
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
