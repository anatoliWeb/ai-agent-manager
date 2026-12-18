import { createConnection } from "node:net";

export const MAX_FURTHER_PORTS = 20;

const RETRY_CODES = new Set(["EADDRINUSE", "EACCES"]);

export function bareHost(host) {
  return String(host).replace(/^\[|\]$/g, "");
}

export function hostForUrl(host) {
  const bare = bareHost(host);
  return bare.includes(":") ? `[${bare}]` : bare;
}

export function portError(code, details) {
  return Object.assign(new Error(`${code}: port ${details.port}`), { code, ...details });
}

function listenOnce(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(server.address().port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ port, host: bareHost(host) });
  });
}

export async function listenWithFallback(server, { host, port, autoPort }) {
  if (port === 0) return { port: await listenOnce(server, 0, host), requested: 0 };
  const last = Math.min(65535, port + (autoPort ? MAX_FURTHER_PORTS : 0));
  for (let candidate = port; candidate <= last; candidate += 1) {
    try {
      return { port: await listenOnce(server, candidate, host), requested: port };
    } catch (error) {
      if (!RETRY_CODES.has(error.code)) throw error;
    }
  }
  throw portError(autoPort ? "EPORTRANGE" : "EPORTBUSY", { port, last });
}

export function portAnswers(host, port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: bareHost(host), port });
    const finish = (answers) => {
      socket.destroy();
      resolve(answers);
    };
    socket.setTimeout(timeoutMs, () => finish(true));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

export async function waitPortClosed(host, port, { timeoutMs = 10000, intervalMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!(await portAnswers(host, port))) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
