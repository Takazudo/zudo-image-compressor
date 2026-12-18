import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { acceptedTree, ci, dispatch } from "./binding.mjs";
import {
  get,
  hash,
  record,
  registry,
  repo,
  source,
  provenance,
  published,
  url,
  workflow,
} from "./policy.mjs";
import { requireDeploymentPolicy } from "./environments.mjs";

// No version, ref, artifact or destination is selected by the dispatcher.
const sha = "1f38b1507e4277522e3d4dff6e1e80ddd72af3a1";
const tree = "22825fb565a9d1b9539b66e58eda66b34f60b52f";
const digest =
  "7b74e22ef06f42f380a25e1e0814ca560bb050f40bd8f1e3e302c0376b1803c2";
const marker = "1588af34148a1f4c2f9e603446a3051a19172c80";
const tag = "v0.2.0",
  v = "0.2.0",
  original = 50244947064,
  dry = 50244603237;
const path = ".github/workflows/finish-020.yml";
const root = "repos/" + repo;
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8" }).trim();
const api = (p) => JSON.parse(run("gh", "api", root + p));
const git = (...args) => run("git", ...args);
const at = (p) => git("show", sha + ":" + p);
const body = () =>
  source(v, at) + "\n\nSource " + sha + "\n\nSHA-256 " + digest;

export function checkJobs(page, id) {
  const jobs = page.jobs;
  assert.equal(page.total_count, 8);
  assert.equal(jobs.length, 8);
  const expected =
    id === original
      ? [
          [154966244417, "policy"],
          [154966244887, "candidate / build"],
          [154966863788, "Reserve release attempt"],
          [154967068846, "publish"],
          [154967265952, "verify", "failure"],
          [154968393202, "finish", "skipped"],
        ]
      : [
          [154965103602, "candidate / build"],
          [154965687479, "Rehearsed SHA256 " + digest],
        ];
  assert(id === original || id === dry);
  for (const j of jobs) {
    assert.equal(j.run_id, id);
    assert.equal(j.run_attempt, 1);
    assert.equal(j.head_sha, sha);
    assert.equal(j.status, "completed");
    if (!expected.some(([n]) => j.id === n))
      assert.equal(j.conclusion, "skipped");
  }
  assert.equal(new Set(jobs.map((j) => j.id)).size, 8);
  for (const [n, name, result = "success"] of expected) {
    const matches = jobs.filter((j) => j.name === name);
    assert.equal(matches.length, 1);
    const [job] = matches;
    assert.equal(job.id, n);
    assert.equal(job.conclusion, result);
    if (name === "publish") {
      const submit = job.steps.filter(
        (s) => s.name === "Submit once using OIDC",
      );
      assert.equal(submit.length, 1);
      assert.equal(submit[0].status, "completed");
      assert.equal(submit[0].conclusion, "success");
    }
  }
}

export function checkMarker(ref, obj) {
  assert.equal(ref.ref, "refs/tags/release-attempt/" + tag);
  assert.equal(ref.object.type, "tag");
  assert.equal(ref.object.sha, marker);
  assert.equal(obj.sha, marker);
  assert.equal(obj.tag, "release-attempt/" + tag);
  assert.equal(obj.object.type, "commit");
  assert.equal(obj.object.sha, sha);
  // Exact annotated message including LF, binding both CI attempts and rehearsal.
  assert.equal(
    hash(obj.message),
    "b6d9dc6f89f94688094d3e1f381ee5ebba45e8f61f915c476448c7348e03fff7",
  );
  return JSON.parse(obj.message);
}

export function checkHistory() {
  const receipt = checkMarker(
    api("/git/ref/tags/release-attempt/" + tag),
    api("/git/tags/" + marker),
  );
  const pull = acceptedTree(api, git, "24", sha, v);
  assert.equal(git("rev-parse", sha + "^{tree}"), tree);
  for (const [event, id] of [
    ["pull_request", receipt.prCI],
    ["push", receipt.mainCI],
  ]) {
    const p = "/actions/runs/" + id + "/attempts/1";
    const r = api(p);
    assert.equal(r.id, id);
    assert.equal(r.run_attempt, 1);
    const proof = ci(r, event, pull, sha, tree, api(p + "/jobs?per_page=100"));
    if (event === "pull_request") assert.equal(proof, receipt.prReceipt);
  }
  for (const id of [dry, original]) {
    const r = dispatch(api, String(id), sha);
    assert.equal(r.workflow_id, 457676515);
    assert.equal(
      r.display_title,
      "Release " + (id === dry ? "dry-run" : "publish") + " 0.2.0 PR 24",
    );
    assert.equal(r.status, "completed");
    assert.equal(r.conclusion, id === dry ? "success" : "failure");
    checkJobs(api("/actions/runs/" + id + "/attempts/1/jobs?per_page=100"), id);
  }
}

export function checkProof(bundle, bytes) {
  assert.equal(hash(bytes), digest);
  assert.equal(provenance(bundle, bytes, sha, v), original);
  const proof = bundle.attestations.find(
    (a) => a.predicateType === "https://slsa.dev/provenance/v1",
  ).bundle;
  // Pin the reviewed Sigstore bundle, including the Fulcio certificate with
  // issuer extension 1.3.6.1.4.1.57264.1.8 = https://token.actions.githubusercontent.com.
  assert.equal(
    hash(JSON.stringify(proof)),
    "66d627d84af23b314767b823cb8616b0f2c80908b370fafb9432b249e8d5fa6f",
  );
  const der = Buffer.from(
    proof.verificationMaterial.certificate.rawBytes,
    "base64",
  );
  assert.equal(
    hash(der),
    "a59686aa9790ec950c5f94178ebc6d69e550d6a30cdb43f6bc4d2369464f3810",
  );
  assert.equal(
    new X509Certificate(der).subjectAltName,
    "URI:" + url + "/" + workflow + "@refs/heads/main",
  );
}

export async function checkPublic() {
  const approved = JSON.parse(at("package.json"));
  const bytes = await get(
    "/@takazudo/zudo-image-compressor/-/zudo-image-compressor-0.2.0.tgz",
    true,
  );
  const dist = published(await record(), v, bytes, approved);
  checkProof(await get(dist.attestations.url.slice(registry.length)), bytes);
  return approved;
}

export function controlCheck(r, event, control, id) {
  assert.match(control, /^[a-f0-9]{40}$/);
  assert.equal(String(r.id), id);
  assert.equal(r.event, "workflow_dispatch");
  assert.equal(r.run_attempt, 1);
  assert.equal(r.path, path);
  assert.equal(r.head_branch, "main");
  assert.equal(r.head_sha, control);
  assert.equal(r.status, "in_progress");
  assert.deepEqual(event.inputs, { control });
  assert(["refs/heads/main", "main"].includes(event.ref));
  for (const project of [event.repository, r.repository, r.head_repository]) {
    assert.equal(project.full_name, repo);
    assert.equal(project.id, 1500327437);
    assert.equal(project.owner.id, 128233);
  }
  for (const who of [event.sender, r.actor, r.triggering_actor]) {
    assert.equal(who.id, 128233);
    assert.equal(who.type, "User");
    assert.equal(who.login, "Takazudo");
  }
}
function control() {
  const {
    GITHUB_SHA: control,
    GITHUB_RUN_ID: id,
    GITHUB_EVENT_PATH: file,
  } = process.env;
  assert.equal(process.env.GITHUB_RUN_ATTEMPT, "1");
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.equal(
    process.env.GITHUB_WORKFLOW_REF,
    repo + "/" + path + "@refs/heads/main",
  );
  assert.equal(process.env.GITHUB_WORKFLOW_SHA, control);
  controlCheck(
    api("/actions/runs/" + id),
    JSON.parse(readFileSync(file, "utf8")),
    control,
    id,
  );
  assert.equal(api("/commits/main").sha, control);
  assert.equal(git("rev-parse", "HEAD"), control);
  assert.equal(git("rev-parse", "HEAD^1"), sha);
  assert.deepEqual(git("diff", "--name-only", sha, control).split("\n"), [
    path,
    "RELEASE.md",
    "scripts/release/finish-020.mjs",
    "scripts/release/finish-020.test.mjs",
  ]);
  const [r] = api(
    "/actions/workflows/ci.yml/runs?event=push&head_sha=" +
      control +
      "&per_page=1",
  ).workflow_runs;
  ci(
    r,
    "push",
    api("/pulls/24"),
    control,
    git("rev-parse", "HEAD^{tree}"),
    api(
      "/actions/runs/" +
        r.id +
        "/attempts/" +
        r.run_attempt +
        "/jobs?per_page=100",
    ),
  );
}
function state() {
  const refs = api("/git/matching-refs/tags/" + tag);
  const releases = JSON.parse(
    run("gh", "api", "--paginate", "--slurp", root + "/releases?per_page=100"),
  ).flat();
  return {
    refs,
    releases: releases.filter((r) => r.tag_name === tag || r.name === tag),
  };
}
export function checkState({ refs, releases }, phase, notes) {
  if (phase === 0) assert.deepEqual(refs, []);
  else {
    assert.equal(refs.length, 1);
    assert.equal(refs[0].ref, "refs/tags/" + tag);
    assert.equal(refs[0].object.type, "commit");
    assert.equal(refs[0].object.sha, sha);
  }
  if (phase < 2) assert.deepEqual(releases, []);
  else {
    assert.equal(releases.length, 1);
    const [r] = releases;
    assert.equal(r.tag_name, tag);
    assert.equal(r.name, tag);
    assert.equal(r.html_url, url + "/releases/tag/" + tag);
    assert.equal(r.body.replaceAll("\r\n", "\n"), notes);
    assert.equal(r.draft, false);
    assert.equal(r.prerelease, false);
    return r.id;
  }
}
// No adoption, retries, updates or deletes. Any partial result needs review.
export async function createPair(read, post, guard, notes) {
  guard();
  checkState(read(), 0);
  const ref = await post("/git/refs", { ref: "refs/tags/" + tag, sha });
  checkState({ refs: [ref], releases: [] }, 1);
  guard();
  checkState(read(), 1);
  const release = await post("/releases", {
    tag_name: tag,
    target_commitish: sha,
    name: tag,
    body: notes,
    draft: false,
    prerelease: false,
  });
  assert(Number.isSafeInteger(release.id) && release.id > 0);
  assert.equal(checkState(read(), 2, notes), release.id);
}
async function post(endpoint, data) {
  const response = await fetch("https://api.github.com/" + root + endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: "Bearer " + process.env.GH_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  assert.equal(response.status, 201, "Stop and reconcile. Do not retry.");
  return response.json();
}
if (import.meta.main) {
  control();
  requireDeploymentPolicy();
  checkState(state(), 0);
  checkHistory();
  const approved = await checkPublic();
  if (process.argv[2] === "verify") {
    assert.equal(process.env.GITHUB_JOB, "verify");
    delete process.env.GH_TOKEN;
    const { smoke } = await import("./smoke.mjs");
    await smoke(approved);
  } else {
    assert.equal(process.argv[2], "finish");
    assert.equal(process.env.GITHUB_JOB, "finish");
    assert.equal(process.env.VERIFIED, "success");
    await createPair(
      state,
      post,
      () => {
        requireDeploymentPolicy();
        control();
      },
      body(),
    );
  }
}
