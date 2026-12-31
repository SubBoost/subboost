import { describe, expect, it } from "vitest";

import { mergeSubscriptionResponseInfo, normalizeSubscriptionResponseInfo, pickSubscriptionResponseInfoFromHeaders, resolveClientProfileUpdateIntervalSeconds } from "./subscription-response-info";
import { autoUpdateIntervalHoursToSeconds, autoUpdateIntervalSecondsToHours, getAutoUpdateIntervalPolicyMinLabel, getMinAutoUpdateIntervalHours, getMinAutoUpdateIntervalLabel, getMinAutoUpdateIntervalSeconds, resolveAutoUpdateIntervalPolicy } from "./auto-update-interval";

describe("subscription response info helpers", () => {
  it("normalizes response metadata and profile update intervals", () => {
    expect(normalizeSubscriptionResponseInfo(null)).toBeNull();
    expect(normalizeSubscriptionResponseInfo({ upload: -1, download: Number.NaN, total: -5 })).toBeNull();
    expect(normalizeSubscriptionResponseInfo({ "plan-name": "A".repeat(250) })?.planName).toHaveLength(200);
    expect(
      normalizeSubscriptionResponseInfo({
        upload: 1,
        download: 2,
        total: 3,
        expire: 1893456000,
        "profile-web-page-url": "https://203.0.113.26/path\r\nbad",
        "plan-name": " Premium\nPlan ",
      })
    ).toEqual({
      upload: 1,
      download: 2,
      total: 3,
      expire: 1893456000,
      profileWebPageUrl: "https://203.0.113.26/path%20bad",
      planName: "Premium Plan",
    });
    expect(
      normalizeSubscriptionResponseInfo({
        profileWebPageUrl: "https://203.0.113.26/path",
        planName: "Plan",
      })
    ).toMatchObject({
      profileWebPageUrl: "https://203.0.113.26/path",
      planName: "Plan",
    });
    expect(normalizeSubscriptionResponseInfo({ expire: 1, profileWebPageUrl: "file:///secret" })).toBeNull();
    expect(mergeSubscriptionResponseInfo({ planName: "Base" }, { total: 100 })).toEqual({
      planName: "Base",
      total: 100,
    });
    expect(mergeSubscriptionResponseInfo(null, null)).toEqual({});
    expect(pickSubscriptionResponseInfoFromHeaders()).toEqual({});
    expect(
      pickSubscriptionResponseInfoFromHeaders({
        "profile-web-page-url": "https://203.0.113.26/",
        "plan-name": "Plan",
      })
    ).toMatchObject({
      profileWebPageUrl: "https://203.0.113.26/",
      planName: "Plan",
    });
    expect(
      resolveClientProfileUpdateIntervalSeconds({
        cacheExpirySeconds: -1,
        autoUpdateIntervalSeconds: Number.NaN,
        isAdmin: true,
      })
    ).toBe(60 * 60);
    expect(getMinAutoUpdateIntervalSeconds(false)).toBe(12 * 60 * 60);
    expect(getMinAutoUpdateIntervalHours(true)).toBe(1);
    expect(getMinAutoUpdateIntervalLabel(false)).toBe("12 小时");
    expect(resolveAutoUpdateIntervalPolicy(false)).toEqual({
      defaultHours: 24,
      minHours: 12,
      stepHours: 1,
      requireIntegerHours: true,
    });
    const localPolicy = resolveAutoUpdateIntervalPolicy(false, {
      defaultHours: 12,
      minHours: 0.1,
      stepHours: 0.1,
      requireIntegerHours: false,
    });
    expect(localPolicy).toEqual({
      defaultHours: 12,
      minHours: 0.1,
      stepHours: 0.1,
      requireIntegerHours: false,
    });
    expect(getAutoUpdateIntervalPolicyMinLabel(localPolicy)).toBe("0.1 小时");
    expect(autoUpdateIntervalHoursToSeconds(0.1)).toBe(360);
    expect(autoUpdateIntervalSecondsToHours(360)).toBe(0.1);
    expect(
      resolveClientProfileUpdateIntervalSeconds({
        cacheExpirySeconds: 3600.9,
        autoUpdateIntervalSeconds: 48 * 60 * 60,
        isAdmin: false,
      })
    ).toBe(48 * 60 * 60);
  });
});
