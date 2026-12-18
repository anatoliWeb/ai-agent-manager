const PATTERNS = [
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    "[redacted-key]",
  ],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]"],
  [/(authorization["']?\s*[:=]\s*["']?)(?:Basic|Token|Digest)\s+[^\s"',;}]+/gi, "$1[redacted]"],
  [/\b(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[redacted]@"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted-token]"],
  [/\b(?:npm|glpat|hf|xox[abprs])[_-][A-Za-z0-9-]{16,}/g, "[redacted-token]"],
  [/\bsk_(?:live|test)_[A-Za-z0-9]{16,}/g, "[redacted-token]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, "[redacted-jwt]"],
  [/\b(sk|rk|pk)-[A-Za-z0-9_-]{16,}/g, "[redacted-token]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[redacted-token]"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "[redacted-token]"],
  [
    /(["']?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|authorization|x-api-key)["']?\s*[:=]\s*)(["']?)[^\s"',;}]{4,}\2/gi,
    "$1$2[redacted]$2",
  ],
  [/([?&](?:key|token|api_key|access_token|sig|signature)=)[^&\s"']+/gi, "$1[redacted]"],
  [/\b[A-Fa-f0-9]{40,}\b/g, "[redacted-hex]"],
  [/\b[A-Za-z0-9+/_-]{48,}={0,2}/g, "[redacted-blob]"],
];

export function redact(value, maxLength = 400) {
  if (value === undefined || value === null) return value;
  let text = typeof value === "string" ? value : safeStringify(value);
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);
  text = text.replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function safeStringify(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function redactDeep(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redact(value);
  if (typeof value !== "object" || depth > 6) return typeof value === "object" ? "[object]" : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactDeep(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (
      /^(authorization|cookie|set-cookie|x-api-key)$|api[_-]?key|token|password|secret|credential/i.test(
        key,
      )
    ) {
      out[key] = "[redacted]";
    } else if (/^(prompt|content|body|responseBody|responseHeaders|headers)$/i.test(key)) {
      out[key] = "[omitted]";
    } else {
      out[key] = redactDeep(item, depth + 1);
    }
  }
  return out;
}
