import { describe, expect, it } from "vitest";
import { generateProxyGroups } from "../generator/proxy-groups";
import { parseSubscription } from "../parser";
import { isSubscriptionInfoNodeName } from "./info-node-name";

describe("subscription metadata names", () => {
  it("keeps flag-prefixed account entries in the main selector only", () => {
    const info = ["🇭🇰 剩余流量：1 GB", "🇯🇵剩余订阅流量: 2 GB", "🇺🇸  套餐到期：2027-12-31", "🇸🇬 余额 | 3 GB"];
    const ordinary = ["🇭🇰 HK 01", "🇯🇵 中转 剩余流量: 5 GB", "🇺🇸 剩余流量专线"];
    const names = [...info, ...ordinary];
    const { nodes, errors } = parseSubscription(JSON.stringify({
      proxies: names.map((name) => ({ name, type: "direct" })),
    }));
    expect(errors).toEqual([]);
    expect(nodes.map((node) => node.name)).toEqual(names);
    const [select, auto, ...policies] = generateProxyGroups({
      nodes,
      enabledModules: ["select", "auto", "google"],
      customProxyGroups: [
        { id: "fb", name: "Fallback", emoji: "🔗", groupType: "fallback" },
        { id: "lb", name: "Balance", emoji: "🧩", groupType: "load-balance" },
      ],
      testUrl: "https://local.subboost.test/",
      testInterval: 300,
      ruleProviderBaseUrl: "https://local.subboost.test/",
    });
    expect(select.proxies).toEqual(expect.arrayContaining(names));
    expect(auto.proxies).toEqual(ordinary);
    expect(policies).toHaveLength(3);
    for (const group of policies) {
      expect(group.proxies).toEqual(expect.arrayContaining(ordinary));
      for (const name of info) expect(group.proxies).not.toContain(name);
    }
  });

  it("keeps ordinary prefixes and long incomplete labels out of metadata", () => {
    expect(isSubscriptionInfoNodeName("HK 剩余流量：2 GB")).toBe(false);
    expect(isSubscriptionInfoNodeName("🇭🇰" + " ".repeat(100_000) + "剩余流量")).toBe(false);
  });
});
