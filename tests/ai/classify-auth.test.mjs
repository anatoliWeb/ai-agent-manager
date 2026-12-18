import assert from "node:assert/strict";
import test from "node:test";
import { classifyError } from "../../scripts/ai/lib/classify.mjs";

const classify = (message, status, name = "UnknownError") =>
  classifyError({
    name,
    data: { message, ...(status === undefined ? {} : { statusCode: status }) },
  });

test("real OAuth failures are authentication problems of the provider", () => {
  for (const message of [
    "Token refresh failed: 401",
    'Token refresh failed: Token refresh failed: 400 Bad Request — {"error_code": null, "error": "invalid_grant", "error_description": "Refresh token not found or invalid"}',
    "This API key has expired. Create a new API key in OpenCode Console and replace it in your client or secret store.",
  ]) {
    const result = classify(message);
    assert.equal(result.class, "auth", message);
    assert.equal(result.scope, "provider", message);
  }
  assert.equal(classify("anything", 401).class, "auth");
  assert.equal(classify("anything", 403).class, "auth");
  assert.equal(classify("", undefined, "ProviderAuthError").class, "auth");
});

test("specific authentication phrases are recognised when no status is known", () => {
  for (const message of [
    "401 Unauthorized",
    "Invalid API key provided",
    "invalid_api_key",
    "Missing API key",
    "Expired token",
    "The token has expired",
    "Authentication failed",
    "authentication required",
    "Authentication error: bad credentials",
    "refresh token expired",
    "Please re-authenticate",
    "You are not logged in",
  ]) {
    assert.equal(classify(message).class, "auth", message);
  }
});

test("a proxy or captive-portal authentication is not a provider login problem", () => {
  assert.notEqual(classify("Proxy Authentication Required", 407).class, "auth");
  assert.notEqual(classify("Proxy Authentication Required").class, "auth");
  assert.notEqual(classify("Network Authentication Required", 511).class, "auth");
  assert.notEqual(classify("network authentication failed").class, "auth");
  assert.equal(classify("network authentication failed").class, "network");
  assert.notEqual(classify("proxy authentication failed").class, "auth");
});

test("a 400 body or any other 4xx status never yields an auth class from its text", () => {
  for (const [message, status] of [
    ["The request was blocked: it contains unauthorized content", 400],
    ["Content filter: forbidden topic, authentication required to view", 400],
    ["Invalid API key format in the request body field", 422],
    ["Token refresh failed in the example you pasted", 400],
    ["unauthorized", 404],
    ["unauthorized", 407],
    ["Authentication failed", 409],
  ]) {
    assert.notEqual(classify(message, status).class, "auth", `${status}: ${message}`);
  }
});

test("a bare 'forbidden' or 'authentication' is not enough", () => {
  for (const message of [
    "Forbidden content was removed from the answer",
    "The user asked about authentication in the code",
    "authentication middleware was added",
    "forbidden",
  ]) {
    assert.equal(classify(message).class, "unknown", message);
  }
});

test("a 403 keeps its quota and model readings", () => {
  assert.equal(classify("quota exceeded", 403).class, "quota");
  assert.equal(classify("model not found", 403).class, "model_unavailable");
});
