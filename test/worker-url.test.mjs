import { test } from "node:test";
import assert from "node:assert/strict";
import { compressImage } from "../dist/index.js";

test("explicit worker is bound to its delivery context", async (t) => {
  for (const name of ["URL", "Worker", "location", "origin"]) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  const local = "tauri://localhost";
  const asset = local + "/assets/compressor-worker.js";
  const NativeURL = URL;
  // Model WKWebView's registered scheme. Node treats it as opaque.
  class RegisteredURL extends NativeURL {
    get origin() {
      return this.protocol === "tauri:" ? "tauri://" + this.host : super.origin;
    }
  }
  const calls = [];
  const create = t.mock.method(NativeURL, "createObjectURL");
  globalThis.URL = RegisteredURL;
  globalThis.Worker = class {
    constructor(href, opts) {
      calls.push([href, opts]);
    }
    postMessage() {
      this.onerror();
    }
    terminate() {}
  };
  const input = new Blob(["synthetic"]);
  async function check(
    worker,
    allowed = false,
    href = local,
    origin = local,
    securityOrigin = local,
  ) {
    globalThis.location = { href, origin };
    globalThis.origin = securityOrigin;
    const workerUrl = typeof worker === "string" ? new URL(worker) : worker;
    await assert.rejects(compressImage(input, { workerUrl }), {
      code: "WORKER_FAILED",
    });
    assert.deepEqual(
      calls.splice(0),
      allowed ? [[workerUrl.href, { type: "module" }]] : [],
      String(worker),
    );
    assert.equal(create.mock.callCount(), 0);
  }
  for (const href of [local, local + "/", local + "/index.html#/view"])
    await check(asset, true, href);
  for (const href of [
    "https://localhost/",
    "tauri://other/",
    "tauri://localhost./",
    "tauri://localhost:443/",
    "tauri://localhost:80/",
    "tauri://user@localhost/",
    "invalid",
  ])
    await check(asset, false, href);
  for (const mismatch of ["null", "https://localhost", "tauri://other"]) {
    await check(asset, false, local, mismatch);
    await check(asset, false, local, local, mismatch);
  }
  for (const url of [
    "tauri://other/assets/compressor-worker.js",
    "tauri://localhost:80/assets/compressor-worker.js",
    "tauri://user:pwd@localhost/assets/compressor-worker.js",
    "https://localhost/assets/compressor-worker.js",
    "file:///worker.js",
    "blob:tauri://localhost/x",
    "data:,x",
    "other://localhost/assets/compressor-worker.js",
    local + "/assets/compressor-worker.js/",
    local + "/assets/compressor-worker%2Ejs",
    asset + "?",
    asset + "#",
    asset + "?v=1",
    asset + "#id",
    local + "/assets%2Fcompressor-worker.js",
    local + "//assets/compressor-worker.js",
    local + "/other.js",
    { href: asset },
    null,
  ])
    await check(url);
  const invalid = new URL(asset);
  Object.defineProperty(invalid, "href", { value: "invalid" });
  await check(invalid);
  for (const origin of ["http://localhost:8080", "https://example.test"]) {
    await check(origin + "/worker.js?v=1", true, origin + "/", origin, origin);
    await check(asset, false, origin + "/", origin, origin);
    await check(
      origin.replace("//", "//u:p@") + "/w.js",
      false,
      origin,
      origin,
      origin,
    );
    await check("https://other.test/w.js", false, origin, origin, origin);
  }
  globalThis.URL = NativeURL;
  await check(asset, false, local, "null", "null");
  await check(asset);
});
