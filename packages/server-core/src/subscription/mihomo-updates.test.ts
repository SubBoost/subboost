import { describe, expect, it } from "vitest";
import { load, dump } from "js-yaml";
import { parseSubscription, parseNodeLink } from "@subboost/core/parser";
import { generateClashYaml } from "@subboost/core/generator";
import { applyFormNodeValues, readFormNodeValues, readFormNodes, writeFormNodes } from "@subboost/core/subscription/form-node-source";
import { compareSubscriptionSnapshots } from "./snapshot-comparison";
import { buildNodeEndpointKey } from "@subboost/core/node-endpoint";
import { sanitizePublicErrorText } from "@subboost/core/subscription/import-error";
import { validateSubscriptionNodeList } from "./crud";

const addr = "203.0.113.7:443";
const endpoint = { server: "203.0.113.7", port: 443 };
const xhttp = "vless://11111111-1111-1111-1111-111111111111@" + addr + "?type=xhttp&";
const windowKey = "max-receive-buffer-per-stream";

function roundTrip(text: string) {
  const result = parseSubscription(text);
  expect(result.errors).toEqual([]);
  const nodes = validateSubscriptionNodeList(JSON.parse(JSON.stringify(result.nodes)));
  const config = generateClashYaml({ nodes, userConfig: {
    dnsYaml: "dns:\n  fake-ip-disable-mapping: true\ntun:\n  dns-mode: hijack",
  } });
  const parsed = load(config) as { proxies: Record<string, unknown>[] };
  expect(parsed).toMatchObject({ dns: { "fake-ip-disable-mapping": true }, tun: { "dns-mode": "hijack" } });
  expect(parsed.proxies).toHaveLength(nodes.length);
  return parsed.proxies;
}

describe("Mihomo import, persistence and YAML", () => {
  it("preserves protocol options through raw and wrapped subscriptions", () => {
    const links = [
      "naive+quic://alice:p%40ss@" + addr + "?sni=local.subboost.test&udp=true&udp-over-tcp=1&idle-timeout=5#A",
      "naive+https://local.subboost.test#B", "naive://local.subboost.test?protocol=http#C",
      "snell://example-123456@" + addr + "?version=6&userkey=00123#D",
      "socks5h://demo:demo@" + addr + "#E",
      "hy2://example@" + addr + "?obfs=webrtc&obfs-password=demo#F",
      "tsubasa://p%40ss:q@" + addr + "?look=quic&sni=local.subboost.test&hello=browser&also=203.0.113.2,203.0.113.3:443#G",
      "tsubasa://demo@" + addr + "?obfs=tls#H",
      "tsubasa://demo@" + addr + "?transport=tcp&look=tls#I",
    ].join("\n");
    const nodes = roundTrip(links);
    expect(nodes).toMatchObject([
      { type: "naive", protocol: "quic", username: "alice", password: "p@ss", udp: true, "udp-over-tcp": true, "idle-timeout": 5 },
      { type: "naive", protocol: "https", port: 443 }, { protocol: "http" },
      { type: "snell", userkey: "00123", version: 6 }, { type: "socks5" },
      { type: "hysteria2", obfs: "webrtc", "obfs-password": "demo" },
      { type: "tsubasa", password: "p@ss:q", look: "quic", "look-name": "local.subboost.test", hello: "browser", also: ["203.0.113.2", "203.0.113.3:443"] },
      { type: "tsubasa", obfs: true }, { type: "tsubasa", look: "quic" },
    ]);
    expect(roundTrip(btoa(links))).toEqual(nodes);
  });

  it("expands paired Mieru endpoints and separates Realm secrets", () => {
    const link = "mierus://u:p@local.subboost.test?port=443&protocol=tcp&port=1000-1010&protocol=UDP&multiplexing=MULTIPLEXING_LOW#M";
    expect(roundTrip(link)).toMatchObject([
      { name: "M:443/TCP", transport: "TCP", port: 443 },
      { name: "M:1000-1010/UDP", "port-range": "1000-1010", transport: "UDP", multiplexing: "MULTIPLEXING_LOW" },
    ]);
    expect(() => parseNodeLink(link)).toThrow("多端口");
    expect(parseNodeLink("mierus://a:b@local.subboost.test?port=443&protocol=TCP")).toMatchObject({ port: 443 });
    expect(roundTrip("hy2+realm://t%40k@local.subboost.test:7443/my%20id?auth=demo&stun=a&stun=b#realm")[0])
      .toMatchObject({ password: "demo", port: 7443, "realm-opts": { enable: true, token: "t@k", "server-url": "https://local.subboost.test:7443",
        "realm-id": "my id", "stun-servers": ["a", "b"] } });
    expect(roundTrip("hysteria2+realm://local.subboost.test/test")[0]).toMatchObject({ port: 443, "realm-opts": { enable: true } });
  });

  it("keeps native fields, optional endpoints and numeric-looking identifiers", () => {
    const proxies = [
      { ...endpoint, name: "v2", type: "sudoku", key: "A".repeat(42) + "E", "server-key": "B".repeat(42) + "Q", conns: 2, "udp-mode": "force" },
      { ...endpoint, name: "Fallback", type: "tsubasa", password: "demo", servers: ["local.subboost.test:443"] },
      { ...endpoint, name: "Relay", type: "gost-relay", ws: true, "ws-opts": { path: "/chat", headers: { Host: "local.subboost.test" } } },
      { name: "Tail", type: "tailscale", "advertise-tags": ["tag:demo", "tag:office"] },
      { name: "Route", type: "rematch", "target-sub-rule": "test" },
      { name: "Mesh", type: "easytier", "network-name": "demo", listeners: ["tcp://127.0.0.1:443"] },
      { name: "Zero", type: "zerotier", network: "0012345678901234" },
      { ...endpoint, name: "Snell", type: "snell", psk: "demo-123456789", version: 6, userkey: "00123" },
    ];
    expect(roundTrip(dump({ proxies }).replaceAll("'00123", "00123").replace("1234'", "1234").replace("00123'", "00123")))
      .toMatchObject(proxies);
  });

  it("maps XHTTP aliases and retains an independent zero download window", () => {
    const extra = { maxReceiveBufferPerStream: 777, downloadSettings: {
      address: "local.subboost.test", port: 443, xhttpSettings: { maxReceiveBufferPerStream: 0 },
    } };
    const query = "extra=" + encodeURIComponent(JSON.stringify(extra)) + "&max-receive-buffer-per-stream=65536";
    expect(roundTrip(xhttp + query)[0]["xhttp-opts"]).toMatchObject({
      [windowKey]: 65536, "download-settings": { [windowKey]: 0 },
    });
    expect(roundTrip(xhttp + "max_receive_buffer_per_stream=0")[0]["xhttp-opts"]).toMatchObject({ [windowKey]: 0 });
  });

  it.each([
    "tsubasa://bad", "tsubasa://demo@" + addr + "?via=test", "tsubasa://demo@" + addr + "?look=tls",
    "tsubasa://demo@" + addr + "?also=invalid", "naive://local.subboost.test?protocol=h2",
    "naive://local.subboost.test?idle-timeout=-1", "naive://local.subboost.test?udp=maybe",
    "snell://demo@" + addr + "?version=4&userkey=privateValue", "hy2://demo@" + addr + "?obfs=webrtc",
    "mierus://u:p@local.subboost.test?port=123", "mierus://u:p@local.subboost.test?port=0&protocol=tcp",
    xhttp + "maxReceiveBufferPerStream=2147483648", "naive://" + "a".repeat(50000) + "@local.subboost.test:99999",
  ])("rejects malformed link %#", link => {
    const result = parseSubscription(link);
    expect(result.nodes).toHaveLength(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.join("")).not.toContain("privateValue");
  });

  it("preserves URI options across other clients and local configuration formats", () => {
    const nodes = roundTrip([
      "tuic://demo@" + addr + "?ech=local.subboost.test&udp-over-stream=true&udp_over_stream_version=2&cwnd=32&disable_mtu_discovery=0",
      "anytls://demo@" + addr + "?hpkp=" + "12".repeat(32),
      "ss://aes-128-gcm:demo@" + addr + "?udp-over-tcp=true",
      "naive+http://demo:pass@" + addr + "?extra-headers=X-Test%3A%20demo&udp-over-tcp-version=2",
      "tsubasa://demo@" + addr + "?transport=faketcp-auto&look=quic&also=%5B%3A%3A1%5D%3A443,%3A%3A1",
      "hy2+realm://user:token@[::1]:443?auth=demo",
    ].join("\n"));
    expect(nodes).toMatchObject([
      { "ech-opts": { enable: true, "query-server-name": "local.subboost.test" }, "udp-over-stream": true,
        "udp-over-stream-version": 2, cwnd: 32, "disable-mtu-discovery": false },
      { fingerprint: "12".repeat(32) }, { "udp-over-tcp": true },
      { protocol: "http", "extra-headers": "X-Test: demo", "udp-over-tcp-version": 2 },
      { also: ["[::1]:443", "::1"] }, { "realm-opts": { "server-url": "https://[::1]:443", token: "user:token" } },
    ]);
    const snell = "Demo = snell, 203.0.113.7, 443, psk=example-123456, version=6, mode=unshaped, userkey=0x1234";
    for (const prefix of ["", "[Proxy]\n"]) {
      expect(roundTrip(prefix + snell)[0]).toMatchObject({ userkey: "0x1234", mode: "unshaped" });
      const invalid = parseSubscription(prefix + snell.replace("example-123456", "PRIVATE"));
      expect(invalid.errors.length).toBeGreaterThan(0);
      expect(invalid.errors.join("")).not.toMatch(/PRIVATE|0x1234/);
    }
    expect(sanitizePublicErrorText("psk=PRIVATE, userkey=HIDDEN")).not.toMatch(/PRIVATE|HIDDEN/);
    expect(sanitizePublicErrorText("userkey: 'my value'\nnetwork-secret: sample")).not.toMatch(/my value|sample/);
  });

  it("keeps numeric identities, whitespace and endpointless snapshot metadata", () => {
    const nodes = roundTrip([
      "proxies:",
      "  - {name: mesh, type: easytier, network-name: 00001, network-secret: 00123, peers: ['tcp://203.0.113.2:443']}",
      "  - {name: z, type: ZeroTier, network: 0012345678901234}",
      "  - {name: r, type: hysteria2, server: local.subboost.test, port: 443, password: demo, realm-opts: {enable: true, realm-id: 00123}}",
      "  - {name: s, type: sudoku, server: local.subboost.test, port: 443, key: " + "1".repeat(43) + ", server-key: " + "2".repeat(43) + ", conns: '2'}",
    ].join("\n"));
    expect(nodes).toMatchObject([
      { "network-name": "00001", "network-secret": "00123" }, { network: "0012345678901234" },
      { "realm-opts": { "realm-id": "00123" } }, { key: "1".repeat(43), "server-key": "2".repeat(43), conns: 2 },
    ]);
    const saved = { nodes: validateSubscriptionNodeList(nodes), errors: [] };
    expect(compareSubscriptionSnapshots(saved, saved).relation).toBe("equivalent");
    for (const node of saved.nodes) expect(buildNodeEndpointKey(node)).toBeTruthy();
    const naive = { ...endpoint, name: "a", type: "naive", password: " spaced " } as const;
    expect(applyFormNodeValues(naive, readFormNodeValues(naive), [])).toEqual({ node: naive });
    const short = applyFormNodeValues({ name: "", type: "snell" },
      { name: "S", server: endpoint.server, port: "443", psk: "short", version: "6" }, []);
    expect(short).toHaveProperty("errors.psk");
  });

  it("limits total Mieru expansion across a subscription", () => {
    const one = "mierus://u:p@local.subboost.test?profile=" + "a".repeat(10000) + "&port=443&protocol=TCP".repeat(850);
    const parsed = parseSubscription(one + "\n" + one);
    expect(parsed.nodes).toEqual([]);
    expect(parsed.errors.join("")).toContain("订阅解析受限");
  });

  it.each([
    "naive://demo:passwd@local.subboost.test?udp-over-tcp-version=7",
    "hy2+realm://local.subboost.test:broken/room", "tuic://demo@" + addr + "?cwnd=-1",
    "anytls://demo@" + addr + "?hpkp=invalid",
    "snell://example-123456@" + addr + "?version=6&mode=bad",
    "snell://example-123456@" + addr + "?version=6bad",
    "snell://example-123456@" + addr + "?version=6&obfs=tls",
    "tsubasa://p@" + addr + "?also=203.0.113.7:0", "tsubasa://p@" + addr + "?also=:::",
    "tsubasa://p@" + addr + "?also=203.0.113.7:65536", "tsubasa://p@" + addr + "?also=999.1.1.1",
    "tsubasa://p@" + addr + "?also=" + "0".repeat(65),
    "tsubasa://p@" + addr + "?hello=browser", "tsubasa://p@" + addr + "?look=quic&hello=invalid",
    "tsubasa://p@" + addr + "?also=%5B%3A%3A1%5D",
  ])("rejects unsupported protocol values %#", link => {
    expect(() => parseNodeLink(link)).toThrow();
  });

  it("rejects invalid XHTTP windows on import and indexed batch save", () => {
    const bad = { [windowKey]: -1 };
    for (const opts of [bad, { "download-settings": bad }]) {
      const node = { ...endpoint, type: "vless", name: "invalid", network: "xhttp", "xhttp-opts": opts };
      expect(parseSubscription(dump({ proxies: [node] })).errors.join("")).toContain(windowKey);
      expect(() => validateSubscriptionNodeList([{ name: "D", type: "direct" }, node])).toThrow("#2");
    }
  });

  it("validates typed fields at save time", () => {
    for (const invalid of [
      { type: "snell", version: [6] }, { type: "snell", version: "bad" },
      ...[{ look: "tls" }, { look: "quic", obfs: true }, { hello: "browser" }, { look: "quic", hello: "bad" },
        { servers: [null] }, { servers: ["local.subboost.test"] }, { servers: ["local.subboost.test:0"] },
        { servers: ["local.subboost.test:65536"] }].map(fields => ({ type: "tsubasa", password: "demo", ...fields })),
      { type: "tsubasa" }, { type: "naive", protocol: ["https"] }, { type: "naive", "udp-over-tcp-version": true },
      { type: "easytier", "network-name": "test", peers: [null] },
      { type: "easytier", "network-name": "test", listeners: [null] },
      { type: "easytier", "network-name": "test", listeners: ["tcp://127.0.0.1:443"], "no-listener": true },
      { type: "easytier", "network-name": "test" }, { type: "zerotier", network: "0000000000000000" },
      { type: "easytier" }, { type: "tsubasa", password: "x", also: [null] },
      { type: "rematch" }, { type: "zerotier" }, { type: "tailscale", "advertise-tags": ["invalid"] },
      { type: "gost-relay", ws: "invalid" }, { type: "sudoku", conns: -1 }, { type: "sudoku", conns: 3 },
      { type: "sudoku", "udp-mode": "bad" }, { type: "sudoku", "server-key": "key" },
      { type: "naive", "udp-over-tcp-version": 7 }, { type: "naive", protocol: "h2" },
    ]) expect(() => validateSubscriptionNodeList([{ ...endpoint, name: "test", ...invalid }])).toThrow("#1");
  });

  it("edits form nodes without losing credentials and unknown fields", () => {
    const source = readFormNodes("proxies: [{name: a, type: snell, version: 6, psk: 007123456789, userkey: 00123, reuse: true}]")[0];
    expect(readFormNodeValues(source).userkey).toBe("00123");
    const values = { ...readFormNodeValues(source), server: endpoint.server, port: "443" };
    const result = applyFormNodeValues(source, values, []);
    if ("errors" in result) throw new Error("Invalid form");
    expect(roundTrip(writeFormNodes([result.node]))[0]).toMatchObject({ userkey: "00123", psk: "007123456789", reuse: true });
    expect(applyFormNodeValues(source, { ...values, version: "4" }, [])).toHaveProperty("errors.userkey");
    expect(applyFormNodeValues(source, { ...values, userkey: "界".repeat(86) }, [])).toHaveProperty("errors.userkey");
    const tail = { type: "tailscale", name: "T" } as const;
    expect(applyFormNodeValues(tail, { name: "T", "advertise-tags": "tag:a,tag:b" }, []))
      .toMatchObject({ node: { "advertise-tags": ["tag:a", "tag:b"] } });
    expect(applyFormNodeValues(tail, { name: "T", "advertise-tags": "bad" }, [])).toHaveProperty("errors.advertise-tags");
  });
});
