import { describe, expect, it } from "vitest";
import { parseSubscription } from "../parser";
import { applyFormNodeValues, EMPTY_FORM_NODE_SOURCE, readFormNodes, writeFormNodes } from "./form-node-source";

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
        password: "请填写密码或私钥",
      },
    });
  });

  it("leaves control-url validation to the existing subscription parser", () => {
    const result = applyFormNodeValues({ name: "", type: "tailscale" }, { name: "Tailnet", "control-url": "not-a-url" }, []);
    expect(result).toEqual({ node: { type: "tailscale", name: "Tailnet", "control-url": "not-a-url" } });
    if (!("node" in result)) throw new Error("Expected a form node");
    const parsed = parseSubscription(writeFormNodes([result.node]));
    expect(parsed.nodes).toHaveLength(0);
  });

  it("writes and reads an empty proxy list", () => {
    expect(writeFormNodes([])).toBe(EMPTY_FORM_NODE_SOURCE);
    expect(readFormNodes(EMPTY_FORM_NODE_SOURCE)).toEqual([]);
  });
});
