import { test as base, expect, type Locator, type Page } from "@playwright/test";

export { expect };
export const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });

export const sourceUrl = "https://local.subboost.test/source";
export const yaml = "proxies:\n  - {name: DemoNode, type: trojan, server: 203.0.113.10, port: 443, password: example}\n";
export const link = { id: "sub1", token: "example", subscriptionUrl: "https://local.subboost.test/api/subscriptions/example/config.yaml" };
const createdAt = "2026-01-01T00:00:00Z";
const account = {
  id: "u1", username: "tester", name: "tester", active: true,
  saveRequirementSatisfied: true, accounts: [], trustLevel: 4,
  createdAt, updatedAt: createdAt, subscriptionCount: 1, templateCount: 0,
  quota: { maxSubscriptions: 10, maxNodesPerSubscription: 100,
    maxCustomTemplates: 10, maxImportSourcesPerType: 10, canUseSubscriptionLink: true },
};

export const test = base.extend<{ api: { saved: Record<string, unknown>; requests: string[] } }>({
  api: [async ({ page, baseURL }, use) => {
    const api = { saved: { name: "Demo Plan", urls: [sourceUrl], nodes: [{ name: "DemoNode", type: "trojan",
      server: "203.0.113.10", port: 443, password: "example" }] } as Record<string, unknown>, requests: [] as string[] };
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== baseURL) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const key = req.method() + " " + url.pathname;
      api.requests.push(key);
      const reply = (json: unknown) => route.fulfill({ json });
      const subscription = { ...api.saved, ...link, createdAt, lastUpdatedAt: null, lastAccessedAt: null,
        isPrimary: true, smartNodeMatchingEnabled: true,
        autoUpdateState: { disabledAt: null, disabledReason: null, externalFailureCount: 0, nodeQuotaFailureCount: 0 } };
      switch (key) {
        case "GET /api/auth/me": return reply({ authenticated: true, setupRequired: false, user: account });
        case "GET /api/releases/latest": return reply({ hasUpdate: false });
        case "GET /api/rules/search": return reply({ results: [], total: 0 });
        case "GET /api/templates": return reply({ templates: [] });
        case "POST /api/source-import":
          expect(req.postDataJSON().url).toBe(sourceUrl);
          return reply({ content: yaml, headers: {} });
        case "POST /api/subscriptions":
        case "PUT /api/subscriptions/sub1":
          api.saved = req.postDataJSON();
          return reply({ subscription: link });
        case "GET /api/subscriptions": return reply({ subscriptions: [subscription] });
        case "GET /api/subscriptions/sub1": return reply({ subscription });
        case "POST /api/subscriptions/sub1/refresh":
          return reply({ refreshableSourceCount: 1, refreshedSourceCount: 1, nodeCount: 1 });
        case "GET /api/subscriptions/example/config.yaml":
          return route.fulfill({ body: yaml, contentType: "application/yaml" });
        default:
          errors.push(key);
          return route.fulfill({ status: 404 });
      }
    });
    await use(api);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

export async function openForm(page: Page) {
  await page.goto("/");
  const source = page.getByRole("group", { name: "导入源类型" }).first();
  await button(source, "表单节点").click();
  await button(page, "添加节点").click();
  const d = page.getByRole("dialog", { name: "添加节点" });
  await expect(d).toBeVisible();
  return d;
}
