// Adapter for OpenCode 1.x (verified on 1.18.3): the only place that knows the V1 configuration keys,
// REST routes, SSE event names and the shape of V1 error objects. The core works with the
// normalized events and the driver below; a new OpenCode generation gets its own adapter file.
import { normalizeError } from "../classify.mjs";

export const id = "opencode-v1";
export const supportedRange = "1.x";
export const healthPath = "/global/health";

export function supports(version) {
  return Boolean(version) && version.major === 1;
}

const openCodeProviderIds = (registry, providerKeys) =>
  providerKeys.map((key) => registry.providers.providers[key].opencode);

export function buildConfig({ registry, settings, resolution }) {
  const profile = registry.profiles[resolution.configuredProfile];
  const enabledKeys = profile.allowedProviders.filter((key) => resolution.providers[key]?.enabled);
  const config = {
    $schema: "https://opencode.ai/config.json",
    enabled_providers: openCodeProviderIds(registry, enabledKeys),
    agent: {},
  };
  const primary = resolution.roles[registry.agents.roleDefaults.primaryRole];
  const economy = Object.values(resolution.roles).find(
    (r) =>
      r.status === "ok" &&
      registry.models.aliases[r.alias]?.tier === "economy" &&
      r.provider === primary?.provider,
  );
  if (economy) config.small_model = economy.model;
  for (const [role, entry] of Object.entries(resolution.roles)) {
    if (entry.status !== "ok") continue;
    config.agent[role] = { model: entry.model };
    if (entry.variant) config.agent[role].variant = entry.variant;
  }
  const { providerTimeoutMs, chunkTimeoutMs } = settings.openCode ?? {};
  if (providerTimeoutMs > 0 || chunkTimeoutMs > 0) {
    config.provider = {};
    for (const key of enabledKeys) {
      const providerId = registry.providers.providers[key].opencode;
      const options = {};
      if (providerTimeoutMs > 0) options.timeout = providerTimeoutMs;
      if (chunkTimeoutMs > 0) options.chunkTimeout = chunkTimeoutMs;
      config.provider[providerId] = { options };
    }
  }
  return config;
}

export const toPlainError = normalizeError;

function normalizeTokens(tokens) {
  if (!tokens || typeof tokens !== "object") return null;
  const out = {
    input: tokens.input,
    output: tokens.output,
    reasoning: tokens.reasoning,
    cacheRead: tokens.cache?.read,
    cacheWrite: tokens.cache?.write,
  };
  return Object.values(out).some((value) => Number.isFinite(value)) ? out : null;
}

const EDIT_TOOLS = new Set(["edit", "write", "multiedit"]);
const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)\s*$/gm;

export function describeToolCall(input, output) {
  const tool = input?.tool;
  const args = output?.args ?? input?.args ?? {};
  if (tool === "task") {
    return {
      kind: "delegate",
      sessionId: input.sessionID,
      callId: input.callID,
      agent: args.subagent_type ?? null,
    };
  }
  if (EDIT_TOOLS.has(tool)) {
    return {
      kind: "edit",
      sessionId: input.sessionID,
      tool,
      files: typeof args.filePath === "string" ? [args.filePath] : [],
    };
  }
  if (tool === "apply_patch") {
    const text = typeof args.patchText === "string" ? args.patchText : "";
    return {
      kind: "edit",
      sessionId: input.sessionID,
      tool,
      files: [...text.matchAll(PATCH_FILE)].map((match) => match[1]),
    };
  }
  return null;
}

export function normalizeEvent(event) {
  const props = event?.properties ?? {};
  switch (event?.type) {
    case "server.heartbeat":
    case "server.connected":
      return { kind: "heartbeat" };
    case "session.created":
      return {
        kind: "session-created",
        sessionId: props.info?.id,
        parentId: props.info?.parentID ?? null,
      };
    case "message.updated": {
      const info = props.info ?? {};
      if (info.role !== "assistant") return { kind: "other", type: event.type };
      return {
        kind: "assistant",
        sessionId: info.sessionID,
        providerID: info.providerID ?? null,
        modelID: info.modelID ?? null,
        error: info.error ? toPlainError(info.error) : null,
        completed: Boolean(info.time?.completed),
        messageId: info.id ?? null,
        agent: info.agent ?? info.mode ?? null,
        tokens: normalizeTokens(info.tokens),
        durationMs:
          info.time?.completed && info.time?.created
            ? Math.max(0, info.time.completed - info.time.created)
            : null,
      };
    }
    case "message.part.updated": {
      const part = props.part ?? {};
      if (part.type !== "tool") return { kind: "other", type: event.type };
      return {
        kind: "tool",
        sessionId: part.sessionID ?? props.sessionID,
        callId: part.callID ?? part.id,
        tool: part.tool ?? null,
        status: part.state?.status ?? "unknown",
      };
    }
    case "session.error":
      return {
        kind: "error",
        sessionId: props.sessionID ?? null,
        error: toPlainError(props.error),
      };
    case "session.status": {
      const status = props.status ?? {};
      if (status.type === "retry") {
        return {
          kind: "retry",
          sessionId: props.sessionID,
          attempt: status.attempt ?? 0,
          message: status.message ?? "",
        };
      }
      if (status.type === "idle") return { kind: "idle", sessionId: props.sessionID };
      if (status.type === "busy") return { kind: "busy", sessionId: props.sessionID };
      return { kind: "other", type: event.type };
    }
    case "session.idle":
      return { kind: "idle", sessionId: props.sessionID };
    case "permission.asked":
    case "permission.updated":
      return {
        kind: "permission",
        id: props.id,
        sessionId: props.sessionID,
        permission: props.permission ?? props.type ?? "unknown",
        patterns: Array.isArray(props.patterns) ? props.patterns.slice(0, 5) : [],
      };
    default:
      return { kind: "other", type: event?.type };
  }
}

export function createDriver(client) {
  return {
    async createSession(title) {
      const created = await client.request("POST", "/session", { title });
      return created.id;
    },
    async prompt(sessionId, { role, providerID, modelID, variant, text }) {
      const body = { agent: role, model: { providerID, modelID }, parts: [{ type: "text", text }] };
      if (variant) body.variant = variant;
      await client.request("POST", `/session/${sessionId}/prompt_async`, body, {
        timeoutMs: 30000,
      });
    },
    async abort(sessionId) {
      await client.request("POST", `/session/${sessionId}/abort`, undefined, { timeoutMs: 8000 });
    },
    async rejectPermission(sessionId, permissionId) {
      await client.request("POST", `/session/${sessionId}/permissions/${permissionId}`, {
        response: "reject",
      });
    },
    async lastAssistantText(sessionId) {
      const messages = await client.request("GET", `/session/${sessionId}/message`);
      if (!Array.isArray(messages)) return "";
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messages[i]?.info?.role !== "assistant") continue;
        return (messages[i].parts ?? [])
          .filter((part) => part.type === "text" && part.text)
          .map((part) => part.text)
          .join("\n")
          .trim();
      }
      return "";
    },
    async *events(signal, onOpen) {
      for await (const raw of client.events("/event", signal, onOpen)) yield normalizeEvent(raw);
    },
  };
}
