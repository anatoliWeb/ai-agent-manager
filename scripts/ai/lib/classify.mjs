import { redact } from "./redact.mjs";

export const PROVIDER_CLASSES = ["quota", "rate_limit", "auth", "network", "timeout", "server"];
export const MODEL_CLASSES = ["model_unavailable", "context_overflow"];

const QUOTA =
  /quota|insufficient[_ ]|billing|credit balance|out of credits|usage limit|limit reached|exceeded your current|plan limit|monthly limit|subscription.*(limit|exhaust)|usage cap/i;
const RATE = /rate[ _-]?limit|too many requests|requests per|tokens per (min|minute)|slow down/i;
const AUTH_PHRASES = [
  "unauthori[sz]ed",
  "invalid[_ -]?(api[_ -]?key|token|credentials)",
  "(expired|missing|revoked)[_ -]?(api[_ -]?key|token)",
  "api[_ -]?key[^.\\n]{0,40}(expired|invalid|revoked|missing)",
  "token refresh failed",
  "refresh token[^.\\n]{0,40}(invalid|expired|not found|revoked)",
  "invalid_grant",
  "(?<!(network|proxy)\\s)authentication (failed|error|required)",
  "not logged in",
  "login required",
  "token (has )?expired",
  "re-?authenticat",
];
const AUTH = new RegExp(AUTH_PHRASES.join("|"), "i");
const AUTH_TEXT_STATUSES = new Set([undefined, 401, 403]);
const MODEL_GONE =
  /model.{0,60}(not found|does not exist|not supported|deprecated|unavailable|not available|no longer|not allowed|retired)|(not found|does not exist|no access|do not have access).{0,60}model|unknown model|invalid model/i;
const CONTEXT =
  /context (length|window)|maximum context|prompt is too long|too many tokens|input is too long|exceeds the (maximum|context)/i;
const TIMEOUT = /timed? ?out|ETIMEDOUT|deadline exceeded|stalled|no response/i;
const NETWORK =
  /ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|fetch failed|cannot connect|socket hang up|network|connection (closed|reset|refused)|ConnectionRefused|unable to connect/i;
const OVERLOADED =
  /overloaded|temporarily unavailable|service unavailable|try again later|internal server error|bad gateway/i;

export function normalizeError(input) {
  if (!input)
    return {
      name: "",
      message: "",
      status: undefined,
      retryable: undefined,
      retryAfterMs: undefined,
    };
  if (typeof input === "string")
    return { name: "", message: input, status: undefined, retryable: undefined };
  const data = input.data ?? input;
  const headers = data.responseHeaders ?? {};
  const retryAfter = headers["retry-after-ms"] ?? headers["retry-after"];
  let retryAfterMs;
  if (retryAfter !== undefined) {
    const n = Number(retryAfter);
    if (Number.isFinite(n)) retryAfterMs = headers["retry-after-ms"] !== undefined ? n : n * 1000;
    else {
      const when = Date.parse(String(retryAfter));
      if (Number.isFinite(when)) retryAfterMs = Math.max(0, when - Date.now());
    }
  }
  const body =
    typeof data.responseBody === "string"
      ? data.responseBody.slice(0, 600)
      : typeof data.detail === "string"
        ? data.detail.slice(0, 600)
        : "";
  return {
    name: String(input.name ?? data.name ?? ""),
    message: typeof data.message === "string" ? data.message : "",
    detail: body,
    status:
      typeof data.statusCode === "number"
        ? data.statusCode
        : typeof data.status === "number"
          ? data.status
          : undefined,
    retryable:
      typeof data.isRetryable === "boolean"
        ? data.isRetryable
        : typeof data.retryable === "boolean"
          ? data.retryable
          : undefined,
    retryAfterMs:
      retryAfterMs ?? (Number.isFinite(data.retryAfterMs) ? data.retryAfterMs : undefined),
  };
}

export function classifyError(input) {
  const e = normalizeError(input);
  const text = `${e.name} ${e.message} ${e.detail ?? ""}`;
  const result = (cls, scope) => ({
    class: cls,
    scope,
    status: e.status,
    retryable: e.retryable,
    retryAfterMs: e.retryAfterMs,
    message: redact(e.message || e.name, 240),
  });

  if (/MessageAbortedError|AbortError/.test(e.name) || /\baborted\b/i.test(e.message))
    return result("aborted", "none");
  if (/MessageOutputLengthError/.test(e.name) || CONTEXT.test(text))
    return result("context_overflow", "model");
  if (e.name === "ProviderAuthError" || e.status === 401) return result("auth", "provider");
  if (e.status === 402) return result("quota", "provider");
  if (e.status === 403) {
    if (MODEL_GONE.test(text)) return result("model_unavailable", "model");
    if (QUOTA.test(text)) return result("quota", "provider");
    return result("auth", "provider");
  }
  if (e.status === 404 && /model/i.test(text)) return result("model_unavailable", "model");
  if (e.status === 429) return result(QUOTA.test(text) ? "quota" : "rate_limit", "provider");
  if (QUOTA.test(text)) return result("quota", "provider");
  if (RATE.test(text)) return result("rate_limit", "provider");
  if (MODEL_GONE.test(text)) return result("model_unavailable", "model");
  if (e.status === 408 || e.status === 504 || TIMEOUT.test(text))
    return result("timeout", "provider");
  if (e.status === 529 || (e.status !== undefined && e.status >= 500 && e.status <= 599))
    return result("server", "provider");
  if (AUTH_TEXT_STATUSES.has(e.status) && AUTH.test(text)) return result("auth", "provider");
  if (NETWORK.test(text)) return result("network", "provider");
  if (OVERLOADED.test(text)) return result("server", "provider");
  if (e.status !== undefined && e.status >= 400 && e.status < 500) return result("unknown", "none");
  return result("unknown", "none");
}

export function affectsProvider(classification) {
  return classification.scope === "provider";
}
