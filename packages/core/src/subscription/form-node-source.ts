import { dump } from "js-yaml";
import { loadMihomoYaml, MIHOMO_YAML_SCHEMA } from "../config/yaml-schema";
import { tailscaleStateDirComparisonKey } from "../mihomo/tailscale";

type Field = {
  key: string;
  label: string;
  required?: boolean;
  requiredUnless?: { key: string; message: string };
  kind?: "port" | "secret" | "multiline" | "boolean" | "list" | "version";
};

const endpoint: Field[] = [
  { key: "server", label: "服务器", required: true },
  { key: "port", label: "端口", kind: "port", required: true },
];
const username: Field = { key: "username", label: "用户名" };
const password: Field = { key: "password", label: "密码", kind: "secret" };
const tls: Field = { key: "tls", label: "TLS", kind: "boolean" };
const udp: Field = { key: "udp", label: "UDP", kind: "boolean" };
const privateKey: Field = { key: "private-key", label: "私钥", kind: "secret", required: true };

export const formNodeProtocols = {
  tailscale: {
    label: "Tailscale",
    fields: [
      { key: "auth-key", label: "认证密钥", kind: "secret" },
      { key: "hostname", label: "设备名" },
      { key: "control-url", label: "控制服务器" },
      { key: "state-dir", label: "状态目录" },
      { key: "exit-node", label: "出口节点" },
      { key: "accept-routes", label: "接受子网路由", kind: "boolean" },
      { key: "exit-node-allow-lan-access", label: "出口节点允许访问局域网", kind: "boolean" },
      { key: "ephemeral", label: "临时设备", kind: "boolean" },
      udp,
    ],
  },
  wireguard: {
    label: "WireGuard",
    fields: [
      ...endpoint,
      { key: "ip", label: "本机 IPv4", required: true },
      { key: "ipv6", label: "本机 IPv6" },
      privateKey,
      { key: "public-key", label: "服务端公钥", required: true },
      { key: "pre-shared-key", label: "预共享密钥", kind: "secret" },
      { key: "allowed-ips", label: "转发网段（每行一项）", kind: "list" },
      udp,
    ],
  },
  ssh: {
    label: "SSH",
    fields: [
      ...endpoint,
      { ...username, required: true },
      { ...password, requiredUnless: { key: "private-key", message: "请填写密码或私钥" } },
      { key: "private-key", label: "私钥内容", kind: "multiline" },
      { key: "private-key-passphrase", label: "私钥密码", kind: "secret" },
    ],
  },
  socks5: { label: "SOCKS5", fields: [...endpoint, username, password, tls, udp] },
  http: {
    label: "HTTP(S)",
    fields: [...endpoint, username, password, tls, { key: "sni", label: "服务器名称" }],
  },
  snell: {
    label: "Snell",
    fields: [
      ...endpoint,
      { key: "psk", label: "预共享密钥", kind: "secret", required: true },
      { key: "version", label: "版本", kind: "version" },
      udp,
    ],
  },
} satisfies Record<string, { label: string; fields: Field[] }>;

export type FormNodeProtocol = keyof typeof formNodeProtocols;
export type FormNode = Record<string, unknown> & { name: string; type: FormNodeProtocol };
export type FormNodeValues = Record<string, string>;

const nameField: Field = { key: "name", label: "节点名称", required: true };

export function formNodeFields(protocol: FormNodeProtocol): Field[] {
  return [nameField, ...formNodeProtocols[protocol].fields];
}

export const EMPTY_FORM_NODE_SOURCE = "proxies: []\n";

export function readFormNodes(content: string): FormNode[] {
  return (loadMihomoYaml(content) as { proxies: FormNode[] }).proxies;
}

export function writeFormNodes(nodes: FormNode[]): string {
  return dump({ proxies: nodes }, { schema: MIHOMO_YAML_SCHEMA, lineWidth: -1 });
}

export function readFormNodeValues(node: FormNode): FormNodeValues {
  return Object.fromEntries(formNodeFields(node.type).map(({ key, kind }) => {
    const value = node[key];
    return [key, kind === "list" && Array.isArray(value) ? value.join("\n") : String(value ?? "")];
  }));
}

export function applyFormNodeValues(
  node: FormNode,
  values: FormNodeValues,
  takenNames: readonly string[],
): { node: FormNode } | { errors: FormNodeValues } {
  const next = { ...node };
  const errors: FormNodeValues = {};
  for (const { key, required, requiredUnless, kind } of formNodeFields(node.type)) {
    const value = (values[key] ?? "").trim();
    if (required && !value) errors[key] = "请填写此项";
    if (requiredUnless && !value && !values[requiredUnless.key]?.trim()) errors[key] = requiredUnless.message;
    if (kind === "port" && value && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)) {
      errors[key] = "请输入 1–65535 之间的端口";
    }
    if (key === "name" && value && takenNames.includes(value)) errors[key] = "同一来源内的节点名称不能重复";
    if (!value) delete next[key];
    else if (kind === "port" || kind === "version") next[key] = Number(value);
    else if (kind === "boolean") next[key] = value === "true";
    else if (kind === "list") next[key] = value.split("\n").map((line) => line.trim()).filter(Boolean);
    else next[key] = value;
  }
  return Object.keys(errors).length ? { errors } : { node: next };
}

function randomUuid(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createTailscaleStateDir(): string {
  return `tailscale/subboost-${randomUuid()}`;
}

export function hasDuplicateTailscaleStateDir(stateDir: string, otherStateDirs: readonly unknown[]): boolean {
  const key = tailscaleStateDirComparisonKey(stateDir);
  return otherStateDirs.some((other) => tailscaleStateDirComparisonKey(other) === key);
}
