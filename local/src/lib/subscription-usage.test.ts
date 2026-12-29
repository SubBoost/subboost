import { once } from "node:events";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { buildSubscriptionResponseHeaders, refreshNodeSnapshot } from "@subboost/server-core/subscription";
import { buildSubscriptionFetchCallbacks } from "./subscription-service";

vi.mock("./prisma", () => ({ prisma: {} }));
vi.mock("./source-import-settings", () => ({ getAllowUnsafeSubscriptionSources: async () => true }));

const usage = "upload=1024; download=3072; total=214748364800; expire=1900000000";
const node = "{name: A, type: ss, server: local.subboost.test, port: 443, cipher: aes-128-gcm, password: fixture}";

describe("subscription usage over HTTP", () => {
  it.each(["automatic", "same URL", "custom UA", "provider"])("counts one source once with %s", async (mode) => {
    const requests: string[] = [];
    const server = createServer((req, res) => {
      const ua = req.headers["user-agent"];
      requests.push(req.method === "HEAD" ? `HEAD ${ua}` : "GET");
      if (req.method === "HEAD" || ua?.startsWith("v2rayN/")) res.setHeader("Subscription-Userinfo", usage);
      const extra = ua?.startsWith("mihomo/") ? ", " + node.replace("name: A", "name: B").replace("443", "8443") : "";
      res.end(`proxies: [${node}${extra}]`);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing listener");
      const content = `http://127.0.0.1:${address.port}/sub`;
      const provider = mode === "provider";
      const snapshot = await refreshNodeSnapshot({
        config: {
          sources: [{
            id: "source", type: "url", content, useProxyProviders: provider,
            userinfoUrl: mode === "same URL" ? content : undefined,
            userinfoUserAgent: provider || mode === "custom UA" ? "Usage" : undefined,
          }],
        },
        urls: [], storedNodes: [], ...buildSubscriptionFetchCallbacks(),
      });
      const headers = buildSubscriptionResponseHeaders("Example", snapshot.subscriptionInfo, { isAdmin: true });
      expect(headers["subscription-userinfo"]).toBe(usage);
      expect(snapshot.savedSources[0].subscriptionUserInfo).toEqual(snapshot.subscriptionInfo);
      expect(snapshot.nodes).toHaveLength(provider ? 0 : 2);
      expect(requests.filter((request) => request === "GET")).toHaveLength(provider ? 0 : 4);
      expect(requests.filter((request) => request !== "GET")).toEqual(
        mode === "automatic" ? [] : [mode === "same URL" ? expect.stringMatching(/^HEAD v2rayN\//) : "HEAD Usage"]
      );
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});
