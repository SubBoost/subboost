import { describe, expect, it } from "vitest";
import { parseSubscription } from "../parser";
import { applyFormNodeValues, EMPTY_FORM_NODE_SOURCE, readFormNodeValues, readFormNodes, writeFormNodes } from "./form-node-source";

describe("form node source", () => {
  it("round-trips a name containing #, an escaped protocol and unlisted fields", () => {
    const [original] = readFormNodes(String.raw`proxies:
  - name: "Office #1"
    type: "tail\x73cale"
    routing-mark: 123
`);
    const result = applyFormNodeValues(original, { name: original.name, udp: "true" }, []);
    expect(result).toEqual({ node: { ...original, type: "tailscale", udp: true } });
    if (!("node" in result)) throw new Error("Expected a form node");
    const yaml = writeFormNodes([result.node]);
    expect(readFormNodes(yaml)).toEqual([result.node]);
    expect(parseSubscription(yaml).nodes[0]).toMatchObject({ name: "Office #1", type: "tailscale", udp: true });
  });

  it("reports required fields, port bounds and a duplicate name", () => {
    expect(applyFormNodeValues({ name: "", type: "ssh" }, { name: " Existing ", port: "65536" }, ["Existing"])).toEqual({
      errors: {
        name: "同一来源内的节点名称不能重复",
        server: "请填写此项",
        port: "请输入 1–65535 之间的端口",
        username: "请填写此项",
        password: "请填写此项",
      },
    });
  });

  it("writes only the selected SSH credentials and keeps unrelated node fields", () => {
    const base = { name: "SSH", type: "ssh" as const, server: "203.0.113.8", port: 22, username: "demo", udp: false };
    const node = { ...base, password: "old", "private-key": "key", "private-key-passphrase": "phrase" };
    const values = readFormNodeValues(node);
    expect(applyFormNodeValues(node, { ...values, name: "Renamed" }, [])).toEqual({
      errors: { auth: "请选择要保留的认证方式" },
    });
    expect(applyFormNodeValues(node, values, [], "password")).toEqual({ node: { ...base, password: "old" } });
    expect(applyFormNodeValues(node, values, [], "private-key")).toEqual({
      node: { ...base, "private-key": "key", "private-key-passphrase": "phrase" },
    });
    expect(applyFormNodeValues(node, { ...values, "private-key": " " }, [], "private-key")).toEqual({
      errors: { "private-key": "请填写此项" },
    });
    expect(applyFormNodeValues(node, { ...values, password: "" }, [], "password")).toEqual({
      errors: { password: "请填写此项" },
    });
  });

  it("leaves control-url validation to the existing subscription parser", () => {
    const result = applyFormNodeValues({ name: "", type: "tailscale" }, { name: "Tailnet", "control-url": "not-a-url" }, []);
    expect(result).toEqual({ node: { type: "tailscale", name: "Tailnet", "control-url": "not-a-url" } });
    if (!("node" in result)) throw new Error("Expected a form node");
    const parsed = parseSubscription(writeFormNodes([result.node]));
    expect(parsed.nodes).toHaveLength(0);
  });

  it("round-trips list, boolean and numeric form fields as YAML values", () => {
    const wg = applyFormNodeValues({ name: "", type: "wireguard" }, {
      name: "WG", server: "example.com", port: "51820", ip: "203.0.113.2",
      "private-key": "private", "public-key": "public",
      "allowed-ips": "0.0.0.0/0\n\n ::/0", udp: "false",
    }, []);
    const snell = applyFormNodeValues({ name: "", type: "snell" }, {
      name: "Snell", server: "local.subboost.test", port: "65535", version: "6", psk: "123456789012",
    }, []);
    if (!("node" in wg) || !("node" in snell)) throw new Error("Expected form nodes");
    const nodes = readFormNodes(writeFormNodes([wg.node, snell.node]));
    expect(nodes[0]).toMatchObject({ port: 51820, "allowed-ips": ["0.0.0.0/0", "::/0"], udp: false });
    expect(nodes[1]).toMatchObject({ port: 65535, version: 6, psk: "123456789012" });
    expect(readFormNodeValues(nodes[0])).toMatchObject({ "allowed-ips": "0.0.0.0/0\n::/0", udp: "false" });
  });

  it("writes and reads an empty proxy list", () => {
    expect(writeFormNodes([])).toBe(EMPTY_FORM_NODE_SOURCE);
    expect(readFormNodes(EMPTY_FORM_NODE_SOURCE)).toEqual([]);
  });
});
