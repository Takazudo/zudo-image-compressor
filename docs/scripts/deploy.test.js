import assert from "node:assert/strict";
import test from "node:test";
import { active, deploy, differences, flags, live, remote, route } from "./deploy.js";

test("read one fully served version and refuse a split or unknown deployment", () => {
  const served = (...percentages) => [{ versions: percentages.map(percentage => ({ version_id: "v1", percentage })) }];
  assert.equal(active(served(100)), "v1");
  for (const bad of [undefined, [], [{}], served(), served(50), served(50, 50)]) assert.throws(() => active(bad));
});

test("submit at most once and always read the result back", async () => {
  for (const mode of ["success", "stale", "failed", "failed but moved", "unchanged"]) {
    let version = "v1", reads = 0, writes = 0;
    const run = deploy(async () => (reads++, version), async () => {
      if (mode === "stale") throw Error("main changed");
    }, async () => {
      writes++;
      if (mode === "success" || mode === "failed but moved") version = "v2";
      if (mode.startsWith("failed")) throw Error("timeout");
    });
    if (mode === "success") await run;
    else await assert.rejects(run);
    assert.equal(writes, mode === "stale" ? 0 : 1);
    assert.equal(reads, writes + 1);
  }
});

test("wait for the published bytes and name what stays different", async () => {
  assert.equal(route("index.html"), "/");
  assert.equal(route("ja/docs/index.html"), "/ja/docs/");
  assert.equal(route("demo.js"), "/demo.js");
  const page = "<p>new</p>";
  const files = [["/", 200, Buffer.from(page)], ["/demo.js", 200, Buffer.from("new")], ["/_worker.js", 404]];
  const html = { headers: { "content-type": "text/html" } };
  const beacon = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js"></script>';
  const site = script => async path => path === "/" ? new Response(page + beacon, html)
    : path === "/demo.js" ? new Response(script) : new Response("", { status: 404 });
  let waits = 0;
  await live(files, path => site(waits ? "new" : "old")(path), async () => { waits++; }, 3);
  assert.equal(waits, 1);
  await assert.rejects(live(files, site("old"), async () => {}, 2), /differs: \/demo\.js\n/);
  await assert.rejects(live(files, async () => { throw Error("offline"); }, async () => {}, 2), /differs/);
});

const config = { compatibilityDate: "2024-12-01", compatibilityFlags: ["nodejs_compat"], env: { ASSETS: { type: "assets" } },
  assets: { notFoundHandling: "404-page", runWorkerFirst: false }, domains: ["docs.example"],
  workersDev: false, previewUrls: false };

function worker() {
  return {
    settings: { compatibility_date: "2024-12-01", compatibility_flags: ["nodejs_compat"], usage_model: "standard",
      bindings: [{ name: "ASSETS", type: "assets" }] },
    "script-settings": { logpush: false, observability: { enabled: false }, tail_consumers: null, tags: [] },
    subdomain: { enabled: false, previews_enabled: false },
    domains: [{ hostname: "docs.example", service: "zudo-image-compressor-docs" }, { hostname: "x", service: "other" }],
    schedules: { schedules: [] },
    v1: { assets: { config: { html_handling: "auto-trailing-slash", not_found_handling: "404-page",
      run_worker_first: false, base_path: "/" } } },
    "zudo-image-compressor-docs": { default_environment: { script: { last_deployed_from: "api" } } },
  };
}
const inspect = state => remote(async path => state[path.split("/").at(-1)], "v1");

test("list every remote setting a deploy would replace", async () => {
  assert.deepEqual(differences(await inspect(worker()), config), []);
  for (const mutate of [
    w => w.settings.compatibility_date = "2025-01-01", w => w.settings.bindings.push({ name: "KEY", type: "secret_text" }),
    w => w["script-settings"].observability.enabled = true, w => w.subdomain.enabled = true,
    w => w.domains[0].hostname = "old.example", w => w.schedules.schedules.push({ cron: "* * * * *" }),
    w => w.v1.assets.config.html_handling = "none", w => w.v1.assets.config.base_path = "/docs", w => w.settings.placement = { mode: "smart" },
  ]) {
    const state = worker();
    mutate(state);
    assert.equal(differences(await inspect(state), config).length, 1);
  }
});

test("force only the known hand-uploaded version, and only when nothing else would change", async () => {
  const known = "9b463d24-ed66-4144-aa17-77728203d366";
  const state = await inspect(worker());
  assert.deepEqual(flags(known, state, config), ["--force"]);
  assert.deepEqual(flags("v2", state, config), []);
  assert.deepEqual(flags(known, { ...state, source: "wrangler" }, config), []);
  assert.throws(() => flags(known, { ...state, workersDev: true }, config), /would change/);
});
