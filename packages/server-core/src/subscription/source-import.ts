import { parseSubscription } from "@subboost/core/parser";
import {
  hasClientUpdatePlaceholderError,
  looksLikeClientUpdatePlaceholderNodes,
} from "@subboost/core/parser/placeholder";
import {
  createSubscriptionImportErrorInfo,
  inferSubscriptionImportErrorCategory,
  sanitizePublicErrorText,
  type SubscriptionImportErrorInfo,
} from "@subboost/core/subscription/import-error";
import { tryNormalizeSubscriptionUrlInput } from "@subboost/core/subscription/url-input";
import {
  hasSubscriptionUserInfo,
  parseSubscriptionUserInfo,
  resolveSubscriptionUserInfo,
  type SubscriptionUserInfo,
} from "@subboost/core/subscription/subscription-userinfo";
import { pickSubscriptionResponseInfoFromHeaders } from "@subboost/core/subscription/subscription-response-info";
import type { ParseResult, ParsedNode } from "@subboost/core/types/node";
import { serializeSubscriptionUserInfo } from "./response-headers";
import { compareSubscriptionSnapshots, createSubscriptionRequestBudget, hasUsableSubscriptionSnapshot, SUBSCRIPTION_MAX_PROFILE_REQUESTS,
  type SubscriptionSnapshotComparison } from "./snapshot-comparison";
import { SUBSCRIPTION_IMPORT_USER_AGENTS } from "./user-agents";

export type SourceImportPurpose = "content" | "userinfo";

export type SourceImportTransportRequest = {
  url: string;
  userAgent: string;
  purpose: SourceImportPurpose;
  timeoutMs: number;
  maxBytes: number;
};

export type SourceImportTransportResult = {
  ok: boolean;
  content?: string;
  headers?: Record<string, string>;
  error?: string;
  errorInfo?: SubscriptionImportErrorInfo | null;
  responseStatus?: number;
  publicReason?: string | null;
};

export type SourceImportRequest = {
  url: string;
  userinfoUrl?: string;
  userinfoUserAgent?: string;
};

export type SourceImportSuccess = {
  ok: true;
  content: string;
  headers: Record<string, string>;
  parsedNodes: ParsedNode[];
  parseErrors: string[];
  diagnostics?: SubscriptionSnapshotComparison[];
};

export type SourceImportFailure = {
  ok: false;
  error: string;
  errorInfo: SubscriptionImportErrorInfo;
  responseStatus?: number;
  publicReason?: string | null;
};

export type SourceImportResult = SourceImportSuccess | SourceImportFailure;

export function buildSourceImportParseResult(
  result: Pick<SourceImportSuccess, "parsedNodes" | "parseErrors">
): ParseResult {
  const nodes = result.parsedNodes;
  const errors = result.parseErrors;
  return {
    nodes,
    errors,
    totalParsed: nodes.length,
    totalFailed: errors.length,
  };
}

type ParsedAttempt =
  | {
      ok: true;
      userAgent: string;
      content: string;
      headers: Record<string, string>;
      parsed: ParseResult;
    }
  | {
      ok: false;
      userAgent: string;
      error: string;
      errorInfo?: SubscriptionImportErrorInfo | null;
      responseStatus?: number;
      publicReason?: string | null;
    };

function createErrorInfo(message: string, httpStatus?: number): SubscriptionImportErrorInfo {
  return createSubscriptionImportErrorInfo({
    category: inferSubscriptionImportErrorCategory(message),
    message,
    detail: message,
    httpStatus,
  });
}

function isUsableParsedAttempt(attempt: ParsedAttempt): attempt is Extract<ParsedAttempt, { ok: true }> {
  return attempt.ok && hasUsableSubscriptionSnapshot(attempt.parsed);
}

function toFailure(attempt: ParsedAttempt | null, fallback = "获取 url 失败"): SourceImportFailure {
  if (!attempt) {
    return {
      ok: false,
      error: fallback,
      errorInfo: createErrorInfo(fallback),
    };
  }

  if (!attempt.ok) {
    const message = sanitizePublicErrorText(attempt.error) || fallback;
    return {
      ok: false,
      error: message,
      errorInfo: attempt.errorInfo ?? createErrorInfo(message, attempt.responseStatus),
      responseStatus: attempt.responseStatus,
      publicReason: attempt.publicReason ?? null,
    };
  }

  const parseError = attempt.parsed.errors[0] || "未解析到有效节点";
  const message = hasClientUpdatePlaceholderError(attempt.parsed.errors) ||
    looksLikeClientUpdatePlaceholderNodes(attempt.parsed.nodes)
    ? "订阅服务返回了客户端更新提示占位内容，未导入该结果"
    : parseError;
  return {
    ok: false,
    error: message,
    errorInfo: createSubscriptionImportErrorInfo({
      category: "parse",
      message,
      detail: parseError,
    }),
  };
}

function pickBetterAttempt(current: ParsedAttempt | null, next: ParsedAttempt, diagnostics: SubscriptionSnapshotComparison[]): ParsedAttempt {
  if (!current) return next;
  const comparison = current.ok && next.ok ? compareSubscriptionSnapshots(current.parsed, next.parsed) : null;
  if (comparison) diagnostics.push(comparison);
  const currentUsable = isUsableParsedAttempt(current);
  const nextUsable = isUsableParsedAttempt(next);
  if (currentUsable !== nextUsable) return nextUsable ? next : current;
  if (current.ok !== next.ok) return next.ok ? next : current;
  if (!current.ok || !next.ok) return current;
  return comparison?.selected === "next" ? next : current;
}

function normalizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers || {})) {
    const normalizedKey = key.toLowerCase().trim();
    if (!normalizedKey || typeof value !== "string") continue;
    out[normalizedKey] = value;
  }
  return out;
}

// Only combine readings from one source in the same refresh. If counters
// from the two readings conflict, keep the preferred reading and the expiry.
export function combineSourceUserInfo(
  preferred: SubscriptionUserInfo,
  fallback?: SubscriptionUserInfo
): SubscriptionUserInfo {
  if (!fallback) return preferred;
  const combined = { ...fallback, ...preferred };
  const resolved = resolveSubscriptionUserInfo(combined);
  if (combined.total !== undefined && resolved.total === undefined) {
    return combined.expire === undefined ? preferred : { ...preferred, expire: combined.expire };
  }
  return resolved;
}

// Highest priority first. Preserve the original header when it is complete.
export function selectSubscriptionUserInfoHeader(...candidates: (string | undefined)[]): string | undefined {
  let selected: SubscriptionUserInfo | undefined;
  let original: string | undefined;
  for (const header of candidates) {
    if (!header) continue;
    const info = resolveSubscriptionUserInfo(parseSubscriptionUserInfo(header));
    if (!hasSubscriptionUserInfo(info)) continue;
    if (!selected) {
      original = header;
      selected = info;
    } else {
      const combined = combineSourceUserInfo(selected, info);
      if (Object.keys(combined).length > Object.keys(selected).length) original = undefined;
      selected = combined;
    }
  }
  if (!selected) return undefined;
  return original ?? serializeSubscriptionUserInfo(selected) ?? undefined;
}

export function resolveSubscriptionImportHeaders(
  contentHeaders?: Record<string, string>,
  supplementalHeaders?: Record<string, string>,
  fallbackUserInfo?: string
): Record<string, string> {
  const headers = { ...contentHeaders };
  const supplemental = supplementalHeaders?.["subscription-userinfo"];
  const selected = selectSubscriptionUserInfoHeader(supplemental, headers["subscription-userinfo"], fallbackUserInfo);
  if (selected) headers["subscription-userinfo"] = selected;
  else if (supplemental && hasSubscriptionUserInfo(parseSubscriptionUserInfo(supplemental))) {
    // Retain a parseable raw header when no resolved traffic is available.
    headers["subscription-userinfo"] = supplemental;
  }
  const metadata = pickSubscriptionResponseInfoFromHeaders(supplementalHeaders);
  if (metadata.planName) headers["plan-name"] = metadata.planName;
  if (metadata.profileWebPageUrl) headers["profile-web-page-url"] = metadata.profileWebPageUrl;
  return headers;
}

async function fetchAndParseWithUserAgent(
  url: string,
  userAgent: string,
  options: {
    timeoutMs: number;
    maxBytes: number;
    fetchText: (request: SourceImportTransportRequest) => Promise<SourceImportTransportResult>;
  }
): Promise<ParsedAttempt> {
  let response: SourceImportTransportResult;
  try {
    response = await options.fetchText({
      url,
      userAgent,
      purpose: "content",
      timeoutMs: options.timeoutMs,
      maxBytes: options.maxBytes,
    });
  } catch {
    response = { ok: false, error: "订阅请求失败" };
  }
  if (!response.ok || typeof response.content !== "string") {
    const message = sanitizePublicErrorText(response.error) || "获取 url 失败";
    return {
      ok: false,
      userAgent,
      error: message,
      errorInfo: response.errorInfo,
      responseStatus: response.responseStatus,
      publicReason: response.publicReason ?? null,
    };
  }

  return {
    ok: true,
    userAgent,
    content: response.content,
    headers: normalizeHeaders(response.headers),
    parsed: parseSubscription(response.content),
  };
}

async function fetchSupplementalUserInfoHeaders(
  request: SourceImportRequest,
  options: {
    timeoutMs: number;
    maxBytes: number;
    fetchText: (request: SourceImportTransportRequest) => Promise<SourceImportTransportResult>;
  },
  fallbackUrl: string
): Promise<Record<string, string>> {
  if (!request.userinfoUrl && !request.userinfoUserAgent) return {};
  const rawUrl = request.userinfoUrl || fallbackUrl;
  const url = tryNormalizeSubscriptionUrlInput(rawUrl);
  if (!url) return {};
  const response = await options.fetchText({
    url,
    userAgent: request.userinfoUserAgent?.trim() || SUBSCRIPTION_IMPORT_USER_AGENTS[0],
    purpose: "userinfo",
    timeoutMs: Math.min(options.timeoutMs, 8000),
    maxBytes: options.maxBytes,
  });
  return response.ok ? normalizeHeaders(response.headers) : {};
}

export async function importSubscriptionFromUrl(
  request: SourceImportRequest,
  options: {
    timeoutMs?: number;
    maxBytes?: number;
    userAgents?: readonly string[];
    fetchText: (request: SourceImportTransportRequest) => Promise<SourceImportTransportResult>;
  }
): Promise<SourceImportResult> {
  const url = tryNormalizeSubscriptionUrlInput(request.url);
  if (!url) {
    return {
      ok: false,
      error: "无效的 url 格式",
      errorInfo: createSubscriptionImportErrorInfo({
        category: "format",
        message: "无效的 url 格式",
      }),
    };
  }
  const parsedUrl = new URL(url);
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    return {
      ok: false,
      error: "只支持 HTTP/HTTPS url",
      errorInfo: createSubscriptionImportErrorInfo({
        category: "format",
        message: "只支持 HTTP/HTTPS url",
      }),
    };
  }

  const timeoutMs = options.timeoutMs ?? 15000;
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  const userAgents = [...new Set(options.userAgents?.length ? options.userAgents : SUBSCRIPTION_IMPORT_USER_AGENTS)].slice(0, SUBSCRIPTION_MAX_PROFILE_REQUESTS);
  const budget = createSubscriptionRequestBudget(timeoutMs);
  const diagnostics: SubscriptionSnapshotComparison[] = [];
  let best: ParsedAttempt | null = null;
  let fallbackUserInfo: string | undefined;

  for (let index = 0; index < userAgents.length; index += 1) {
    const userAgent = userAgents[index];
    const remainingTimeout = budget.remainingTimeout();
    if (remainingTimeout === 0) break;
    const attempt = await fetchAndParseWithUserAgent(url, userAgent, {
      timeoutMs: remainingTimeout,
      maxBytes,
      fetchText: options.fetchText,
    });
    best = pickBetterAttempt(best, attempt, diagnostics);
    if (isUsableParsedAttempt(attempt)) {
      fallbackUserInfo = selectSubscriptionUserInfoHeader(fallbackUserInfo, attempt.headers["subscription-userinfo"]);
    }
  }

  if (!best || !best.ok || !isUsableParsedAttempt(best)) {
    return toFailure(best);
  }

  const remainingTimeout = budget.remainingTimeout();
  const supplementalHeaders = remainingTimeout === 0 ? {} : await fetchSupplementalUserInfoHeaders(request, {
    timeoutMs: remainingTimeout,
    maxBytes,
    fetchText: options.fetchText,
  }, url).catch(() => ({}));

  return {
    ok: true,
    content: best.content,
    headers: resolveSubscriptionImportHeaders(best.headers, supplementalHeaders, fallbackUserInfo),
    parsedNodes: best.parsed.nodes,
    parseErrors: best.parsed.errors,
    diagnostics,
  };
}
