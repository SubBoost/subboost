import { readJsonResponse } from "@subboost/ui/product/client-response";
import type { Subscription } from "./dashboard-types";

export async function duplicateSubscription(endpoint: string, id: string): Promise<Subscription> {
  const response = await fetch(`${endpoint}?duplicate=${encodeURIComponent(id)}`, { method: "POST" });
  const data = await readJsonResponse<{ subscription: Subscription }>(response, "复制失败");
  return data.subscription;
}
