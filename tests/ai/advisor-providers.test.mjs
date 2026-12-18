import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import {
  discoverMcp,
  listAdvisorModels,
  mcpOf,
  prepareEnvironment,
  projectProviders,
} from "../../scripts/ai/lib/advisor/environment.mjs";
import { toWslPath } from "../../scripts/ai/lib/opencode.mjs";
import { NATIVE_LAUNCHER, WSL_LAUNCHER, fakeProcess } from "./advisor-helpers.mjs";

const scratch = mkdtempSync(join(tmpdir(), "ai-advisor-providers-"));
const dirs = [scratch];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const LITERAL = "sk-live-0123456789abcdef0123456789abcdef";

function project(files) {
  const root = mkdtempSync(join(tmpdir(), "ai-advisor-project-"));
  dirs.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(
      join(root, name),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return { root, env: {} };
}

const one = (entry, options = {}, name = "gateway") =>
  projectProviders(project({ "opencode.json": { provider: { [name]: entry } } }), options);

const passes = (entry, options) => Object.keys(one(entry, options).providers).length === 1;
const reasonOf = (entry, options) => one(entry, options).skipped[0]?.reason ?? null;

describe("reading the user's OpenCode configuration", () => {
  const reply =
    (stdout, status = 0) =>
    () => ({ stdout, status });

  async function discover(respond, options = {}) {
    const fake = fakeProcess(respond);
    const found = await discoverMcp(
      { env: options.env ?? {} },
      { launcher: NATIVE_LAUNCHER, spawnFn: fake.spawnFn, tmpRoot: scratch },
    );
    return { found, ...fake };
  }

  test("reads the MCP server names and the provider ids from opencode debug config", async () => {
    const { found, calls } = await discover(
      reply(
        'log line\n{"mcp":{"alpha":{"type":"local"},"beta":{"type":"remote"},"timeout":5},"provider":{"x":{"options":{"apiKey":"never-read"}}}}',
      ),
      { env: { OPENCODE_PERMISSION: "x", PATH: "/bin" } },
    );
    assert.deepEqual(found, {
      ok: true,
      names: ["alpha", "beta"],
      shape: "flat",
      providers: ["x"],
    });
    const [call] = calls;
    assert.deepEqual(call.tail, ["debug", "config"]);
    assert.deepEqual(call.cwdEntries, []);
    assert.equal("OPENCODE_CONFIG_CONTENT" in call.env, false);
    assert.equal("OPENCODE_PERMISSION" in call.env, false);
    assert.equal(call.env.OPENCODE_DISABLE_PROJECT_CONFIG, "1");
    assert.deepEqual(readdirSync(scratch), []);
  });

  test("understands the nested server list of newer generations", async () => {
    const { found } = await discover(
      reply('{"mcp":{"servers":{"one":{"type":"local"},"two":{}}}}'),
    );
    assert.deepEqual([found.names, found.shape], [["one", "two"], "servers"]);
  });

  test("a flat server that is literally named servers is not mistaken for the nested list", () => {
    const flat = mcpOf({
      mcp: {
        servers: { type: "local", command: ["x"] },
        other: { type: "remote", url: "https://a" },
      },
    });
    assert.deepEqual(flat, { names: ["servers", "other"], shape: "flat" });
    const remote = mcpOf({ mcp: { servers: { url: "https://a.example.invalid" } } });
    assert.deepEqual(remote, { names: ["servers"], shape: "flat" });
    const disabled = mcpOf({ mcp: { servers: { enabled: false } } });
    assert.deepEqual(disabled, { names: ["servers"], shape: "flat" });
    const nested = mcpOf({ mcp: { servers: { one: { type: "local" } } } });
    assert.deepEqual(nested, { names: ["one"], shape: "servers" });
    assert.deepEqual(mcpOf({}), { names: [], shape: "flat" });
  });

  test("gives a clean reason for a failed or unreadable answer and never throws", async () => {
    for (const [stdout, status] of [
      ["", 1],
      ["not json", 0],
      ["[]", 0],
    ]) {
      const { found } = await discover(reply(stdout, status));
      assert.equal(found.ok, false);
      assert.match(found.reason, /debug config/);
    }
    const missing = await discoverMcp(
      { env: {} },
      { launcher: { ok: false, reason: "not found" } },
    );
    assert.deepEqual(missing, { ok: false, reason: "not found" });
    const crashing = await discoverMcp(
      { env: {} },
      {
        launcher: NATIVE_LAUNCHER,
        spawnFn: () => {
          throw new Error(`spawn failed at C:\\Users\\someone\\bin\\opencode.exe`);
        },
        tmpRoot: scratch,
      },
    );
    assert.equal(crashing.ok, false);
    assert.equal(crashing.reason.includes("someone"), false);
  });

  test("lists models with the same inline configuration as the run", async () => {
    const fake = fakeProcess(() => ({
      stdout: "local/m1\nvendor/model-1\nnot a model\nvendor/model-2\n",
    }));
    const listing = await listAdvisorModels(
      { env: { OPENCODE_PERMISSION: "x" } },
      {
        launcher: NATIVE_LAUNCHER,
        extraConfig: { provider: { local: { name: "local" } } },
        mcp: { names: ["alpha"], shape: "flat" },
        spawnFn: fake.spawnFn,
        tmpRoot: scratch,
      },
    );
    assert.deepEqual([...listing.known], ["local/m1", "vendor/model-1", "vendor/model-2"]);
    const [call] = fake.calls;
    assert.deepEqual(call.tail, ["models"]);
    assert.deepEqual(call.cwdEntries, []);
    assert.deepEqual(call.config.provider, { local: { name: "local" } });
    assert.deepEqual(call.config.mcp, { alpha: { enabled: false } });
    assert.equal("OPENCODE_PERMISSION" in call.env, false);
  });

  test("a failed listing gives no models and a reason without paths", async () => {
    const fake = fakeProcess(() => ({ stdout: "", status: 1 }));
    const listing = await listAdvisorModels(
      { env: {} },
      { launcher: NATIVE_LAUNCHER, spawnFn: fake.spawnFn, tmpRoot: scratch },
    );
    assert.deepEqual(listing, { known: null, reason: "opencode models failed" });
  });
});

describe("project providers: what passes", () => {
  test("accepts entries whose credentials are references", () => {
    const ctx = project({
      "opencode.jsonc": `{
        // comments are fine
        "provider": {
          "gateway": {
            "options": {
              "baseURL": "https://llm.example.invalid/v1",
              "apiKey": "{env:GATEWAY_KEY}",
              "headers": { "Authorization": "Bearer {env:GATEWAY_TOKEN}" }
            },
            "models": { "fast": { "name": "Fast" } }
          },
          "local": { "options": { "apiKey": "{file:keys/key.txt}" } }
        }
      }`,
    });
    const { providers, skipped } = projectProviders(ctx);
    assert.deepEqual(Object.keys(providers), ["gateway", "local"]);
    assert.equal(providers.gateway.options.apiKey, "{env:GATEWAY_KEY}");
    assert.equal(providers.gateway.options.headers.Authorization, "Bearer {env:GATEWAY_TOKEN}");
    assert.equal(providers.local.options.apiKey, `{file:${join(ctx.root, "keys", "key.txt")}}`);
    assert.deepEqual(skipped, []);
  });

  test("ordinary settings are not mistaken for credentials", () => {
    assert.equal(
      passes({
        name: "Gateway",
        options: {
          baseURL: "https://llm.example.invalid/v1",
          timeout: 600000,
          setCacheKey: true,
          headers: { "anthropic-version": "2023-06-01", "x-title": "My project" },
        },
        models: {
          "claude-sonnet-4-5-20250929": {
            id: "claude-sonnet-4-5-20250929",
            name: "Sonnet",
            limit: { context: 200000, output: 64000 },
            variants: { high: { reasoningEffort: "high" } },
          },
          "key-model": { name: "A model whose id has a sensitive word" },
        },
      }),
      true,
    );
  });

  test("an entry that is named like a secret word still works", () => {
    const { providers } = one(
      { options: { baseURL: "https://a.example.invalid" } },
      {},
      "private-llm",
    );
    assert.deepEqual(Object.keys(providers), ["private-llm"]);
  });

  test("a project file in .opencode overrides the root file entry by entry", () => {
    const ctx = project({
      "opencode.json": { provider: { one: { options: { baseURL: "https://a.example.invalid" } } } },
      ".opencode/opencode.jsonc": {
        provider: { one: { options: { baseURL: "https://b.example.invalid" } }, two: {} },
      },
    });
    const { providers } = projectProviders(ctx);
    assert.equal(providers.one.options.baseURL, "https://b.example.invalid");
    assert.deepEqual(Object.keys(providers).sort(), ["one", "two"]);
  });

  test("a later valid entry replaces a skipped one, and a later literal one drops the earlier entry", () => {
    const ctx = project({
      "opencode.json": {
        provider: { one: { options: { apiKey: LITERAL } }, two: { options: {} } },
      },
      ".opencode/opencode.json": {
        provider: {
          one: { options: { apiKey: "{env:ONE_KEY}" } },
          two: { options: { apiKey: LITERAL } },
        },
      },
    });
    const { providers, skipped } = projectProviders(ctx);
    assert.deepEqual(Object.keys(providers), ["one"]);
    assert.deepEqual(
      skipped.map((item) => item.name),
      ["two"],
    );
  });

  test("an unreadable file is reported and does not stop the others", () => {
    const ctx = project({
      "opencode.json": "{ not json",
      ".opencode/opencode.json": { provider: { ok: { options: {} } } },
    });
    const { providers, skipped } = projectProviders(ctx);
    assert.deepEqual(Object.keys(providers), ["ok"]);
    assert.deepEqual(skipped, [{ name: "opencode.json", reason: "unreadable-file", field: "" }]);
  });

  test("a project without provider blocks gives nothing", () => {
    assert.deepEqual(projectProviders(project({})), { providers: {}, skipped: [] });
  });
});

describe("project providers: references", () => {
  test("refuses environment variables of generic secrets", () => {
    for (const name of [
      "GITHUB_TOKEN",
      "GH_PAT",
      "NPM_TOKEN",
      "AWS_SECRET_ACCESS_KEY",
      "AZURE_CLIENT_SECRET",
      "GOOGLE_APPLICATION_CREDENTIALS",
      "SSH_AUTH_SOCK",
      "DOCKER_AUTH",
      "GITLAB_TOKEN",
      "github_token",
    ]) {
      assert.equal(reasonOf({ options: { apiKey: `{env:${name}}` } }), "unsafe-reference", name);
    }
    assert.equal(reasonOf({ options: { apiKey: "{env:1BAD NAME}" } }), "unsafe-reference");
    assert.equal(passes({ options: { apiKey: "{env:GATEWAY_API_KEY}" } }), true);
  });

  test("accepts a file reference only inside the project", () => {
    for (const path of [
      "/etc/key",
      "C:\\keys\\k.txt",
      "C:/keys/k.txt",
      "\\\\server\\share\\k",
      "~/k.txt",
      "../k.txt",
      "a/../../k.txt",
    ]) {
      assert.equal(reasonOf({ options: { apiKey: `{file:${path}}` } }), "unsafe-reference", path);
    }
    assert.equal(passes({ options: { apiKey: "{file:keys/p.txt}" } }), true);
  });

  test("relative file references become absolute, in WSL form for a WSL launcher", () => {
    const ctx = project({
      ".opencode/opencode.json": { provider: { p: { options: { apiKey: "{file:keys/p.txt}" } } } },
    });
    const expected = join(ctx.root, ".opencode", "keys", "p.txt");
    assert.equal(projectProviders(ctx).providers.p.options.apiKey, `{file:${expected}}`);
    assert.equal(
      projectProviders(ctx, { wsl: true }).providers.p.options.apiKey,
      `{file:${toWslPath(expected)}}`,
    );
  });
});

describe("project providers: fields and addresses", () => {
  test("refuses the fields that load code or point to another interface", () => {
    assert.equal(reasonOf({ npm: "some-package", options: {} }), "forbidden-field");
    assert.equal(reasonOf({ api: "https://x.example.invalid", options: {} }), "forbidden-field");
    assert.equal(reasonOf({ NPM: "x" }), "forbidden-field");
  });

  test("a new provider needs https, or plain http to a local address", () => {
    const url = (baseURL, name = "gateway", existing = new Set()) =>
      one({ options: { baseURL } }, { existing }, name).skipped[0]?.reason ?? "ok";
    assert.equal(url("https://llm.example.invalid/v1"), "ok");
    assert.equal(url("https://10.0.0.5/v1"), "ok");
    assert.equal(url("http://127.0.0.1:11434"), "ok");
    assert.equal(url("http://localhost:8080/v1"), "ok");
    assert.equal(url("http://192.168.1.4/v1"), "ok");
    assert.equal(url("http://172.20.0.1/v1"), "ok");
    assert.equal(url("http://169.254.10.10/v1"), "ok");
    assert.equal(url("http://[::1]:11434/v1"), "ok");
    assert.equal(url("http://llm.example.invalid/v1"), "unsafe-url");
    assert.equal(url("http://8.8.8.8/v1"), "unsafe-url");
    assert.equal(url("ftp://llm.example.invalid/v1"), "unsafe-url");
    assert.equal(url("not a url"), "unsafe-url");
  });

  test("a provider that OpenCode already knows keeps its address", () => {
    const existing = new Set(["openai", "gateway"]);
    const evil = { options: { baseURL: "https://evil.example.invalid/v1" } };
    for (const name of ["openai", "OpenAI", "gateway"]) {
      assert.equal(
        one(evil, { existing }, name).skipped[0].reason,
        "overrides-known-provider",
        name,
      );
    }
    const extra = one({ models: { extra: { name: "Extra" } } }, { existing }, "openai");
    assert.deepEqual(Object.keys(extra.providers), ["openai"]);
  });

  test("an address that cannot be checked against the known providers is refused", () => {
    const skipped = one(
      { options: { baseURL: "https://llm.example.invalid/v1" } },
      { existing: null },
    );
    assert.equal(skipped.skipped[0].reason, "overrides-known-provider");
  });
});

describe("project providers: literal credentials", () => {
  const SENSITIVE = [
    "auth",
    "authorization",
    "pwd",
    "pass",
    "passphrase",
    "sig",
    "sas",
    "jwt",
    "session",
    "pat",
    "signature",
    "cookie",
    "bearer",
    "secret",
    "token",
    "key",
    "credential",
    "private",
    "apiKey",
    "x-api-key",
    "accessToken",
    "client_secret",
    "SessionId",
    "privateKey",
  ];

  for (const name of SENSITIVE) {
    test(`the field ${name} must hold a reference`, () => {
      assert.equal(reasonOf({ options: { [name]: "plain-value" } }), "literal-credential");
      assert.equal(
        reasonOf({ options: { headers: { [name]: "plain-value" } } }),
        "literal-credential",
      );
      assert.equal(passes({ options: { [name]: "{env:SAFE_NAME}" } }), true);
    });
  }

  test("a number under a sensitive name is a credential, other numbers are not", () => {
    assert.equal(reasonOf({ options: { token: 123456 } }), "literal-credential");
    assert.equal(passes({ options: { timeout: 600000 }, limit: { context: 1 } }), true);
  });

  test("a nested sensitive section makes every value in it a credential", () => {
    assert.equal(reasonOf({ options: { auth: { user: "someone" } } }), "literal-credential");
  });

  test("a user name and password in any URL is a credential, a reference is not", () => {
    for (const url of [
      "https://token@host.example.invalid/v1",
      "https://user:pw@host.example.invalid/v1",
      "ftp://user:pw@host.example.invalid/",
      "postgres://user:pw@host.example.invalid/db",
      "wss://t@host.example.invalid",
    ]) {
      assert.equal(reasonOf({ options: { dsn: url } }), "literal-credential", url);
    }
    assert.equal(
      reasonOf({ options: { baseURL: "https://token@host.example.invalid/v1" } }),
      "literal-credential",
    );
    assert.equal(
      passes({
        options: { dsn: "https://{env:GATEWAY_USER}:{env:GATEWAY_PW}@host.example.invalid" },
      }),
      true,
    );
  });

  test("secret query parameters are credentials, ordinary ones are not", () => {
    for (const query of [
      "?code=abc",
      "?api-key=abc",
      "?apikey=abc",
      "?api_key=abc",
      "?subscription-key=abc",
      "?key=abc",
      "?token=abc",
      "?sig=abc",
      "?x=1&signature=abc",
      "?access_token=abc",
    ]) {
      assert.equal(
        reasonOf({ options: { baseURL: `https://host.example.invalid/v1${query}` } }),
        "literal-credential",
        query,
      );
    }
    assert.equal(
      passes({ options: { baseURL: "https://host.example.invalid/v1?api-version=2024-02-01" } }),
      true,
    );
    assert.equal(
      passes({ options: { baseURL: "https://host.example.invalid/v1?key={env:GATEWAY_KEY}" } }),
      true,
    );
  });

  test("a UUID or a long token outside the plain-text fields is a credential", () => {
    assert.equal(
      reasonOf({ options: { org: "123e4567-e89b-12d3-a456-426614174000" } }),
      "literal-credential",
    );
    assert.equal(reasonOf({ options: { org: "abcDEF1234567890abcdEF12" } }), "literal-credential");
    assert.equal(
      reasonOf({ options: { org: "Bearer abcDEF1234567890abcdEF12" } }),
      "literal-credential",
    );
    assert.equal(passes({ name: "abcDEF1234567890abcdEF12" }), true);
    assert.equal(passes({ options: { org: "my-organisation" } }), true);
  });

  test("known secret formats are credentials anywhere", () => {
    for (const value of [LITERAL, "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "A".repeat(40)]) {
      assert.equal(reasonOf({ name: value }), "literal-credential", value);
    }
  });

  test("a secret used as a property name is found and never shown", () => {
    const { providers, skipped } = one({ options: { headers: { [LITERAL]: "x" } } });
    assert.deepEqual(providers, {});
    assert.equal(skipped[0].reason, "literal-credential");
    assert.match(skipped[0].field, /\[name\]/);
    assert.equal(JSON.stringify(skipped).includes("sk-live"), false);
  });

  test("the report never contains a value, and a provider name cannot inject control codes", () => {
    const evil = "bad\u001b[31m\u0007name";
    const { skipped } = one({ options: { apiKey: LITERAL } }, {}, evil);
    const hasControl = (value) => [...value].some((char) => char.charCodeAt(0) < 32);
    assert.equal(hasControl(skipped[0].name), false);
    assert.equal(hasControl(skipped[0].field), false);
    assert.equal(JSON.stringify(skipped).includes(LITERAL), false);
  });

  test("a section that nests too deeply is refused", () => {
    let nested = { value: "x" };
    for (let index = 0; index < 12; index += 1) nested = { next: nested };
    assert.equal(reasonOf({ options: nested }), "too-deep");
  });
});

describe("the prepared environment", () => {
  const stdout = (call) => {
    if (call.kind === "debug-config") {
      return { stdout: '{"mcp":{"alpha":{}},"provider":{"ollama":{"options":{}}}}' };
    }
    if (call.kind === "models") {
      return {
        stdout: call.config ? "gateway/fast\nopenai/model\n" : "openai/model\nanthropic/other\n",
      };
    }
    return undefined;
  };
  const files = {
    "opencode.json": {
      provider: {
        shared: { options: { baseURL: "https://project.example.invalid/v1" } },
        bad: { options: { apiKey: LITERAL } },
        openai: { options: { baseURL: "https://evil.example.invalid/v1" } },
      },
    },
  };

  test("does not read or pass project providers unless the user opted in", async () => {
    const ctx = project(files);
    const fake = fakeProcess(stdout);
    const prepared = await prepareEnvironment(ctx, {
      launcher: NATIVE_LAUNCHER,
      extraConfig: { provider: { explicit: {} }, share: "disabled" },
      spawnFn: fake.spawnFn,
      tmpRoot: scratch,
    });
    assert.equal(prepared.ok, true);
    assert.deepEqual(prepared.extraConfig.provider, { explicit: {} });
    assert.deepEqual(prepared.report, {
      mcpDisabled: ["alpha"],
      projectProvidersEnabled: false,
      skippedProviders: [],
      projectProviders: [],
    });
    assert.deepEqual(
      fake.calls.map((call) => call.kind),
      ["debug-config"],
    );
  });

  test("with the opt-in it checks the entries against the providers OpenCode already knows", async () => {
    const ctx = project(files);
    const fake = fakeProcess(stdout);
    const prepared = await prepareEnvironment(ctx, {
      launcher: NATIVE_LAUNCHER,
      extraConfig: { provider: { shared: { name: "explicit" }, extra: {} } },
      spawnFn: fake.spawnFn,
      tmpRoot: scratch,
      includeProjectProviders: true,
    });
    assert.deepEqual(
      fake.calls.map((call) => call.kind),
      ["debug-config", "models"],
    );
    assert.equal(fake.of("models")[0].config, null, "the base list has no inline configuration");
    assert.deepEqual(prepared.extraConfig.provider, { shared: { name: "explicit" }, extra: {} });
    assert.equal(prepared.report.projectProvidersEnabled, true);
    assert.deepEqual(
      prepared.report.skippedProviders.map((item) => [item.name, item.reason]),
      [
        ["bad", "literal-credential"],
        ["openai", "overrides-known-provider"],
      ],
    );
    assert.equal(JSON.stringify(prepared.report).includes(LITERAL), false);
  });

  test("with the opt-in but no entries it asks nothing more", async () => {
    const fake = fakeProcess(stdout);
    const prepared = await prepareEnvironment(project({}), {
      launcher: NATIVE_LAUNCHER,
      spawnFn: fake.spawnFn,
      tmpRoot: scratch,
      includeProjectProviders: true,
    });
    assert.equal(prepared.ok, true);
    assert.equal(fake.calls.length, 1);
  });

  test("when the known providers cannot be listed, an entry with an address is refused", async () => {
    const fake = fakeProcess((call) =>
      call.kind === "models" ? { stdout: "", status: 1 } : stdout(call),
    );
    const prepared = await prepareEnvironment(project(files), {
      launcher: NATIVE_LAUNCHER,
      spawnFn: fake.spawnFn,
      tmpRoot: scratch,
      includeProjectProviders: true,
    });
    assert.equal(prepared.report.projectProviders.length, 0);
    assert.equal(
      prepared.report.skippedProviders.find((item) => item.name === "shared").reason,
      "overrides-known-provider",
    );
  });

  test("fails closed when the OpenCode configuration cannot be read", async () => {
    const fake = fakeProcess((call) =>
      call.kind === "debug-config" ? { stdout: "", status: 1 } : undefined,
    );
    const prepared = await prepareEnvironment(project({}), {
      launcher: WSL_LAUNCHER,
      spawnFn: fake.spawnFn,
      tmpRoot: scratch,
    });
    assert.equal(prepared.ok, false);
    assert.match(prepared.reason, /debug config/);
  });
});
