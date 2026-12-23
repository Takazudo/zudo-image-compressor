import assert from "node:assert/strict";
import test from "node:test";
import { active, deploy, live, route } from "./deploy.js";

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
