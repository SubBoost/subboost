import type { MieruNode, NaiveNode, TsubasaNode } from "../../types/node";
import { isValidMieruPortRange } from "../../node-endpoint";
import { checkSubscriptionItems, MAX_SUBSCRIPTION_OUTPUT_LENGTH, SubscriptionParseLimitError } from "../limits";
import { parseUrlWithNeutralScheme, safeDecodeFormUrlEncoded, safeDecodeURIComponent } from "./url-decode";

function endpoint(link: string, defaultPort?: number) {
  const url = parseUrlWithNeutralScheme(link);
  const server = url.hostname;
  const port = url.port ? Number(url.port) : defaultPort;
  if (!server || /\s/.test(server) || !port || port > 65535 || (url.port && !/^\d+$/.test(url.port))) {
    throw new Error("节点地址或端口无效");
  }
  const name = safeDecodeFormUrlEncoded(url.hash.slice(1)) || server + ":" + port;
  return { url, node: { name, server, port } };
}

export function parseNaive(link: string): NaiveNode {
  const { url, node } = endpoint(link, 443);
  const params = url.searchParams;
  const protocol = url.protocol === "naive:" ? params.get("protocol") || "https" : url.protocol.slice(6, -1);
  if (protocol !== "https" && protocol !== "quic" && protocol !== "http") throw new Error("Naive 仅支持 HTTP、HTTPS 或 QUIC");
  const result: NaiveNode = { ...node, type: "naive", protocol };
  if (url.username) result.username = safeDecodeURIComponent(url.username);
  if (url.password) result.password = safeDecodeURIComponent(url.password);
  for (const key of ["sni", "extra-headers"] as const) {
    const value = params.get(key);
    if (value) result[key] = value;
  }
  for (const key of ["insecure-concurrency", "idle-timeout", "tunnel-timeout", "udp-over-tcp-version"]) {
    const value = params.get(key);
    if (value === null) continue;
    if (!/^\d+$/.test(value) || Number(value) > 2147483647) throw new Error("Naive 数值参数无效");
    result[key] = Number(value);
  }
  for (const key of ["udp", "udp-over-tcp"]) {
    const value = params.get(key);
    if (value === null) continue;
    if (!/^(1|0|true|false)$/i.test(value)) throw new Error("Naive UDP 参数无效");
    result[key] = /^(1|true)$/i.test(value);
  }
  return result;
}

export function parseTsubasa(link: string): TsubasaNode {
  const { url, node } = endpoint(link);
  const params = url.searchParams;
  const password = safeDecodeURIComponent(url.username + (url.password ? ":" + url.password : ""));
  const transport = params.get("transport")?.toLowerCase();
  const obfs = params.get("obfs")?.toLowerCase();
  let look = params.get("look")?.toLowerCase();
  if (!password || params.get("via") || (transport && !["udp", "faketcp-auto", "tcp"].includes(transport))) {
    throw new Error("Tsubasa 缺少密码或传输方式不受支持");
  }
  if (transport === "tcp" && look === "tls") look = "quic";
  if ((obfs && obfs !== "none" && obfs !== "tls") || (look && (look !== "quic" || obfs === "tls"))) {
    throw new Error("Tsubasa 混淆配置无效");
  }
  const hello = params.get("hello")?.toLowerCase();
  if (hello && (hello !== "browser" || !look)) throw new Error("Tsubasa hello 需要 browser 和 look: quic");
  const result: TsubasaNode = { ...node, type: "tsubasa", password, udp: true };
  if (obfs === "tls") result.obfs = true;
  if (look) {
    result.look = look;
    const sni = params.get("sni");
    if (sni) result["look-name"] = sni;
    if (hello) result.hello = "browser";
  }
  if (params.has("also")) result.also = params.getAll("also").flatMap(value => value.split(","));
  return result;
}

// A Mieru profile can describe several independent port/transport pairs.
export function parseMieruProfile(link: string, budget = { expanded: 0 }): MieruNode[] {
  const url = parseUrlWithNeutralScheme(link);
  const params = url.searchParams;
  const ports = params.getAll("port");
  const transports = params.getAll("protocol");
  checkSubscriptionItems(ports.length);
  if (!url.hostname || !url.username || !url.password || !ports.length || ports.length !== transports.length) {
    throw new Error("Mieru 需要账号、密码和成对的端口与协议");
  }
  const profile = safeDecodeFormUrlEncoded(url.hash.slice(1)) || params.get("profile") || url.hostname;
  const username = safeDecodeURIComponent(url.username);
  const password = safeDecodeURIComponent(url.password);
  const extras = Object.fromEntries(["multiplexing", "handshake-mode", "traffic-pattern"]
    .filter(key => params.has(key)).map(key => [key, params.get(key)]));
  budget.expanded += (profile.length + username.length + password.length + url.hostname.length + JSON.stringify(extras).length) * ports.length;
  if (budget.expanded > MAX_SUBSCRIPTION_OUTPUT_LENGTH) throw new SubscriptionParseLimitError("Mieru 展开内容过长");
  return ports.map((raw, index) => {
    const transport = transports[index].toUpperCase();
    const range = isValidMieruPortRange(raw);
    if (!["TCP", "UDP"].includes(transport) || (!range && (!/^\d{1,5}$/.test(raw) || +raw < 1 || +raw > 65535))) {
      throw new Error("Mieru 端口或协议无效");
    }
    const node: MieruNode = {
      name: profile + ":" + raw + "/" + transport, type: "mieru", server: url.hostname, username, password,
      udp: true, transport, ...(range ? { "port-range": raw } : { port: Number(raw) }),
    };
    return { ...node, ...extras };
  });
}
