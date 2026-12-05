import { FileCode, Link2, ListPlus } from "lucide-react";
import type { SourceType, SubscriptionSource } from "@subboost/ui/store/config-store";

export type SourceTypeInfo = {
  label: string;
  icon: typeof Link2;
  placeholder: string;
  description: string;
};

const pasteNodeInfo: SourceTypeInfo = {
  label: "粘贴节点",
  icon: FileCode,
  placeholder: "粘贴 Clash YAML 或节点分享链接，例如：\nss://...\nvless://...",
  description: "粘贴 Clash YAML 或节点分享链接",
};

export const sourceTypeInfo: Record<SourceType, SourceTypeInfo> = {
  url: {
    label: "订阅链接",
    icon: Link2,
    placeholder: "https://example.com/sub?token=xxx",
    description: "输入订阅链接，系统将自动获取节点",
  },
  yaml: pasteNodeInfo,
  nodes: pasteNodeInfo,
};

export const formNodeSourceInfo = {
  label: "表单节点",
  icon: ListPlus,
  description: "用表单添加 Tailscale、WireGuard、SSH 等节点",
};

export function getSourceTypeLabel(source: Pick<SubscriptionSource, "type" | "formNodeSource">): string {
  return source.formNodeSource ? formNodeSourceInfo.label : sourceTypeInfo[source.type].label;
}
