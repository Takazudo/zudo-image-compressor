// Wired only to the hard-disabled production job. No retry or automatic rollback.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { repeat, source } from "./admit.js";

const service = "zudo-image-compressor-docs";
const hostname = "zudo-image-compressor.zudolab.dev";

async function read(path) {
  const response = await fetch("https://api.cloudflare.com/client/v4/" + path, {
    headers: { Authorization: "Bearer " + process.env.CLOUDFLARE_API_TOKEN },
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  assert.ok(response.ok, "Cloudflare read failed");
  const { success, result, result_info: info } = await response.json();
  assert.ok(success === true && result && !response.headers.has("link"));
  if (info) assert.ok(info.total_pages === 1 && info.page === 1 && info.total_count === result.length);
  return result;
}

export async function snapshot(pin, get = read) {
  const { account, zone, domain } = pin;
  for (const value of [account, zone]) assert.match(value, /^[a-f0-9]{32}$/);
  assert.ok(domain && pin.deployment && pin.version);
  const workers = "accounts/" + account + "/workers";
  const script = workers + "/scripts/" + service;
  const latest = async () => (await get(script + "/deployments")).deployments[0];
  const active = await latest();
  assert.ok(active.id && active.versions.length === 1);
  const [{ version_id: version, percentage }] = active.versions;
  assert.ok(version && percentage === 100);
  // A failed prior submission may have created a version without moving traffic.
  const newest = (await get(script + "/versions")).items[0];
  assert.equal(newest.id, version, "unreconciled Worker version");
  const domains = (await get(workers + "/domains")).filter(d => d.hostname === hostname || d.service === service);
  assert.equal(domains.length, 1);
  const [d] = domains;
  assert.ok(d.id === domain && d.service === service && d.zone_id === zone && d.hostname === hostname &&
    d.enabled === true && d.previews_enabled === false && d.environment === "production");
  const routes = await get("zones/" + zone + "/workers/routes");
  assert.ok(routes.every(r => {
    const host = r.pattern.replace(/^https?:\/\//, "").split("/")[0];
    return r.script !== service && host !== hostname && !(host.startsWith("*") && hostname.endsWith(host.slice(1)));
  }));
  const sub = await get(script + "/subdomain");
  assert.ok(sub.enabled === false && sub.previews_enabled === false);
  const settings = await get(script + "/settings");
  assert.ok(isDeepStrictEqual(settings.bindings, [{ name: "ASSETS", type: "assets" }]), "unexpected bindings");
  assert.equal(settings.compatibility_date, "2024-12-01");
  assert.deepEqual(settings.compatibility_flags, ["nodejs_compat"]);
  assert.ok(isDeepStrictEqual(await latest(), active), "deployment moved during read");
  return { deployment: active.id, version, message: settings.annotations?.["workers/message"] };
}

export async function once(pin, message, inspect, recheck, submit) {
  const before = await inspect();
  assert.ok(before.deployment === pin.deployment && before.version === pin.version && before.message !== message,
    "unexpected baseline or previously submitted source");
  await recheck();
  console.log("Baseline", before.deployment, before.version);
  let acknowledged = false;
  try {
    await submit();
    acknowledged = true;
  } catch {
    console.error("Uncertain submission. Reconciling once.");
  }
  // Even a timeout can mean a successful rollout. Never issue another write.
  const after = await inspect();
  console.log("Observed", after.deployment, after.version);
  await recheck();
  assert.ok(acknowledged && after.deployment !== before.deployment && after.version !== before.version &&
    after.message === message, "hold and reconcile deployment history before further changes");
}

if (import.meta.main) {
  const env = process.env;
  const pin = JSON.parse(env.DOCS_BASELINE);
  assert.ok(env.CLOUDFLARE_API_TOKEN && pin.account === env.CLOUDFLARE_ACCOUNT_ID);
  const sha = source(env, execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
  const record = JSON.parse(env.ADMISSION);
  const digest = createHash("sha256").update(readFileSync(env.RUNNER_TEMP + "/production.tar.gz")).digest("hex");
  const message = "docs " + sha + " artifact " + record.artifact;
  await once(pin, message, () => snapshot(pin), () => repeat(record, sha, digest), () =>
    execFileSync(env.GITHUB_WORKSPACE + "/docs/node_modules/.bin/cf",
      ["deploy", "--prebuilt", "--mode", "production", "--message", message],
      { cwd: env.RUNNER_TEMP + "/production", timeout: 120000, stdio: "inherit" }));
}
