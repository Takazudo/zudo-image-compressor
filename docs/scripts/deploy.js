// Production docs deploy. Runs only in the main-only job of docs-deploy.yml, one submission per run.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { repeat, source, Superseded } from "./admit.js";

const service = "zudo-image-compressor-docs";
const origin = "https://zudo-image-compressor.zudolab.dev";
const output = "/.cloudflare/output/v1/workers/default/";
// Uploaded by hand through the script API on 2026-12-17. cf refuses to replace such a version
// without --force. Only this one may be taken over; every later conflict must stop the deploy.
const handUploaded = "9b463d24-ed66-4144-aa17-77728203d366";

export function active(deployments) {
  const versions = deployments?.[0]?.versions;
  assert.ok(versions?.length === 1 && versions[0].percentage === 100 && versions[0].version_id,
    "unknown or split deployment");
  return versions[0].version_id;
}

function reader(env) {
  const base = "https://api.cloudflare.com/client/v4/accounts/" + env.CLOUDFLARE_ACCOUNT_ID + "/workers/";
  return async path => {
    const response = await fetch(base + path, {
      headers: { Authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN },
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
    // Report the status only. Account details stay out of public logs.
    assert.ok(response.ok, "Cloudflare read failed: " + path + " HTTP " + response.status);
    return (await response.json()).result;
  };
}

const served = async read => active((await read("scripts/" + service + "/deployments")).deployments);

// Settings a deploy can replace. Identifiers and binding values are left out, because the logs are public.
export async function remote(read, version) {
  const script = "scripts/" + service;
  const [settings, extra, subdomain, domains, crons, details, info] = await Promise.all([
    read(script + "/settings"), read(script + "/script-settings"), read(script + "/subdomain"), read("domains"),
    read(script + "/schedules"), read("workers/" + service + "/versions/" + version), read("services/" + service),
  ]);
  const { compatibility_date, compatibility_flags, bindings, usage_model, annotations, etag, ...rest } =
    { ...settings, ...extra };
  return {
    source: info.default_environment.script.last_deployed_from,
    compatibilityDate: compatibility_date,
    compatibilityFlags: compatibility_flags,
    env: Object.fromEntries(bindings.map(({ name, type }) => [name, { type }])),
    assets: details.assets?.config ?? {},
    domains: domains.filter(domain => domain.service === service).map(domain => domain.hostname),
    workersDev: subdomain.enabled,
    previewUrls: subdomain.previews_enabled,
    schedules: crons.schedules.map(({ cron }) => cron),
    rest,
  };
}

const unset = value => !value || (typeof value === "object" && Object.values(value).every(unset));

export function differences(state, config) {
  const found = [];
  const compare = (name, actual, wanted) => {
    if (!isDeepStrictEqual(actual, wanted)) {
      found.push(name + ": " + JSON.stringify(actual) + " -> " + JSON.stringify(wanted));
    }
  };
  for (const name of ["compatibilityDate", "compatibilityFlags", "env", "domains", "workersDev", "previewUrls"]) {
    compare(name, state[name], config[name]);
  }
  // Cloudflare reports its defaults explicitly, so compare against them where the configuration is silent.
  const { not_found_handling, run_worker_first = false, html_handling = "auto-trailing-slash", base_path = "/",
    ...assets } = state.assets;
  compare("assets.notFoundHandling", not_found_handling, config.assets.notFoundHandling);
  compare("assets.runWorkerFirst", run_worker_first, config.assets.runWorkerFirst);
  compare("assets.htmlHandling", html_handling, config.assets.htmlHandling ?? "auto-trailing-slash");
  compare("assets.basePath", base_path, config.assets.basePath ?? "/");
  // The configuration declares none of these, so a deploy would drop them.
  for (const [name, value] of Object.entries({ ...assets, schedules: state.schedules, ...state.rest })) {
    if (!unset(value)) compare(name, value, undefined);
  }
  return found;
}

export function flags(version, state, config) {
  if (version !== handUploaded || state.source !== "api") return [];
  const found = differences(state, config);
  assert.deepEqual(found, [], "the hand-uploaded Worker has settings this deploy would change");
  return ["--force"];
}

export async function deploy(inspect, recheck, submit) {
  const before = await inspect();
  await recheck();
  let failure;
  try {
    await submit();
  } catch {
    failure = "cf deploy failed";
  }
  // A failed command can still have moved traffic. Read back, never submit again.
  const after = await inspect();
  console.log("Worker version", before, "->", after);
  assert.ok(!failure, failure);
  assert.notEqual(after, before, "the active version did not change");
}

export function route(file) {
  return "/" + file.replace(/(^|\/)index\.html$/, "$1");
}

// Cloudflare Web Analytics may add its script to HTML responses.
const beacon = /<script[^>]*static\.cloudflareinsights\.com[^>]*><\/script>/g;

export async function mismatches(files, get) {
  const wrong = [];
  const pending = [...files];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let next; (next = pending.pop());) {
      const [path, status, expected] = next;
      const response = await get(path).catch(() => null);
      let same = response?.status === status;
      if (same && expected) {
        const body = Buffer.from(await response.arrayBuffer());
        same = body.equals(expected) ||
          (/^text\/html/.test(response.headers.get("content-type")) &&
            body.toString().replace(beacon, "") === expected.toString());
      }
      if (!same) wrong.push(next);
    }
  }));
  return wrong;
}

export function expected(root) {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"));
  assert.ok(files.includes("index.html") && files.includes("404.html"), "incomplete assets");
  return [
    ...files.filter(file => file !== "404.html").map(file => [route(file), 200, readFileSync(join(root, file))]),
    ["/missing-page-check/", 404, readFileSync(join(root, "404.html"))],
    ["/_worker.js", 404],
  ];
}

export async function live(files, get, pause = sleep, tries = 10) {
  let wrong = files;
  for (let i = 0; i < tries && wrong.length; i++) {
    if (i) await pause(15000);
    wrong = await mismatches(wrong, get);
  }
  assert.equal(wrong.length, 0, "public site differs: " + wrong.slice(0, 10).map(([path]) => path).join(" "));
}

if (import.meta.main) {
  const env = process.env;
  assert.ok(env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID,
    "CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are not configured");
  const read = reader(env);
  const load = root => JSON.parse(readFileSync(root + output + "worker.config.json", "utf8"));
  if (process.argv[2] === "--inspect") {
    const state = await remote(read, await served(read));
    console.log(JSON.stringify(state, null, 2));
    console.log("A deploy would change:", differences(state, load(process.cwd())));
    process.exit();
  }
  const sha = source(env, execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
  const record = JSON.parse(env.ADMISSION);
  const digest = createHash("sha256").update(readFileSync(env.RUNNER_TEMP + "/production.tar.gz")).digest("hex");
  const cwd = env.RUNNER_TEMP + "/production";
  try {
    const version = await served(read);
    const force = version === handUploaded ? flags(version, await remote(read, version), load(cwd)) : [];
    console.log(force.length ? "Taking over the hand-uploaded version" : "Strict deployment");
    await deploy(() => served(read), () => repeat(record, sha, digest), () =>
      execFileSync(env.GITHUB_WORKSPACE + "/docs/node_modules/.bin/cf",
        ["deploy", "--prebuilt", "--mode", "production", "--no-provision",
          "--message", "docs " + sha + " artifact " + record.artifact, ...force],
        { cwd, timeout: 180000, stdio: "inherit" }));
    const files = expected(cwd + output + "assets");
    await live(files, path => fetch(origin + path, {
      redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "Cache-Control": "no-cache" },
    }));
    console.log("Verified", files.length, "public responses");
  } catch (error) {
    if (!(error instanceof Superseded)) throw error;
    console.log("::notice::main moved on, and that push deploys itself. Nothing was deployed.");
  }
}
