import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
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
assert.equal(GITHUB_SHA, sha);
assert.match(sha, /^[a-f0-9]{40}$/);
assert.equal(
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  sha,
);
assert.match(pr, /^[1-9]\d*$/);
assert(["dry-run", "publish", "resume"].includes(mode));
const notes = source(v);
const distTag = channel(v);
const title = "Release dry-run " + v + " PR " + pr;
if (mode !== "dry-run") {
  assert.match(dry, /^[1-9]\d*$/);
  assert.match(digest, /^[a-f0-9]{64}$/);
}
function main() {
  assert.equal(api("/commits/main").sha, sha, "Main advanced");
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
function checkSource() {
  main();
  const pull = api("/pulls/" + pr);
  assert(
    pull.merged &&
      pull.base.ref === "main" &&
      pull.head.repo.full_name === repo &&
      pull.head.ref === "release/" + tag,
  );
  assert.equal(pull.merge_commit_sha, sha);
  const changes = api("/pulls/" + pr + "/files");
  assert.equal(changes.length, pull.changed_files);
  const paths = changes.map((f) => f.filename);
  assert(paths.includes("package.json") && paths.includes("CHANGELOG.md"));
  assert(
    changes.every(
      (f) =>
        ["added", "modified"].includes(f.status) &&
        ["package.json", "CHANGELOG.md", "scripts/release/files.json"].includes(
          f.filename,
        ),
    ),
    "Release PR must be metadata only",
  );
  for (const [event, revision] of [
    ["pull_request", pull.head.sha],
    ["push", sha],
  ]) {
    const [run] = api(
      "/actions/workflows/ci.yml/runs?event=" +
        event +
        "&head_sha=" +
        revision +
        "&per_page=1",
    ).workflow_runs;
    assert(
      run &&
        run.status === "completed" &&
        run.conclusion === "success" &&
        run.head_sha === revision &&
        run.head_branch === (event === "push" ? "main" : pull.head.ref),
      "Missing successful " + event + " CI",
    );
    report(event + " CI " + runLink(run.id));
  }
  tagState();
  if (mode !== "dry-run") {
    const run = api("/actions/runs/" + dry);
    assert(
      run.event === "workflow_dispatch" &&
        run.path === workflow &&
        run.head_sha === sha &&
        run.head_branch === "main" &&
        run.conclusion === "success" &&
        run.run_attempt === 1 &&
        run.display_title === title,
      "Wrong rehearsal",
    );
    report("Approved rehearsal " + runLink(dry));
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
  const dist = published(pack, v, bytes);
  assert((await get(dist.tarball.slice(registry.length), true)).equals(bytes));
  provenance(
    await get(dist.attestations.url.slice(registry.length)),
    bytes,
    sha,
  );
  report("Verified " + dist.integrity + " " + dist.attestations.url);
}
async function before() {
  const pack = await record(mode === "dry-run");
  if (pack) available(pack, v);
  else
    report(
      "Registry returned 404. Registration required before live dispatch.",
    );
}
if (step === "admit") {
  checkSource();
  if (mode !== "resume") await before();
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
      await smoke(v, file);
      break;
    case "submit":
      assert.equal(mode, "publish");
      checkSource();
      await before();
      main();
      appendFileSync(process.env.GITHUB_OUTPUT, "channel=" + distTag + "\n");
      break;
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
      await smoke(v);
      report("Public install, signatures, TypeScript and browser passed.");
      break;
    case "finish": {
      assert.notEqual(mode, "dry-run");
      await verify(bytes);
      checkSource();
      if (!tagState())
        api("/git/refs", "-f", "ref=refs/tags/" + tag, "-f", "sha=" + sha);
      const ref = api("/git/ref/tags/" + tag);
      assert.equal(ref.object.type, "commit");
      assert.equal(ref.object.sha, sha);
      const releaseURL = url + "/releases/tag/" + tag;
      const body = notes + "\n\nSource " + sha + "\n\nSHA-256 " + actual;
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
      const release = api("/releases/tags/" + tag);
      assert(
        !release.draft &&
          release.tag_name === tag &&
          release.prerelease === (distTag === "next") &&
          release.body.replaceAll("\r\n", "\n") === body &&
          release.html_url === releaseURL,
      );
      report(releaseURL + " https://www.npmjs.com/package/" + name + "/v/" + v);
      break;
    }
    default:
      throw Error("Unknown gate");
  }
}
