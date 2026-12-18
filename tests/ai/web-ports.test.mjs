import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import {
  MAX_FURTHER_PORTS,
  listenWithFallback,
  portAnswers,
  waitPortClosed,
} from "../../scripts/ai/lib/web/ports.mjs";
import { occupyPort } from "./web-helpers.mjs";

function busyEverywhere() {
  const server = new EventEmitter();
  server.attempts = [];
  server.listen = ({ port }) => {
    server.attempts.push(port);
    setImmediate(() =>
      server.emit("error", Object.assign(new Error("busy"), { code: "EADDRINUSE" })),
    );
  };
  return server;
}

test("a busy port moves to the next free one when autoPort is on", async () => {
  const holder = await occupyPort();
  const server = createServer();
  try {
    const result = await listenWithFallback(server, {
      host: "127.0.0.1",
      port: holder.port,
      autoPort: true,
    });
    assert.notEqual(result.port, holder.port);
    assert.ok(result.port > holder.port && result.port <= holder.port + MAX_FURTHER_PORTS);
    assert.equal(result.requested, holder.port);
    assert.equal(await portAnswers("127.0.0.1", holder.port), true);
  } finally {
    server.close();
    await holder.close();
  }
});

test("a busy port is a clear failure when autoPort is off", async () => {
  const holder = await occupyPort();
  const server = createServer();
  try {
    await assert.rejects(
      listenWithFallback(server, { host: "127.0.0.1", port: holder.port, autoPort: false }),
      (error) => error.code === "EPORTBUSY" && error.port === holder.port,
    );
    assert.equal(server.listening, false);
  } finally {
    await holder.close();
  }
});

test("at most 20 further ports are tried", async () => {
  const server = busyEverywhere();
  await assert.rejects(
    listenWithFallback(server, { host: "127.0.0.1", port: 9000, autoPort: true }),
    (error) => error.code === "EPORTRANGE" && error.last === 9020,
  );
  assert.equal(server.attempts.length, 21);
  assert.deepEqual([server.attempts[0], server.attempts.at(-1)], [9000, 9020]);
});

test("the search stops at the last valid port number", async () => {
  const server = busyEverywhere();
  await assert.rejects(
    listenWithFallback(server, { host: "127.0.0.1", port: 65530, autoPort: true }),
    (error) => error.code === "EPORTRANGE",
  );
  assert.equal(server.attempts.at(-1), 65535);
});

test("only address-in-use and access errors move to the next port", async () => {
  const server = new EventEmitter();
  let calls = 0;
  server.listen = () => {
    calls += 1;
    setImmediate(() =>
      server.emit("error", Object.assign(new Error("boom"), { code: "EADDRNOTAVAIL" })),
    );
  };
  await assert.rejects(
    listenWithFallback(server, { host: "127.0.0.1", port: 9000, autoPort: true }),
    (error) => error.code === "EADDRNOTAVAIL",
  );
  assert.equal(calls, 1);
});

test("a permission error counts as a busy port", async () => {
  const server = new EventEmitter();
  const attempts = [];
  server.address = () => ({ port: attempts.at(-1) });
  server.listen = ({ port }) => {
    attempts.push(port);
    setImmediate(() =>
      attempts.length < 3
        ? server.emit("error", Object.assign(new Error("denied"), { code: "EACCES" }))
        : server.emit("listening"),
    );
  };
  const result = await listenWithFallback(server, {
    host: "127.0.0.1",
    port: 9000,
    autoPort: true,
  });
  assert.equal(result.port, 9002);
});

test("port 0 asks the system for any free port", async () => {
  const server = createServer();
  try {
    const result = await listenWithFallback(server, {
      host: "127.0.0.1",
      port: 0,
      autoPort: false,
    });
    assert.ok(result.port > 0);
    assert.equal(result.requested, 0);
  } finally {
    server.close();
  }
});

test("waitPortClosed sees a port that closes", async () => {
  const holder = await occupyPort();
  assert.equal(await waitPortClosed("127.0.0.1", holder.port, { timeoutMs: 200 }), false);
  const closing = waitPortClosed("127.0.0.1", holder.port, { timeoutMs: 3000, intervalMs: 20 });
  await holder.close();
  assert.equal(await closing, true);
});
