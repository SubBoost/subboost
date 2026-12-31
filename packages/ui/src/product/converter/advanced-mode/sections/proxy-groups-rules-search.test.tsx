// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuleSetInfo } from "@subboost/core/rules/metadata";
import { getRuleDisplayName, replaceRuleProviderBase, useRulesLibrarySearch } from "./proxy-groups-rules-search";

const adapter = vi.hoisted(() => {
  const search = vi.fn<(query: { keyword: string; page: number; size: number; signal?: AbortSignal }) => Promise<unknown>>();
  const total = vi.fn<(signal: AbortSignal) => Promise<number | null>>();
  const interactions = { rulesSearchCompleted: vi.fn() };
  return {
    search, total, interactions,
    rules: {} as { searchRules?: typeof search; getTotalRules?: typeof total },
  };
});
vi.mock("@subboost/ui/product/api-adapter", () => ({ useProductApiAdapter: () => adapter }));
vi.mock("@subboost/ui/product/interactions", () => ({
  useProductInteractionAdapter: () => adapter.interactions,
}));

function rule(id: string): RuleSetInfo {
  return {
    id, name: id, nameZh: "", category: "ai", behavior: "domain", format: "mrs",
    url: `https://local.subboost.test/rules/geosite/${id}.mrs`,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

async function advance(ms = 300) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

function mount() {
  const { result, rerender, unmount } = renderHook(useRulesLibrarySearch);
  const type = (text: string) => { act(() => result.current.setRuleSearchKeyword(text)); };
  const more = async () => { await act(async () => { result.current.handleLoadMore(); }); };
  return { result, type, more, rerender, unmount };
}

const { search, total, interactions: { rulesSearchCompleted: completed } } = adapter;
const first = { items: [rule("a")], totalMatched: 3, totalRules: 100, source: "stale" };

beforeEach(() => {
  vi.useFakeTimers();
  completed.mockClear();
  search.mockReset().mockResolvedValue(first);
  total.mockReset().mockResolvedValue(null);
  adapter.rules = { searchRules: search, getTotalRules: total };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("rule labels and provider paths", () => {
  it("keeps unsupported URLs and replaces only the base of recognized rule paths", () => {
    const base = "https://local.subboost.test/mirror";
    for (const path of ["geosite/media.mrs", "geoip/chat.mrs"]) {
      expect(replaceRuleProviderBase(`https://local.subboost.test/raw/${path}`, base + "///")).toBe(`${base}/${path}`);
    }
    const other = "https://local.subboost.test/raw/list.txt";
    expect(replaceRuleProviderBase(other, base)).toBe(other);
  });

  it("falls back to the identifier and omits duplicate translations", () => {
    const entry = rule("ai");
    expect(getRuleDisplayName({ ...entry, name: "" })).toBe("ai");
    expect(getRuleDisplayName({ ...entry, nameZh: " ai " })).toBe("ai");
    expect(getRuleDisplayName({ ...entry, name: " AI ", nameZh: " 人工智能 " })).toBe("AI（人工智能）");
  });
});

describe("rules search", () => {
  it("preloads the count, debounces the last trimmed input and reports matches across pages", async () => {
    total.mockResolvedValue(99);
    const { result, type } = mount();
    await advance(0);
    expect(total).toHaveBeenCalledTimes(1);
    expect(result.current.totalRules).toBe(99);
    type("ab");
    await advance(299);
    type(" ai ");
    await advance(299);
    expect(search).not.toHaveBeenCalled();
    await advance(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ keyword: "ai", page: 1, size: 50 }));
    expect(result.current).toMatchObject({
      searchResults: first.items, totalRules: 100, totalMatched: 3, rulesSearchSource: "stale",
      canLoadMore: true, rulesSearchLoading: false,
    });
    expect(completed).toHaveBeenCalledWith({ result: "success", resultSource: "stale", resultCount: 3 });
  });

  it("keeps searching after a count failure and counts items when totals are missing", async () => {
    total.mockRejectedValueOnce(new Error("count unavailable"));
    search.mockResolvedValueOnce({ items: [rule("one")], source: "remote" });
    const { result, type } = mount();
    type("one");
    await advance();
    expect(result.current).toMatchObject({
      totalRules: null, totalMatched: null, canLoadMore: false, rulesSearchSource: "remote",
      searchResults: [rule("one")], rulesSearchError: null,
    });
    expect(completed).toHaveBeenCalledWith({ result: "success", resultSource: "remote", resultCount: 1 });
  });

  it("ignores a cancelled count preload when switching adapters", async () => {
    const late = deferred<number>();
    total.mockReturnValueOnce(late.promise);
    const { result, rerender } = mount();
    const signal = total.mock.calls[0][0];
    adapter.rules = { getTotalRules: vi.fn().mockResolvedValue(80) };
    rerender();
    await advance(0);
    expect(signal.aborted).toBe(true);
    await act(async () => { late.resolve(999); });
    expect(result.current.totalRules).toBe(80);
  });

  it("handles missing adapters and resets errors on whitespace", async () => {
    adapter.rules = {};
    const { result, type } = mount();
    type("a");
    await advance();
    expect(result.current).toMatchObject({
      totalRules: null, searchResults: [], rulesSearchError: "规则库接口暂不可用", rulesSearchLoading: false,
    });
    expect(completed).toHaveBeenCalledWith({ result: "error", resultSource: "unknown", resultCount: 0 });
    type("  ");
    expect(result.current.rulesSearchError).toBeNull();
  });

  it("distinguishes malformed responses and failed searches and clears old results", async () => {
    search.mockResolvedValueOnce({ items: "bad", source: "local" })
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce("offline");
    const { result, type } = mount();
    type("empty");
    await advance();
    expect(result.current).toMatchObject({ searchResults: [], totalMatched: null, rulesSearchSource: null });
    expect(completed).toHaveBeenCalledWith({ result: "noResult", resultSource: "unknown", resultCount: 0 });
    type("a");
    await advance();
    expect(result.current.searchResults).toEqual(first.items);
    type("again");
    await advance();
    expect(result.current).toMatchObject({
      searchResults: [], rulesSearchError: "搜索失败", rulesSearchLoading: false, rulesSearchSource: null,
    });
    expect(completed).toHaveBeenLastCalledWith({ result: "error", resultSource: "unknown", resultCount: 0 });
  });

  it("cancels scheduled and pending requests on unmount", async () => {
    const scheduled = mount();
    scheduled.type("scheduled");
    scheduled.unmount();
    await advance();
    expect(search).not.toHaveBeenCalled();

    const pending = deferred<unknown>();
    search.mockReturnValueOnce(pending.promise);
    const active = mount();
    active.type("pending");
    await advance();
    active.unmount();
    expect(search.mock.calls[0][0].signal?.aborted).toBe(true);
    await act(async () => { pending.resolve(first); });
    expect(completed).not.toHaveBeenCalled();
  });

  it.each(["success", "failure"])("ignores an aborted first-page %s while the next query loads", async (outcome) => {
    const late = deferred<unknown>();
    const current = deferred<unknown>();
    search.mockReturnValueOnce(late.promise).mockReturnValueOnce(current.promise);
    const { result, type, more } = mount();
    type("old");
    await advance();
    await more();
    expect(search).toHaveBeenCalledTimes(1);
    type("new");
    await advance();
    expect(search.mock.calls[0][0].signal?.aborted).toBe(true);
    await act(async () => {
      if (outcome === "success") late.resolve(first);
      else late.reject(new Error("too late"));
    });
    expect(completed).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ searchResults: [], rulesSearchError: null, rulesSearchLoading: true });
    await act(async () => { current.resolve({ items: [rule("new")], source: "remote" }); });
    expect(result.current.searchResults).toEqual([rule("new")]);
    expect(completed).toHaveBeenCalledTimes(1);
  });
});

describe("rules pagination", () => {
  it("guards unavailable and busy pages, deduplicates by id and updates metadata", async () => {
    const page = deferred<unknown>();
    search.mockResolvedValueOnce(first).mockReturnValueOnce(page.promise);
    const { result, type, more } = mount();
    await more();
    expect(search).not.toHaveBeenCalled();
    type(" ai ");
    await advance();
    await more();
    expect(result.current.rulesSearchLoadingMore).toBe(true);
    await more();
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: "ai", page: 2, size: 50 }));
    await act(async () => {
      page.resolve({
        items: [rule("a"), null, { id: 3 }, rule("b"), rule("b")],
        totalRules: 200, totalMatched: 2, source: "unavailable",
      });
    });
    expect(result.current).toMatchObject({
      searchResults: [rule("a"), rule("b")], totalRules: 200, totalMatched: 2, rulesSearchSource: "unavailable",
      canLoadMore: false, rulesSearchLoadingMore: false,
    });
    await more();
    expect(search).toHaveBeenCalledTimes(2);
    expect(completed).toHaveBeenCalledTimes(1);
  });

  it("keeps results and metadata for empty or malformed pages and retries a failed page", async () => {
    search.mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ items: [], source: "unknown" })
      .mockResolvedValueOnce({ items: null })
      .mockRejectedValueOnce("offline")
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ items: [rule("b")], source: "remote" });
    const { result, type, more } = mount();
    type("a");
    await advance();
    for (const page of [2, 3]) {
      await more();
      expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ page }));
      expect(result.current).toMatchObject({
        searchResults: first.items, totalRules: 100, totalMatched: 3, rulesSearchSource: "stale",
      });
    }
    for (const message of ["加载失败", "network"]) {
      await more();
      expect(result.current).toMatchObject({
        searchResults: first.items, rulesSearchLoadingMore: false, rulesSearchError: message,
      });
    }
    await more();
    expect(search.mock.calls.map(([query]) => query.page)).toEqual([1, 2, 3, 4, 4, 4]);
    expect(result.current).toMatchObject({
      searchResults: [rule("a"), rule("b")], rulesSearchError: null, rulesSearchSource: "remote",
    });
  });

  it.each(["success", "failure"])("drops a stale page %s without clearing a newer load", async (outcome) => {
    const late = deferred<unknown>();
    const current = deferred<unknown>();
    search.mockResolvedValueOnce(first).mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ ...first, items: [rule("fresh")] }).mockReturnValueOnce(current.promise);
    const { result, type, more } = mount();
    type("old");
    await advance();
    await more();
    type("  ");
    expect(result.current).toMatchObject({
      searchResults: [], rulesSearchError: null, rulesSearchLoading: false, rulesSearchLoadingMore: false,
      totalMatched: null, rulesSearchSource: null, canLoadMore: false, totalRules: 100,
    });
    type("fresh");
    await advance();
    await more();
    expect(search.mock.calls.map(([query]) => query.page)).toEqual([1, 2, 1, 2]);
    await act(async () => {
      if (outcome === "success") late.resolve({ items: [rule("late")], totalRules: 999 });
      else late.reject(new Error("too late"));
    });
    expect(result.current).toMatchObject({
      searchResults: [rule("fresh")], rulesSearchError: null, rulesSearchLoadingMore: true, totalRules: 100,
    });
    await act(async () => { current.resolve({ items: [rule("next")] }); });
    expect(result.current.searchResults).toEqual([rule("fresh"), rule("next")]);
    expect(result.current.rulesSearchLoadingMore).toBe(false);
  });
});
