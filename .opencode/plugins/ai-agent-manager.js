// ai-agent-manager plugin: records provider failures of interactive OpenCode sessions, limits the
// number of simultaneously active agents, protects files from concurrent edits by several agents and
// collects usage statistics (on by default, AI_STATS=0 turns it off). It never changes models, permissions or files outside
// .opencode/runtime. OpenCode event and tool shapes are read through the adapter.
import { isAbsolute, resolve } from "node:path";
import { describeToolCall, normalizeEvent } from "../../scripts/ai/lib/adapter/v1.mjs";
import { classifyError } from "../../scripts/ai/lib/classify.mjs";
import { createContext, resolveSettings, runtimeSettings } from "../../scripts/ai/lib/context.mjs";
import { recordProviderFailure, recordProviderSuccess } from "../../scripts/ai/lib/record.mjs";
import {
  acquireLeases,
  acquireSlot,
  leaseConflictMessage,
  registerAgent,
  releaseAgent,
  releaseSessionLeases,
  slotTimeoutMessage,
  touchAgents,
} from "../../scripts/ai/lib/slots.mjs";
import { currentTaskId } from "../../scripts/ai/lib/outcomes.mjs";
import { recordUsage } from "../../scripts/ai/lib/stats.mjs";
import { logEvent, readSession } from "../../scripts/ai/lib/state.mjs";

const SEEN_LIMIT = 2000;

const retryId = (sessionId, messageId, attempt) =>
  sessionId
    ? ["r", sessionId, messageId, attempt].filter((part) => part != null).join(":")
    : undefined;

export default async function aiAgentManager({ directory, worktree }) {
  const supervised = process.env.AI_AGENT_SUPERVISED === "1";
  const root = worktree && worktree !== "/" ? worktree : directory;
  const ctx = createContext({ root });
  const lastAssistant = new Map();
  const reported = new Set();
  const counted = new Set();
  const parents = new Map();
  const taskSlots = new Map();
  const ended = new Set();

  const safe = async (fn) => {
    try {
      await fn();
    } catch (error) {
      try {
        logEvent(ctx, "plugin-error", { message: error?.message });
      } catch {
        // nothing else to do
      }
    }
  };

  const slotTicket = (sessionId, callId) => `call:${sessionId}:${callId}`;

  const releaseTaskSlot = async (ticket) => {
    if (!taskSlots.has(ticket)) return;
    await releaseAgent(ctx, ticket);
    taskSlots.delete(ticket);
  };

  const releaseParentSlots = async (sessionId) => {
    for (const [ticket, parent] of [...taskSlots]) {
      if (parent === sessionId) await releaseTaskSlot(ticket);
    }
  };

  const heartbeat = async (sessionId) => {
    const parent = parents.get(sessionId);
    const family = new Set([sessionId, parent].filter(Boolean));
    const tickets = [...taskSlots]
      .filter(([, owner]) => family.has(owner))
      .map(([ticket]) => ticket);
    await touchAgents(ctx, [...family, ...tickets]);
  };

  const countOnce = (messageId) => {
    if (!messageId) return true;
    if (counted.has(messageId)) return false;
    counted.add(messageId);
    if (counted.size > SEEN_LIMIT) counted.delete(counted.values().next().value);
    return true;
  };

  const taggedTask = () => {
    try {
      const session = supervised ? readSession(ctx) : null;
      if (session?.taskGiven && session.task) return session.task;
      return currentTaskId(ctx);
    } catch {
      return undefined;
    }
  };

  const handleUsage = async (event) => {
    const completedMessage = event.kind === "assistant" && event.providerID && event.completed;
    if (!completedMessage && event.kind !== "retry") return;
    if (!runtimeSettings(ctx).stats.enabled) return;
    if (completedMessage) {
      if (!countOnce(event.messageId)) return;
      const base = {
        id: event.messageId ? `m:${event.messageId}` : undefined,
        session: event.sessionId,
        parentSession: parents.get(event.sessionId),
        agent: event.agent,
        provider: event.providerID,
        model: event.modelID,
        task: taggedTask(),
      };
      if (event.error) {
        const classification = classifyError(event.error);
        await recordUsage(ctx, {
          ...base,
          kind: "error",
          class: classification.class,
          status: classification.status,
          durationMs: event.durationMs,
        });
        return;
      }
      await recordUsage(ctx, {
        ...base,
        kind: "message",
        tokens: event.tokens,
        durationMs: event.durationMs,
      });
      return;
    }
    const known = lastAssistant.get(event.sessionId);
    await recordUsage(ctx, {
      id: retryId(event.sessionId, known?.messageId, event.attempt),
      kind: "retry",
      session: event.sessionId,
      parentSession: parents.get(event.sessionId),
      agent: known?.agent,
      provider: known?.providerID,
      model: known?.modelID,
      attempt: event.attempt,
      task: taggedTask(),
    });
  };

  const handleFailures = async (event, raw) => {
    if (event.kind === "assistant" && event.providerID) {
      const messageId = raw?.properties?.info?.id ?? null;
      lastAssistant.set(event.sessionId, {
        providerID: event.providerID,
        modelID: event.modelID,
        agent: event.agent,
        messageId,
      });
      if (event.error) {
        await recordProviderFailure(ctx, {
          dedupeKey: `msg:${messageId ?? `${event.sessionId}:${event.modelID}:${event.error.status}`}`,
          providerID: event.providerID,
          modelID: event.modelID,
          error: event.error,
          sessionID: event.sessionId,
        });
      } else if (event.completed) {
        await recordProviderSuccess(ctx, {
          providerID: event.providerID,
          modelID: event.modelID,
        });
      }
      return;
    }
    if (event.kind === "error") {
      const known = lastAssistant.get(event.sessionId);
      if (!known || !event.error) return;
      await recordProviderFailure(ctx, {
        dedupeKey: `msg:${known.messageId ?? `${event.sessionId}:${known.modelID}:${event.error.status}`}`,
        providerID: known.providerID,
        modelID: known.modelID,
        error: event.error,
        sessionID: event.sessionId,
      });
      return;
    }
    if (event.kind === "retry") {
      const { settings } = resolveSettings(ctx);
      if (event.attempt <= settings.maxRetries) return;
      const known = lastAssistant.get(event.sessionId);
      if (!known) return;
      const key = `retry:${event.sessionId}:${known.providerID}/${known.modelID}`;
      if (reported.has(key)) return;
      reported.add(key);
      const classification = classifyError({ name: "RetryStatus", message: event.message });
      if (classification.scope !== "provider") return;
      await recordProviderFailure(ctx, {
        dedupeKey: key,
        providerID: known.providerID,
        modelID: known.modelID,
        error: classification,
        force: true,
        sessionID: event.sessionId,
      });
    }
  };

  const handleLifecycle = async (event, raw) => {
    if (event.kind === "session-created") {
      if (event.parentId) parents.set(event.sessionId, event.parentId);
      return;
    }
    if (event.kind === "busy" && event.sessionId) {
      ended.delete(event.sessionId);
      if (!parents.has(event.sessionId)) {
        await registerAgent(ctx, { sessionId: event.sessionId, agent: "coordinator", root: true });
      }
      return;
    }
    if (event.kind === "idle" && event.sessionId) {
      ended.add(event.sessionId);
      await releaseSessionLeases(ctx, event.sessionId);
      await releaseParentSlots(event.sessionId);
      if (!parents.has(event.sessionId)) await releaseAgent(ctx, event.sessionId);
      return;
    }
    if (event.kind === "tool" && event.tool === "task") {
      if (event.status === "completed" || event.status === "error") {
        await releaseTaskSlot(slotTicket(event.sessionId, event.callId));
      }
      return;
    }
    if ((event.kind === "assistant" || event.kind === "tool") && event.sessionId) {
      await heartbeat(event.sessionId);
      return;
    }
    if (raw?.type === "session.deleted") {
      const sessionId = raw.properties?.info?.id ?? raw.properties?.sessionID;
      if (!sessionId) return;
      ended.add(sessionId);
      await releaseSessionLeases(ctx, sessionId);
      await releaseParentSlots(sessionId);
      await releaseAgent(ctx, sessionId);
    }
  };

  const absolute = (file) => (isAbsolute(file) ? file : resolve(directory, file));

  const CANCELLED = "ai-agent-manager: wait cancelled";

  const cancellableSleep = (sessionId) => async (ms) => {
    if (ended.has(sessionId)) throw new Error(CANCELLED);
    await new Promise((done) => setTimeout(done, ms));
    if (ended.has(sessionId)) throw new Error(CANCELLED);
  };

  const sessionEndedMessage =
    "The session that started this call has ended, so the call was cancelled.";

  const gateDelegation = async (call) => {
    const ticket = slotTicket(call.sessionId, call.callId);
    await releaseSessionLeases(ctx, call.sessionId);
    const slot = await acquireSlot(ctx, {
      sessionId: ticket,
      agent: call.agent ?? "subagent",
      parentId: call.sessionId,
      sleep: cancellableSleep(call.sessionId),
    });
    if (!slot.ok) return slotTimeoutMessage(slot);
    if (ended.has(call.sessionId)) {
      await releaseAgent(ctx, ticket);
      return sessionEndedMessage;
    }
    taskSlots.set(ticket, call.sessionId);
    return null;
  };

  const gateEdit = async (call) => {
    if (!runtimeSettings(ctx).fileLeases) return null;
    const files = [...new Set(call.files.map(absolute))];
    if (files.length === 0) return null;
    const lease = await acquireLeases(ctx, {
      sessionId: call.sessionId,
      agent: lastAssistant.get(call.sessionId)?.agent ?? "agent",
      files,
      sleep: cancellableSleep(call.sessionId),
    });
    return lease.ok ? null : leaseConflictMessage(lease);
  };

  const handleEvent = async ({ event: raw }) => {
    const event = normalizeEvent(raw);
    await safe(() => handleLifecycle(event, raw));
    await safe(() => handleUsage(event));
    if (!supervised) await safe(() => handleFailures(event, raw));
    else if (event.kind === "assistant" && event.providerID) {
      lastAssistant.set(event.sessionId, {
        providerID: event.providerID,
        modelID: event.modelID,
        agent: event.agent,
        messageId: raw?.properties?.info?.id ?? null,
      });
    }
  };

  let eventQueue = Promise.resolve();

  return {
    "tool.execute.before": async (input, output) => {
      let failure = null;
      await safe(async () => {
        const call = describeToolCall(input, output);
        if (!call) return;
        try {
          failure = call.kind === "delegate" ? await gateDelegation(call) : await gateEdit(call);
        } catch (error) {
          if (error?.message !== CANCELLED) throw error;
          failure = sessionEndedMessage;
        }
      });
      if (failure) throw new Error(failure);
    },
    event: (input) => {
      eventQueue = eventQueue.then(() => handleEvent(input)).catch(() => {});
      return eventQueue;
    },
  };
}
