"use client";

import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import {
  applyFormNodeValues, createTailscaleStateDir, formNodeFields, formNodeProtocols,
  hasDuplicateTailscaleStateDir, readFormNodeValues, sshAuthFor,
  type FormNode, type FormNodeProtocol, type FormNodeValues, type SshAuth,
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
const authChoices = [
  { value: "password", label: "密码" },
  { value: "private-key", label: "私钥" },
] as const;
const nodeInput = {
  autoComplete: "off",
  autoCapitalize: "none",
  spellCheck: false,
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
};

function fieldWidth(protocol: FormNodeProtocol, key: string) {
  if (protocol === "tailscale") {
    if (key === "name") return "col-span-full sm:col-span-4";
    if (key === "hostname" || key === "auth-key") return "col-span-6 sm:col-span-4";
    return "col-span-6 max-[360px]:self-end";
  }
  if (key === "name") return "col-span-full sm:col-span-6";
  if (key === "server") return "col-span-8 sm:col-span-4";
  if (key === "port") return "col-span-4 sm:col-span-2";
  if (protocol === "naive" && ["username", "password", "udp", "udp-over-tcp"].includes(key)) {
    return "col-span-6 self-end";
  }
  if (protocol === "wireguard") {
    if (key === "udp") return "col-span-6 self-end";
    if (key === "ip" || key === "ipv6" || key === "allowed-ips") return "col-span-6";
    if (key === "private-key" || key === "public-key") return "col-span-6 sm:col-span-4";
    if (key === "pre-shared-key") return "col-span-full sm:col-span-4";
  }
  if (protocol === "ssh" && key === "username") return "col-span-6 sm:col-span-3";
  if (key === "private-key") return "col-span-full";
  return "col-span-full sm:col-span-6";
}

// Segmented choices sit in a field-styled track so they line up with the text inputs.
const trackClassName = "grid items-stretch gap-1 rounded-xl border border-field-border bg-field p-1";
const segmentClassName = (selected: boolean) =>
  cn("min-h-0 whitespace-nowrap rounded-lg px-1 py-0 text-xs", !selected && "border-transparent bg-transparent shadow-none");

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
  const [auth, setAuth] = useState<SshAuth | null>(() => sshAuthFor(initial));
  // Only the endpoint is shared. SSH and WireGuard both call their key "private-key".
  const [drafts, setDrafts] = useState<Partial<Record<FormNodeProtocol, FormNodeValues>>>({});
  const [endpoint, setEndpoint] = useState<FormNodeValues>({});
  const values = { ...initial, ...endpoint, ...drafts[protocol] };
  const [errors, setErrors] = useState<FormNodeValues>({});
  const [confirming, setConfirming] = useState(false);
  const [editingCredential, setEditingCredential] = useState<string | null>(null);
  const fields = useRef<HTMLFormElement>(null);
  const focusError = useRef(false);

  useEffect(() => {
    if (!focusError.current) return;
    focusError.current = false;
    const invalid = fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    invalid?.focus({ preventScroll: true });
    invalid?.scrollIntoView({ block: "center" });
  }, [errors]);

  const dirty = (node?.type === "ssh" && auth !== sshAuthFor(initial)) ||
    [endpoint, ...Object.values(drafts)].some((draft) =>
      Object.keys(draft).some((key) => draft[key] !== (initial[key] ?? "")));
  useUnappliedInputGuard(dirty);
  const requestClose = () => {
    if (dirty) setConfirming(true);
    else onClose();
  };

  const apply = () => {
    const result = applyFormNodeValues(node ?? { name: "", type: protocol }, values, takenNames, auth);
    if ("errors" in result) {
      focusError.current = true;
      setErrors(result.errors);
    } else onApply(result.node);
  };

  const update = (key: string, value: string) => {
    if (key === "name" || key === "server" || key === "port") {
      setEndpoint((current) => ({ ...current, [key]: value }));
    } else {
      setDrafts((current) => ({ ...current, [protocol]: { ...current[protocol], [key]: value } }));
    }
    setErrors((current) => ({ ...current, [key]: "" }));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent aria-describedby={undefined}
        className="flex h-[min(46rem,92dvh)] max-h-[92dvh] flex-col overflow-hidden sm:h-[35rem] sm:max-w-[52rem]">
        <DialogHeader>
          <DialogTitle>{node ? `编辑节点 · ${formNodeProtocols[protocol].label}` : "添加节点"}</DialogTitle>
        </DialogHeader>

        {!node && (
          <ChoiceGroup label="协议" className={cn(trackClassName, "shrink-0 grid-cols-12 sm:grid-cols-7")}>
            {protocols.map((type) => (
              <ChoiceChip key={type} label={formNodeProtocols[type].label} selected={protocol === type}
                className={cn(segmentClassName(protocol === type), "min-h-8 sm:col-span-1",
                  ["tailscale", "wireguard", "ssh"].includes(type) ? "col-span-4" : "col-span-3")}
                onClick={() => {
                  setProtocol(type);
                  setErrors({});
                }} />
            ))}
          </ChoiceGroup>
        )}

        <DialogBody key={protocol} className="max-[360px]:[scrollbar-gutter:stable]">
          <form ref={fields} autoComplete="off" onSubmit={(event) => event.preventDefault()}
            className={cn("grid grid-cols-12 items-start gap-3 sm:gap-x-4", protocol !== "tailscale" && "sm:gap-y-4")}>
            {formNodeFields(protocol, auth).map(({ key, label, kind, required }) => {
              const fieldClass = cn("min-w-0", fieldWidth(protocol, key), protocol === "tailscale" && "sm:gap-2");
              const tailOption = protocol === "tailscale" && kind === "boolean";
              const hint = label.toLowerCase() === key ? "" : key;
              const name = hint ? `${label} ${hint}` : label;
              const fieldLabel: ReactNode = hint
                ? <>{label} <span className={cn("font-mono text-[11px] font-normal text-fg-45",
                  tailOption ? "max-sm:mt-1 max-sm:block max-sm:leading-tight" : "inline-block")}>{hint}</span></>
                : label;
              const value = values[key] ?? "";
              if (kind === "boolean" || kind === "version" || kind === "protocol") {
                const choices = kind === "protocol" ? [
                  { value: "", label: "默认" }, { value: "https", label: "HTTPS" },
                  { value: "quic", label: "QUIC" }, { value: "http", label: "HTTP" },
                ] : kind === "boolean" ? booleanChoices : versionChoices;
                return (
                  <div key={key} className={cn("grid gap-3", fieldClass, tailOption && "self-stretch content-between")}>
                    <p aria-hidden="true" className="text-sm font-medium leading-none text-fg-70">{fieldLabel}</p>
                    <ChoiceGroup label={name}
                      className={cn(trackClassName, "h-10", kind === "protocol" ? "grid-cols-4" : kind === "boolean"
                        ? "grid-cols-3 gap-0" : "grid-cols-[minmax(3rem,1fr)_repeat(6,minmax(0,1fr))]")}>
                      {choices.map((choice) => (
                        <ChoiceChip key={choice.value} label={choice.label} selected={choice.value === value}
                          className={segmentClassName(choice.value === value)} onClick={() => update(key, choice.value)} />
                      ))}
                    </ChoiceGroup>
                  </div>
                );
              }
              // Keep site login credentials out of the node draft, even when autocomplete is ignored.
              const onChange = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                const input = event.currentTarget;
                if (input !== input.ownerDocument.activeElement || input.matches(":is(:autofill, :-webkit-autofill)")) {
                  input.value = value;
                  return;
                }
                update(key, input.value);
              };
              const credential = kind === "secret" || key === "username" || key === "private-key";
              const inputProps = {
                ...nodeInput,
                value,
                onChange,
                ...(credential && {
                  readOnly: editingCredential !== key,
                  onFocus: () => setEditingCredential(key),
                  onBlur: () => setEditingCredential(null),
                }),
              };
              if (kind === "secret") {
                return <PasswordField key={key} label={fieldLabel} required={required} error={errors[key]}
                  fieldClassName={fieldClass} {...inputProps} autoComplete="new-password" />;
              }
              const multiline = kind === "list" || kind === "multiline";
              const sharedStateDir = key === "state-dir" && hasDuplicateTailscaleStateDir(value, tailscaleStateDirs);
              const field = (
                <FormField key={key} label={fieldLabel} required={required} error={errors[key]}
                  className={fieldClass}
                  description={sharedStateDir ? (
                    <span role="status" className="text-amber-300">另一个 Tailscale 节点使用同一状态目录，可能共享登录状态。</span>
                  ) : undefined}>
                  {multiline ? (
                    <Textarea {...inputProps}
                      className={cn("min-h-0 font-mono text-xs", kind === "list" ? "h-10 py-0.5" : "h-24 py-2 sm:h-36")} />
                  ) : (
                    <Input {...inputProps}
                      inputMode={kind === "port" ? "numeric" : undefined} />
                  )}
                </FormField>
              );
              if (protocol !== "ssh" || key !== "username") return field;
              return [field, (
                <div key="auth" className="col-span-6 grid gap-3 sm:col-span-3">
                  <p aria-hidden="true" className="text-sm font-medium leading-none text-fg-70">认证方式</p>
                  <ChoiceGroup label="认证方式" className={cn(trackClassName, "h-10 grid-cols-2")}
                    aria-invalid={errors.auth ? true : undefined} tabIndex={-1}>
                    {authChoices.map(({ label, value }) => (
                      <ChoiceChip key={value} label={label} selected={auth === value}
                        className={segmentClassName(auth === value)}
                        onClick={() => { setAuth(value); setErrors({}); }} />
                    ))}
                  </ChoiceGroup>
                  {errors.auth && <p role="alert" className="text-xs text-red-400">{errors.auth}</p>}
                </div>
              )];
            })}
          </form>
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
