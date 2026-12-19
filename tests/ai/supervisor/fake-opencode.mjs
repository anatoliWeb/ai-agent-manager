import { createServer } from "node:http";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args[0] === "--version") {
  process.stdout.write(`${process.env.FAKE_VERSION ?? "1.18.3"}\n`);
  process.exit(0);
}
if (args[0] !== "serve") {
  process.stderr.write(`fake-opencode: unsupported command ${args[0]}\n`);
  process.exit(2);
}
const port = Number(args[args.indexOf("--port") + 1]);
const password = process.env.OPENCODE_SERVER_PASSWORD ?? "";
const logFile = process.env.FAKE_LOG;
const behaviorFile = process.env.FAKE_BEHAVIOR_FILE;

const clients = new Set();
const aborted = new Set();
let sessions = 0;

function behaviorFor(providerID) {
  const map =
    behaviorFile && existsSync(behaviorFile) ? JSON.parse(readFileSync(behaviorFile, "utf8")) : {};
  return map[providerID] ?? "ok";
}

function log(entry) {
  if (logFile) appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
}

function emit(type, properties) {
  const payload = `data: ${JSON.stringify({ type, properties })}\n\n`;
  for (const client of clients) client.write(payload);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assistant(sessionID, providerID, modelID, extra = {}) {
  return {
    id: `msg_${Math.random().toString(16).slice(2, 10)}`,
    sessionID,
    role: "assistant",
    providerID,
    modelID,
    time: { created: Date.now() },
    ...extra,
  };
}

async function runPrompt(sessionID, body) {
  const { providerID, modelID } = body.model;
  const behavior = behaviorFor(providerID);
  const text = (body.parts?.[0]?.text ?? "").slice(0, 2000);
  log({
    type: "prompt",
    sessionID,
    providerID,
    modelID,
    agent: body.agent,
    variant: body.variant,
    behavior,
    text,
  });
  emit("session.status", { sessionID, status: { type: "busy" } });
  if (behavior === "hang") return;
  if (behavior === "401") {
    const error = {
      name: "APIError",
      data: { message: "mock invalid api key", statusCode: 401, isRetryable: false },
    };
    emit("message.updated", { info: assistant(sessionID, providerID, modelID, { error }) });
    emit("session.error", { sessionID, error });
    emit("session.status", { sessionID, status: { type: "idle" } });
    return;
  }
  if (behavior === "429") {
    for (let attempt = 1; attempt <= 40 && !aborted.has(sessionID); attempt += 1) {
      emit("session.status", {
        sessionID,
        status: {
          type: "retry",
          attempt,
          message: "mock rate limit exceeded",
          next: Date.now() + 100,
        },
      });
      await sleep(60);
    }
    return;
  }
  if (behavior === "permission") {
    for (let index = 1; index <= 18; index += 1) {
      emit("permission.asked", {
        id: `per_${index}`,
        sessionID,
        permission: "bash",
        patterns: ["git status --short"],
        always: ["*"],
      });
    }
    await sleep(150);
  }
  const seenBefore =
    logFile && existsSync(logFile)
      ? readFileSync(logFile, "utf8")
          .split("\n")
          .filter((line) => line.includes(`"behavior":"${behavior}"`)).length
      : 0;
  if (behavior.startsWith("children-mixed:") && seenBefore <= 1) {
    const childProvider = behavior.split(":")[1];
    const good = `ses_child_ok_${sessions}`;
    const bad = `ses_child_bad_${sessions}`;
    emit("session.created", { info: { id: good, parentID: sessionID } });
    emit("session.created", { info: { id: bad, parentID: sessionID } });
    emit("message.updated", {
      info: assistant(good, "openai", "child-ok", { time: { created: 1, completed: 2 } }),
    });
    emit("message.updated", { info: assistant(bad, childProvider, "child-model") });
    for (let attempt = 1; attempt <= 40 && !aborted.has(bad); attempt += 1) {
      emit("session.status", {
        sessionID: bad,
        status: { type: "retry", attempt, message: "mock rate limit exceeded", next: Date.now() },
      });
      await sleep(60);
    }
    return;
  }
  if (behavior === "hung-tool") {
    emit("message.part.updated", {
      part: { type: "tool", sessionID, callID: "call_h", state: { status: "running" } },
    });
    return;
  }
  if (behavior === "child-unknown") {
    const child = `ses_child_unknown_${sessions}`;
    emit("session.created", { info: { id: child, parentID: sessionID } });
    for (let attempt = 1; attempt <= 40 && !aborted.has(child); attempt += 1) {
      emit("session.status", {
        sessionID: child,
        status: { type: "retry", attempt, message: "mock rate limit exceeded", next: Date.now() },
      });
      await sleep(60);
    }
    return;
  }
  if (behavior === "slow-tool") {
    const part = (status) => ({ type: "tool", sessionID, callID: "call_1", state: { status } });
    emit("message.part.updated", { part: part("running") });
    await sleep(2500);
    emit("message.part.updated", { part: part("completed") });
  }
  if (
    behavior.startsWith("child-429:") ||
    (behavior.startsWith("child-429-first:") && seenBefore <= 1)
  ) {
    const childProvider = behavior.split(":")[1];
    const child = `ses_child_${sessions}`;
    emit("session.created", { info: { id: child, parentID: sessionID } });
    emit("message.updated", { info: assistant(child, childProvider, "child-model") });
    for (let attempt = 1; attempt <= 40 && !aborted.has(child); attempt += 1) {
      emit("session.status", {
        sessionID: child,
        status: {
          type: "retry",
          attempt,
          message: "mock rate limit exceeded",
          next: Date.now() + 100,
        },
      });
      await sleep(60);
    }
    return;
  }
  const info = assistant(sessionID, providerID, modelID, {
    time: { created: Date.now(), completed: Date.now() },
  });
  emit("message.updated", { info });
  emit("session.status", { sessionID, status: { type: "idle" } });
  emit("session.idle", { sessionID });
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : undefined;
}

const server = createServer(async (request, response) => {
  const expected = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
  if (request.headers.authorization !== expected) {
    response.writeHead(401).end("unauthorized");
    return;
  }
  const url = new URL(request.url, "http://x");
  const json = (value, status = 200) => {
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
  };
  if (request.method === "GET" && url.pathname === "/global/health")
    return json({ healthy: true, version: "fake" });
  if (request.method === "GET" && url.pathname === "/event") {
    response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    response.write(`data: ${JSON.stringify({ type: "server.connected", properties: {} })}\n\n`);
    clients.add(response);
    const beat = setInterval(
      () =>
        response.write(`data: ${JSON.stringify({ type: "server.heartbeat", properties: {} })}\n\n`),
      400,
    );
    request.on("close", () => {
      clearInterval(beat);
      clients.delete(response);
    });
    return;
  }
  if (request.method === "POST" && url.pathname === "/session") {
    sessions += 1;
    return json({ id: `ses_fake_${sessions}` });
  }
  const match = /^\/session\/([^/]+)\/(prompt_async|abort|message|permissions\/[^/]+)$/.exec(
    url.pathname,
  );
  if (match) {
    const [, id, action] = match;
    if (action === "prompt_async" && request.method === "POST") {
      const body = await readBody(request);
      aborted.delete(id);
      response.writeHead(204).end();
      runPrompt(id, body).catch((error) => log({ type: "fake-error", message: error.message }));
      return;
    }
    if (action === "abort" && request.method === "POST") {
      aborted.add(id);
      log({ type: "abort", sessionID: id });
      return json(true);
    }
    if (action === "message" && request.method === "GET") {
      return json([
        { info: { role: "assistant" }, parts: [{ type: "text", text: `fake answer for ${id}` }] },
      ]);
    }
    if (action.startsWith("permissions/") && request.method === "POST") {
      const body = await readBody(request);
      log({ type: "permission-reply", sessionID: id, response: body?.response });
      return json(true);
    }
  }
  response.writeHead(404).end("not found");
});

server.listen(port, "127.0.0.1");
process.on("SIGTERM", () => process.exit(0));
