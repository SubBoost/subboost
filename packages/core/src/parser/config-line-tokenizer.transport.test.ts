import { describe, expect, it } from "vitest";

import { applyCommonNodeParams, applyTransport, isUuidLike, parseBooleanish, parseIntParam, parseStringList, parseWsHeaders, tokenizeConfigLine } from "@subboost/core/parser/config-line-tokenizer";

describe("public core parser branch sweep", () => {
  it("covers tokenizer helpers and shared transport branches", () => {
    expect(parseBooleanish(" off ")).toBe(false);
    expect(parseBooleanish("")).toBeUndefined();
    expect(parseStringList(" a, ,b | c ")).toEqual(["a", "b | c"]);
    expect(parseStringList(" ")).toBeUndefined();
    expect(parseWsHeaders("Host: example.com| |X-Empty:")).toEqual({ Host: "example.com" });
    expect(parseWsHeaders("bad-json:")).toBeUndefined();
    expect(parseIntParam("12")).toBe(12);
    expect(parseIntParam("bad")).toBeUndefined();
    expect(isUuidLike("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isUuidLike("")).toBe(false);
    expect(tokenizeConfigLine("Node=http,example.com,80,=ignored,host=example.com,flag")).toEqual({
      name: "Node",
      type: "http",
      host: "example.com",
      port: 80,
      params: { host: "example.com" },
      extras: ["flag"],
    });

    const common: Record<string, unknown> = {};
    applyCommonNodeParams(common, {
      "tls-cert-sha256": "cert",
      "tls-pubkey-sha256": "pub",
      "shadow-tls-version": "3",
      "shadow-tls-sni": "shadow.example.com",
      "skip-cert-verify": "false",
    });
    expect(common).toMatchObject({
      "tls-cert-sha256": "cert",
      "tls-pubkey-sha256": "pub",
      "shadow-tls-version": 3,
      "shadow-tls-sni": "shadow.example.com",
      "skip-cert-verify": false,
    });

    const wsNode: Record<string, unknown> = {};
    applyTransport(wsNode, {
      transport: "ws",
      host: "cdn.example.com",
      "ws-headers": "Edge: pop",
      path: "/ws",
    });
    expect(wsNode).toMatchObject({
      network: "ws",
      "ws-opts": { path: "/ws", headers: { Edge: "pop", Host: "cdn.example.com" } },
    });

    const grpcNode: Record<string, unknown> = {};
    applyTransport(grpcNode, { transport: "grpc", "service-name": "/svc", mode: "gun", authority: "auth.example.com" });
    expect(grpcNode).toMatchObject({
      network: "grpc",
      "grpc-opts": { "grpc-service-name": "svc", _grpcType: "gun", _grpcAuthority: "auth.example.com" },
    });

    const httpNode: Record<string, unknown> = {};
    applyTransport(httpNode, { transport: "http", method: "", path: "", host: "a.example.com,b.example.com" });
    expect(httpNode).toMatchObject({
      network: "http",
      "http-opts": { method: "GET", path: ["/"], headers: { Host: ["a.example.com", "b.example.com"] } },
    });

    const xhttpNode: Record<string, unknown> = {};
    applyTransport(xhttpNode, { transport: "xhttp", host: "front.example.com", path: "/x", mode: "packet-up" }, {
      allowedTransports: ["tcp", "xhttp"],
      protocolName: "测试",
    });
    expect(xhttpNode).toMatchObject({ network: "xhttp", "xhttp-opts": { path: "/x", host: "front.example.com", mode: "packet-up" } });
    expect(() => applyTransport({}, { transport: "bad" }, { protocolName: "测试" })).toThrow("不支持的 测试 传输层");
  });

});
