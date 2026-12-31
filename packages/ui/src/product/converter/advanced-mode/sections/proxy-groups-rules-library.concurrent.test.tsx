// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useConfigStore } from "@subboost/ui/store/config-store";
import { ProxyGroupsRulesLibrary } from "@subboost/ui/product/converter/advanced-mode/sections/proxy-groups-rules-library";

const { toast, search } = vi.hoisted(() => ({
  toast: vi.fn<(message: { title: string; description: string; variant: string }) => void>(),
  search: vi.fn(),
}));

vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast }));
vi.mock("@subboost/ui/product/converter/advanced-mode/sections/proxy-groups-rules-search", async (importOriginal) => ({
  ...await importOriginal<typeof import("@subboost/ui/product/converter/advanced-mode/sections/proxy-groups-rules-search")>(),
  useRulesLibrarySearch: search,
}));

afterEach(() => {
  cleanup();
  useConfigStore.setState(useConfigStore.getInitialState(), true);
});

it("summarizes unknown totals and reports a concurrent assignment of ten selected rules", () => {
  const rules = Array.from({ length: 10 }, (_, index) => ({
    id: "rule-" + index,
    name: "Rule " + index,
    nameZh: "Rule " + index,
    behavior: index % 2 ? "domain" as const : "ipcidr" as const,
    category: index === 0 ? "unknown" : "streaming",
    format: "mrs",
    url: "https://local.subboost.test/" + (index % 2 ? "geosite" : "geoip") + "/rule-" + index + ".mrs",
  }));
  const addModuleRules = vi.fn();
  useConfigStore.setState({
    addModuleRules, customRuleSets: [],
    customProxyGroups: [
      { id: "custom", name: "Custom", emoji: "", groupType: "select" },
      { id: "other", name: "Other", emoji: "", groupType: "select" },
    ],
  });
  const handleLoadMore = vi.fn();
  const setRuleSearchKeyword = vi.fn();
  const empty = {
    ruleSearchKeyword: "", searchResults: [], totalRules: 0, handleLoadMore, setRuleSearchKeyword,
    totalMatched: undefined, rulesSearchLoading: false,
  };
  search.mockReturnValue(empty);
  const { rerender } = render(<ProxyGroupsRulesLibrary />);
  expect(screen.getByText(/条在线规则集中搜索/).textContent).toContain("从0条");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "rule" } });
  expect(setRuleSearchKeyword).toHaveBeenCalledWith("rule");
  search.mockReturnValue({
    ...empty, ruleSearchKeyword: "rule", searchResults: rules, rulesSearchLoadingMore: true, canLoadMore: true,
  });
  rerender(<ProxyGroupsRulesLibrary />);
  expect(screen.queryByText(/条在线规则集中搜索/)).toBeNull();
  expect(screen.getByText("规则库")).toBeTruthy();
  expect(screen.getByText("unknown")).toBeTruthy();
  expect(screen.getByText("显示 10")).toBeTruthy();
  const load = screen.getByRole("button", { name: "加载更多" });
  expect(load.hasAttribute("disabled")).toBe(true);
  fireEvent.click(load);
  expect(handleLoadMore).not.toHaveBeenCalled();
  for (const row of screen.getAllByRole("button", { name: /Rule \d/ })) fireEvent.click(row);
  expect(screen.getByText("+5")).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
  fireEvent.click(screen.getByRole("option", { name: "Custom" }));

  act(() => useConfigStore.setState({
    customRuleSets: rules.map(({ id, name, behavior, url }) => ({
      id, name, behavior, path: url, target: { kind: "custom", id: "other" },
    })),
  }));
  fireEvent.click(screen.getByRole("button", { name: "添加" }));
  expect(toast).toHaveBeenCalledExactlyOnceWith({
    title: "规则集已在其他分流组中", variant: "warning", description: expect.stringContaining("以及 2 条"),
  });
  const { description } = toast.mock.calls[0][0];
  expect(description.match(/Rule \d（Other）/g)).toEqual(
    rules.slice(0, 8).map(({ name }) => name + "（Other）"),
  );
  expect(addModuleRules).not.toHaveBeenCalled();
});
