"use client";

import { useState } from "react";
import { Pencil, Plus, X } from "lucide-react";
import { writeFormNodes, formNodeProtocols, type FormNode } from "@subboost/core/subscription/form-node-source";
import { Badge } from "@subboost/ui/components/ui/badge";
import { Button } from "@subboost/ui/components/ui/button";
import { IconButton } from "@subboost/ui/components/ui/icon-button";
import { cn } from "@subboost/ui/lib/utils";
import { FormNodeDialog } from "./form-node-dialog";

export function FormNodeSourceList({
  nodes,
  onChange,
  tailscaleStateDirs,
  compact,
}: {
  nodes: FormNode[];
  onChange: (content: string) => void;
  tailscaleStateDirs: readonly unknown[];
  compact?: boolean;
}) {
  const [editing, setEditing] = useState<number | "new" | null>(null);

  return (
    <div className="rounded-lg border border-ink/10 bg-ink/5">
      {nodes.length > 0 && (
        <ul className="custom-scrollbar max-h-40 divide-y divide-ink/10 overflow-y-auto border-b border-ink/10">
          {nodes.map((node, index) => (
            <li key={index} className="flex items-center gap-2 px-2 py-1">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                <Badge variant="outline" className="text-fg-60">{formNodeProtocols[node.type].label}</Badge>
                <span className="min-w-0 text-xs text-fg [overflow-wrap:anywhere]">{node.name}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <IconButton label={`编辑 ${node.name}`} variant="ghost" className="h-6 w-6 text-fg-50"
                  onClick={() => setEditing(index)}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
                <IconButton label={`删除 ${node.name}`} variant="ghost" className="h-6 w-6 text-fg-50 hover:text-red-400"
                  onClick={() => onChange(writeFormNodes(nodes.filter((_, i) => i !== index)))}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Button type="button" variant="ghost" size="sm"
        className={cn("w-full text-xs text-fg-50 hover:text-fg-70", nodes.length > 0 && "rounded-t-none", compact ? "h-7" : "h-8")}
        onClick={() => setEditing("new")}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        添加节点
      </Button>
      {editing !== null && (
        <FormNodeDialog
          node={editing === "new" ? undefined : nodes[editing]}
          takenNames={nodes.filter((_, index) => index !== editing).map((node) => node.name)}
          tailscaleStateDirs={[
            ...tailscaleStateDirs,
            ...nodes.filter((node, index) => index !== editing && node.type === "tailscale")
              .map((node) => node["state-dir"]),
          ]}
          onClose={() => setEditing(null)}
          onApply={(node) => {
            const next = [...nodes];
            next[editing === "new" ? next.length : editing] = node;
            onChange(writeFormNodes(next));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
