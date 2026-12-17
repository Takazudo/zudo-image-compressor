import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import {
  repo,
  url,
  workflow,
  name,
  hash,
  source,
  available,
  record,
  published,
  provenance,
  get,
  registry,
  channel,
} from "./policy.mjs";
import { reserve, verifyReservation, verifyOriginal } from "./reservation.mjs";
import { requireDeploymentPolicy } from "./environments.mjs";
import { acceptedTree, ci, authority, dispatch } from "./binding.mjs";
import { smoke } from "./smoke.mjs";
import { setTimeout as sleep } from "node:timers/promises";
const {
  VERSION: v,
  MODE: mode,
  SOURCE: sha,
  PR: pr,
  REHEARSAL: dry,
  APPROVED: digest,
  GITHUB_SHA,
  GITHUB_REPOSITORY,
  GITHUB_REF,
  GITHUB_EVENT_NAME,
  GITHUB_RUN_ID: id,
  GITHUB_RUN_ATTEMPT,
  GITHUB_STEP_SUMMARY: summary,
} = process.env;
const tag = "v" + v;
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8" }).trim();
const api = (path, ...args) =>
  JSON.parse(gh("api", "repos/" + repo + path, ...args));
const report = (text) => appendFileSync(summary, text + "\n\n");
const runLink = (run) => url + "/actions/runs/" + run;
const [step, file] = process.argv.slice(2);
assert.equal(GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(GITHUB_REPOSITORY, repo);
assert.equal(GITHUB_REF, "refs/heads/main");
assert.equal(
  GITHUB_RUN_ATTEMPT,
  "1",
  "Dispatch a new run instead of rerunning jobs",
);
assert.equal(
  process.env.GITHUB_WORKFLOW_REF,
  repo + "/" + workflow + "@refs/heads/main",
);
assert.match(sha, /^[a-f0-9]{40}$/);
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8" }).trimEnd();
assert.equal(git("rev-parse", "HEAD"), GITHUB_SHA);
if (mode === "resume") git("merge-base", "--is-ancestor", sha, GITHUB_SHA);
else assert.equal(GITHUB_SHA, sha);
const load = (path) => git("show", sha + ":" + path);
const approved = JSON.parse(load("package.json"));
assert.match(pr, /^[1-9]\d*$/);
assert(["dry-run", "publish", "resume"].includes(mode));
const notes = source(v, load);
const distTag = channel(v);
const title = "Release dry-run " + v + " PR " + pr;
if (mode !== "dry-run") {
  assert.match(dry, /^[1-9]\d*$/);
  assert.match(digest, /^[a-f0-9]{64}$/);
}
function ownerRequest() {
  assert.equal(process.env.GITHUB_WORKFLOW_SHA, GITHUB_SHA);
  authority(
    api,
    id,
    {
      mode,
      version: v,
      pr,
      source: sha,
      rehearsal: dry,
      digest,
      control: process.env.CONTROL,
    },
    GITHUB_SHA,
    JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")),
  );
}
function main() {
  assert.equal(api("/commits/main").sha, GITHUB_SHA, "Main advanced");
}
function tagState() {
  const refs = api("/git/matching-refs/tags/" + tag);
  const ref = refs.find((r) => r.ref === "refs/tags/" + tag);
  if (ref) {
    assert.equal(mode, "resume", "Already tagged");
    assert.equal(ref.object.type, "commit");
    assert.equal(ref.object.sha, sha);
  }
  return ref;
}
function checkSource(pinned) {
  main();
  const pull = acceptedTree(api, git, pr, sha, v);
  const tree = git("rev-parse", sha + "^{tree}");
  const runs = { tree };
  for (const [event, revision, key] of [
    ["pull_request", pull.head.sha, "prCI"],
    ["push", sha, "mainCI"],
  ]) {
    const attemptKey = key + "Attempt";
    let run;
    if (pinned) {
      // Only use the unverified annotation as a locator. Reconstruct the
      // complete record and require byte equality in verifyOriginal below.
      const id = pinned[key],
        attempt = pinned[attemptKey];
      for (const n of [id, attempt]) assert(Number.isSafeInteger(n) && n > 0);
      run = api("/actions/runs/" + id + "/attempts/" + attempt);
      assert.equal(run.id, id);
      assert.equal(run.run_attempt, attempt);
    } else {
      [run] = api(
        "/actions/workflows/ci.yml/runs?event=" +
          event +
          "&head_sha=" +
          revision +
          "&per_page=1",
      ).workflow_runs;
    }
    const path = "/actions/runs/" + run.id + "/attempts/" + run.run_attempt;
    const digest = ci(
      run,
      event,
      pull,
      sha,
      tree,
      api(path + "/jobs?per_page=100"),
    );
    runs[key] = run.id;
    runs[attemptKey] = run.run_attempt;
    if (digest) runs.prReceipt = digest;
    report(event + " CI " + url + path + (digest ? " SHA-256 " + digest : ""));
  }
  tagState();
  if (mode !== "dry-run") {
    const run = api("/actions/runs/" + dry);
    assert(
      String(run.id) === dry &&
        run.status === "completed" &&
        run.event === "workflow_dispatch" &&
        run.path === workflow &&
        run.head_sha === sha &&
        run.head_branch === "main" &&
        run.conclusion === "success" &&
        run.run_attempt === 1 &&
        run.display_title === title,
      "Wrong rehearsal",
    );
    const jobs = api("/actions/runs/" + dry + "/jobs?per_page=100").jobs;
    assert(
      jobs.some(
        (job) =>
          job.name === "Rehearsed SHA256 " + digest &&
          job.conclusion === "success" &&
          job.head_sha === sha,
      ),
      "Missing digest receipt",
    );
    report("Approved rehearsal " + runLink(dry));
    return {
      operation: mode,
      attempt: Number(GITHUB_RUN_ATTEMPT),
      run: Number(id),
      owner: 128233,
      repository: repo,
      workflow,
      control: GITHUB_SHA,
      source: sha,
      pr: Number(pr),
      base: pull.base.sha,
      head: pull.head.sha,
      ...runs,
      rehearsal: Number(dry),
      package: name,
      version: v,
      channel: distTag,
      digest,
    };
  }
}
async function verify(bytes) {
  const pack = await record();
  const pkg = pack.versions[v];
  if (
    !pkg ||
    !pkg.dist?.attestations?.provenance ||
    pack["dist-tags"][distTag] !== v
  ) {
    const prior = { ...pack.versions };
    delete prior[v];
    if (pack["dist-tags"][distTag] !== v)
      available({ ...pack, versions: prior, time: {} }, v);
    throw Object.assign(Error("Waiting for registry propagation"), {
      pending: true,
    });
  }
  const dist = published(pack, v, bytes, approved);
  assert((await get(dist.tarball.slice(registry.length), true)).equals(bytes));
  const originalRun = provenance(
    await get(dist.attestations.url.slice(registry.length)),
    bytes,
    sha,
    v,
  );
  if (mode === "publish") assert.equal(String(originalRun), id);
  report("Verified " + dist.integrity + " " + dist.attestations.url);
  return originalRun;
}
const releaseURL = url + "/releases/tag/" + tag;
const body = notes + "\n\nSource " + sha + "\n\nSHA-256 " + digest;
function verifyRelease() {
  const release = api("/releases/tags/" + tag);
  assert(
    release.draft === false &&
      release.name === tag &&
      release.tag_name === tag &&
      release.prerelease === (distTag === "next") &&
      release.body.replaceAll("\r\n", "\n") === body &&
      release.html_url === releaseURL,
  );
  report(releaseURL + " https://www.npmjs.com/package/" + name + "/v/" + v);
}
function verifyClaimJob(facts) {
  const page = api(
    "/actions/runs/" + facts.run + "/attempts/1/jobs?per_page=100",
  );
  assert.equal(page.total_count, page.jobs.length);
  const claims = page.jobs.filter(
    (job) => job.name === "Reserve release attempt",
  );
  assert.equal(claims.length, 1);
  const [job] = claims;
  assert(
    job.run_id === facts.run &&
      job.run_attempt === 1 &&
      job.head_sha === sha &&
      job.status === "completed" &&
      job.conclusion === "success",
    "Unverified claim job",
  );
}
async function before() {
  const pack = await record(mode === "dry-run");
  if (pack) available(pack, v);
  else
    report(
      "Registry returned 404. Registration required before live dispatch.",
    );
}
if (step === "policy") {
  ownerRequest();
  main();
  requireDeploymentPolicy();
} else if (step === "admit") {
  checkSource();
  assert.notEqual(mode, "resume");
  await before();
} else if (step === "recover") {
  assert.equal(mode, "resume");
  ownerRequest();
  const marker = api("/git/ref/tags/release-attempt/" + tag);
  assert.equal(marker.ref, "refs/tags/release-attempt/" + tag);
  assert.equal(marker.object.type, "tag");
  assert.match(marker.object.sha, /^[a-f0-9]{40}$/);
  const pinned = JSON.parse(api("/git/tags/" + marker.object.sha).message);
  const facts = checkSource(pinned);
  const original = await get(
    "/" + name + "/-/zudo-image-compressor-" + v + ".tgz",
    true,
  );
  assert.equal(hash(original), digest, "Registry bytes differ from rehearsal");
  const run = await verify(original);
  assert.notEqual(String(run), id);
  const publishedRun = dispatch(api, String(run), sha);
  assert.equal(
    publishedRun.display_title,
    "Release publish " + v + " PR " + pr,
  );
  const originalFacts = { ...facts, operation: "publish", control: sha, run };
  verifyClaimJob(originalFacts);
  const oid = await verifyOriginal(
    process.env.GH_TOKEN,
    originalFacts,
    original,
  );
  assert.equal(oid, marker.object.sha);
  report("Original claim " + oid + " " + runLink(run));
  assert(
    tagState(),
    "Missing final version tag. Reconcile without resubmission.",
  );
  verifyRelease();
  writeFileSync(file, original, { flag: "wx" });
  report("Recovered approved bytes from npm for " + sha + " at " + digest);
} else {
  const bytes = readFileSync(file);
  const actual = hash(bytes);
  report(
    [
      name + "@" + v,
      distTag,
      url + "/pull/" + pr,
      url + "/commit/" + sha,
      runLink(id),
      "SHA-256 " + actual,
    ].join("  \n"),
  );
  if (mode !== "dry-run") assert.equal(actual, digest);
  switch (step) {
    case "candidate":
      if (mode !== "dry-run")
        assert(
          bytes.equals(readFileSync(process.argv[4])),
          "Rebuild differs from rehearsal",
        );
      await smoke(approved, file);
      appendFileSync(process.env.GITHUB_OUTPUT, "digest=" + actual + "\n");
      break;
    case "claim":
    case "submit": {
      assert.equal(mode, "publish");
      assert.equal(
        process.env.GITHUB_JOB,
        step === "claim" ? "claim" : "publish",
      );
      ownerRequest();
      const facts = checkSource();
      await before();
      main();
      requireDeploymentPolicy();
      if (step === "claim") {
        const oid = await reserve(process.env.GH_TOKEN, facts, bytes);
        appendFileSync(process.env.GITHUB_OUTPUT, "claim=" + oid + "\n");
        break;
      }
      const needs = JSON.parse(process.env.CLAIM_JOB);
      verifyClaimJob(facts);
      await verifyReservation(process.env.GH_TOKEN, facts, bytes, needs);
      main();
      assert.equal(process.env.GITHUB_ACTIONS, "true");
      assert(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
      appendFileSync(process.env.GITHUB_OUTPUT, "channel=" + distTag + "\n");
      break;
    }
    case "readback":
      assert.notEqual(mode, "dry-run");
      for (let attempt = 1; ; attempt++) {
        try {
          await verify(bytes);
          break;
        } catch (error) {
          if (
            attempt >= 10 ||
            !(error.pending || error.name === "TimeoutError")
          )
            throw error;
          await sleep(12000);
        }
      }
      await smoke(approved);
      report("Public install, signatures, TypeScript and browser passed.");
      break;
    case "finish": {
      assert.equal(mode, "publish");
      await verify(bytes);
      checkSource();
      ownerRequest();
      if (!tagState())
        api("/git/refs", "-f", "ref=refs/tags/" + tag, "-f", "sha=" + sha);
      const ref = api("/git/ref/tags/" + tag);
      assert.equal(ref.object.type, "commit");
      assert.equal(ref.object.sha, sha);
      const releases = JSON.parse(
        gh(
          "api",
          "--paginate",
          "--slurp",
          "repos/" + repo + "/releases?per_page=100",
        ),
      )
        .flat()
        .filter((r) => r.tag_name === tag);
      assert(releases.length <= 1);
      if (!releases.length)
        gh(
          "release",
          "create",
          tag,
          "--repo",
          repo,
          "--verify-tag",
          "--title",
          tag,
          "--notes",
          body,
          ...(distTag === "next" ? ["--prerelease"] : []),
        );
      verifyRelease();
      break;
    }
    default:
      throw Error("Unknown gate");
  }
}
