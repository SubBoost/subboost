import { createZstdDecompress } from "node:zlib";
import { detectRuleContent } from "@subboost/core/rules/rule-content-detection";
import { parseRuleSetUrl } from "@subboost/core/rules/rule-model";
import { readJsonBody } from "../http";

async function readMrsBehavior(bytes: Uint8Array): Promise<"domain" | "ipcidr"> {
  const header = Buffer.alloc(5);
  // Stop after the header, using the smallest zlib output chunk.
  const options = { chunkSize: 64, readableHighWaterMark: header.length };
  const decoder = createZstdDecompress(options);
  let offset = 0;
  try {
    decoder.end(bytes);
    for await (const chunk of decoder) {
      offset += (chunk as Buffer).copy(header, offset);
      if (offset === header.length) break;
    }
  } catch {
    throw new Error("无法识别规则文件");
  }
  if (offset === header.length && header.toString("latin1", 0, 4) === "MRS\x01") {
    if (header[4] === 0) return "domain";
    if (header[4] === 1) return "ipcidr";
  }
  throw new Error("无法识别规则文件");
}

/** Shells authenticate/rate-limit first and supply their existing guarded transport. */
export async function handleRuleDetection(request: Request, fetchContent: (url: string) => Promise<Uint8Array | null>): Promise<Response> {
  const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const body = await readJsonBody(request, 64 * 1024);
  if (!body.ok) return json({ error: body.reason === "too_large" ? "请求内容过大" : "请求格式无效", code: "BAD_REQUEST" }, body.reason === "too_large" ? 413 : 400);
  const value = body.value;
  let parsed: ReturnType<typeof parseRuleSetUrl>;
  try {
    if (!value || typeof value !== "object" || !("url" in value) || typeof value.url !== "string") throw new Error();
    parsed = parseRuleSetUrl(value.url);
  } catch { return json({ error: "请输入有效的规则集 HTTP/HTTPS 链接", code: "BAD_REQUEST" }, 400); }
  let content: Uint8Array | null;
  try { content = await fetchContent(parsed.path); } catch { content = null; }
  if (content === null) return json({ error: "无法读取规则文件，请检查链接或稍后重试", code: "FETCH_FAILED" }, 422);
  try {
    const detected = /\.mrs$/i.test(parsed.pathname)
      ? { format: "mrs", behavior: await readMrsBehavior(content) }
      : detectRuleContent(new TextDecoder().decode(content));
    return json({ name: parsed.name, path: parsed.path, ...detected }, 200);
  }
  catch (error) { return json({ error: error instanceof Error ? error.message : "无法识别规则文件", code: "UNSUPPORTED_RULE_CONTENT" }, 422); }
}
