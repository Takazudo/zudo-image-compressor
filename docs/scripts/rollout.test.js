import assert from "node:assert/strict";
import test from "node:test";
import { once, snapshot } from "./rollout.js";

const pin = { account: "a".repeat(32), zone: "b".repeat(32), domain: "domain", deployment: "old", version: "v1" };
const next = { deployment: "new", version: "v2", message: "target" };

test("require canonical domain, no secondary traffic, exact settings and a stable deployment", async () => {
  const state = {
    versions: { items: [{ id: "v1" }] },
    deployments: { deployments: [{ id: "old", versions: [{ version_id: "v1", percentage: 100 }] }] },
    domains: [{ hostname: "zudo-image-compressor.zudolab.dev", service: "zudo-image-compressor-docs",
      zone_id: pin.zone, id: pin.domain, environment: "production", enabled: true, previews_enabled: false }],
    routes: [], subdomain: { enabled: false, previews_enabled: false },
    settings: { bindings: [{ name: "ASSETS", type: "assets" }], compatibility_date: "2024-12-01",
      compatibility_flags: ["nodejs_compat"] },
  };
  const read = s => path => s[path.split("/").at(-1)];
  assert.equal((await snapshot(pin, read(state))).version, pin.version);
  for (const mutate of [
    s => s.versions.items[0].id = "pending", s => s.domains.push(s.domains[0]), s => s.domains[0].zone_id = "other",
    s => s.routes.push({ pattern: "*.zudolab.dev/*" }), s => s.subdomain.enabled = true,
    s => delete s.subdomain.previews_enabled, s => s.domains[0].previews_enabled = true,
    s => s.settings.bindings.push({ name: "extra" }), s => s.deployments.deployments[0].versions[0].percentage = 50,
  ]) {
    const changed = structuredClone(state);
    mutate(changed);
    await assert.rejects(snapshot(pin, read(changed)));
  }
});

test("a failed or uncertain submit still gets read back exactly once, never retried", async () => {
  for (const mode of ["success", "timeout", "stale", "advanced", "drift", "unchanged", "wrong message", "read error"]) {
    let reads = 0, writes = 0;
    const run = once(pin, "target", async () => {
      if (++reads === 1) return mode === "drift" ? next : pin;
      if (mode === "read error") throw Error("unavailable");
      if (mode === "wrong message") return { ...next, message: "unexpected" };
      return mode === "unchanged" ? pin : next;
    }, async () => {
      if (mode === "stale" || (mode === "advanced" && writes)) throw Error("main moved");
    }, async () => {
      writes++;
      if (mode === "timeout") throw Error("timeout");
    });
    if (mode === "success") await run;
    else await assert.rejects(run);
    assert.equal(writes, ["stale", "drift"].includes(mode) ? 0 : 1);
    assert.equal(reads, writes + 1);
  }
});
