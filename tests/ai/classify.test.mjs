import { test } from "node:test";
import assert from "node:assert/strict";
import {
  affectsProvider,
  classifyError,
  normalizeError,
  PROVIDER_CLASSES,
} from "../../scripts/ai/lib/classify.mjs";

const apiError = (statusCode, message, extra = {}) => ({
  name: "APIError",
  data: { statusCode, message, isRetryable: false, ...extra },
});

const cases = [
  [
    "ProviderAuthError",
    { name: "ProviderAuthError", data: { message: "Not logged in" } },
    "auth",
    "provider",
  ],
  ["401", apiError(401, "Invalid credentials"), "auth", "provider"],
  ["403 plain", apiError(403, "Request blocked"), "auth", "provider"],
  ["403 forbidden text", apiError(403, "Forbidden"), "auth", "provider"],
  [
    "403 model not available",
    apiError(403, "The model gpt-test-1 is not available for this account"),
    "model_unavailable",
    "model",
  ],
  [
    "403 no access to model",
    apiError(403, "You have no access to model claude-test-1"),
    "model_unavailable",
    "model",
  ],
  ["403 quota", apiError(403, "insufficient_quota for this key"), "quota", "provider"],
  ["404 model", apiError(404, "model claude-test-1 not found"), "model_unavailable", "model"],
  ["429", apiError(429, "Too many requests"), "rate_limit", "provider"],
  ["429 bare", apiError(429, ""), "rate_limit", "provider"],
  [
    "429 insufficient_quota",
    apiError(429, "insufficient_quota: check your plan"),
    "quota",
    "provider",
  ],
  ["429 exceeded quota", apiError(429, "You exceeded your current quota"), "quota", "provider"],
  ["402", apiError(402, "Payment required"), "quota", "provider"],
  ["quota text only", "Your credit balance is too low to access the API", "quota", "provider"],
  ["500", apiError(500, "Internal server error"), "server", "provider"],
  ["502", apiError(502, "Bad gateway"), "server", "provider"],
  ["503", apiError(503, "Service unavailable"), "server", "provider"],
  ["529", apiError(529, "Overloaded"), "server", "provider"],
  ["overloaded text", "overloaded_error: please try again later", "server", "provider"],
  ["408", apiError(408, "Request Timeout"), "timeout", "provider"],
  ["504", apiError(504, "Gateway Timeout"), "timeout", "provider"],
  ["timed out text", "The request timed out after 60000ms", "timeout", "provider"],
  ["ECONNREFUSED", "connect ECONNREFUSED 127.0.0.1:443", "network", "provider"],
  ["fetch failed", "TypeError: fetch failed", "network", "provider"],
  ["cannot connect", "Cannot connect to API: socket closed", "network", "provider"],
  [
    "context length",
    apiError(400, "This model's maximum context length is 200000 tokens"),
    "context_overflow",
    "model",
  ],
  [
    "prompt too long",
    apiError(400, "prompt is too long: 250000 tokens"),
    "context_overflow",
    "model",
  ],
  ["output length", { name: "MessageOutputLengthError", data: {} }, "context_overflow", "model"],
  ["aborted", { name: "MessageAbortedError", data: { message: "stopped" } }, "aborted", "none"],
  [
    "unknown error",
    { name: "UnknownError", data: { message: "Unexpected server error" } },
    "unknown",
    "none",
  ],
  ["empty input", null, "unknown", "none"],
];

for (const [label, input, expectedClass, expectedScope] of cases) {
  test(`classifies ${label} as ${expectedClass}`, () => {
    const result = classifyError(input);
    assert.equal(result.class, expectedClass);
    assert.equal(result.scope, expectedScope);
    assert.equal(affectsProvider(result), expectedScope === "provider");
  });
}

test("status and retryable flags are reported", () => {
  const result = classifyError({
    name: "APIError",
    data: { statusCode: 503, message: "Service unavailable", isRetryable: true },
  });
  assert.equal(result.status, 503);
  assert.equal(result.retryable, true);
});

test("failing test output and tool errors never produce a provider class", () => {
  const projectErrors = [
    "expected 1 to equal 2",
    "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal",
    "npm ERR! test failed with exit code 1",
    "Tests: 3 failed, 12 passed",
    { name: "ToolError", data: { message: "ENOENT: no such file or directory, open 'a.txt'" } },
    { name: "ToolError", data: { message: "Command exited with code 1" } },
    { name: "UnknownError", data: { message: "Unexpected server error" } },
  ];
  for (const input of projectErrors) {
    const result = classifyError(input);
    assert.equal(result.scope, "none", JSON.stringify(input));
    assert.ok(!PROVIDER_CLASSES.includes(result.class), JSON.stringify(input));
    assert.equal(affectsProvider(result), false);
  }
});

test("Retry-After in seconds is converted to milliseconds", () => {
  const result = classifyError(
    apiError(429, "slow down", { responseHeaders: { "retry-after": "30" } }),
  );
  assert.equal(result.retryAfterMs, 30000);
});

test("retry-after-ms is used as milliseconds and wins over retry-after", () => {
  const headers = { "retry-after-ms": "1500", "retry-after": "30" };
  const result = classifyError(apiError(429, "slow down", { responseHeaders: headers }));
  assert.equal(result.retryAfterMs, 1500);
});

test("missing or unparsable Retry-After gives no delay", () => {
  assert.equal(classifyError(apiError(429, "slow down")).retryAfterMs, undefined);
  const junk = { "retry-after": "soon" };
  assert.equal(
    classifyError(apiError(429, "slow down", { responseHeaders: junk })).retryAfterMs,
    undefined,
  );
});

test("Retry-After as an HTTP date becomes a non-negative delay", () => {
  const future = { "retry-after": new Date(Date.now() + 60000).toUTCString() };
  const wait = classifyError(apiError(429, "slow down", { responseHeaders: future })).retryAfterMs;
  assert.ok(wait > 0 && wait <= 60000);
  const past = { "retry-after": "Fri, 18 Dec 2020 12:00:00 GMT" };
  assert.equal(
    classifyError(apiError(429, "slow down", { responseHeaders: past })).retryAfterMs,
    0,
  );
});

test("the message is redacted", () => {
  const fakeKey = ["sk", "test", "fake0123456789abcdefABCDEF"].join("-");
  const result = classifyError(apiError(401, `Incorrect API key provided: ${fakeKey}`));
  assert.ok(!result.message.includes(fakeKey));
  assert.match(result.message, /\[redacted/);
});

test("secrets in the response body do not reach the output", () => {
  const fakeKey = ["sk", "test", "fake0123456789abcdefABCDEF"].join("-");
  const result = classifyError(
    apiError(500, "failed", { responseBody: `{"detail":"Bearer ${fakeKey}"}` }),
  );
  assert.ok(!JSON.stringify(result).includes(fakeKey));
});

test("message length is bounded", () => {
  const result = classifyError(apiError(500, "word ".repeat(500)));
  assert.ok(result.message.length <= 241);
});

test("normalizeError accepts strings, objects and nothing", () => {
  assert.equal(normalizeError("plain").message, "plain");
  assert.equal(normalizeError(undefined).message, "");
  assert.equal(normalizeError({ name: "X", data: { statusCode: 500, message: "m" } }).status, 500);
  assert.equal(normalizeError({ name: "X", message: "flat", status: 429 }).status, 429);
});
