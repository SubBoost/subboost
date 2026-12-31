// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmDialogHost } from "@subboost/ui/components/ui/confirm-dialog";
import type { WebUpdateStatus } from "@local/lib/web-update";
import { LocalUpdateCard } from "./local-update-card";

const endpoint = "/api/settings/web-update";
const latest = "/api/releases/latest";
const available = {
  currentVersion: "1.0.0", latestVersion: "1.1.0", hasUpdate: true,
  releaseUrl: "https://local.subboost.test/releases/1.1.0",
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(initial: WebUpdateStatus = "idle") {
  const release: {
    currentVersion: string; latestVersion: string | null; hasUpdate: boolean; releaseUrl: string | null;
  } = { ...available };
  const server = {
    status: initial,
    release,
    unavailable: "",
    post: Promise.withResolvers<Response>(),
  };
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if (url === endpoint && options.method === "POST") return server.post.promise;
    if (url === server.unavailable) return new Response(null, { status: 503 });
    if (url === endpoint) return Response.json({ status: server.status });
    if (url === latest) return Response.json(server.release);
    throw new Error("Unexpected request " + url);
  });
  vi.stubGlobal("fetch", request);
  return { server, request };
}

function mount() {
  return render(<><LocalUpdateCard /><ConfirmDialogHost /></>);
}

const action = () => screen.getByRole<HTMLButtonElement>("button", { name: "网页更新" });

async function respond(choice: "开始更新" | "取消") {
  fireEvent.click(action());
  const dialog = screen.getByRole("dialog", { name: "确认更新 SubBoost" });
  expect(dialog.textContent).toContain("先备份数据库");
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: choice }));
  });
}

it("loads both endpoints without caching, then shows manual commands if disabled", async () => {
  const { request } = setup("disabled");
  mount();
  expect(screen.getByRole("status").textContent).toContain("正在检查更新");
  const link = await screen.findByRole("link", { name: "发行说明" });
  expect(link.getAttribute("href")).toBe(available.releaseUrl);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(screen.getByText("subboost update")).toBeTruthy();
  expect(screen.getByText("sudo subboost enable-web-update")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  for (const url of [endpoint, latest]) {
    expect(request).toHaveBeenCalledWith(url, { cache: "no-store", signal: expect.any(AbortSignal) });
  }
});

it("only shows the installed version when current", async () => {
  const { server } = setup();
  server.release = { ...available, hasUpdate: false, latestVersion: null, releaseUrl: null };
  mount();
  await screen.findByText("当前版本 1.0.0");
  expect(screen.queryByText(/可用版本/)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("offers a retry without release notes and respects cancellation", async () => {
  const { server, request } = setup("failed");
  server.release.releaseUrl = null;
  mount();
  await screen.findByText("可用版本 1.1.0");
  expect(screen.getByRole("status").textContent).toContain("更新失败");
  expect(screen.queryByRole("link")).toBeNull();
  await respond("取消");
  expect(request).toHaveBeenCalledTimes(2);
  expect(action().disabled).toBe(false);
});

it.each([endpoint, latest])("shows a loading error on a failed GET %s", async (url) => {
  const { server } = setup();
  server.unavailable = url;
  mount();
  expect((await screen.findByRole("alert")).textContent).toBe("无法加载更新状态，请刷新重试。");
  expect(screen.queryByRole("button")).toBeNull();
});

it("does not fetch releases when mounted during an update", async () => {
  const { request } = setup("running");
  await act(async () => { mount(); });
  expect(screen.getByRole("status").textContent).toContain("正在备份和更新");
  expect(request).toHaveBeenCalledWith(endpoint, expect.objectContaining({ cache: "no-store" }));
  expect(request).not.toHaveBeenCalledWith(latest, expect.anything());
  expect(screen.queryByRole("button")).toBeNull();
});

it.each([202, 409, 503])("handles HTTP %i after confirmation", async (code) => {
  const { request, server } = setup();
  mount();
  await screen.findByText("当前版本 1.0.0");
  expect(action().disabled).toBe(false);
  await respond("开始更新");
  expect(request).toHaveBeenCalledWith(endpoint, { method: "POST" });
  expect(action().disabled).toBe(true);
  server.status = "queued";
  await act(async () => { server.post.resolve(new Response(null, { status: code })); });
  if (code === 503) {
    expect(screen.getByRole("alert").textContent).toBe("无法确认更新请求，请刷新查看状态。");
    expect(action().disabled).toBe(false);
  } else {
    expect(screen.getByRole("status").textContent).toContain("更新已排队");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(action().disabled).toBe(true);
  }
});

it("keeps the action disabled while polling and stops once the update succeeds", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { request, server } = setup();
  const view = mount();
  await screen.findByText("当前版本 1.0.0");
  await respond("开始更新");
  server.status = "queued";
  await act(async () => { server.post.resolve(new Response(null, { status: 202 })); });
  expect(screen.getByRole("status").textContent).toContain("更新已排队");
  expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
  server.unavailable = endpoint;
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(screen.queryByRole("alert")).toBeNull();
  server.unavailable = "";
  server.status = "running";
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(screen.getByRole("status").textContent).toContain("正在备份和更新");
  expect(action().disabled).toBe(true);
  expect(request.mock.calls.filter(([url]) => url === latest)).toHaveLength(1);
  server.status = "succeeded";
  server.release = { ...available, hasUpdate: false, currentVersion: "1.1.0" };
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(screen.getByRole("status").textContent).toBe("更新完成。");
  expect(screen.getByText("当前版本 1.1.0")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  const count = request.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
  expect(request).toHaveBeenCalledTimes(count);
  view.unmount();
  expect(request.mock.lastCall?.[1].signal?.aborted).toBe(true);
});
