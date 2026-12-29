import { formatNodeNameFromTemplate } from "../node-name-template";
import { buildNodeContentKey, buildScopedNodeIdentityKey } from "../node-identity";
import { getNodeEndpointError } from "../node-endpoint";
import { stripImportedNodeControlFields } from "./imported-node-controls";
import { isSubscriptionInfoNodeName } from "./info-node-name";
import {
  getNodeOriginName,
  getNodeSourceIds,
  makeUniqueName,
  normalizeNodeOriginName,
  ORIGIN_NAME_KEY,
  SOURCE_IDS_KEY,
  withoutNodeSourceIds,
} from "./node-source-state";
import type { ParsedNode } from "../types/node";

export type SourceRefreshDescriptor = {
  sourceId: string;
  currentTag?: string;
  currentNameTemplate?: string;
  lastTag?: string;
  lastNameTemplate?: string;
  treatAsNewSource?: boolean;
  smartNodeMatchingEnabled?: boolean;
  deletedNodes?: DeletedNodeDescriptor[];
};

export type MergeSourceNodesResult = {
  nodes: ParsedNode[];
  renameMap: Map<string, string>;
};

export type DeletedNodeDescriptor = {
  originName?: unknown;
  name?: unknown;
  node?: ParsedNode;
};

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function isDeletedNodeSnapshot(value: unknown): value is ParsedNode {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const node = value as Record<string, unknown>;
  return Boolean(normalizeOptionalString(node.name) && normalizeOptionalString(node.type) && !getNodeEndpointError(node));
}

/** Index deletions once per batch. A detailed record supersedes its coarse origin marker. */
export function createDeletedNodeMatcher(
  nodes: ParsedNode[],
  deletedNodeNames: string[],
  deletedNodes: DeletedNodeDescriptor[] = [],
  options: Partial<Pick<SourceRefreshDescriptor, "sourceId" | "lastTag" | "lastNameTemplate">> & {
    saved?: boolean;
    stateNodes?: ParsedNode[];
  } = {}
) {
  const coarse = new Set(deletedNodeNames.map(normalizeOptionalString).filter((name) => name !== undefined));
  const exact = new Map<string, Set<string>>();
  const displays = new Map<string, Set<string>>();
  for (const item of Array.isArray(deletedNodes) ? deletedNodes : []) {
    const snapshot = isDeletedNodeSnapshot(item?.node) ? item.node : undefined;
    const origin = normalizeOptionalString(item?.originName) ??
      (snapshot && normalizeOptionalString(snapshot[ORIGIN_NAME_KEY] ?? snapshot.name));
    if (!origin) continue;
    const name = normalizeOptionalString(item.name);
    if (snapshot) {
      const key = buildScopedNodeIdentityKey(origin, snapshot);
      const ids = getNodeSourceIds(snapshot);
      const previous = exact.get(key);
      // An empty set represents a snapshot with no known source.
      if (!previous || !ids.length) {
        exact.set(key, new Set(ids));
      } else if (previous.size) {
        for (const id of ids) previous.add(id);
      }
    } else if (name) {
      const names = displays.get(origin) ?? new Set<string>();
      names.add(name);
      displays.set(origin, names);
    } else continue;
    coarse.delete(origin);
  }

  if (!coarse.size && !exact.size && !displays.size) return () => false;
  const counts = new Map<string, number>();
  const survivingKeys = new Set<string>();
  const countOrigin = (node: ParsedNode) => {
    const origin = getNodeOriginName(node).trim();
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  };
  if (coarse.size || displays.size) {
    // A one-source refresh can still have same-origin siblings in other sources.
    if (options.sourceId && options.stateNodes) {
      for (const node of options.stateNodes) {
        const ids = getNodeSourceIds(node);
        const origin = getNodeOriginName(node).trim();
        const names = displays.get(origin);
        if (ids.length && !ids.includes(options.sourceId)) {
          if (!names) countOrigin(node);
          continue;
        }
        // The provider can reuse the removed display name for a surviving connection.
        const display = normalizeOptionalString(node.name);
        if (names && display && !names.has(display)) {
          survivingKeys.add(buildScopedNodeIdentityKey(origin, node));
        }
      }
    }
    // An old display marker can only identify a single remaining candidate.
    for (const node of nodes) {
      if (survivingKeys.size && survivingKeys.has(buildScopedNodeIdentityKey(getNodeOriginName(node), node))) continue;
      countOrigin(node);
    }
  }

  return (node: ParsedNode): boolean => {
    const origin = getNodeOriginName(node).trim();
    if (exact.size || survivingKeys.size) {
      const key = buildScopedNodeIdentityKey(origin, node);
      const deletedIds = exact.get(key);
      if (deletedIds) {
        const ids = options.sourceId ? [options.sourceId] : getNodeSourceIds(node);
        if (!deletedIds.size || ids.every((id) => deletedIds.has(id))) return true;
      }
      if (survivingKeys.has(key)) return false;
    }
    const names = displays.get(origin);
    if (!names && !coarse.size) return false;
    const display = normalizeOptionalString(node.name);
    // Only a saved list has the final unique display names for duplicate origins.
    const ambiguous = (counts.get(origin) ?? 0) > 1;
    if ((!ambiguous || options.saved) && display && names?.has(display)) return true;
    if (ambiguous) return false;
    if (coarse.has(origin)) return true;
    if (!options.sourceId) return false;
    if (display && coarse.has(display)) return true;
    const previous = formatNodeNameFromTemplate({
      originName: origin, tag: options.lastTag, template: options.lastNameTemplate,
    });
    return Boolean(previous && (coarse.has(previous) || names?.has(previous)));
  };
}

export function prepareSourceParsedNodes(
  nodes: ParsedNode[],
  descriptor: Pick<SourceRefreshDescriptor, "currentTag" | "currentNameTemplate">
): ParsedNode[] {
  const tag = normalizeOptionalString(descriptor.currentTag);
  const template = normalizeOptionalString(descriptor.currentNameTemplate);

  return nodes.map((node) => {
    const sanitizedNode = stripImportedNodeControlFields(node);
    const record = sanitizedNode as unknown as Record<string, unknown>;
    const originName = getNodeOriginName(sanitizedNode).trim();

    const displayName = formatNodeNameFromTemplate({
      originName,
      tag,
      template,
    });

    return ({
      ...record,
      name: displayName || originName,
      [ORIGIN_NAME_KEY]: originName,
    } as unknown as ParsedNode);
  });
}

export function detachSourceNodesFromState(
  stateNodes: ParsedNode[],
  sourceId: string
): MergeSourceNodesResult {
  const removed = new Set([sourceId]);
  const nextNodes: ParsedNode[] = [];

  for (const rawNode of stateNodes) {
    const node = normalizeNodeOriginName(rawNode);
    const next = withoutNodeSourceIds(node, removed);
    if (next) nextNodes.push(next);
  }

  return { nodes: nextNodes, renameMap: new Map<string, string>() };
}

export function mergeParsedSourceNodes(
  stateNodes: ParsedNode[],
  parsedNodes: ParsedNode[],
  deletedNodeNames: string[],
  descriptor: SourceRefreshDescriptor
): MergeSourceNodesResult {
  const sourceId = descriptor.sourceId;
  const lastTag = normalizeOptionalString(descriptor.lastTag);
  const lastNameTemplate = normalizeOptionalString(descriptor.lastNameTemplate);
  const treatAsNewSource = descriptor.treatAsNewSource === true;
  const smartNodeMatchingEnabled = descriptor.smartNodeMatchingEnabled !== false;

  const originOf = (node: ParsedNode) => getNodeOriginName(node).trim() || node.name;
  const keyOf = (node: ParsedNode) => buildScopedNodeIdentityKey(originOf(node), node);

  const mergeUnique = (map: Map<string, string | null>, key: string, value: string) => {
    const existed = map.get(key);
    if (existed === undefined) {
      map.set(key, value);
      return;
    }
    if (existed === value || existed === null) return;
    map.set(key, null);
  };

  const isDeleted = createDeletedNodeMatcher(parsedNodes, deletedNodeNames, descriptor.deletedNodes, {
    sourceId, lastTag, lastNameTemplate, stateNodes,
  });

  const freshOrdered: ParsedNode[] = [];
  const freshSeenKeys = new Set<string>();
  const freshOriginNames = new Set<string>();
  const freshByOrigin = new Map<string, ParsedNode[]>();
  const freshKeyToOriginName = new Map<string, string | null>();
  const freshKeyWithoutServerToOriginName = new Map<string, string | null>();
  const freshKeyWithoutServerPortToOriginName = new Map<string, string | null>();
  const freshKeyWithoutAddressToOriginName = new Map<string, string | null>();
  let hasSplitConnections = false;

  for (const rawNode of parsedNodes) {
    const node = normalizeNodeOriginName(rawNode);
    const origin = originOf(node);
    if (!origin) continue;
    if (isDeleted(node)) continue;

    const key = keyOf(node);
    if (freshSeenKeys.has(key)) continue;
    freshSeenKeys.add(key);

    freshOrdered.push(node);
    freshOriginNames.add(origin);
    const list = freshByOrigin.get(origin) ?? [];
    list.push(node);
    freshByOrigin.set(origin, list);
    const contentKey = buildNodeContentKey(node);
    mergeUnique(freshKeyToOriginName, contentKey, origin);
    hasSplitConnections ||= freshKeyToOriginName.get(contentKey) === null;
    mergeUnique(freshKeyWithoutServerToOriginName, buildNodeContentKey(node, { ignoreServer: true }), origin);
    mergeUnique(
      freshKeyWithoutServerPortToOriginName,
      buildNodeContentKey(node, { ignoreServer: true, ignorePort: true }),
      origin
    );
    mergeUnique(
      freshKeyWithoutAddressToOriginName,
      buildNodeContentKey(node, {
        ignoreServer: true,
        ignorePort: true,
        ignoreSni: true,
        ignoreServername: true,
      }),
      origin
    );
  }

  const connectionSplitOrigins = new Map<string, string>();
  const reservedSplitOrigins = new Set<string>();
  if (hasSplitConnections && smartNodeMatchingEnabled && !treatAsNewSource) {
    const storedByContent = new Map<string, ParsedNode | null>();
    const storedOrigins = new Set<string>();
    for (const node of stateNodes) {
      const sourceIds = getNodeSourceIds(node);
      if (sourceIds.length > 0 && !sourceIds.includes(sourceId)) continue;
      storedOrigins.add(originOf(node));
      storedOrigins.add(node.name.trim());
      const key = buildNodeContentKey(node);
      storedByContent.set(key, storedByContent.has(key) || sourceIds.length !== 1 ? null : node);
    }

    for (const node of freshOrdered) {
      const key = buildNodeContentKey(node);
      // Older imports kept one name per connection. Migrate that one binding
      // to the first free origin only when the connection matches exactly.
      if (freshKeyToOriginName.get(key) !== null || connectionSplitOrigins.has(key)) continue;
      const stored = storedByContent.get(key);
      const origin = originOf(node);
      if (!stored || freshOriginNames.has(originOf(stored)) || freshOriginNames.has(stored.name.trim())) continue;
      if (isSubscriptionInfoNodeName(origin) || isSubscriptionInfoNodeName(originOf(stored))) continue;
      if (storedOrigins.has(origin) || freshByOrigin.get(origin)?.length !== 1) continue;
      connectionSplitOrigins.set(key, origin);
      reservedSplitOrigins.add(origin);
    }
  }

  const resolve = (value: string | null | undefined) =>
    typeof value === "string" && value.trim() ? value.trim() : null;

  const inferMatchingOriginName = (node: ParsedNode): string | null => {
    if (!smartNodeMatchingEnabled) return null;

    const inferred =
      resolve(freshKeyToOriginName.get(buildNodeContentKey(node))) ??
      resolve(freshKeyWithoutServerToOriginName.get(buildNodeContentKey(node, { ignoreServer: true }))) ??
      resolve(
        freshKeyWithoutServerPortToOriginName.get(
          buildNodeContentKey(node, { ignoreServer: true, ignorePort: true })
        )
      ) ??
      resolve(
        freshKeyWithoutAddressToOriginName.get(
          buildNodeContentKey(node, {
            ignoreServer: true,
            ignorePort: true,
            ignoreSni: true,
            ignoreServername: true,
          })
        )
      );
    return inferred && freshOriginNames.has(inferred) ? inferred : null;
  };

  const isUserRenamed = (nodeName: string, originName: string) => {
    if (treatAsNewSource) return false;
    const previousAutoName = formatNodeNameFromTemplate({
      originName,
      tag: lastTag,
      template: lastNameTemplate,
    });
    return nodeName !== previousAutoName;
  };

  const hasExplicitOriginName = (node: ParsedNode): boolean => {
    const record = node as unknown as Record<string, unknown>;
    return typeof record[ORIGIN_NAME_KEY] === "string" && String(record[ORIGIN_NAME_KEY]).trim().length > 0;
  };

  const resolveOriginName = (
    node: ParsedNode,
    options: { allowDisplayNameFallback: boolean; sourceLinked?: boolean }
  ): string | null => {
    const record = node as unknown as Record<string, unknown>;
    const originRaw =
      typeof record[ORIGIN_NAME_KEY] === "string" && String(record[ORIGIN_NAME_KEY]).trim()
        ? String(record[ORIGIN_NAME_KEY]).trim()
        : "";

    if (originRaw && freshOriginNames.has(originRaw)) return originRaw;
    const splitOrigin = options.sourceLinked && connectionSplitOrigins.size > 0
      ? connectionSplitOrigins.get(buildNodeContentKey(node))
      : undefined;
    if (splitOrigin) return splitOrigin;
    const inferred = inferMatchingOriginName(node);
    if (inferred && !reservedSplitOrigins.has(inferred)) return inferred;

    const candidate = (node.name || "").trim();
    if (options.allowDisplayNameFallback && candidate && freshOriginNames.has(candidate)) {
      const sameTypeExists = freshOrdered.some((item) => originOf(item) === candidate && item.type === node.type);
      if (sameTypeExists) return candidate;
    }

    return originRaw ? originRaw : null;
  };

  const buildNextSourceIds = (existingSourceIds: string[]): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (raw: string) => {
      const sid = (raw || "").trim();
      if (!sid || seen.has(sid)) return;
      seen.add(sid);
      out.push(sid);
    };
    for (const id of existingSourceIds) push(id);
    push(sourceId);
    return out;
  };

  const mergeNodeWithFresh = (params: {
    stored: ParsedNode;
    fresh: ParsedNode;
    originName: string;
    desiredName: string;
    extraSourceIds: string[];
  }): ParsedNode => {
    const storedRecord = params.stored as unknown as Record<string, unknown>;
    const freshRecord = params.fresh as unknown as Record<string, unknown>;
    const preservedExtra = Object.fromEntries(
      Object.entries(storedRecord).filter(
        ([key]) => key.startsWith("_") && key !== ORIGIN_NAME_KEY && key !== SOURCE_IDS_KEY
      )
    );

    return ({
      ...freshRecord,
      ...preservedExtra,
      name: params.desiredName,
      [ORIGIN_NAME_KEY]: params.originName,
      [SOURCE_IDS_KEY]: buildNextSourceIds(params.extraSourceIds),
    } as unknown as ParsedNode);
  };

  const consumedFreshKeys = new Set<string>();
  // Reserve exact connections before assigning the remaining siblings by order.
  const reservedFresh = new Map<string, ParsedNode>();
  // A provider may swap names, or reuse an old name in a batch rename.
  // Reserve unambiguous connections before any name-based match consumes them.
  const renamedConnections = new Map<ParsedNode, ParsedNode>();
  if (smartNodeMatchingEnabled && !treatAsNewSource) {
    const uniqueStored = new Map<string, ParsedNode | null>();
    for (const stored of stateNodes) {
      if (!getNodeSourceIds(stored).includes(sourceId)) continue;
      const key = buildNodeContentKey(stored);
      uniqueStored.set(key, uniqueStored.has(key) ? null : stored);
    }
    for (const [key, stored] of uniqueStored) {
      if (!stored) continue;
      const origin = freshKeyToOriginName.get(key);
      if (!origin || origin === originOf(stored) || isSubscriptionInfoNodeName(origin) ||
        isSubscriptionInfoNodeName(originOf(stored))) continue;
      const matches = freshByOrigin.get(origin);
      if (matches?.length !== 1) continue;
      renamedConnections.set(stored, matches[0]);
      freshByOrigin.delete(origin);
    }
  }
  if (freshOrdered.length > freshByOrigin.size || descriptor.deletedNodes?.length) {
    const storedKeys = new Set<string>();
    for (const stored of stateNodes) {
      const ids = getNodeSourceIds(stored);
      if (!ids.length || ids.includes(sourceId)) storedKeys.add(keyOf(stored));
    }
    for (const [origin, list] of freshByOrigin) {
      const remaining = list.filter((fresh) => {
        const key = keyOf(fresh);
        if (!storedKeys.has(key)) return true;
        reservedFresh.set(key, fresh);
        return false;
      });
      freshByOrigin.set(origin, remaining);
    }
  }
  const originConsumed = new Map<string, number>();
  const takeFresh = (originName: string, stored: ParsedNode): ParsedNode | null => {
    if (reservedFresh.size && originOf(stored) === originName) {
      const key = keyOf(stored);
      const reserved = reservedFresh.get(key);
      if (reserved) {
        reservedFresh.delete(key);
        consumedFreshKeys.add(key);
        return reserved;
      }
    }
    const list = freshByOrigin.get(originName);
    if (!list || list.length === 0) return null;
    const idx = originConsumed.get(originName) ?? 0;
    if (idx >= list.length) return null;
    originConsumed.set(originName, idx + 1);
    const fresh = list[idx];
    consumedFreshKeys.add(keyOf(fresh));
    return fresh;
  };

  const removed = new Set([sourceId]);
  const baseNodes: ParsedNode[] = [];
  const baseOldNames: Array<string | null> = [];
  const baseFixed: boolean[] = [];
  let hadExistingSourceNodes = false;

  const pushPlanned = (node: ParsedNode, oldName: string | null, fixedName: boolean) => {
    baseNodes.push(node);
    baseOldNames.push(oldName);
    baseFixed.push(fixedName);
  };

  for (const rawNode of stateNodes) {
    const explicitOriginName = hasExplicitOriginName(rawNode);
    const node = normalizeNodeOriginName(rawNode);
    const sourceIds = getNodeSourceIds(node);
    const allowDisplayNameFallback = smartNodeMatchingEnabled || !explicitOriginName;

    if (sourceIds.includes(sourceId)) {
      hadExistingSourceNodes = true;
      const previousOriginName = originOf(node);
      const renamed = renamedConnections.get(rawNode);
      const originName = renamed ? originOf(renamed) :
        resolveOriginName(node, { allowDisplayNameFallback, sourceLinked: true }) ?? previousOriginName;
      const fresh = renamed ?? (originName ? takeFresh(originName, node) : null);
      if (renamed) consumedFreshKeys.add(keyOf(renamed));

      const base = withoutNodeSourceIds(node, removed);
      if (!fresh) {
        if (base) pushPlanned(base, base.name, true);
        continue;
      }

      const keepUserName = previousOriginName ? isUserRenamed(node.name, previousOriginName) : false;
      const desiredName = keepUserName ? node.name : fresh.name;
      const extraIds = base ? getNodeSourceIds(base) : sourceIds.filter((id) => id !== sourceId);

      const merged = mergeNodeWithFresh({
        stored: node,
        fresh,
        originName: originName || originOf(fresh),
        desiredName,
        extraSourceIds: extraIds,
      });
      pushPlanned(merged, node.name, keepUserName);
      continue;
    }

    if (sourceIds.length === 0 && freshOriginNames.size > 0) {
      const originName = resolveOriginName(node, { allowDisplayNameFallback });
      if (originName && freshOriginNames.has(originName)) {
        hadExistingSourceNodes = true;
        const fresh = takeFresh(originName, node);
        if (!fresh) {
          continue;
        }

        const keepUserName = isUserRenamed(node.name, originName);
        const desiredName = keepUserName ? node.name : fresh.name;
        const merged = mergeNodeWithFresh({
          stored: node,
          fresh,
          originName,
          desiredName,
          extraSourceIds: [],
        });
        pushPlanned(merged, node.name, keepUserName);
        continue;
      }
    }

    pushPlanned(node, node.name, true);
  }

  const baseKeyToIndex = new Map<string, number>();
  baseNodes.forEach((node, idx) => baseKeyToIndex.set(keyOf(node), idx));

  const newNodes: ParsedNode[] = [];
  for (const node of freshOrdered) {
    const key = keyOf(node);
    if (consumedFreshKeys.has(key)) continue;

    const existingIndex = smartNodeMatchingEnabled ? baseKeyToIndex.get(key) : undefined;
    if (existingIndex !== undefined) {
      const existing = baseNodes[existingIndex];
      baseNodes[existingIndex] = mergeNodeWithFresh({
        stored: existing,
        fresh: node,
        originName: originOf(node),
        desiredName: existing.name,
        extraSourceIds: getNodeSourceIds(existing),
      });
      continue;
    }

    const record = node as unknown as Record<string, unknown>;
    const originName = originOf(node);
    newNodes.push(
      ({
        ...record,
        [ORIGIN_NAME_KEY]: originName,
        [SOURCE_IDS_KEY]: [sourceId],
      } as unknown as ParsedNode)
    );
  }

  const insertionIndex = (() => {
    if (!hadExistingSourceNodes) return baseNodes.length;
    for (let i = baseNodes.length - 1; i >= 0; i -= 1) {
      if (getNodeSourceIds(baseNodes[i]).includes(sourceId)) return i + 1;
    }
    return baseNodes.length;
  })();

  const combinedNodes =
    newNodes.length > 0
      ? [...baseNodes.slice(0, insertionIndex), ...newNodes, ...baseNodes.slice(insertionIndex)]
      : baseNodes;
  const combinedOldNames =
    newNodes.length > 0
      ? [...baseOldNames.slice(0, insertionIndex), ...new Array(newNodes.length).fill(null), ...baseOldNames.slice(insertionIndex)]
      : baseOldNames;
  const combinedFixed =
    newNodes.length > 0
      ? [...baseFixed.slice(0, insertionIndex), ...new Array(newNodes.length).fill(false), ...baseFixed.slice(insertionIndex)]
      : baseFixed;

  const renameMap = new Map<string, string>();
  const usedNames = new Set<string>();
  const nextNodes = combinedNodes.map((node) => node);

  const setNodeName = (idx: number, nextName: string) => {
    const node = nextNodes[idx];
    if (node.name === nextName) return;
    const record = node as unknown as Record<string, unknown>;
    nextNodes[idx] = ({ ...record, name: nextName } as unknown as ParsedNode);
  };

  for (let i = 0; i < nextNodes.length; i += 1) {
    if (!combinedFixed[i]) continue;
    const desired = nextNodes[i].name;
    const finalName = makeUniqueName(desired, usedNames);
    usedNames.add(finalName);
    setNodeName(i, finalName);
    const oldName = combinedOldNames[i];
    if (oldName && finalName !== oldName) renameMap.set(oldName, finalName);
  }

  for (let i = 0; i < nextNodes.length; i += 1) {
    if (combinedFixed[i]) continue;
    const desired = nextNodes[i].name;
    const finalName = makeUniqueName(desired, usedNames);
    usedNames.add(finalName);
    setNodeName(i, finalName);
    const oldName = combinedOldNames[i];
    if (oldName && finalName !== oldName) renameMap.set(oldName, finalName);
  }

  return { nodes: nextNodes, renameMap };
}
