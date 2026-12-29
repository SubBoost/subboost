import { buildDefaultUserConfig } from "../config/defaults";
import { withBuiltinPolicyTargets } from "../generator/policy-targets";
import type { ParsedNode } from "../types/node";
import { getValidDialerRelayGroupNames } from "./dialer-relay-group-names";

export type NodeNameRenameMap = ReadonlyMap<string, string> | Readonly<Record<string, string>>;

type ReconcileNodeNameReferencesOptions = {
  // Refresh supplies the full snapshot for pruning. A manual rename leaves unrelated references intact.
  nodes?: ParsedNode[];
  renameMap?: NodeNameRenameMap;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toRenameMap(value?: NodeNameRenameMap): Map<string, string> {
  const entries = value instanceof Map ? value.entries() : Object.entries(value ?? {});
  const out = new Map<string, string>();
  for (const [rawFrom, rawTo] of entries) {
    const from = rawFrom.trim();
    const to = rawTo.trim();
    if (!from || !to || from === to) continue;
    out.set(from, to);
  }
  return out;
}

// Each map represents simultaneous renames. Only follow a name across distinct refresh steps.
export function composeNodeNameRenameMaps(
  existing?: NodeNameRenameMap,
  next?: NodeNameRenameMap
): Map<string, string> {
  const existingMap = toRenameMap(existing);
  const nextMap = toRenameMap(next);
  const out = new Map<string, string>();

  for (const [from, to] of existingMap) {
    const resolved = nextMap.get(to) ?? to;
    if (from !== resolved) out.set(from, resolved);
  }
  for (const [from, to] of nextMap) {
    if (!existingMap.has(from)) out.set(from, to);
  }

  return out;
}

type ResolveNodeName = (name: string) => string | undefined;

function remapNameList(
  value: unknown,
  resolve: ResolveNodeName,
  availableNames: ReadonlySet<string> | undefined,
  options: { keepDirect?: boolean; preservedNames?: ReadonlySet<string> } = {}
): unknown {
  if (!Array.isArray(value)) return value;
  const out: unknown[] = [];
  const seenNames = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") {
      out.push(item);
      continue;
    }
    const name = item.trim();
    if (!name) continue;
    if (options.keepDirect && name === "DIRECT") {
      if (!seenNames.has(name)) out.push(name);
      seenNames.add(name);
      continue;
    }
    if (options.preservedNames?.has(name)) {
      if (!seenNames.has(name)) out.push(name);
      seenNames.add(name);
      continue;
    }
    const nextName = resolve(name);
    if (!nextName || (availableNames && !availableNames.has(nextName)) || seenNames.has(nextName)) continue;
    seenNames.add(nextName);
    out.push(nextName);
  }
  return out;
}

function remapAdvancedMemberList(
  value: unknown,
  resolve: ResolveNodeName,
  availableNames?: ReadonlySet<string>
): unknown {
  if (!Array.isArray(value)) return value;
  const out: unknown[] = [];
  const seenNodeNames = new Set<string>();
  for (const item of value) {
    if (!isRecord(item) || item.kind !== "node" || typeof item.name !== "string") {
      out.push(item);
      continue;
    }
    const nextName = resolve(item.name.trim());
    if (!nextName || (availableNames && !availableNames.has(nextName)) || seenNodeNames.has(nextName)) continue;
    seenNodeNames.add(nextName);
    out.push(nextName === item.name ? item : { ...item, name: nextName });
  }
  return out;
}

function remapAdvanced(
  value: unknown,
  resolve: ResolveNodeName,
  availableNames?: ReadonlySet<string>
): unknown {
  if (!isRecord(value)) return value;
  const advanced = { ...value };
  for (const key of ["extraMembers", "excludedMembers", "memberOrder"]) {
    if (Object.hasOwn(value, key)) advanced[key] = remapAdvancedMemberList(value[key], resolve, availableNames);
  }
  return advanced;
}

function remapListenerPorts(
  value: unknown,
  resolve: ResolveNodeName,
  availableNames?: ReadonlySet<string>
): unknown {
  if (!isRecord(value)) return value;
  const ports = new Map<string, number>();
  for (const [name, port] of Object.entries(value)) {
    const nextName = resolve(name);
    if (!nextName || (availableNames && !availableNames.has(nextName))) continue;
    if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) continue;
    ports.set(nextName, port);
  }
  return Object.fromEntries(ports);
}

export function reconcileNodeNameReferences<T extends object>(
  config: T,
  options: ReconcileNodeNameReferencesOptions
): T {
  const rawConfig = config as Record<string, unknown>;
  const renameMap = toRenameMap(options.renameMap);
  // An old reference at the destination belongs to a different node. In a swap both names have a source.
  const destinations = new Set(renameMap.values());
  const resolve: ResolveNodeName = (name) => renameMap.get(name) ?? (destinations.has(name) ? undefined : name);
  const availableNames = options.nodes && new Set(options.nodes.map((node) => node.name.trim()).filter(Boolean));
  const template =
    rawConfig.template === "minimal" || rawConfig.template === "standard" || rawConfig.template === "full"
      ? rawConfig.template
      : "standard";
  const validRelayGroupNames = getValidDialerRelayGroupNames(rawConfig, {
    defaultEnabledGroups: buildDefaultUserConfig(template).enabledGroups,
  });

  const listenerPorts = remapListenerPorts(rawConfig.listenerPorts, resolve, availableNames);

  const dialerProxyGroups = Array.isArray(rawConfig.dialerProxyGroups)
    ? rawConfig.dialerProxyGroups.map((rawGroup) => {
        if (!isRecord(rawGroup)) return rawGroup;
        return {
          ...rawGroup,
          relayNodes: remapNameList(rawGroup.relayNodes, resolve, availableNames, {
            keepDirect: true,
            preservedNames: validRelayGroupNames,
          }),
          targetNodes: remapNameList(rawGroup.targetNodes, resolve, availableNames),
        };
      })
    : rawConfig.dialerProxyGroups;

  const policyNames = new Set(withBuiltinPolicyTargets([...validRelayGroupNames]));
  for (const groups of [rawConfig.dialerProxyGroups, rawConfig.customProxyGroups]) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (isRecord(group) && typeof group.name === "string") policyNames.add(group.name.trim());
    }
  }

  return {
    ...rawConfig,
    ...(renameMap.size > 0 && Array.isArray(rawConfig.customRules) && {
      customRules: rawConfig.customRules.map((rule) => {
        if (!isRecord(rule) || typeof rule.target !== "string") return rule;
        const name = rule.target.trim();
        const target = renameMap.get(name);
        return target && !policyNames.has(name) ? { ...rule, target } : rule;
      }),
    }),
    ...(Object.hasOwn(rawConfig, "listenerPorts") ? { listenerPorts } : {}),
    ...(Object.hasOwn(rawConfig, "dialerProxyGroups") ? { dialerProxyGroups } : {}),
    ...(isRecord(rawConfig.proxyGroupAdvanced) && {
      proxyGroupAdvanced: Object.fromEntries(
        Object.entries(rawConfig.proxyGroupAdvanced).map(([id, advanced]) =>
          [id, remapAdvanced(advanced, resolve, availableNames)]
        )
      ),
    }),
    // Custom group overrides can refer to temporarily absent nodes.
    ...(renameMap.size > 0 && Array.isArray(rawConfig.customProxyGroups) && {
      customProxyGroups: rawConfig.customProxyGroups.map((group) =>
        isRecord(group) && isRecord(group.advanced)
          ? { ...group, advanced: remapAdvanced(group.advanced, resolve) }
          : group
      ),
    }),
  } as T;
}
