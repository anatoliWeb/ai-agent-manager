import { parentPort, workerData } from "node:worker_threads";
import { modelsData, providersData } from "../cli/inspect.mjs";
import { createContext, resolveSettings } from "../context.mjs";
import { defaultDeps } from "../doctor.mjs";

const jobs = {
  opencode(ctx) {
    return {
      providers: providersData(ctx, { check: true, deps: defaultDeps }),
      models: modelsData(ctx, { check: true, deps: defaultDeps }),
    };
  },

  models(ctx) {
    const launcher = defaultDeps.resolveLauncher(resolveSettings(ctx).settings, ctx.env);
    if (!launcher.ok) return { error: launcher.reason };
    const known = defaultDeps.listModels(launcher, ctx.root);
    return known ? { models: [...known] } : { error: "opencode models failed or timed out" };
  },

  async "advisor-run"(ctx, args) {
    const advisor = await import("../advisor/index.mjs");
    return advisor.runAdvisor(ctx, args, defaultDeps);
  },
};

try {
  const ctx = createContext({ root: workerData.root });
  const data = await jobs[workerData.job](ctx, workerData.args);
  parentPort.postMessage({ data });
} catch (error) {
  parentPort.postMessage({ error: error.message });
}
