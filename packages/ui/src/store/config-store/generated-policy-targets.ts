import { loadMihomoYaml } from "@subboost/core/config/yaml-schema";
import { buildPolicyTargetContext } from "@subboost/core/generator/policy-targets";
import { isSubscriptionInfoNode, isSubscriptionInfoNodeName } from "@subboost/core/subscription/info-node-name";
import type { ProxyGroup } from "@subboost/core/types/config";
import type { ParsedNode } from "@subboost/core/types/node";

function namedEntries<T extends { name: string }>(items: unknown[]): T[] {
  return items.filter((item): item is T =>
    item !== null && typeof item === "object" && "name" in item && typeof item.name === "string"
  );
}

export function getGeneratedConfigPreview(yaml: string | undefined, sourceNodes: readonly ParsedNode[] = []) {
  if (!yaml?.trim()) return undefined;
  try {
    const config = loadMihomoYaml(yaml) as Record<string, unknown> | null;
    if (!config) return undefined;
    const groups = config["proxy-groups"];
    const proxies = config.proxies;
    if ((!Array.isArray(groups) && groups !== null) || (!Array.isArray(proxies) && proxies !== null)) return undefined;
    const proxyGroups = namedEntries<ProxyGroup>(groups ?? []);
    const nodes = namedEntries<ParsedNode>(proxies ?? []);
    // The exported YAML omits internal origin names. Match source metadata by exact display name.
    const metadata = new Set(sourceNodes.filter(isSubscriptionInfoNode).map((node) => node.name));
    const policyContext = buildPolicyTargetContext(
      proxyGroups.map((group) => group.name),
      nodes.map((node) => node.name).filter((name) => !metadata.has(name) && !isSubscriptionInfoNodeName(name)),
    );
    return { nodes, proxyGroups, policyContext };
  } catch {
    return undefined;
  }
}

/** Read the exact targets and fallback of the configuration currently shown to the user. */
export function getGeneratedPolicyTargetContext(yaml: string | undefined, sourceNodes?: readonly ParsedNode[]) {
  return getGeneratedConfigPreview(yaml, sourceNodes)?.policyContext;
}
