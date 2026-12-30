import { normalizeMihomoStringScalar } from "./string-scalar";
import { normalizeXhttpWindows } from "./xhttp";
import { parseBoolish } from "./boolish";
import { normalizeTailscaleNodeFields } from "./tailscale";

export function normalizeWireGuardReserved(value: unknown): number[] | undefined {
  if (typeof value === "string" && /^[A-Za-z0-9+/]{4}$/.test(value.trim())) {
    return Array.from(atob(value.trim()), char => char.charCodeAt(0));
  }
  const parts = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  if (parts.length !== 3) return undefined;
  const numbers = parts.map(item => typeof item === "number" ? item :
    typeof item === "string" && /^\d+$/.test(item.trim()) ? Number(item.trim()) : NaN);
  return numbers.every(item => Number.isInteger(item) && item >= 0 && item <= 255) ? numbers : undefined;
}

export function isValidSnellV6Psk(value: string) {
  const length = new TextEncoder().encode(value).length;
  return length >= 12 && length <= 255;
}

export function isValidSnellUserKey(value: string) {
  return new TextEncoder().encode(value).length <= 255;
}

function validAdditionalAddress(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 64) return false;
  const match = /^(\[[0-9a-f:.]+\]|[\d.]+)(?::(\d{1,5}))?$/i.exec(value);
  if (match?.[1].startsWith("[") && !match[2]) return false;
  if (match?.[2] && (+match[2] < 1 || +match[2] > 65535)) return false;
  if (match && !match[1].startsWith("[")) {
    const parts = match[1].split(".");
    return parts.length === 4 && parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && +part < 256);
  }
  if (!match && !/^[0-9a-f:.]+$/i.test(value)) return false;
  try {
    return new URL("http://" + (match ? match[1] : "[" + value + "]")).hostname.startsWith("[");
  } catch {
    return false;
  }
}

function validFallbackServer(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const match = /^(?:\[[^\[\]\s]+\]|[^:\[\]\s/]+):(\d{1,5})$/.exec(value);
  return !!match && +match[1] > 0 && +match[1] <= 65535;
}

/** Normalize import aliases and saved nodes using the same target fields. */
export function normalizeProtocolFields(node: Record<string, unknown>): Record<string, unknown> {
  if (node.type === "tailscale") return normalizeTailscaleNodeFields(node);
  const out = { ...node };
  if (out.type === "wireguard") {
    const raw = out["persistent-keepalive"] ?? out.keepalive ?? out.persistent_keepalive ?? out.persistentKeepalive;
    if (raw !== undefined) {
      const number = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
      if (!Number.isInteger(number) || number < 0 || number > 65535) throw new Error("WireGuard persistent-keepalive 无效");
      out["persistent-keepalive"] = number;
    }
    for (const key of ["keepalive", "persistent_keepalive", "persistentKeepalive"]) delete out[key];
    if (out.reserved !== undefined) {
      const reserved = normalizeWireGuardReserved(out.reserved);
      if (reserved) out.reserved = reserved;
      else delete out.reserved;
    }
    if (Array.isArray(out.peers)) out.peers = out.peers.map(peer => {
      if (!peer || typeof peer !== "object" || Array.isArray(peer)) return peer;
      const copy = { ...peer } as Record<string, unknown>;
      if (copy.reserved !== undefined) {
        const reserved = normalizeWireGuardReserved(copy.reserved);
        if (reserved) copy.reserved = reserved;
        else delete copy.reserved;
      }
      return copy;
    });
  }
  if (out.type === "vless" && out.network === "xhttp" && out["xhttp-opts"] !== undefined) {
    out["xhttp-opts"] = normalizeXhttpWindows(out["xhttp-opts"]);
  }
  if (out.type === "tsubasa") {
    if (!normalizeMihomoStringScalar(out.password)?.trim()) throw new Error("Tsubasa 缺少密码");
    if (out.look && (out.look !== "quic" || parseBoolish(out.obfs))) throw new Error("Tsubasa look 仅支持 quic，不能同时启用 obfs");
    if (out.hello && (out.look !== "quic" || out.hello !== "browser")) throw new Error("Tsubasa hello 需要 browser 和 look: quic");
    if (out.servers !== undefined && (!Array.isArray(out.servers) || !out.servers.every(validFallbackServer))) {
      throw new Error("Tsubasa servers 需要主机:端口列表");
    }
    if (out.also !== undefined && (!Array.isArray(out.also) || !out.also.every(validAdditionalAddress))) {
      throw new Error("Tsubasa also 需要 IP 或 IP:端口 列表");
    }
  }
  if (out.type === "naive") {
    if (out.protocol !== undefined && (typeof out.protocol !== "string" ||
        !["", "http", "https", "quic"].includes(out.protocol))) throw new Error("Naive protocol 无效");
    for (const key of ["insecure-concurrency", "idle-timeout", "tunnel-timeout", "udp-over-tcp-version"]) {
      const raw = out[key];
      if (raw === undefined) continue;
      const value = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
      const max = key === "udp-over-tcp-version" ? 2 : 2147483647;
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
        throw new Error("Naive " + key + " 无效");
      }
      out[key] = value;
    }
  }
  if (out.type === "gost-relay" && out.ws !== undefined) {
    const ws = parseBoolish(out.ws);
    if (ws === undefined) throw new Error("GOST Relay ws 需要布尔值");
    out.ws = ws;
  }
  if (out.type === "sudoku") {
    const mode = out["udp-mode"];
    if (mode !== undefined && (typeof mode !== "string" || !["", "on", "off", "force"].includes(mode))) throw new Error("Sudoku udp-mode 无效");
    if (out.conns !== undefined) {
      const count = typeof out.conns === "string" && /^\d+$/.test(out.conns) ? Number(out.conns) : out.conns;
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new Error("Sudoku conns 无效");
      out.conns = count;
    }
    if ((mode || out.conns) && !out["server-key"]) throw new Error("Sudoku v2 需要 server-key");
    if (out["server-key"] && ![out.key, out["server-key"]].every(key =>
      typeof key === "string" && /^[A-Za-z0-9_-]{43}$/.test(key))) {
      throw new Error("Sudoku v2 的 key 和 server-key 应为 32 字节的无填充 Base64URL");
    }
  }
  if (out.type === "snell") {
    if (out.version !== undefined && typeof out.version !== "number" && typeof out.version !== "string") {
      throw new Error("Snell 版本应为数字");
    }
    if (out.version !== undefined && !/^[0-6]$/.test(String(out.version))) throw new Error("Snell 版本无效");
    if (out.userkey !== undefined && out.userkey !== "" && (String(out.version) !== "6" ||
        !isValidSnellUserKey(String(out.userkey)))) throw new Error("Snell userkey 仅限版本 6，最多 255 字节");
    if (String(out.version) === "6") {
      if (!isValidSnellV6Psk(String(out.psk ?? ""))) throw new Error("Snell 6 预共享密钥需要 12–255 字节");
      const obfs = (out["obfs-opts"] as { mode?: string } | undefined)?.mode;
      if (obfs === "tls" || obfs === "http") throw new Error("Snell 6 不支持简单混淆");
    }
    if (out.mode && (String(out.version) !== "6" || typeof out.mode !== "string" || !["default", "unshaped", "unsafe-raw"].includes(out.mode))) {
      throw new Error("Snell 6 mode 无效");
    }
    const fields = { "shadow-tls-version": "version", "shadow-tls-sni": "host", "shadow-tls-password": "password" };
    const existing = out["obfs-opts"];
    if (Object.keys(fields).some(key => out[key] !== undefined) &&
      (existing === undefined || (existing && typeof existing === "object" && !Array.isArray(existing) &&
        (existing as Record<string, unknown>).mode === "shadow-tls"))) {
      const aliases = Object.fromEntries(Object.entries(fields).filter(([key]) => out[key] !== undefined).map(([key, target]) => [target, out[key]]));
      out["obfs-opts"] = { mode: "shadow-tls", ...aliases, ...(existing as Record<string, unknown> | undefined) };
    }
    for (const key of Object.keys(fields)) delete out[key];
  }
  return out;
}
