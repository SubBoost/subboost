import { beforeEach, describe, expect, it } from "vitest";

import type { ParsedNode } from "@subboost/core/types/node";

import { createHarness, getSourceActionMocks, node, parseResult, resetSourceActionMocks, source } from "./source-actions.test-helpers";

const mocks = getSourceActionMocks();

type DeferredFetchResult = {
  content: string;
  headers: Record<string, string>;
  parseResult: ReturnType<typeof parseResult>;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("createSourceActions", () => {
  beforeEach(resetSourceActionMocks);

  it("discards a pending single-source result after its input fingerprint changes", async () => {
    const pending = deferred<DeferredFetchResult>();
    mocks.fetchUrlContentInBrowser.mockReturnValueOnce(pending.promise);
    const original = source({ id: "s1", type: "url", content: "https://local.subboost.test/old" });
    const { actions, getState } = createHarness({ sources: [original] });

    const running = actions.parseSingleSource("s1");
    actions.setSources([
      { ...getState().sources[0], content: "https://local.subboost.test/new", userinfoUserAgent: "new-agent" },
    ]);
    pending.resolve({ content: "old", headers: {}, parseResult: parseResult([node("Old")]) });
    await running;

    expect(getState().nodes).toEqual([]);
    expect(getState().sources[0]).toMatchObject({
      content: "https://local.subboost.test/new",
      userinfoUserAgent: "new-agent",
      parsing: false,
    });
    expect(getState().sources[0].parsed).not.toBe(true);
  });

  it("discards a pending single-source result after the source is deleted", async () => {
    const pending = deferred<DeferredFetchResult>();
    mocks.fetchUrlContentInBrowser.mockReturnValueOnce(pending.promise);
    const { actions, getState } = createHarness({
      sources: [source({ id: "s1", type: "url", content: "https://local.subboost.test/sub" })],
    });

    const running = actions.parseSingleSource("s1");
    actions.setSources([]);
    pending.resolve({ content: "old", headers: {}, parseResult: parseResult([node("Deleted")]) });
    await running;

    expect(getState().sources).toEqual([]);
    expect(getState().nodes).toEqual([]);
  });

  it("keeps the newest result when two single-source imports finish in reverse order", async () => {
    const first = deferred<DeferredFetchResult>();
    const second = deferred<DeferredFetchResult>();
    mocks.fetchUrlContentInBrowser.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { actions, getState } = createHarness({
      sources: [source({ id: "s1", type: "url", content: "https://local.subboost.test/sub" })],
    });

    const olderRun = actions.parseSingleSource("s1");
    const newerRun = actions.parseSingleSource("s1");
    second.resolve({ content: "new", headers: {}, parseResult: parseResult([node("New")]) });
    await newerRun;
    first.resolve({ content: "old", headers: {}, parseResult: parseResult([node("Old")]) });
    await olderRun;

    expect(getState().nodes.map((item: ParsedNode) => item.name)).toEqual(["New"]);
    expect(getState().sources[0]).toMatchObject({ parsed: true, parsing: false, nodeCount: 1 });
  });

});
