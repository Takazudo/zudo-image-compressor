// Production docs deploy. Runs only in the main-only job of docs-deploy.yml, one submission per run.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { repeat, source, Superseded } from "./admit.js";

const service = "zudo-image-compressor-docs";
const origin = "https://zudo-image-compressor.zudolab.dev";

export function active(deployments) {
  const versions = deployments?.[0]?.versions;
  assert.ok(versions?.length === 1 && versions[0].percentage === 100 && versions[0].version_id,
    "unknown or split deployment");
  return versions[0].version_id;
}

async function deployed(env) {
  const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" +
    env.CLOUDFLARE_ACCOUNT_ID + "/workers/scripts/" + service + "/deployments", {
    headers: { Authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN },
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  // Report the status only. Account details stay out of public logs.
  assert.ok(response.ok, "Cloudflare deployment read failed: HTTP " + response.status);
  return active((await response.json()).result.deployments);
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
  const sha = source(env, execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
  const record = JSON.parse(env.ADMISSION);
  const digest = createHash("sha256").update(readFileSync(env.RUNNER_TEMP + "/production.tar.gz")).digest("hex");
  const cwd = env.RUNNER_TEMP + "/production";
  try {
    await deploy(() => deployed(env), () => repeat(record, sha, digest), () =>
      execFileSync(env.GITHUB_WORKSPACE + "/docs/node_modules/.bin/cf",
        ["deploy", "--prebuilt", "--mode", "production", "--no-provision",
          "--message", "docs " + sha + " artifact " + record.artifact],
        { cwd, timeout: 180000, stdio: "inherit" }));
    const files = expected(cwd + "/.cloudflare/output/v1/workers/default/assets");
    await live(files, path => fetch(origin + path, {
      redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "Cache-Control": "no-cache" },
    }));
    console.log("Verified", files.length, "public responses");
  } catch (error) {
    if (!(error instanceof Superseded)) throw error;
    console.log("::notice::main moved on, and that push deploys itself. Nothing was deployed.");
  }
}
