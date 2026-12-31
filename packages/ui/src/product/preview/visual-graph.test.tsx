// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VisualGraph } from "./visual-graph";

const fixture = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  groups: [] as Array<{ name: string | null; type: string; proxies: string[]; strategy?: string }>,
  saveOrder: vi.fn<(order: string[]) => void>(),
}));

vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: (select: (state: typeof fixture.state) => unknown) => select(fixture.state),
}));
vi.mock("@subboost/core/generator/proxy-groups", () => ({
  PROXY_GROUP_MODULES: [
    {
      id: "select", name: "🚀 节点选择", emoji: "🚀", groupType: "select", category: "core",
      rules: [{ id: "sel", name: "Select Rule", behavior: "classical" }],
    },
    {
      id: "auto", name: "⚡ 自动选择", emoji: "⚡", groupType: "url-test", category: "service",
      rules: [{ id: "r1", name: "Rule One", behavior: "domain" }],
    },
    {
      id: "cn", name: "Domestic", emoji: "", groupType: "select", category: "other",
      rules: [{ id: "cn-ip", name: "CN IP", behavior: "ipcidr", path: "geoip/cn.mrs" }],
    },
  ],
  generateProxyGroups: () => fixture.groups,
}));

const custom = { id: "custom-1", name: "🧩 Custom", emoji: "🧩", groupType: "load-balance", strategy: "round-robin" };
const relay = { id: "d1", name: "Relay", enabled: true, relayNodes: ["Upstream"], targetNodes: ["Beta"], type: "select" };
const base = {
  enabledProxyGroups: ["select"],
  testUrl: "https://local.subboost.test/check",
  testInterval: 300,
  ruleProviderBaseUrl: "https://local.subboost.test/rules",
  setProxyGroupOrder: fixture.saveOrder,
};
const ruleSet = {
  id: "rs1", name: "Extra", behavior: "domain", path: "geosite/extra.mrs", target: "DIRECT",
};

function group(name: string) {
  return screen.getByRole("group", { name: name + " 代理组" });
}

function card(name: string) {
  const element = group(name).closest<HTMLElement>("[data-proxy-group-card]");
  if (!element) throw new Error("Missing group card for " + name);
  return element;
}

function toggle(name: string) {
  return within(group(name)).getByRole("button", { name: new RegExp(name) });
}

function groupOrder() {
  return screen.getAllByRole("group").map((element) => element.getAttribute("aria-label")?.replace(/ 代理组$/, ""));
}

function count(label: string) {
  return screen.getByText(label).previousElementSibling?.textContent;
}

function checkNode(name: string, protocol: string, color: string) {
  const node = screen.getByTitle(name);
  expect(node.nextElementSibling?.textContent).toBe(protocol);
  expect(node.previousElementSibling?.classList.contains(color)).toBe(true);
}

function drag(target: HTMLElement, type: string, dataTransfer: DataTransfer, clientY = 0) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  fireEvent(target, event);
}

describe("VisualGraph", () => {
  beforeEach(() => {
    fixture.saveOrder.mockClear();
    fixture.groups = [
      { name: "🚀 节点选择", type: "select", proxies: ["DIRECT", "Beta"] },
      { name: "⚡ 自动选择", type: "url-test", proxies: ["🇭🇰 Alpha"] },
      { name: "🧩 Custom", type: "load-balance", strategy: "round-robin", proxies: ["Beta"] },
      { name: "🧩 Filtered", type: "select", proxies: ["Gamma"] },
      { name: "External", type: "fallback", proxies: ["REJECT"] },
    ];
    fixture.state = {
      ...base,
      nodes: [
        { name: "🇭🇰 Alpha", type: "ss" },
        { name: "Beta", type: "vless" },
        { name: "Gamma", type: "trojan" },
      ],
      enabledProxyGroups: ["select", "auto"],
      dialerProxyGroups: [relay],
      customRules: [{ id: "manual", type: "DOMAIN", value: "local.subboost.test", target: { kind: "custom", id: custom.id } }],
      customProxyGroups: [custom],
      customRuleSets: [ruleSet],
      proxyGroupOrder: ["dialer:d1", " module:auto ", "missing", "module:select", "dialer:d1", ""],
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows the empty state without measuring a missing container on empty input or generation error", () => {
    const observe = vi.fn();
    vi.stubGlobal("ResizeObserver", class { observe = observe; disconnect = vi.fn(); });
    const nodes = fixture.state.nodes;
    fixture.state.nodes = [];
    const view = render(<VisualGraph />);
    expect(screen.getByText("添加节点后显示可视化关系图")).toBeTruthy();
    expect(screen.queryByRole("group")).toBeNull();
    expect(observe).not.toHaveBeenCalled();
    fixture.state = { ...fixture.state, nodes, generatedYamlError: "failed" };
    view.rerender(<VisualGraph />);
    expect(screen.queryByText("节点列表")).toBeNull();
    expect(screen.getByText("添加节点后显示可视化关系图")).toBeTruthy();
  });

  it("filters the original node name from counts and both dialer lists while retaining external relays", () => {
    fixture.state.nodes = [
      { name: "TAG-Notice", _originName: "套餐到期提醒", type: "ss" },
      { name: "US", type: "vless" },
    ];
    fixture.state.nodeNameFilter = { enabled: true, excludeRegexes: ["套餐到期"] };
    fixture.state.dialerProxyGroups = [{ ...relay, relayNodes: ["Upstream", "TAG-Notice"], targetNodes: ["TAG-Notice", "Beta"] }];
    render(<VisualGraph />);
    expect(count("节点")).toBe("1");
    expect(screen.queryByText("TAG-Notice")).toBeNull();
    checkNode("US", "vless", "bg-purple-400");
    expect(within(card("Relay")).getByText("Upstream")).toBeTruthy();
    expect(within(card("Relay")).getByText("未选择落地节点")).toBeTruthy();
    expect(group("Relay").textContent).toContain("中转节点: 1 · 落地节点: 0");
  });

  it("renders effective defaults, rules, node badges and a deduplicated order, then toggles each group independently", () => {
    render(<VisualGraph />);
    expect(groupOrder()).toEqual(["Relay", "自动选择", "节点选择", "Custom", "Filtered", "External"]);
    expect([count("节点"), count("代理组"), count("规则集")]).toEqual(["3", "6", "3"]);
    checkNode("🇭🇰 Alpha", "ss", "bg-blue-400");
    checkNode("Beta", "vless", "bg-purple-400");
    checkNode("Gamma", "trojan", "bg-red-400");
    expect(group("节点选择").textContent).toContain("默认：直连");
    expect(group("自动选择").textContent).toContain("默认：Alpha");
    expect(group("External").textContent).toContain("默认：拒绝");
    expect(group("Custom").textContent).toContain("策略：轮询均摊");
    expect(within(card("Relay")).getByText("Beta")).toBeTruthy();
    expect(screen.getByTitle("local.subboost.test").parentElement?.textContent).toContain("🧩 Custom");
    expect(screen.getByTitle(/Extra ·/).parentElement?.textContent).toContain("DIRECT");
    expect(within(card("自动选择")).getByText("Rule One").nextElementSibling?.textContent).toBe("domain");
    fireEvent.click(toggle("自动选择"));
    expect(toggle("自动选择").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Rule One")).toBeNull();
    expect(screen.getByText("Select Rule")).toBeTruthy();
    fireEvent.click(toggle("自动选择"));
    expect(screen.getByText("Rule One")).toBeTruthy();
    fireEvent.click(toggle("节点选择"));
    expect(screen.queryByText("Select Rule")).toBeNull();
    expect(toggle("自动选择").getAttribute("aria-expanded")).toBe("true");
  });

  it("writes the moved order on drop and clears the dragging and insertion indicators", async () => {
    render(<VisualGraph />);
    const source = card("自动选择");
    const handle = within(source).getByRole("button", { name: "调整代理组顺序" });
    const destination = group("节点选择");
    const destinationCard = card("节点选择");
    vi.spyOn(destination, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 10, 200, 40));
    const transfer = new DataTransfer();
    drag(handle, "dragstart", transfer);
    expect(transfer.getData("text/plain")).toBe("module:auto");
    expect(source.classList.contains("opacity-60")).toBe(true);
    drag(destination, "dragover", transfer, 15);
    expect(destinationCard.querySelector(".top-0")).toBeTruthy();
    drag(destination, "dragover", transfer, 45);
    expect(destinationCard.querySelector(".bottom-0")).toBeTruthy();
    expect(fixture.saveOrder).not.toHaveBeenCalled();
    drag(destination, "drop", transfer, 45);
    expect(fixture.saveOrder).toHaveBeenCalledExactlyOnceWith([
      "dialer:d1", "module:select", "module:auto", "custom:custom-1", "name:🧩 Filtered", "name:External",
    ]);
    expect(source.classList.contains("opacity-60")).toBe(false);
    expect(destinationCard.querySelector(".bottom-0")).toBeNull();
    await waitFor(() => expect(screen.getAllByRole("group")).toHaveLength(6));
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(fixture.saveOrder).toHaveBeenLastCalledWith([
      "module:auto", "dialer:d1", "module:select", "custom:custom-1", "name:🧩 Filtered", "name:External",
    ]);
  });

  it("supplies empty defaults for absent optional store slices", () => {
    fixture.state = { ...base, nodes: [{ name: "Only", type: "ss" }] };
    fixture.groups = fixture.groups.slice(0, 1);
    render(<VisualGraph />);
    expect(groupOrder()).toEqual(["节点选择"]);
    expect(count("节点")).toBe("1");
    checkNode("Only", "ss", "bg-blue-400");
    expect(screen.queryByText("自定义规则")).toBeNull();
    expect(screen.getByText("Select Rule")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "调整代理组顺序" }).disabled).toBe(true);
  });

  it("merges valid moved rules once, ignoring missing modules, missing rules and invalid edit keys", () => {
    fixture.groups = fixture.groups.slice(0, 1);
    fixture.state.proxyGroupOrder = [];
    const target = "🚀 节点选择";
    fixture.state.builtinRuleEdits = {
      "module:auto:r1": { target },
      "module:auto:missing": { target },
      "module:missing:r1": { target },
      "module:select:sel": { target },
      "not-module": { target },
    };
    render(<VisualGraph />);
    expect(groupOrder()).toEqual(["节点选择", "Relay"]);
    const destination = within(card("节点选择"));
    expect(destination.getAllByText(/^(Select Rule|Rule One)$/).map((item) => [item.textContent, item.nextElementSibling?.textContent]))
      .toEqual([["Select Rule", "classical"], ["Rule One", "domain"]]);
    expect(count("规则集")).toBe("3");
    expect(screen.queryByText("其他规则集")).toBeNull();
  });

  it("keeps a disabled local rule out while showing the incoming rule and the active module rule set", () => {
    fixture.state.builtinRuleEdits = {
      "module:auto:r1": { enabled: false },
      "module:select:sel": { target: "⚡ 自动选择" },
    };
    fixture.state.customRuleSets = [{ ...ruleSet, target: { kind: "module", id: "auto" } }];
    render(<VisualGraph />);
    expect(screen.queryByText("Rule One")).toBeNull();
    expect(within(card("自动选择")).getByText("Select Rule").nextElementSibling?.textContent).toBe("classical");
    expect(within(card("自动选择")).getByText("Extra")).toBeTruthy();
    expect(screen.getByTitle(/Extra ·/).parentElement?.textContent).toContain("⚡ 自动选择");
    expect(count("规则集")).toBe("2");
  });

  it("moves rules into a custom group and hides them without restoring the source when disabled", () => {
    fixture.groups = fixture.groups.slice(1, 3);
    const target = { kind: "custom", id: custom.id };
    fixture.state.builtinRuleEdits = { "module:auto:r1": { target } };
    fixture.state.customRuleSets = [{ ...ruleSet, target }];
    const view = render(<VisualGraph />);
    expect(toggle("自动选择").hasAttribute("disabled")).toBe(true);
    fireEvent.click(toggle("Custom"));
    expect(within(card("Custom")).getByText("Rule One").nextElementSibling?.textContent).toBe("domain");
    expect(within(card("Custom")).getByText("Extra")).toBeTruthy();
    fixture.state.customProxyGroups = [{ ...custom, enabled: false }];
    fixture.groups = fixture.groups.slice(0, 1);
    view.rerender(<VisualGraph />);
    expect(groupOrder()).toEqual(["Relay", "自动选择"]);
    expect(count("规则集")).toBe("0");
    expect(screen.queryByText("Rule One")).toBeNull();
    expect(screen.queryByText("自定义规则")).toBeNull();
  });

  it("excludes disabled module targets and preserves literal node names which look like references", () => {
    fixture.state.enabledProxyGroups = ["select"];
    fixture.state.nodes = [{ name: "module:select", type: "ss" }];
    fixture.state.customRules = [
      { id: "inactive", type: "DOMAIN", value: "blocked", target: { kind: "module", id: "auto" } },
      { id: "active", type: "DOMAIN", value: "local.subboost.test", target: "DIRECT" },
      { id: "literal", type: "DOMAIN-KEYWORD", value: "node-name", target: "module:select" },
    ];
    render(<VisualGraph />);
    expect(screen.queryByText("blocked")).toBeNull();
    expect(screen.getByTitle("local.subboost.test").parentElement?.textContent).toContain("DIRECT");
    expect(screen.getByTitle("node-name").parentElement?.textContent).toContain("module:select");
  });

  it("shows a moved CN IP set under other rules and updates no-resolve when the store changes", () => {
    fixture.state.enabledProxyGroups = ["select"];
    fixture.state.builtinRuleEdits = { "module:cn:cn-ip": { target: "DIRECT" } };
    fixture.state.cnIpNoResolve = true;
    fixture.groups = fixture.groups.slice(0, 1);
    const view = render(<VisualGraph />);
    expect(screen.getByText("其他规则集")).toBeTruthy();
    expect(screen.getByText("CN IP").parentElement?.textContent).toContain("DIRECT");
    expect(screen.getByText("CN IP").parentElement?.textContent).toContain("no-resolve");
    fixture.state.cnIpNoResolve = false;
    view.rerender(<VisualGraph />);
    expect(screen.getByText("CN IP").parentElement?.textContent).toContain("DIRECT");
    expect(screen.queryByText("no-resolve")).toBeNull();
  });

  it("uses generated relay members and only active rules from the output policy", () => {
    fixture.state.enabledProxyGroups = ["select"];
    fixture.state.customRuleSets = [
      { ...ruleSet, id: "active", name: "Active", target: "Relay" },
      { ...ruleSet, id: "paused", name: "Paused", target: { kind: "module", id: "cn" } },
    ];
    fixture.state.builtinRuleEdits = { "module:auto:r1": { target: "Relay" } };
    fixture.state.generatedYaml = [
      "proxy-groups:", "  - name: Relay", "    proxies: [Output]", "proxies:",
      "  - name: Gamma", "    type: trojan", "    dialer-proxy: Relay",
    ].join("\n");
    const view = render(<VisualGraph />);
    expect(groupOrder()).toEqual(["Relay"]);
    const preview = within(card("Relay"));
    expect(preview.getByText("Output")).toBeTruthy();
    expect(preview.getByText("Gamma")).toBeTruthy();
    expect(preview.queryByText("Beta")).toBeNull();
    fireEvent.click(toggle("Relay"));
    expect(preview.getAllByText(/^(Rule One|Active)$/).map((node) => node.textContent)).toEqual(["Rule One", "Active"]);
    expect(screen.queryByText("Paused")).toBeNull();
    expect(count("规则集")).toBe("2");
    fixture.state.generatedYaml = "proxy-groups:\n  - name: Relay\nproxies:\n  - name: Beta\n";
    view.rerender(<VisualGraph />);
    expect(preview.getByText("未配置中转节点")).toBeTruthy();
    expect(preview.getByText("未选择落地节点")).toBeTruthy();
    expect(preview.getByText("Active")).toBeTruthy();
    expect(preview.getByText("Rule One")).toBeTruthy();
  });

  it("resolves a shared name to the enabled custom group instead of a disabled module", () => {
    fixture.state.enabledProxyGroups = ["select"];
    fixture.state.customProxyGroups = [{ ...custom, name: "⚡ 自动选择", emoji: "⭐", groupType: "select" }];
    fixture.state.builtinRuleEdits = { "module:select:sel": { target: "⚡ 自动选择" } };
    fixture.groups = fixture.groups.slice(1, 2);
    render(<VisualGraph />);
    expect(group("自动选择").textContent).toContain("⭐");
    expect(group("自动选择").textContent).toContain("手动选择");
    fireEvent.click(toggle("自动选择"));
    expect(within(card("自动选择")).getByText("Select Rule").nextElementSibling?.textContent).toBe("classical");
  });

  it("uses generated order with no saved keys and shows only the first 50 nodes", () => {
    fixture.state.proxyGroupOrder = [];
    fixture.state.nodes = Array.from({ length: 52 }, (_, i) => ({ name: "Node " + i, type: i % 2 ? "hysteria2" : "vmess" }));
    const view = render(<VisualGraph />);
    expect(groupOrder()).toEqual(["节点选择", "自动选择", "Relay", "Custom", "Filtered", "External"]);
    fixture.state.dialerProxyGroups = [{ ...relay, enabled: false }];
    view.rerender(<VisualGraph />);
    expect(groupOrder()).toEqual(["节点选择", "自动选择", "Custom", "Filtered", "External"]);
    expect(count("节点")).toBe("52");
    expect(screen.getAllByTitle(/^Node /)).toHaveLength(50);
    checkNode("Node 0", "vmess", "bg-green-400");
    checkNode("Node 49", "hysteria2", "bg-orange-400");
    expect(screen.queryByTitle("Node 50")).toBeNull();
    expect(screen.getByText(/还有 2 个节点/)).toBeTruthy();
  });

  it("changes orientation at 420px of usable width and disconnects the observer on unmount", () => {
    let notify: () => void = () => { throw new Error("Expected an observer"); };
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(update: () => void) { notify = () => { update(); }; }
      observe = observe;
      disconnect = disconnect;
    });
    const view = render(<VisualGraph />);
    const root = view.container.firstElementChild;
    if (!(root instanceof HTMLElement)) throw new Error("Missing graph container");
    expect(observe).toHaveBeenCalledWith(root);
    root.style.paddingLeft = "30px";
    root.style.paddingRight = "20px";
    const width = vi.spyOn(root, "clientWidth", "get");
    const flow = screen.getByText("我的流量").parentElement?.parentElement;
    for (const [size, expected] of [[469, "flex-col"], [470, "flex-row"], [40, "flex-row"]] as const) {
      width.mockReturnValue(size);
      act(() => { notify(); });
      expect(flow?.classList.contains(expected)).toBe(true);
    }
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("reacts to window resize without ResizeObserver and removes the same listener", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const view = render(<VisualGraph />);
    const root = view.container.firstElementChild;
    if (!(root instanceof HTMLElement)) throw new Error("Missing graph container");
    const listener = add.mock.calls.find(([type]) => type === "resize")?.[1];
    expect(listener).toBeTypeOf("function");
    const width = vi.spyOn(root, "clientWidth", "get").mockReturnValue(410);
    const flow = screen.getByText("我的流量").parentElement?.parentElement;
    const styles = new Proxy(window.getComputedStyle(root), {
      get(target, key) {
        if (key === "paddingLeft") return "";
        if (key === "paddingRight") return "invalid";
        return Reflect.get(target, key);
      },
    });
    vi.spyOn(window, "getComputedStyle").mockReturnValueOnce(styles);
    fireEvent(window, new Event("resize"));
    expect(flow?.classList.contains("flex-col")).toBe(true);
    width.mockReturnValue(500);
    fireEvent(window, new Event("resize"));
    expect(flow?.classList.contains("flex-row")).toBe(true);
    view.unmount();
    expect(remove).toHaveBeenCalledWith("resize", listener);
  });

  it("falls back to generated metadata and empty dialer lists for malformed settings", () => {
    fixture.groups = [
      { name: null, type: "select", proxies: [] },
      { name: "Emoji Filter", type: "select", proxies: [] },
      { name: "Plain Custom", type: "load-balance", strategy: "consistent-hashing", proxies: [] },
    ];
    fixture.state.nodes = [
      { name: "AnyTLS", type: "anytls" }, { name: "Mystery", type: "unknown" }, { name: "Tail", type: "tailscale" },
    ];
    fixture.state.dialerProxyGroups = [{ ...relay, id: "d3", name: "Broken Dialer", relayNodes: "bad", targetNodes: "bad" }];
    fixture.state.customProxyGroups = [
      null, { id: "bad-type", name: 123 }, { id: "bad-name", name: "   " },
      { id: "emoji", name: "Emoji Filter", emoji: "⭐", groupType: "select" },
      { id: "plain", name: "Plain Custom", emoji: "", groupType: "", strategy: "" },
    ];
    fixture.state.customRuleSets = [];
    fixture.state.customRules = [];
    fixture.state.proxyGroupOrder = ["name:", "custom:emoji", "custom:plain", "dialer:d3"];
    render(<VisualGraph />);
    expect(groupOrder()).toEqual(["", "Emoji Filter", "Plain Custom", "Broken Dialer"]);
    expect(group("Emoji Filter").textContent).toContain("⭐");
    expect(group("Plain Custom").textContent).toContain("策略：稳定分配");
    expect(screen.getByText("未配置中转节点")).toBeTruthy();
    expect(screen.getByText("未选择落地节点")).toBeTruthy();
    checkNode("AnyTLS", "anytls", "bg-teal-400");
    checkNode("Mystery", "unknown", "bg-gray-400");
    checkNode("Tail", "tailscale", "bg-sky-400");
  });
});
