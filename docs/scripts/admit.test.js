import assert from "node:assert/strict";
import test from "node:test";
import { admit, checks, get, source, repeat, Superseded } from "./admit.js";

const sha = "a".repeat(40);
const digest = "b".repeat(64);
const id = 1500327437;
const workers = { WORKERS_CI: "1", WORKERS_CI_BUILD_UUID: "build", WORKERS_CI_BRANCH: "main", WORKERS_CI_COMMIT_SHA: sha };
const actions = { GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "Takazudo/zudo-image-compressor",
  GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main", GITHUB_SHA: sha,
  GITHUB_RUN_ATTEMPT: "1", GITHUB_REF_PROTECTED: "true" };

test("bind provider checkout", () => {
  for (const env of [workers, actions]) {
    assert.equal(source(env, sha), sha);
    for (const key of Object.keys(env)) assert.throws(() => source({ ...env, [key]: "" }, sha));
    assert.throws(() => source(env, "f".repeat(40)));
  }
  assert.equal(source({ ...actions, GITHUB_EVENT_NAME: "workflow_dispatch" }, sha), sha);
  assert.throws(() => source({ ...actions, GITHUB_EVENT_NAME: "pull_request" }, sha));
});

function fixture() {
  const main = { protected: true, commit: { sha } };
  const rules = ["deletion", "non_fast_forward", "pull_request", "required_status_checks"].map(type => ({ type }));
  rules[3].parameters = { strict_required_status_checks_policy: true,
    required_status_checks: [{ context: "package", integration_id: 15368 }] };
  const common = { head_sha: sha, head_branch: "main", event: "push", repository: { id },
    head_repository: { id }, run_attempt: 1, status: "completed", conclusion: "success" };
  const docs = { ...common, id: 11, workflow_id: 457661349, name: "Documentation checks", path: ".github/workflows/docs-checks.yml" };
  const pkg = { ...common, id: 12, workflow_id: 457646358, name: "Package CI", path: ".github/workflows/ci.yml" };
  const artifact = { id: 13, expired: false, digest: "sha256:" + digest, name: `docs-${sha}-11-1-${digest}`,
    workflow_run: { id: 11, repository_id: id, head_repository_id: id, head_sha: sha, head_branch: "main" } };
  const runs = [docs, pkg];
  const read = async path => {
    if (path === "branches/main") return main;
    if (path.startsWith("rules/")) return rules;
    if (path.startsWith("actions/runs?")) return { total_count: runs.length, workflow_runs: runs };
    if (path.includes("/jobs")) {
      const doc = path.includes("/11/");
      return { total_count: 1, jobs: [{ ...common, name: doc ? "docs" : "package", run_id: doc ? 11 : 12 }] };
    }
    return { total_count: 1, artifacts: [artifact] };
  };
  return { main, rules, docs, pkg, runs, artifact, read };
}

test("require exact runs, guards and bytes", async () => {
  assert.equal((await admit(sha, digest, fixture().read)).artifact, 13);
  for (const mutate of [
    f => f.main.protected = false, f => f.rules.pop(), f => f.runs.push(f.pkg),
    f => f.docs.run_attempt++, f => f.pkg.conclusion = "failure", f => f.docs.event = "pull_request",
    f => f.pkg.head_sha = digest, f => f.docs.path = "other", f => f.artifact.expired = true,
    f => f.artifact.name += "changed", f => f.artifact.workflow_run.id++,
  ]) {
    const f = fixture();
    mutate(f);
    await assert.rejects(admit(sha, digest, f.read));
  }
});

test("refuse timeout, API error and main advancing during admission", async () => {
  const f = fixture();
  Object.assign(f.docs, { status: "in_progress", conclusion: null });
  await assert.rejects(checks(sha, f.read, async () => {}, 2), /timeout/);
  await assert.rejects(admit(sha, digest, async () => { throw Error("rate limit"); }), /rate limit/);
  const g = fixture();
  await assert.rejects(admit(sha, digest, async path => {
    if (path.includes("artifacts")) g.main.commit.sha = "f".repeat(40);
    return g.read(path);
  }), Superseded);
});

test("repeat the entire admission including Package CI identity", async () => {
  const f = fixture();
  const initial = await admit(sha, digest, f.read);
  await repeat(initial, sha, digest, f.read);
  for (const field of Object.keys(initial)) {
    await assert.rejects(repeat({ ...initial, [field]: field === "pkg" ? 99 : "changed" }, sha, digest, f.read),
      /admission changed/);
  }
});

test("authenticate provider reads only when a token exists and report the status", async t => {
  const calls = [];
  let response = () => Response.json({ ok: true });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push([url, options.headers.Authorization]);
    return response();
  });
  assert.deepEqual(await get("branches/main", "read-only"), { ok: true });
  await get("branches/main", "");
  const url = "https://api.github.com/repos/Takazudo/zudo-image-compressor/branches/main";
  assert.deepEqual(calls, [[url, "Bearer read-only"], [url, undefined]]);
  response = () => new Response("{}", { status: 403 });
  await assert.rejects(get("branches/main", ""), /unavailable: HTTP 403/);
  response = () => Response.json([], { headers: { link: "next" } });
  await assert.rejects(get("branches/main", ""), /paginated/);
});
