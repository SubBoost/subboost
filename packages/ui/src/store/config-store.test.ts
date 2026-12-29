import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  computeGeneratedYamlResult: vi.fn(),
}));

vi.mock("./config-store/generated-yaml", () => ({
  computeGeneratedYamlResult: mocks.computeGeneratedYamlResult,
}));

function createMemoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    clear: vi.fn(() => values.clear()),
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    key: vi.fn((index: number) => Array.from(values.keys())[index] ?? null),
    removeItem: vi.fn((key: string) => values.delete(key)),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  } as unknown as Storage;
}

async function loadStore(storage = createMemoryStorage()) {
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { localStorage: storage });
  const mod = await import("./config-store");
  return { ...mod, storage };
}

describe("useConfigStore", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    mocks.computeGeneratedYamlResult.mockImplementation((state: any) => ({
      yaml: `yaml:${state.dnsYaml || ""}`,
      error: state.dnsYaml === "bad" ? "bad yaml" : null,
    }));
  });

  it("wires generated YAML updates through store actions", async () => {
    const { useConfigStore } = await loadStore();

    useConfigStore.getState().setDnsYaml("dns: {}");

    expect(mocks.computeGeneratedYamlResult).toHaveBeenCalledWith(
      expect.objectContaining({ dnsYaml: "dns: {}" })
    );
    expect(useConfigStore.getState()).toMatchObject({
      dnsYaml: "dns: {}",
      generatedYaml: "yaml:dns: {}",
      generatedYamlError: null,
    });

    useConfigStore.getState().setDnsYaml("bad");
    expect(useConfigStore.getState()).toMatchObject({
      generatedYaml: "yaml:bad",
      generatedYamlError: "bad yaml",
    });
  }, 15_000);

  it("switches config draft storage scopes and regenerates restored drafts", async () => {
    const storage = createMemoryStorage({
      "subboost-config:user:u1": JSON.stringify({
        state: {
          template: "full",
          dnsYaml: "persisted dns",
          hiddenProxyGroups: ["ai", "ai", "", 123],
          cnIpNoResolve: false,
        },
        version: 11,
      }),
    });
    const { setConfigDraftUserScope, useConfigStore } = await loadStore(storage);

    setConfigDraftUserScope("u1");

    expect(useConfigStore.persist.getOptions().name).toBe("subboost-config:user:u1");
    expect(useConfigStore.getState()).toMatchObject({
      template: "full",
      appliedTemplateId: "builtin-full",
      dnsYaml: "persisted dns",
      hiddenProxyGroups: ["ai"],
      cnIpNoResolve: false,
      generatedYaml: "yaml:persisted dns",
    });
    expect(mocks.computeGeneratedYamlResult).toHaveBeenCalledWith(
      expect.objectContaining({ dnsYaml: "persisted dns" })
    );
  });

  it.each(["standard", "full"] as const)("preserves %s group changes on reselection after a reload", async (template) => {
    const { storage, useConfigStore } = await loadStore();
    useConfigStore.getState().setTemplate(template);
    useConfigStore.getState().setEnabledProxyGroups(["select"]);
    vi.resetModules();
    const restored = (await loadStore(storage)).useConfigStore;
    restored.getState().setTemplate(template);
    expect(restored.getState()).toMatchObject({
      template,
      appliedTemplateId: `builtin-${template}`,
      enabledProxyGroups: ["select"],
    });
  });

  it("keeps custom drafts distinct from their builtin base after a reload and account switch", async () => {
    const { storage, useConfigStore } = await loadStore();
    useConfigStore.getState().setAppliedTemplateId("private-template");
    useConfigStore.getState().setEnabledProxyGroups(["select"]);
    const saved = JSON.parse(storage.getItem("subboost-config:guest")!);
    expect(saved.state).not.toHaveProperty("appliedTemplateId");
    expect(saved.state.builtinTemplateSelected).toBe(false);

    vi.resetModules();
    const { useConfigStore: restored, setConfigDraftUserScope } = await loadStore(storage);
    expect(restored.getState().appliedTemplateId).toBeNull();
    setConfigDraftUserScope("u1");
    expect(restored.getState().appliedTemplateId).toBe("builtin-minimal");
    setConfigDraftUserScope(null);
    expect(restored.getState().appliedTemplateId).toBeNull();
    restored.getState().setTemplate("minimal");
    expect(restored.getState().appliedTemplateId).toBe("builtin-minimal");
    expect(restored.getState().enabledProxyGroups).not.toEqual(["select"]);
  });

  it.each([12, 13])("derives builtin identity from a v%i draft without trusting an injected ID", async (version) => {
    const storage = createMemoryStorage({
      "subboost-config:guest": JSON.stringify({
        version,
        state: { template: "standard", appliedTemplateId: "unexpected", builtinTemplateSelected: "false" },
      }),
    });
    const { useConfigStore } = await loadStore(storage);
    expect(useConfigStore.getState().appliedTemplateId).toBe("builtin-standard");
    expect(useConfigStore.getState()).not.toHaveProperty("builtinTemplateSelected");
  });

  it("drops stale draft versions instead of migrating legacy dnsYaml defaults", async () => {
    const storage = createMemoryStorage({
      "subboost-config:user:u1": JSON.stringify({
        state: {
          template: "full",
          dnsYaml: "legacy base config",
        },
        version: 8,
      }),
    });
    const { setConfigDraftUserScope, useConfigStore } = await loadStore(storage);

    setConfigDraftUserScope("u1");

    expect(useConfigStore.getState()).toMatchObject({
      template: "minimal",
    });
    expect(useConfigStore.getState().dnsYaml).not.toBe("legacy base config");
  });

  it("does not reset the draft when switching to the current scope", async () => {
    const storage = createMemoryStorage();
    const { setConfigDraftUserScope, useConfigStore } = await loadStore(storage);

    setConfigDraftUserScope(null);

    expect(useConfigStore.persist.getOptions().name).toBe("subboost-config:guest");
    expect(mocks.computeGeneratedYamlResult).not.toHaveBeenCalled();
  });

  it("ignores scope switches when browser storage is unavailable", async () => {
    const { setConfigDraftUserScope, useConfigStore } = await loadStore();
    const prevName = useConfigStore.persist.getOptions().name;

    vi.unstubAllGlobals();
    setConfigDraftUserScope("u2");

    expect(useConfigStore.persist.getOptions().name).toBe(prevName);
  });

  it.each(["methods", "getter"])("keeps drafts editable and account scopes isolated when storage %s throws", async (kind) => {
    const storage = createMemoryStorage();
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.mocked(storage[method]).mockImplementation(() => { throw new Error("storage unavailable"); });
    }
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("window", kind === "getter" ? {
      get localStorage() { throw new Error("storage getter unavailable"); },
    } : { localStorage: storage });
    const { useConfigStore, setConfigDraftUserScope } = await import("./config-store");

    expect(useConfigStore.persist.hasHydrated()).toBe(true);
    useConfigStore.getState().setDnsYaml("guest draft");
    expect(useConfigStore.getState().generatedYaml).toBe("yaml:guest draft");
    expect(() => setConfigDraftUserScope("u1")).not.toThrow();
    expect(useConfigStore.persist.getOptions().name).toBe("subboost-config:user:u1");
    expect(useConfigStore.getState().dnsYaml).not.toBe("guest draft");
    useConfigStore.getState().setDnsYaml("user draft");
    setConfigDraftUserScope("u1");
    expect(useConfigStore.getState().generatedYaml).toBe("yaml:user draft");
    setConfigDraftUserScope("u2");
    expect(useConfigStore.getState().dnsYaml).not.toBe("user draft");
    setConfigDraftUserScope(null);
    expect(useConfigStore.persist.getOptions().name).toBe("subboost-config:guest");
    expect(() => useConfigStore.persist.clearStorage()).not.toThrow();
    useConfigStore.getState().setDnsYaml("editable again");
    expect(useConfigStore.getState().generatedYaml).toBe("yaml:editable again");
  });

  it("does not conceal generation errors behind storage failure handling", async () => {
    const { useConfigStore } = await loadStore();
    mocks.computeGeneratedYamlResult.mockImplementationOnce(() => { throw new Error("generation failed"); });

    expect(() => useConfigStore.getState().setDnsYaml("draft")).toThrow("generation failed");
  });
});
