// @vitest-environment happy-dom
import { createElement, StrictMode, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasAuthConfigHandoff } from "@subboost/ui/store/config-store/auth-handoff";
import { LocalLogin } from "./local-login";

vi.mock("next/image", () => ({
  default: (props: ComponentProps<"img">) => createElement("img", props),
}));
vi.mock("next/link", () => ({
  default: (props: ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@subboost/ui/store/config-store/auth-handoff", () => ({
  hasAuthConfigHandoff: vi.fn(() => false),
}));

const fetchMock = vi.fn<typeof fetch>();
const navigate = vi.fn<(url: string) => void>();

beforeEach(() => {
  window.history.replaceState(null, "", "/login");
  vi.spyOn(window.location, "href", "set").mockImplementation(navigate);
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(hasAuthConfigHandoff).mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  navigate.mockClear();
  window.history.replaceState(null, "", "/");
});

function input(label: string) {
  return screen.getByLabelText<HTMLInputElement>(label);
}

function edit(label: string, value: string) {
  fireEvent.change(input(label), { target: { value } });
}

async function openForm(setupRequired: boolean, suffix = "") {
  window.history.replaceState(null, "", "/login" + suffix);
  fetchMock.mockResolvedValueOnce(Response.json({ setupRequired, authenticated: false }));
  render(<LocalLogin />);
  return screen.findByRole<HTMLButtonElement>("button", { name: setupRequired ? "创建管理员" : "登录" });
}

function fillSetup() {
  edit("管理员账号", "admin");
  edit("密码", "test-value");
  edit("确认密码", "test-value");
}

describe("local login", () => {
  it("renders the loading card on the server without fetching", () => {
    const html = renderToStaticMarkup(<LocalLogin />);
    expect(html).toContain("欢迎使用 SubBoost");
    expect(html).toContain('href="/"');
    expect(html).toContain('src="/logo.png"');
    expect(html).toContain("animate-pulse");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { handoff: true, destination: "/" },
    { handoff: false, destination: "/dashboard" },
  ])("redirects an authenticated visitor with handoff=$handoff", async ({ handoff, destination }) => {
    vi.mocked(hasAuthConfigHandoff).mockReturnValue(handoff);
    fetchMock.mockResolvedValueOnce(Response.json({ setupRequired: false, authenticated: true }));
    render(<LocalLogin />);
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/me", { cache: "no-store" });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(destination));
  });

  it.each([new Error("offline"), "offline"])("keeps the loading card on auth failure (%s)", async failure => {
    const pending = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    const { container } = render(<LocalLogin />);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { pending.reject(failure); });
    expect(container.querySelector(".animate-pulse")).not.toBeNull();
    expect(screen.queryByLabelText("管理员账号")).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each(["success", "failure"])("ignores a stale auth %s after effect cleanup", async outcome => {
    const stale = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(Response.json({ setupRequired: false, authenticated: false }));
    render(<StrictMode><LocalLogin /></StrictMode>);
    await screen.findByRole("button", { name: "登录" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => {
      if (outcome === "success") stale.resolve(Response.json({ authenticated: true }));
      else stale.reject(new Error("obsolete request"));
    });
    expect(screen.queryByText("obsolete request")).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("submits the current inputs, never sends an installer header and waits for the response", async () => {
    const submit = await openForm(false, "#setup-token=fixture");
    expect(screen.queryByLabelText("确认密码")).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(input("管理员账号").autocomplete).toBe("username");
    expect(input("密码").autocomplete).toBe("current-password");
    edit("密码", "first");
    expect(submit.disabled).toBe(true);
    edit("管理员账号", "admin");
    edit("密码", "");
    expect(submit.disabled).toBe(true);
    edit("管理员账号", "updated");
    edit("密码", "second");
    expect(submit.disabled).toBe(false);
    expect(input("密码").type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "显示密码" }));
    expect(input("密码").type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "隐藏密码" }));
    expect(input("密码").type).toBe("password");
    const pending = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    fireEvent.click(submit);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "updated", password: "second", passwordConfirm: "" }),
    });
    expect(submit.disabled).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => { pending.resolve(new Response("")); });
    expect(navigate).toHaveBeenCalledWith("/dashboard");
    expect(submit.disabled).toBe(false);
  });

  it("offers a retry after an untyped rejection and resumes a pending handoff", async () => {
    const submit = await openForm(false);
    edit("管理员账号", "admin");
    edit("密码", "test");
    fetchMock.mockRejectedValueOnce("offline");
    fireEvent.click(submit);
    expect((await screen.findByText("登录失败，请重试")).getAttribute("aria-live")).toBe("polite");
    expect(navigate).not.toHaveBeenCalled();
    expect(submit.disabled).toBe(false);
    vi.mocked(hasAuthConfigHandoff).mockReturnValue(true);
    fetchMock.mockResolvedValueOnce(Response.json({ success: true }));
    fireEvent.click(submit);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/"));
    expect(screen.queryByText("登录失败，请重试")).toBeNull();
  });

  it("validates the username, length and confirmation before checking the installer fragment", async () => {
    const submit = await openForm(true);
    expect(screen.getByText("初始化本地管理员账号")).toBeTruthy();
    expect(screen.getByText("至少 10 个字符")).toBeTruthy();
    expect(input("密码").autocomplete).toBe("new-password");
    expect(input("确认密码").autocomplete).toBe("new-password");
    edit("管理员账号", " ");
    edit("密码", "short");
    expect(submit.disabled).toBe(true);
    edit("确认密码", "different");
    fireEvent.click(submit);
    expect(screen.getByText("请输入管理员账号")).toBeTruthy();
    edit("管理员账号", "admin");
    fireEvent.click(submit);
    expect(screen.getByText("密码至少需要 10 个字符")).toBeTruthy();
    edit("密码", "test-value");
    fireEvent.click(submit);
    expect(screen.getByText("两次输入的密码不一致，请重新确认")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["", "#setup-token=%20%20"])("rejects a missing or blank fragment (%s)", async suffix => {
    const submit = await openForm(true, suffix);
    const replace = vi.spyOn(window.history, "replaceState");
    expect(screen.getByText(/请从安装器输出的初始化链接/)).toBeTruthy();
    fillSetup();
    fireEvent.click(submit);
    expect(screen.getByText("缺少初始化令牌，请使用安装器输出的初始化链接")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("keeps the fragment on errors, sends it only in the setup header and removes it on success", async () => {
    const submit = await openForm(true, "?lang=zh#setup-token=%20fixture%20");
    const replace = vi.spyOn(window.history, "replaceState");
    expect(screen.queryByText(/安装器输出的初始化链接/)).toBeNull();
    fillSetup();
    const [first, second] = screen.getAllByRole("button", { name: "显示密码" });
    fireEvent.click(first);
    expect(input("密码").type).toBe("text");
    expect(input("确认密码").type).toBe("password");
    fireEvent.click(second);
    expect(input("确认密码").type).toBe("text");

    fetchMock.mockResolvedValueOnce(Response.json({ error: "用户名已存在" }, { status: 409 }))
      .mockResolvedValueOnce(new Response("", { status: 403 }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    for (const error of ["用户名已存在", "登录失败"]) {
      fireEvent.click(submit);
      expect(await screen.findByText(error)).toBeTruthy();
      expect(submit.disabled).toBe(false);
      expect(replace).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
    }
    fireEvent.click(submit);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/dashboard"));
    const setupRequest = {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SubBoost-Setup-Token": "fixture" },
      body: JSON.stringify({ username: "admin", password: "test-value", passwordConfirm: "test-value" }),
    };
    expect(fetchMock.mock.calls).toEqual([
      ["/api/auth/me", { cache: "no-store" }],
      ["/api/setup/admin", setupRequest],
      ["/api/setup/admin", setupRequest],
      ["/api/setup/admin", setupRequest],
    ]);
    expect(replace).toHaveBeenCalledWith(null, "", "/login?lang=zh");
    expect(window.location.hash).toBe("");
    expect(replace).toHaveBeenCalledBefore(navigate);
    expect(screen.queryByText("登录失败")).toBeNull();
  });
});
