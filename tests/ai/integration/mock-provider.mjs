import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 };
const ORCHESTRATOR_MARKER = "Coordinate a development cycle";

function chunk(model, delta, finish) {
  return {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
}

function sse(response, payloads) {
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  for (const payload of payloads) response.write(`data: ${JSON.stringify(payload)}\n\n`);
  response.write("data: [DONE]\n\n");
  response.end();
}

const RICH_USAGE = {
  prompt_tokens: 120,
  completion_tokens: 30,
  total_tokens: 150,
  completion_tokens_details: { reasoning_tokens: 7 },
  prompt_tokens_details: { cached_tokens: 40 },
};
const TEXT_LIMIT = 300;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .filter(Boolean)
    .join("\n");
}

function sendText(response, stream, model, text, usage = USAGE) {
  if (!stream) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        id: "chatcmpl-mock",
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          { index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" },
        ],
        usage,
      }),
    );
    return;
  }
  sse(response, [
    chunk(model, { role: "assistant", content: "" }, null),
    chunk(model, { content: text }, null),
    chunk(model, {}, "stop"),
    { ...chunk(model, {}, null), choices: [], usage },
  ]);
}

function sendToolCalls(response, stream, model, calls, usage = USAGE) {
  const toolCalls = calls.map((call, index) => ({
    index,
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: JSON.stringify(call.args) },
  }));
  if (!stream) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        id: "chatcmpl-mock",
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: null, tool_calls: toolCalls },
            finish_reason: "tool_calls",
          },
        ],
        usage,
      }),
    );
    return;
  }
  sse(response, [
    chunk(model, { role: "assistant", content: null, tool_calls: toolCalls }, null),
    chunk(model, {}, "tool_calls"),
    { ...chunk(model, {}, null), choices: [], usage },
  ]);
}

function sendToolCall(response, stream, model, name, args) {
  sendToolCalls(response, stream, model, [{ id: `call_mock_${name}`, name, args }]);
}

function fail(response, status, message, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify({ error: { message, type: "mock_error", code: String(status) } }));
}

function readModes(controlFile) {
  if (!controlFile || !existsSync(controlFile)) return {};
  try {
    return JSON.parse(readFileSync(controlFile, "utf8"));
  } catch {
    return {};
  }
}

function parseBody(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function describeRequest(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const tools = Array.isArray(body.tools) ? body.tools.map((t) => t.function?.name) : [];
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
    .join("\n");
  return {
    model: body.model ?? "mock-model",
    stream: Boolean(body.stream),
    messages: messages.length,
    tools,
    kind: tools.length > 0 ? "main" : "aux",
    hasToolResult: messages.some((m) => m.role === "tool"),
    orchestrator: system.includes(ORCHESTRATOR_MARKER),
    reasoningEffort: body.reasoning_effort ?? null,
    userText: contentText(messages.find((m) => m.role === "user")?.content).slice(0, TEXT_LIMIT),
    toolResults: messages
      .filter((m) => m.role === "tool")
      .map((m) => contentText(m.content).slice(0, TEXT_LIMIT)),
  };
}

/**
 * Mock OpenAI-compatible provider. The mode of a request comes from its path:
 *   /p/<provider>/v1/...  mode read from the control file (switchable at runtime)
 *   /m/<mode>/v1/...      mode taken from the path
 * Modes: ok, 401, 403, 429, 429ra, 500, 503, close, hang, hang-body,
 *        <status>-first<N> (N failures, then ok), ok-delegate, ok-webfetch, ok-bash.
 */
export async function startMockProvider({ port = 0, host = "127.0.0.1", logFile, controlFile }) {
  const counters = new Map();
  const origin = Date.now();
  const sockets = new Set();
  const scripts = new Map();
  const mainCounts = new Map();

  const log = (entry) => {
    if (logFile)
      appendFileSync(logFile, `${JSON.stringify({ t: Date.now() - origin, ...entry })}\n`);
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://mock");
    const route = /^\/(p|m)\/([^/]+)\/v1\/(.*)$/.exec(url.pathname);
    if (!route) {
      response.writeHead(404).end("no route");
      return;
    }
    const [, kind, key, rest] = route;
    const provider = kind === "p" ? key : null;
    const chunks = [];
    request.on("data", (piece) => chunks.push(piece));
    request.on("end", () => {
      const body = parseBody(Buffer.concat(chunks).toString("utf8"));
      const mode = kind === "m" ? key : (readModes(controlFile)[key] ?? "ok");
      const counterKey = `${key}:${mode}`;
      const n = (counters.get(counterKey) ?? 0) + 1;
      counters.set(counterKey, n);
      const info = describeRequest(body);
      log({ provider: provider ?? `mode:${key}`, mode, n, path: rest, ...info });
      if (rest === "models") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ object: "list", data: [{ id: "m1", object: "model" }] }));
        return;
      }
      const script = provider ? scripts.get(provider) : null;
      if (script) {
        runScript(response, { script, provider, info });
        return;
      }
      respond(response, request, { mode, n, info });
    });
  });

  async function runScript(response, { script, provider, info }) {
    const { model, stream } = info;
    if (info.kind !== "main") {
      sendText(response, stream, model, "mock title", RICH_USAGE);
      return;
    }
    const count = (mainCounts.get(provider) ?? 0) + 1;
    mainCounts.set(provider, count);
    const action = await script({ info, count });
    if (action.delayMs) await sleep(action.delayMs);
    log({ provider, kind: "end", count, userText: info.userText });
    if (action.fail) fail(response, action.fail, `mock scripted ${action.fail}`);
    else if (action.tools) sendToolCalls(response, stream, model, action.tools, RICH_USAGE);
    else sendText(response, stream, model, action.text ?? "done", RICH_USAGE);
  }
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  function respond(response, request, { mode, n, info }) {
    const { model, stream } = info;
    const flaky = /^(\d{3})-first(\d+)$/.exec(mode);
    if (flaky) {
      if (n <= Number(flaky[2]))
        return fail(response, Number(flaky[1]), `mock transient ${flaky[1]}`);
      return sendText(response, stream, model, "OK after retries");
    }
    switch (mode) {
      case "ok":
        return sendText(response, stream, model, `OK from ${model}`);
      case "401":
        return fail(response, 401, "mock invalid api key");
      case "403":
        return fail(response, 403, "mock forbidden");
      case "429":
        return fail(response, 429, "mock rate limit exceeded");
      case "429ra":
        return fail(response, 429, "mock rate limit exceeded", { "retry-after": "3" });
      case "500":
        return fail(response, 500, "mock internal error");
      case "503":
        return fail(response, 503, "mock service unavailable");
      case "close":
        request.socket.destroy();
        return undefined;
      case "hang":
        return undefined;
      case "hang-body":
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(
          `data: ${JSON.stringify(chunk(model, { role: "assistant", content: "par" }, null))}\n\n`,
        );
        return undefined;
      case "ok-delegate":
        if (info.kind === "main" && info.orchestrator && !info.hasToolResult) {
          return sendToolCall(response, stream, model, "task", {
            description: "do the work",
            prompt: "Say hello and finish.",
            subagent_type: "developer",
          });
        }
        return sendText(response, stream, model, `delegated and finished on ${model}`);
      case "ok-webfetch":
        if (info.kind === "main" && !info.hasToolResult) {
          return sendToolCall(response, stream, model, "webfetch", {
            url: "https://example.invalid/mock",
            format: "text",
          });
        }
        return sendText(response, stream, model, `tool step finished on ${model}`);
      case "ok-bash":
        if (info.kind === "main" && !info.hasToolResult) {
          return sendToolCall(response, stream, model, "bash", {
            command: "echo mock",
            description: "echo",
          });
        }
        return sendText(response, stream, model, `tool step finished on ${model}`);
      default:
        return fail(response, 400, `unknown mock mode ${mode}`);
    }
  }

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  return {
    port: server.address().port,
    setModes(modes) {
      if (controlFile) writeFileSync(controlFile, JSON.stringify(modes));
    },
    setScript(provider, script) {
      if (script) scripts.set(provider, script);
      else scripts.delete(provider);
      mainCounts.delete(provider);
    },
    requests() {
      if (!logFile || !existsSync(logFile)) return [];
      return readFileSync(logFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mock = await startMockProvider({
    port: Number(process.env.MOCK_PORT ?? 0),
    logFile: process.env.MOCK_LOG,
    controlFile: process.env.MOCK_CONTROL,
  });
  process.stdout.write(`mock provider listening on ${mock.port}\n`);
}
