"use client";

import * as React from "react";
import { Copy } from "lucide-react";
import { Button } from "@subboost/ui/components/ui/button";
import { toast } from "@subboost/ui/components/ui/toaster";
import { copyTextToClipboard } from "@subboost/ui/lib/clipboard";
import { cn } from "@subboost/ui/lib/utils";

const YAML_RENDER_LIMITS = {
  lineCount: 2500,
  charCount: 300000,
  longestLine: 4000,
} as const;

type YamlRenderStats = {
  lineCount: number;
  charCount: number;
  longestLine: number;
  shouldUsePlain: boolean;
};

function analyzeYamlRenderStats(content: string): YamlRenderStats {
  const charCount = content.length;
  if (!content) {
    return {
      lineCount: 0,
      charCount: 0,
      longestLine: 0,
      shouldUsePlain: false,
    };
  }

  let lineCount = 1;
  let longestLine = 0;
  let currentLineLength = 0;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charCodeAt(i);
    if (ch === 10 || ch === 13) {
      if (ch === 13 && content.charCodeAt(i + 1) === 10) i += 1;
      if (currentLineLength > longestLine) longestLine = currentLineLength;
      currentLineLength = 0;
      lineCount += 1;
      continue;
    }
    currentLineLength += 1;
  }

  if (currentLineLength > longestLine) longestLine = currentLineLength;

  const shouldUsePlain =
    lineCount > YAML_RENDER_LIMITS.lineCount ||
    charCount > YAML_RENDER_LIMITS.charCount ||
    longestLine > YAML_RENDER_LIMITS.longestLine;

  return { lineCount, charCount, longestLine, shouldUsePlain };
}

export function YamlHighlight({ content, className }: { content: string; className?: string }) {
  const [forcedContent, setForcedContent] = React.useState<string | null>(null);
  const stats = React.useMemo(() => analyzeYamlRenderStats(content), [content]);
  const plain = stats.shouldUsePlain && forcedContent !== content;
  React.useEffect(() => {
    setForcedContent(null);
  }, [content]);

  const preview = React.useMemo(() => {
    if (plain) return content;
    // Keep line separators in the text and draw line numbers outside the selection.
    return content.split(/(\r\n?|\n)/).map((part, index) =>
      index % 2 ? part : (
        <span key={index} className="hover:bg-ink/5">
          <span
            aria-hidden="true"
            data-line={index / 2 + 1}
            className="mr-3 inline-block min-w-12 select-none border-r border-ink/10 px-2 text-right text-fg-50 before:content-[attr(data-line)]"
          />
          {highlightYamlLine(part)}
        </span>
      ),
    );
  }, [content, plain]);

  const handleCopy = async () => {
    const copied = await copyTextToClipboard(content);
    toast(copied
      ? { title: "已复制 YAML 原文", variant: "success" }
      : { title: "复制失败，请手动复制 YAML 原文", variant: "destructive" });
  };

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex flex-wrap items-center justify-end gap-2 border-b border-ink/10 px-3 py-2">
        {stats.shouldUsePlain && (
          <>
            <span className="flex-auto text-[11px] text-amber-200">
              {plain ? "YAML 内容较大，已切换纯文本模式以避免卡顿" : "已启用语法高亮"}
              {`（${stats.lineCount} 行 / ${stats.charCount} 字符）`}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setForcedContent(plain ? content : null)}
            >
              {plain ? "强制语法高亮" : "恢复纯文本"}
            </Button>
          </>
        )}
        <Button type="button" variant="outline" size="sm" disabled={!content} onClick={handleCopy}>
          <Copy aria-hidden="true" />
          复制原文
        </Button>
      </div>
      <pre className={cn("flex-1 overflow-auto whitespace-pre font-mono text-xs leading-5 text-slate-200", plain && "px-3 py-2")}>
        {preview}
      </pre>
    </div>
  );
}

function keyColor(key: string): string {
  if (["name", "type", "server", "port"].includes(key)) return "text-amber-400 font-medium";
  if (["password", "uuid", "cipher", "auth-key"].includes(key)) return "text-violet-400";
  if (["tls", "sni", "servername", "skip-cert-verify", "client-fingerprint"].includes(key)) return "text-teal-400";
  if (key === "dialer-proxy") return "text-rose-400 font-medium";
  return "text-cyan-400";
}

function scalarColor(value: string): string | undefined {
  if (value.startsWith('"') || value.startsWith("'")) return "text-green-400";
  if (/^-?\d+(\.\d+)?$/.test(value)) return "text-orange-400";
  if (/^true$/i.test(value)) return "text-emerald-400";
  if (/^false$/i.test(value)) return "text-rose-400";
  if (/^(null|~)$/i.test(value)) return "text-red-400";
  if (/^(ss|ssr|vmess|vless|trojan|anytls|hysteria2|hy2|socks5|socks4|http|https|relay|tailscale)$/.test(value)) {
    return "text-pink-400 font-medium";
  }
  if (/^(auto|chrome|firefox|safari|edge|qq|random|tcp|ws|grpc|h2|quic)$/.test(value)) {
    return "text-sky-400";
  }
}

// Scan once, including escaped double quotes and doubled single quotes.
// Only source slices become text nodes, even for malformed or deeply nested input.
function highlightYamlLine(line: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let start = 0;
  let depth = 0;
  const emit = (end: number, color?: string) => {
    const text = line.slice(start, end);
    parts.push(color ? <span key={start} className={color}>{text}</span> : text);
    start = end;
  };

  while (start < line.length) {
    const ch = line[start];
    if (ch === "#") {
      emit(line.length, "text-fg-50");
      break;
    }
    if (ch === "-" && /\s/.test(line[start + 1])) {
      emit(start + 1, "text-yellow-400");
      continue;
    }
    if ("{}[],:".includes(ch)) {
      if (ch === "{" || ch === "[") depth++;
      if (ch === "}" || ch === "]") depth--;
      emit(start + 1, ch === ":" ? "text-fg-60" : "text-fg-40");
      continue;
    }

    let end = start + 1;
    if (/\s/.test(ch)) {
      while (end < line.length && /\s/.test(line[end])) end++;
      emit(end);
      continue;
    }
    if (ch === '"' || ch === "'") {
      while (end < line.length) {
        const current = line[end++];
        if (ch === '"' && current === "\\" && end < line.length) end++;
        else if (current === ch) {
          if (ch === "'" && line[end] === "'") end++;
          else break;
        }
      }
    } else {
      while (end < line.length && !/\s/.test(line[end]) && !"{}[],:".includes(line[end])) end++;
    }
    const value = line.slice(start, end);
    let next = end;
    while (next < line.length && /\s/.test(line[next])) next++;
    const isKey = line[next] === ":" && line[next + 1] !== "/";
    emit(end, isKey ? (depth ? keyColor(value) : "text-cyan-400") : scalarColor(value));
  }
  return parts;
}
