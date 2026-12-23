import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const repo = "Takazudo/zudo-image-compressor";
const id = 1500327437;
const shaPattern = /^[a-f0-9]{40}$/;

// A newer main push runs its own checks and deploy, so stopping here is not a failure.
export class Superseded extends Error {}

export function source(env, head) {
  assert.match(head, shaPattern);
  if (env.WORKERS_CI === "1") {
    assert.ok(!env.GITHUB_ACTIONS && env.WORKERS_CI_BUILD_UUID);
    assert.equal(env.WORKERS_CI_BRANCH, "main");
    assert.equal(env.WORKERS_CI_COMMIT_SHA, head);
  } else {
    assert.equal(env.GITHUB_ACTIONS, "true");
    assert.equal(env.GITHUB_REPOSITORY, repo);
    assert.equal(env.GITHUB_REF, "refs/heads/main");
    assert.equal(env.GITHUB_REF_PROTECTED, "true");
    assert.ok(["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME));
    assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
    assert.equal(env.GITHUB_SHA, head);
  }
  return head;
}

export async function get(path, token = process.env.GH_TOKEN) {
  const headers = { "Cache-Control": "no-cache" };
  // Anonymous reads share a small hourly quota per runner IP. Workers Builds has no token.
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    signal: AbortSignal.timeout(10000), redirect: "error", headers,
  });
  assert.ok(response.ok, `${path} unavailable: HTTP ${response.status}`);
  assert.ok(!response.headers.get("link"), path + " paginated");
  return response.json();
}

async function current(sha, read) {
  const main = await read("branches/main");
  assert.equal(main.protected, true, "main unprotected");
  assert.match(main.commit.sha, shaPattern);
  if (main.commit.sha !== sha) throw new Superseded("main changed");
}

function one(list) {
  assert.equal(list.length, 1, "missing or ambiguous evidence");
  return list[0];
}

export async function checks(sha, read = path => get(path), pause = sleep, polls = 15) {
  const rules = await read("rules/branches/main");
  for (const type of ["deletion", "non_fast_forward", "pull_request", "required_status_checks"]) {
    const { parameters } = one(rules.filter(rule => rule.type === type));
    if (type === "required_status_checks") {
      assert.equal(parameters.strict_required_status_checks_policy, true);
      one(parameters.required_status_checks.filter(c => c.context === "package" && c.integration_id === 15368));
    }
  }
  const required = [
    [457661349, "Documentation checks", "docs-checks.yml", "docs"],
    [457646358, "Package CI", "ci.yml", "package"],
  ];
  for (let i = 0; i < polls; i++) {
    await current(sha, read);
    const result = await read(`actions/runs?head_sha=${sha}&event=push&per_page=100`);
    assert.equal(result.total_count, result.workflow_runs.length);
    const selected = required.map(([workflow, name, file]) => {
      const path = ".github/workflows/" + file;
      const run = one(result.workflow_runs.filter(r => r.workflow_id === workflow || r.path === path || r.name === name));
      assert.ok(Number.isSafeInteger(run.id) && run.id > 0);
      assert.ok(run.workflow_id === workflow && run.name === name && run.path === path &&
        run.head_sha === sha && run.event === "push" && run.head_branch === "main" &&
        run.repository.id === id && run.head_repository.id === id && run.run_attempt === 1);
      if (run.status === "completed") assert.equal(run.conclusion, "success");
      else assert.ok(["queued", "in_progress"].includes(run.status) && run.conclusion === null);
      return run;
    });
    if (selected.every(r => r.status === "completed")) {
      for (const [index, run] of selected.entries()) {
        const page = await read(`actions/runs/${run.id}/jobs?per_page=100`);
        assert.equal(page.total_count, page.jobs.length);
        const job = one(page.jobs.filter(j => j.name === required[index][3]));
        assert.ok(job.run_id === run.id && job.run_attempt === 1 && job.head_sha === sha &&
          job.status === "completed" && job.conclusion === "success");
      }
      return selected.map(r => r.id);
    }
    if (i + 1 < polls) await pause(30000);
  }
  throw Error("CI timeout");
}

export async function admit(sha, digest, read = path => get(path)) {
  assert.match(digest, /^[a-f0-9]{64}$/);
  const [docs, pkg] = await checks(sha, read);
  const page = await read(`actions/runs/${docs}/artifacts?per_page=100`);
  assert.equal(page.total_count, 1);
  const artifact = one(page.artifacts);
  const run = artifact.workflow_run;
  assert.ok(Number.isSafeInteger(artifact.id) && artifact.id > 0 && artifact.expired === false);
  assert.match(artifact.digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(artifact.name, `docs-${sha}-${docs}-1-${digest}`);
  assert.ok(run.id === docs && run.repository_id === id && run.head_repository_id === id &&
    run.head_sha === sha && run.head_branch === "main");
  await current(sha, read);
  return { docs, pkg, artifact: artifact.id, zip: artifact.digest, digest };
}

export async function repeat(expected, sha, digest, read = path => get(path)) {
  const actual = await admit(sha, digest, read);
  assert.deepEqual(actual, expected, "admission changed");
}

if (import.meta.main) {
  const sha = source(process.env, execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
  const digest = createHash("sha256").update(readFileSync(process.argv[2])).digest("hex");
  try {
    if (process.env.ADMISSION) {
      await repeat(JSON.parse(process.env.ADMISSION), sha, digest);
      console.log("current=true");
    } else {
      console.log("record=" + JSON.stringify(await admit(sha, digest)));
    }
  } catch (error) {
    if (!(error instanceof Superseded)) throw error;
    console.error("::notice::main moved on, and that push deploys itself. Stopping here.");
  }
}
