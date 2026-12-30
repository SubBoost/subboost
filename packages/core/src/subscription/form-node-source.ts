import { dump } from "js-yaml";
import { loadSubscriptionYaml } from "../parser/yaml-scalars";
import { isValidSnellUserKey, isValidSnellV6Psk } from "../mihomo/protocol-fields";
import { isValidTailscaleTag, tailscaleStateDirComparisonKey } from "../mihomo/tailscale";
import { MIHOMO_YAML_SCHEMA } from "../config/yaml-schema";

type Field = {
  key: string;
  label: string;
  required?: boolean;
  kind?: "port" | "secret" | "multiline" | "boolean" | "list" | "version" | "protocol";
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
      { key: "hostname", label: "设备名" },
      { key: "auth-key", label: "认证密钥", kind: "secret" },
      { key: "control-url", label: "控制服务器" },
      { key: "state-dir", label: "状态目录" },
      { key: "exit-node", label: "出口节点" },
      { key: "advertise-tags", label: "设备标签", kind: "list" },
      { key: "accept-routes", label: "接受子网路由", kind: "boolean" },
      { key: "exit-node-allow-lan-access", label: "允许访问局域网", kind: "boolean" },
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
      { key: "public-key", label: "公钥", required: true },
      { key: "pre-shared-key", label: "预共享密钥", kind: "secret" },
      { key: "allowed-ips", label: "转发网段", kind: "list" },
      udp,
    ],
  },
  ssh: {
    label: "SSH",
    fields: [
      ...endpoint,
      { ...username, required: true },
      password,
      { key: "private-key-passphrase", label: "私钥口令", kind: "secret" },
      { key: "private-key", label: "私钥", kind: "multiline" },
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
      { key: "userkey", label: "用户密钥", kind: "secret" },
      { key: "version", label: "版本", kind: "version" },
      udp,
    ],
  },
  naive: {
    label: "Naive",
    fields: [
      ...endpoint, username, password,
      { key: "protocol", label: "传输协议", kind: "protocol" },
      { key: "sni", label: "服务器名称" },
      udp, { key: "udp-over-tcp", label: "UDP over TCP", kind: "boolean" },
    ],
  },
} satisfies Record<string, { label: string; fields: Field[] }>;

export type FormNodeProtocol = keyof typeof formNodeProtocols;
export type FormNode = Record<string, unknown> & { name: string; type: FormNodeProtocol };
export type FormNodeValues = Record<string, string>;
export type SshAuth = "password" | "private-key";

export function sshAuthFor(values: FormNodeValues): SshAuth | null {
  if (!values["private-key"]?.trim()) return "password";
  // Older nodes could store both credentials. Let the user choose which to keep.
  return values.password?.trim() ? null : "private-key";
}

const nameField: Field = { key: "name", label: "节点名称", required: true };

export function formNodeFields(protocol: FormNodeProtocol, auth?: SshAuth | null): Field[] {
  const fields = [nameField, ...formNodeProtocols[protocol].fields];
  if (protocol !== "ssh" || auth === undefined) return fields;
  return fields
    .filter(({ key }) => {
      if (key === "password") return auth === "password";
      if (key === "private-key" || key === "private-key-passphrase") return auth === "private-key";
      return true;
    })
    .map((field) => field.key === auth ? { ...field, required: true } : field);
}

export const EMPTY_FORM_NODE_SOURCE = "proxies: []\n";

export function readFormNodes(content: string): FormNode[] {
  return (loadSubscriptionYaml(content) as { proxies: FormNode[] }).proxies;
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
  sshAuth: SshAuth | null = sshAuthFor(values),
): { node: FormNode } | { errors: FormNodeValues } {
  const next = { ...node };
  const errors: FormNodeValues = {};
  if (node.type === "ssh") {
    if (!sshAuth) errors.auth = "请选择要保留的认证方式";
    delete next.password;
    delete next["private-key"];
    delete next["private-key-passphrase"];
  }
  for (const { key, required, kind } of formNodeFields(node.type, sshAuth)) {
    const raw = values[key] ?? "";
    const value = kind === "secret" && raw.trim() ? raw : raw.trim();
    if (required && !value) errors[key] = "请填写此项";
    if (kind === "port" && value && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)) {
      errors[key] = "请输入 1–65535 之间的端口";
    }
    if (key === "name" && value && takenNames.includes(value)) errors[key] = "同一来源内的节点名称不能重复";
    if (!value) delete next[key];
    else if (kind === "port" || kind === "version") next[key] = Number(value);
    else if (kind === "boolean") next[key] = value === "true";
    else if (kind === "list") {
      const list = value.split(key === "advertise-tags" ? /[,，\n]/ : "\n").map(line => line.trim()).filter(Boolean);
      if (key === "advertise-tags" && (!list.length || !list.every(isValidTailscaleTag))) errors[key] = "请用 tag:名称，多个标签用逗号分隔";
      next[key] = list;
    }
    else next[key] = value;
  }
  if (node.type === "snell" && next.version === 6 && next.psk && !isValidSnellV6Psk(String(next.psk))) {
    errors.psk = "Snell 6 预共享密钥需要 12–255 字节";
  }
  if (node.type === "snell" && next.userkey) {
    if (next.version !== 6) errors.userkey = "用户密钥仅适用于 Snell 6";
    else if (!isValidSnellUserKey(String(next.userkey))) errors.userkey = "用户密钥不能超过 255 字节";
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
