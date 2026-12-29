import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { parseSubscription } from "@subboost/core/parser";
import { resolveNodeNameFilter } from "@subboost/core/subscription/node-name-filter";
import { prepareSourceParsedNodes } from "@subboost/core/subscription/source-node-refresh";
import { withNodeSourceId } from "@subboost/core/subscription/node-source-state";
import { initialState, type ConfigState } from "@subboost/ui/store/config-store/definitions";
import { computeGeneratedYaml } from "@subboost/ui/store/config-store/generated-yaml";
import { VisualGraph } from "./visual-graph";

const store = vi.hoisted(() => ({ state: {} as ConfigState }));
vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: (selector: (state: ConfigState) => unknown) => selector(store.state),
}));

describe("generated visual preview", () => {
  it("renders the exported nodes and group defaults while keeping all management candidates", () => {
    const content = [
      "trojan://fixture@local.subboost.test:443#HK%2001",
      "trojan://fixture@local.subboost.test:443#HK%2002",
    ].join("\n");
    const nodes = prepareSourceParsedNodes(parseSubscription(content).nodes, {})
      .map((node) => withNodeSourceId(node, "source"));
    const state = { ...initialState, nodes };
    expect(resolveNodeNameFilter(nodes, state.nodeNameFilter).effectiveNodes.map(({ name }) => name))
      .toEqual(["HK 01", "HK 02"]);

    const configurations = [
      { config: state, included: "01", omitted: "02" },
      {
        config: { ...state, nodeNameFilter: { enabled: true, excludeRegexes: ["^HK 01$"] } },
        included: "02",
        omitted: "01",
      },
    ];
    for (const { config, included, omitted } of configurations) {
      store.state = { ...config, generatedYaml: computeGeneratedYaml(config) };
      expect(store.state.generatedYaml).toContain(`HK ${included}`);
      expect(store.state.generatedYaml).not.toContain(`HK ${omitted}`);
      const html = renderToStaticMarkup(createElement(VisualGraph));
      expect(html).toContain("共 1 个");
      expect(html).toContain(`title="HK ${included}"`);
      expect(html).not.toContain(`HK ${omitted}`);
      expect(html).toContain(`默认：HK ${included}`);
    }
  });
});
