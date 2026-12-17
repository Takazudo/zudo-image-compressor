import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getEventListeners } from "node:events";
import { compressImage, CompressionError } from "../dist/index.js";
import source from "../dist/source.js";

const input = new Blob(["hello"]);
test("same worker bytes and SSR-safe import", async () => {
  assert.equal(source, readFileSync("dist/worker.js", "utf8"));
  await assert.rejects(compressImage(input), { code: "WORKER_FAILED" });
  await assert.rejects(compressImage(new Blob([new Uint8Array(33554433)])), {
    code: "LIMIT_EXCEEDED",
  });
});
test("queue cancellation, stale messages, failure and cleanup", async (t) => {
  globalThis.location = new URL("https://example.test/");
  const workers = [];
  globalThis.Worker = class {
    constructor() {
      workers.push(this);
    }
    postMessage() {}
    terminate() {
      this.closed = true;
    }
  };
  const revoke = t.mock.method(URL, "revokeObjectURL");
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const a = new AbortController(),
    b = new AbortController();
  const first = compressImage(input, { signal: a.signal });
  const second = compressImage(input, { signal: b.signal });
  const third = compressImage(input);
  await tick();
  assert.equal(workers.length, 1);
  const stale = workers[0].onmessage;
  b.abort("queued");
  await assert.rejects(second, (e) => e === "queued");
  a.abort();
  await assert.rejects(first, { name: "AbortError" });
  await tick();
  stale({ data: { error: "INVALID_IMAGE" } });
  assert.equal(workers.length, 2);
  workers[1].onmessage({ data: { error: "ENCODE_FAILED" } });
  await assert.rejects(
    third,
    (e) => e instanceof CompressionError && e.code === "ENCODE_FAILED",
  );
  for (const c of [a, b])
    assert.equal(getEventListeners(c.signal, "abort").length, 0);
  assert.ok(workers.every((w) => w.closed && !w.onmessage));
  assert.equal(revoke.mock.callCount(), 2);
  for (const href of [
    "https://other.test",
    "blob:https://example.test/x",
    "file:///x",
  ]) {
    await assert.rejects(compressImage(input, { workerUrl: new URL(href) }), {
      code: "WORKER_FAILED",
    });
  }
  const before = AbortSignal.abort("before");
  await assert.rejects(
    compressImage(input, { signal: before }),
    (e) => e === "before",
  );
  assert.equal(workers.length, 2);
});
