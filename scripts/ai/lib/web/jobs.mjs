import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

export const JOB_TIMEOUT_MS = 150_000;

export function runWorkerJob(ctx, job, args = {}, { timeoutMs = JOB_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(new URL("./opencode-worker.mjs", import.meta.url)), {
      workerData: { job, root: ctx.root, args },
      env: ctx.env,
    });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error("the OpenCode request timed out"));
    }, timeoutMs);
    const done = (settle, value) => {
      clearTimeout(timer);
      settle(value);
    };
    worker.once("message", (message) => {
      worker.terminate();
      if (message.error) done(reject, new Error(message.error));
      else done(resolve, message.data);
    });
    worker.once("error", (error) => done(reject, error));
    worker.once("exit", (code) => {
      if (code !== 0) done(reject, new Error(`the OpenCode request stopped (code ${code})`));
    });
  });
}
