// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "@subboost/ui/components/ui/toaster";
import { YamlHighlight } from "./diff-highlight";

vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: vi.fn() }));

const yaml = [
  "  # <script>&</script>  ",
  "dns:",
  "  nameserver-policy:",
  "    'geosite:cn' :   [ 'a, b', \"x:y\",  ]  # keep  ",
  "  \"key: value\":\t'it''s : valid'",
  "  -  { name :\"a, b\",type: ss, nested: [true,{path: \"a\\\"b\"}],  } ",
  "  - {\"a: b\": \"<img src=x>\", 'x:y': [ false,~ ]}",
  "  -  ",
  "\t  ",
  "",
  "trailing:   value  \n\n",
].join("\r\n");

function preview() {
  const pre = document.querySelector("pre");
  if (!pre) throw new Error("Missing YAML preview");
  return pre;
}

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

describe("YamlHighlight", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("colors individual keys, scalars and comments while rendering markup as text", () => {
    const content = [
      "# comment", 'name: "SubBoost"', "port: 7890", "enabled: true", "missing: null",
      "type: ss", "browser: chrome", "escaped: <tag>&\"'",
      "- {name: node, type: vmess, cipher: auto, tls: false, dialer-proxy: relay}",
      "list: [DIRECT, REJECT, {name: nested, port: 443}]",
    ].join("\n");
    render(<YamlHighlight content={content} />);
    const pre = preview();
    expect(pre.textContent).toBe(content);
    expect(pre.querySelector("tag")).toBeNull();
    expect(pre.innerHTML).toContain("&lt;tag&gt;&amp;");
    const tokens = within(pre);
    for (const [token, style] of [
      ["# comment", "text-fg-50"], ['"SubBoost"', "text-green-400"], ["7890", "text-orange-400"],
      ["true", "text-emerald-400"], ["null", "text-red-400"], ["ss", "text-pink-400 font-medium"],
      ["chrome", "text-sky-400"], ["cipher", "text-violet-400"], ["dialer-proxy", "text-rose-400 font-medium"],
      ["tls", "text-teal-400"], ["false", "text-rose-400"], ["-", "text-yellow-400"],
    ]) {
      expect(tokens.getByText(token).className).toBe(style);
    }
    expect(tokens.getAllByText("name").map((node) => node.className))
      .toEqual(["text-cyan-400", "text-amber-400 font-medium", "text-amber-400 font-medium"]);
  });

  it("renders large line counts and large total sizes in plain mode", () => {
    const lines = Array.from({ length: 2502 }, (_, index) => "line-" + index).join("\r\n");
    const view = render(<YamlHighlight content={lines} />);
    expect(screen.getByText(/YAML 内容较大，已切换纯文本模式以避免卡顿（2502 行/)).toBeTruthy();
    expect(preview().textContent).toBe(lines);
    expect(preview().querySelector("[data-line]")).toBeNull();
    const large = ("x".repeat(3000) + "\n").repeat(100);
    view.rerender(<YamlHighlight content={large} />);
    expect(screen.getByText(/101 行 \/ 300100 字符/)).toBeTruthy();
    expect(button("强制语法高亮").disabled).toBe(false);
    expect(preview().textContent).toBe(large);
    expect(preview().querySelector("[data-line]")).toBeNull();
  });

  it("disables copying empty input", () => {
    render(<YamlHighlight content="" />);
    expect(button("复制原文").disabled).toBe(true);
    expect(preview().textContent).toBe("");
  });

  it("enables highlighting only for the selected content and resets after a change or a manual toggle", () => {
    const limit = "x".repeat(4000);
    const content = limit + "x\nname: value";
    const view = render(<YamlHighlight content={limit} />);
    expect(preview().querySelectorAll("[data-line]")).toHaveLength(1);
    view.rerender(<YamlHighlight content={content} />);
    expect(preview().querySelector("[data-line]")).toBeNull();
    fireEvent.click(button("强制语法高亮"));
    expect(within(preview()).getByText("name").className).toBe("text-cyan-400");
    expect(preview().querySelectorAll("[data-line]")).toHaveLength(2);
    fireEvent.click(button("恢复纯文本"));
    expect(preview().querySelector("[data-line]")).toBeNull();
    fireEvent.click(button("强制语法高亮"));
    view.rerender(<YamlHighlight content={content + "!"} />);
    expect(preview().textContent).toBe(content + "!");
    expect(preview().querySelector("[data-line]")).toBeNull();
    view.rerender(<YamlHighlight content={content} />);
    expect(button("强制语法高亮").disabled).toBe(false);
    expect(preview().querySelector("[data-line]")).toBeNull();
  });

  it.each(["normal", "plain", "forced"])("preserves and copies exact source text in %s mode", async (mode) => {
    const content = mode === "normal" ? yaml : "x".repeat(4001) + "\r\n" + yaml;
    const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<YamlHighlight content={content} />);
    if (mode === "forced") fireEvent.click(button("强制语法高亮"));
    const pre = preview();
    expect(pre.textContent).toBe(content);
    expect(pre.querySelector("script, img")).toBeNull();
    expect(pre.innerHTML).toContain("&lt;script&gt;&amp;&lt;/script&gt;");
    const numbers = Array.from(pre.querySelectorAll("[data-line]"));
    const lineCount = mode === "plain" ? 0 : content.split(/\r\n?|\n/).length;
    expect(numbers.map((node) => node.getAttribute("data-line")))
      .toEqual(Array.from({ length: lineCount }, (_, i) => String(i + 1)));
    fireEvent.click(button("复制原文"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith({ variant: "success", title: "已复制 YAML 原文" }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(content);
  });

  it.each([false, true])("copies through a temporary selection without a clipboard API (success: %s)", async (success) => {
    vi.stubGlobal("navigator", {});
    const original = Object.getOwnPropertyDescriptor(document, "execCommand");
    const execCommand = vi.fn((_command: string) => {
      const field = document.querySelector("textarea");
      return { value: field?.value, start: field?.selectionStart, end: field?.selectionEnd, readOnly: field?.readOnly };
    });
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: (command: string) => {
        execCommand(command);
        return success;
      },
    });
    try {
      render(<YamlHighlight content={yaml} />);
      fireEvent.click(button("复制原文"));
      await waitFor(() => expect(toast).toHaveBeenCalledWith(success
        ? { title: "已复制 YAML 原文", variant: "success" }
        : { title: "复制失败，请手动复制 YAML 原文", variant: "destructive" }));
      expect(execCommand).toHaveBeenCalledExactlyOnceWith("copy");
      expect(execCommand).toHaveReturnedWith({ value: yaml, start: 0, end: yaml.length, readOnly: true });
      expect(document.querySelector("textarea")).toBeNull();
    } finally {
      if (original) Object.defineProperty(document, "execCommand", original);
      else Reflect.deleteProperty(document, "execCommand");
    }
  });
});
