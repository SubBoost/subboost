import { describe, expect, it, vi } from "vitest";
import { createRulesProductApi } from "@subboost/ui/product/api-adapter";
import { resolveRuleSetUrl } from "./use-rule-set-resolution";

describe("resolveRuleSetUrl", () => {
  it.each([["geosite", "domain"], ["geoip", "ipcidr"]])("recognizes /%s/ MRS paths offline", (segment, behavior) => {
    const path = `https://local.subboost.test/${segment}/rules.mrs`;
    const fetchImpl = vi.fn();
    expect(resolveRuleSetUrl(path, createRulesProductApi({ fetchImpl }))).toEqual({ path, name: "rules", behavior });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses the detection API for other MRS paths and preserves the detected format", async () => {
    const path = "https://local.subboost.test/rules.mrs";
    const metadata = { path, name: "rules", format: "mrs", behavior: "ipcidr" };
    const fetchImpl = vi.fn(async () => Response.json(metadata));
    expect(await resolveRuleSetUrl(path, createRulesProductApi({ fetchImpl }))).toEqual(metadata);
    expect(fetchImpl).toHaveBeenCalledWith("/api/rules/detect", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ url: path }),
    }));
  });
});
