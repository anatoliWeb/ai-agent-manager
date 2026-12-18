import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import test from "node:test";
import { makeRepo } from "./helpers.mjs";
import { get, openPanel, panelDeps, post, send } from "./web-helpers.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, label) {
  for (let waited = 0; waited < 400; waited += 1) {
    if (check()) return;
    await sleep(10);
  }
  assert.fail(`timed out: ${label}`);
}

function modelsAdvisor(state) {
  return {
    allowedAdvisorModels: async (_ctx, options) => {
      state.calls += 1;
      state.signals.push(options.signal);
      state.spawnFns.push(options.spawnFn);
      if (state.gate) {
        await Promise.race([
          state.gate,
          new Promise((_resolve, reject) =>
            options.signal.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true,
            }),
          ),
        ]);
      }
      return { ok: true, models: [{ id: "openai/gpt-6.3-astra", provider: "gpt" }] };
    },
  };
}

async function withModels(run, { gate } = {}) {
  const repo = makeRepo();
  const state = { calls: 0, signals: [], spawnFns: [], gate };
  let clock = 1_000_000;
  const panel = await openPanel(repo, {
    env: { AI_ADVISOR_ENABLED: "1" },
    deps: panelDeps({ advisor: modelsAdvisor(state), now: () => clock }),
  });
  try {
    await run(panel, state, { advance: (ms) => (clock += ms) });
  } finally {
    await panel.close();
    repo.cleanup();
  }
}

function openRequest(panel, path) {
  const target = new URL(panel.url);
  const request = httpRequest({
    host: target.hostname,
    port: target.port,
    path,
    agent: false,
    headers: { Host: target.host },
  });
  request.on("error", () => {});
  request.end();
  return request;
}

test("the model list is cached for 60 seconds", async () => {
  await withModels(async (panel, state, clock) => {
    for (let index = 0; index < 3; index += 1) {
      const response = await get(panel, "/advisor/models");
      assert.equal(response.status, 200);
      assert.equal(response.json().models[0].id, "openai/gpt-6.3-astra");
    }
    assert.equal(state.calls, 1);
    clock.advance(59_000);
    await get(panel, "/advisor/models");
    assert.equal(state.calls, 1);
    clock.advance(2_000);
    await get(panel, "/advisor/models");
    assert.equal(state.calls, 2);
  });
});

test("simultaneous requests share one lookup", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await withModels(
    async (panel, state) => {
      const all = Promise.all([1, 2, 3, 4].map(() => get(panel, "/advisor/models")));
      await until(() => state.calls === 1, "the lookup started");
      await sleep(100);
      assert.equal(state.calls, 1);
      release();
      const responses = await all;
      assert.deepEqual(
        responses.map((response) => response.status),
        [200, 200, 200, 200],
      );
      assert.equal(state.calls, 1);
    },
    { gate },
  );
});

test("the lookup is aborted when the only client disconnects, and the abort is not cached", async () => {
  const never = new Promise(() => {});
  await withModels(
    async (panel, state) => {
      const first = openRequest(panel, "/api/advisor/models");
      await until(() => state.calls === 1, "the lookup started");
      assert.equal(state.signals[0].aborted, false);
      first.destroy();
      await until(() => state.signals[0].aborted, "the lookup was aborted");
      state.gate = null;
      const again = await get(panel, "/advisor/models");
      assert.equal(again.status, 200);
      assert.equal(state.calls, 2);
      assert.equal(state.signals[1].aborted, false);
    },
    { gate: never },
  );
});

test("the lookup continues while another client still waits", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await withModels(
    async (panel, state) => {
      const leaving = openRequest(panel, "/api/advisor/models");
      const staying = get(panel, "/advisor/models");
      await until(() => state.calls === 1, "the lookup started");
      await sleep(100);
      leaving.destroy();
      await sleep(150);
      assert.equal(state.signals[0].aborted, false);
      release();
      assert.equal((await staying).status, 200);
      assert.equal(state.calls, 1);
    },
    { gate },
  );
});

test("processes started for the lookup are tied to the same abort signal", async () => {
  const never = new Promise(() => {});
  await withModels(
    async (panel, state) => {
      const request = openRequest(panel, "/api/advisor/models");
      await until(() => state.calls === 1, "the lookup started");
      const child = state.spawnFns[0](process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        stdio: "ignore",
        windowsHide: true,
      });
      const ended = new Promise((resolve) => child.once("close", resolve));
      child.on("error", () => {});
      assert.ok(Number.isInteger(child.pid));
      request.destroy();
      await Promise.race([
        ended,
        sleep(8000).then(() => {
          child.kill();
          assert.fail("the child process was not stopped by the abort");
        }),
      ]);
    },
    { gate: never },
  );
});

test("an API request that a browser marks as cross-site is refused", async () => {
  const repo = makeRepo();
  const panel = await openPanel(repo, { deps: panelDeps() });
  try {
    const call = (site, extra = {}) =>
      send(`${panel.url}/api/health`, { headers: { "Sec-Fetch-Site": site, ...extra } });
    assert.equal((await call("cross-site")).status, 403);
    assert.equal((await call("Cross-Site")).status, 403);
    assert.equal((await call("same-site")).status, 403);
    assert.equal((await call("same-site", { Origin: "http://localhost:1" })).status, 403);
    for (const site of ["same-origin", "none"]) assert.equal((await call(site)).status, 200, site);
    assert.equal((await send(`${panel.url}/api/health`)).status, 200);

    const refused = await post(
      panel,
      "/settings/reset",
      { key: "maxAgents" },
      { "Sec-Fetch-Site": "cross-site" },
    );
    assert.equal(refused.status, 403);
    const accepted = await post(
      panel,
      "/settings/reset",
      { key: "maxAgents" },
      { "Sec-Fetch-Site": "same-origin" },
    );
    assert.equal(accepted.status, 200);
    assert.equal(
      (await send(`${panel.url}/`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status,
      200,
    );
  } finally {
    await panel.close();
    repo.cleanup();
  }
});
