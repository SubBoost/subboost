import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@subboost/ui/components/ui/toaster";
import { YamlHighlight } from "./diff-highlight";

vi.mock("@subboost/ui/components/ui/toaster", () => ({ toast: vi.fn() }));

const reactMocks = vi.hoisted(() => ({
  useMemo: vi.fn((factory: () => unknown) => factory()),
  useEffect: vi.fn((effect: () => void | (() => void)) => effect()),
  useState: vi.fn((initial: unknown) => [initial, vi.fn()]),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useMemo: reactMocks.useMemo,
  useEffect: reactMocks.useEffect,
  useState: reactMocks.useState,
}));

function visit(value: unknown, visitor: (value: unknown) => void) {
  if (value === null || value === undefined || typeof value === "boolean") return;
  visitor(value);
  if (typeof value !== "object") return;

  const record = value as Record<string, unknown>;
  const props = record.props as Record<string, unknown> | undefined;
  if (props) {
    visit(props.children, visitor);
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) visit(item, visitor);
  }
}

function collectText(value: unknown): string {
  const parts: string[] = [];
  visit(value, (item) => {
    if (typeof item === "string" || typeof item === "number") {
      parts.push(String(item));
    }
  });
  return parts.join("");
}

function findElement(value: unknown, match: (props: Record<string, unknown>, type: unknown) => boolean) {
  let found: Record<string, unknown> | undefined;
  visit(value, (item) => {
    if (!item || typeof item !== "object") return;
    const { props, type } = item as { props?: Record<string, unknown>; type?: unknown };
    if (props && match(props, type)) found = props;
  });
  if (!found) throw new Error("Missing preview element");
  return found;
}

function getButton(value: unknown, label: string) {
  return findElement(value, (props) => typeof props.onClick === "function" && collectText(props.children) === label);
}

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

describe("YamlHighlight", () => {
  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    vi.clearAllMocks();
    reactMocks.useState.mockImplementation((initial: unknown) => [initial, vi.fn()]);
  });

  it("highlights comments, arrays, scalars, inline objects, and escaped HTML", () => {
    const rendered = YamlHighlight({
      content: [
        "# comment",
        "name: \"SubBoost\"",
        "port: 7890",
        "enabled: true",
        "missing: null",
        "type: ss",
        "browser: chrome",
        "escaped: <tag>&\"'",
        "- {name: node, type: vmess, cipher: auto, tls: true, dialer-proxy: relay}",
        "list: [DIRECT, REJECT, {name: nested, port: 443}]",
      ].join("\n"),
    });

    const html = renderToStaticMarkup(rendered);
    expect(html).toContain("text-fg-50");
    expect(html).toContain("text-green-400");
    expect(html).toContain("text-orange-400");
    expect(html).toContain("text-emerald-400");
    expect(html).toContain("text-red-400");
    expect(html).toContain("text-pink-400");
    expect(html).toContain("text-sky-400");
    expect(html).toMatch(/&lt;tag&gt;&amp;&quot;&#(?:x27|039);/);
    expect(html).toContain("text-violet-400");
    expect(html).toContain("text-amber-400 font-medium");
    expect(html).toContain("text-rose-400 font-medium");
  });

  it("switches very large YAML content to plain mode", () => {
    const content = Array.from({ length: 2502 }, (_, index) => `line-${index}`).join("\n");

    const rendered = YamlHighlight({ content });

    const text = collectText(rendered);
    expect(text).toContain("YAML 内容较大，已切换纯文本模式以避免卡顿");
    expect(text).toContain("强制语法高亮");
    expect(text).toContain("line-2501");
    expect(renderToStaticMarkup(rendered)).not.toContain("data-line=");
  });

  it("disables copying an empty preview", () => {
    expect(getButton(YamlHighlight({ content: "" }), "复制原文").disabled).toBe(true);
  });

  it("allows forced highlighting only for the selected content", () => {
    const content = `${"x".repeat(4001)}\nname: value`;
    const setForcedContent = vi.fn();
    reactMocks.useState.mockImplementationOnce(() => [null, setForcedContent]);
    const initial = YamlHighlight({ content });
    (getButton(initial, "强制语法高亮").onClick as () => void)();
    expect(setForcedContent).toHaveBeenLastCalledWith(content);

    reactMocks.useState.mockImplementation(() => [content, setForcedContent]);
    const rendered = YamlHighlight({ content });
    expect(renderToStaticMarkup(rendered)).toContain("text-cyan-400");
    expect(collectText(YamlHighlight({ content: content + "!" }))).toContain("强制语法高亮");
    setForcedContent.mockClear();
    (getButton(rendered, "恢复纯文本").onClick as () => void)();
    expect(setForcedContent).toHaveBeenCalledWith(null);
  });

  it.each(["normal", "plain", "forced"])("keeps exact text and copies the source in %s mode", async (mode) => {
    const content = mode === "normal" ? yaml : "x".repeat(4001) + "\r\n" + yaml;
    if (mode === "forced") reactMocks.useState.mockImplementationOnce(() => [content, vi.fn()]);
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const rendered = YamlHighlight({ content });
    const pre = findElement(rendered, (_, type) => type === "pre");
    expect(collectText(pre.children)).toBe(content);
    const html = renderToStaticMarkup(rendered);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;&amp;&lt;/script&gt;");
    const button = getButton(rendered, "复制原文");
    await (button.onClick as () => Promise<void>)();
    expect(writeText).toHaveBeenCalledWith(content);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
  });

  it("uses the HTTP fallback and reports a failed copy", async () => {
    const textarea = {
      style: {}, value: "", setAttribute: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn(), remove: vi.fn(),
    };
    const execCommand = vi.fn(() => false);
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("document", { body: { appendChild: vi.fn() }, createElement: () => textarea, execCommand });
    const button = getButton(YamlHighlight({ content: yaml }), "复制原文");
    await (button.onClick as () => Promise<void>)();
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(textarea.value).toBe(yaml);
    expect(textarea.remove).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  });
});
