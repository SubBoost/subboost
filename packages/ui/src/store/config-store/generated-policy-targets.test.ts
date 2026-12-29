import { describe, expect, it } from "vitest";
import { parseSubscription } from "@subboost/core/parser";
import { prepareSourceParsedNodes } from "@subboost/core/subscription/source-node-refresh";
import { initialState } from "./definitions";
import { computeGeneratedYamlResult } from "./generated-yaml";
import { getGeneratedConfigPreview, getGeneratedPolicyTargetContext } from "./generated-policy-targets";

describe("generated policy targets", () => {
  it.each(["[{tag}]{name}", "{tag} / {name}"])("identifies account metadata before formatting with %s", (currentNameTemplate) => {
    const parsed = parseSubscription(JSON.stringify({
      proxies: ["🇭🇰 剩余流量：1 GB", "🇭🇰 HK 01", "[other]🇭🇰 剩余流量：2 GB"].map((name) => ({ name, type: "direct" })),
    }));
    const nodes = prepareSourceParsedNodes(parsed.nodes, { currentTag: "s1", currentNameTemplate });
    const [info, ...ordinary] = nodes.map((node) => node.name);
    const { yaml, error } = computeGeneratedYamlResult({
      ...initialState, nodes,
      enabledProxyGroups: ["select", "auto", "google"],
      proxyGroupAdvanced: { google: { extraMembers: [{ kind: "node", name: info }] } },
      customRules: [{ id: "test", type: "DOMAIN", value: "local.subboost.test", target: info }],
    });
    expect(error).toBeNull();
    expect(yaml).not.toContain("_originName");
    const preview = getGeneratedConfigPreview(yaml, nodes)!;
    const [select, auto, google] = preview.proxyGroups;
    expect(select.proxies).toContain(info);
    expect(auto.proxies).toEqual(ordinary);
    expect(google.proxies).not.toContain(info);
    expect(yaml).toContain("DOMAIN,local.subboost.test," + select.name);
    expect(preview.policyContext.availablePolicyTargets).not.toContain(info);
    expect(getGeneratedPolicyTargetContext(yaml, nodes)?.availablePolicyTargets).toEqual(
      expect.arrayContaining(ordinary),
    );
  });

  it("uses the actual generated groups and nodes in their fallback order", () => {
    expect(getGeneratedPolicyTargetContext("proxy-groups:\n  - name: Regional\nproxies:\n  - name: module:cn\n"))
      .toEqual({ availablePolicyTargets: ["Regional", "module:cn", "DIRECT", "REJECT"], fallbackPolicyTarget: "Regional" });
    expect(getGeneratedPolicyTargetContext("proxy-groups: []\nproxies:\n  - name: Node\n"))
      .toEqual({ availablePolicyTargets: ["Node", "DIRECT", "REJECT"], fallbackPolicyTarget: "Node" });
    expect(getGeneratedPolicyTargetContext("proxy-groups: []\nproxies: []\n"))
      .toEqual({ availablePolicyTargets: ["DIRECT", "REJECT"], fallbackPolicyTarget: "DIRECT" });
  });

  it("does not infer a policy context from empty or invalid generated YAML", () => {
    expect(getGeneratedPolicyTargetContext("")).toBeUndefined();
    expect(getGeneratedPolicyTargetContext("proxy-groups: [")).toBeUndefined();
    expect(getGeneratedPolicyTargetContext("proxy-groups: []")).toBeUndefined();
  });

  it("ignores malformed generated entries while retaining real groups and nodes", () => {
    const yaml = [
      "proxy-groups:", "  - null", "  - not-a-group", "  - name: 42", "  - name: Regional",
      "proxies:", "  - null", "  - {}", "  - name: module:cn",
    ].join("\n");
    expect(getGeneratedPolicyTargetContext(yaml)).toEqual({
      availablePolicyTargets: ["Regional", "module:cn", "DIRECT", "REJECT"],
      fallbackPolicyTarget: "Regional",
    });
  });
});
