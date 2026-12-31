import { afterEach, describe, expect, it, vi } from "vitest";

import { createProxyGroupActions } from "./proxy-group-actions";
import { createHarness } from "./proxy-group-actions.test-helpers";
describe("createProxyGroupActions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("moves module rules into another builtin group or a custom group", () => {
    const { actions, getState } = createHarness({
      enabledProxyGroups: ["select", "auto", "ai"],
      ruleProviderBaseUrl: "https://203.0.113.23/base/",
      customProxyGroups: [
        {
          id: "custom-1",
          name: "Custom",
          emoji: "",
          groupType: "select",
        },
        {
          id: "custom-2",
          name: "Other",
          emoji: "",
          groupType: "select",
        },
      ],
      customRuleSets: [],
      builtinRuleEdits: {},
    });

    actions.moveModuleRule("ai", "openai", { kind: "module", id: "youtube" });

    expect(getState().enabledProxyGroups).toContain("youtube");
    expect(getState().builtinRuleEdits).toEqual({
      "module:ai:openai": { target: { kind: "module", id: "youtube" } },
    });

    actions.moveModuleRule("ai", "anthropic", { kind: "custom", id: "custom-1" });

    expect(getState().customRuleSets).toEqual([]);
    expect(getState().builtinRuleEdits).toEqual({
      "module:ai:openai": { target: { kind: "module", id: "youtube" } },
      "module:ai:anthropic": { target: { kind: "custom", id: "custom-1" } },
    });

    actions.moveModuleRule("ai", "anthropic", { kind: "custom", id: "custom-1" });
    expect(getState().builtinRuleEdits).toEqual({
      "module:ai:openai": { target: { kind: "module", id: "youtube" } },
      "module:ai:anthropic": { target: { kind: "custom", id: "custom-1" } },
    });

    const beforeIgnoredMoves = getState();
    actions.moveModuleRule("", "openai", { kind: "module", id: "youtube" });
    actions.moveModuleRule("ai", "", { kind: "module", id: "youtube" });
    actions.moveModuleRule("ai", "openai", { kind: "module", id: "" });
    actions.moveModuleRule("ai", "openai", { kind: "other" as never, id: "youtube" });
    actions.moveModuleRule("ai", "openai", { kind: "module", id: "ai" });
    actions.moveModuleRule("missing", "openai", { kind: "module", id: "youtube" });
    actions.moveModuleRule("ai", "missing", { kind: "module", id: "youtube" });
    actions.moveModuleRule("ai", "openai", { kind: "custom", id: "missing" });
    expect(getState()).toBe(beforeIgnoredMoves);
  });

  it("moves custom module override rules into builtin modules", () => {
    const { actions, getState } = createHarness({
      enabledProxyGroups: ["select", "auto"],
      customRuleSets: [
        { id: "custom-ai", name: "Custom AI", behavior: "domain", path: "geosite/custom-ai.mrs", target: "🤖 AI 服务" },
      ],
      builtinRuleEdits: {},
    });

    actions.moveModuleRule("ai", "custom-ai", { kind: "module", id: "youtube" });

    expect(getState().enabledProxyGroups).toEqual(["select", "auto", "youtube"]);
    expect(getState().customRuleSets).toEqual([
      { id: "custom-ai", name: "Custom AI", behavior: "domain", path: "geosite/custom-ai.mrs", target: { kind: "module", id: "youtube" } },
    ]);
  });

  it("moves extra rules without duplicating target presets or existing target overrides", () => {
    const { actions, getState } = createHarness({
      enabledProxyGroups: ["select", "auto", "youtube"],
      customRuleSets: [
        { id: "youtube", name: "YouTube Copy", behavior: "domain", path: "geosite/youtube.mrs", target: "🤖 AI 服务" },
        { id: "custom-ai", name: "Custom AI", behavior: "domain", path: "geosite/custom-ai.mrs", target: "🤖 AI 服务" },
        { id: "custom-ai", name: "Existing Custom AI", behavior: "domain", path: "geosite/existing.mrs", target: "📹 油管视频" },
      ],
      builtinRuleEdits: { "module:youtube:youtube": { enabled: false } },
    });

    actions.moveModuleRule("ai", "youtube", { kind: "module", id: "youtube" });

    expect(getState().builtinRuleEdits).toEqual({});
    expect(getState().customRuleSets).toEqual([
      { id: "custom-ai", name: "Custom AI", behavior: "domain", path: "geosite/custom-ai.mrs", target: "🤖 AI 服务" },
      { id: "custom-ai", name: "Existing Custom AI", behavior: "domain", path: "geosite/existing.mrs", target: "📹 油管视频" },
    ]);

    actions.moveModuleRule("ai", "custom-ai", { kind: "module", id: "youtube" });

    expect(getState().customRuleSets).toEqual([
      { id: "custom-ai", name: "Existing Custom AI", behavior: "domain", path: "geosite/existing.mrs", target: "📹 油管视频" },
    ]);
  });

  it("keeps no-resolve when moving IP preset rules into custom groups", () => {
    const { actions, getState } = createHarness({
      ruleProviderBaseUrl: "https://203.0.113.23/base",
      customProxyGroups: [
        {
          id: "custom-1",
          name: "Custom",
          emoji: "",
          groupType: "select",
        },
      ],
      customRuleSets: [],
      builtinRuleEdits: {},
    });

    actions.moveModuleRule("private", "private-ip", { kind: "custom", id: "custom-1" });

    expect(getState().customRuleSets).toEqual([]);
    expect(getState().builtinRuleEdits).toEqual({
      "module:private:private-ip": { target: { kind: "custom", id: "custom-1" } },
    });
  });

});
