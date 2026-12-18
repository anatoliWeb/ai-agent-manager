import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, redactDeep } from "../../scripts/ai/lib/redact.mjs";

const fakeKey = ["sk", "test", "fake0123456789abcdefABCDEF"].join("-");
const fakeJwt = ["eyJfakeheader123", "eyJfakepayload456", "fakesignature789"].join(".");
const fakeHex = "0123456789abcdef".repeat(3);
const pemBegin = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
const pemEnd = ["-----END", "PRIVATE KEY-----"].join(" ");

test("API-key shaped values are replaced", () => {
  const out = redact(`request failed for ${fakeKey} twice`);
  assert.ok(!out.includes(fakeKey));
  assert.match(out, /\[redacted-token\]/);
});

test("Bearer credentials are replaced", () => {
  const out = redact("Authorization header was Bearer fake.example_credential-123456");
  assert.ok(!out.includes("fake.example_credential"));
  assert.match(out, /Bearer \[redacted\]/);
});

test("JWT shaped values are replaced", () => {
  const out = redact(`token ${fakeJwt} rejected`);
  assert.ok(!out.includes(fakeJwt));
  assert.match(out, /\[redacted-jwt\]/);
});

test("key=value and JSON key pairs keep the key and drop the value", () => {
  const assignment = redact("api_key=fake-example-value-1234");
  assert.equal(assignment, "api_key=[redacted]");
  const json = redact('{"password": "dummy-pass-word-99", "user": "anna"}');
  assert.ok(!json.includes("dummy-pass-word-99"));
  assert.match(json, /"user": "anna"/);
});

test("query string tokens are masked", () => {
  const out = redact("GET https://api.example.test/v1/models?key=fakekey123456&alt=json failed");
  assert.ok(!out.includes("fakekey123456"));
  assert.match(out, /key=\[redacted\]&alt=json/);
});

test("private key blocks are replaced as a whole", () => {
  const out = redact(`${pemBegin}\nMIIfakeexamplebody\n${pemEnd}`);
  assert.equal(out, "[redacted-key]");
});

test("an unterminated private key block is still replaced", () => {
  const out = redact(`before ${pemBegin}\nMIIfakeexamplebody`);
  assert.ok(!out.includes("MIIfakeexamplebody"));
});

test("long hex strings are replaced", () => {
  const out = redact(`digest ${fakeHex} ok`);
  assert.ok(!out.includes(fakeHex));
  assert.match(out, /\[redacted-hex\]/);
});

test("ordinary and Ukrainian text stays unchanged", () => {
  assert.equal(
    redact("Provider returned status 429 for gpt-6.1-terra"),
    "Provider returned status 429 for gpt-6.1-terra",
  );
  const text = "Не вдалося підключитися до сервера, спробуйте пізніше";
  assert.equal(redact(text), text);
});

test("whitespace is collapsed and null-like values pass through", () => {
  assert.equal(redact("a \n\n  b\t c"), "a b c");
  assert.equal(redact(undefined), undefined);
  assert.equal(redact(null), null);
});

test("objects are stringified before redaction", () => {
  const out = redact({ message: "failed", auth: `Bearer ${fakeKey}` });
  assert.ok(!out.includes(fakeKey));
});

test("text longer than the limit is cut with an ellipsis", () => {
  const out = redact("word ".repeat(200), 50);
  assert.equal(out.length, 51);
  assert.ok(out.endsWith("…"));
  assert.equal(redact("word ".repeat(200)).length, 401);
});

test("redactDeep omits prompt, content, body and headers", () => {
  const out = redactDeep({
    prompt: "secret plan",
    content: "file text",
    body: "response",
    responseBody: "raw",
    headers: { a: "b" },
    status: 429,
  });
  assert.deepEqual(out, {
    prompt: "[omitted]",
    content: "[omitted]",
    body: "[omitted]",
    responseBody: "[omitted]",
    headers: "[omitted]",
    status: 429,
  });
});

test("redactDeep masks token-like keys and cleans nested strings", () => {
  const out = redactDeep({
    token: "fake-example-token-value",
    Authorization: "Bearer fake-example-token-value",
    nested: { list: [`error ${fakeKey}`, 3], password: "dummy" },
  });
  assert.equal(out.token, "[redacted]");
  assert.equal(out.Authorization, "[redacted]");
  assert.equal(out.nested.password, "[redacted]");
  assert.ok(!JSON.stringify(out).includes(fakeKey));
  assert.equal(out.nested.list[1], 3);
});

test("redactDeep limits array length and depth", () => {
  const long = redactDeep({ items: Array.from({ length: 80 }, (_, i) => i) });
  assert.equal(long.items.length, 50);
  let deep = { leaf: "x" };
  for (let i = 0; i < 10; i += 1) deep = { inner: deep };
  assert.ok(JSON.stringify(redactDeep(deep)).includes("[object]"));
});
