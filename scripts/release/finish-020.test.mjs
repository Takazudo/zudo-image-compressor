import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  checkJobs,
  checkMarker,
  controlCheck,
  createPair,
  checkProof,
} from "./finish-020.mjs";

const sha = "1f38b1507e4277522e3d4dff6e1e80ddd72af3a1";
const tag = "v0.2.0";
const ref = { ref: "refs/tags/" + tag, object: { sha, type: "commit" } };
const release = {
  id: 8,
  tag_name: tag,
  name: tag,
  draft: false,
  prerelease: false,
  body: "notes",
  html_url:
    "https://github.com/Takazudo/zudo-image-compressor/releases/tag/v0.2.0",
};
test("owner dispatch requires exact control, context and first attempt", () => {
  const user = { id: 128233, login: "Takazudo", type: "User" };
  const repository = {
    id: 1500327437,
    full_name: "Takazudo/zudo-image-compressor",
    owner: user,
  };
  const r = {
    repository,
    head_repository: repository,
    id: 2,
    head_sha: sha,
    head_branch: "main",
    event: "workflow_dispatch",
    path: ".github/workflows/finish-020.yml",
    run_attempt: 1,
    actor: user,
    triggering_actor: user,
    status: "in_progress",
  };
  const e = {
    sender: user,
    repository,
    ref: "refs/heads/main",
    inputs: { control: sha },
  };
  controlCheck(r, e, sha, "2");
  for (const other of [
    { id: 3 },
    { actor: { ...user, id: 7 } },
    { triggering_actor: { ...user, type: "Bot" } },
    { run_attempt: 2 },
    { head_sha: "a".repeat(40) },
    { head_branch: "other" },
    { path: "different" },
    { event: "push" },
    { head_repository: { ...repository, id: 55 } },
  ])
    assert.throws(() => controlCheck({ ...r, ...other }, e, sha, "2"));
  for (const other of [
    { ref: "refs/tags/main" },
    { sender: { ...user, login: "another" } },
    { inputs: { control: sha, version: "0.3.0" } },
  ])
    assert.throws(() => controlCheck(r, { ...e, ...other }, sha, "2"));
});
test("original failure is admissible only after unique successful OIDC submission", () => {
  const run_id = 50244947064;
  const jobs = [
    [154966244417, "policy"],
    [154966244887, "candidate / build"],
    [154966863788, "Reserve release attempt"],
    [154967068846, "publish"],
    [154967265952, "verify", "failure"],
    [154968393202, "finish", "skipped"],
    [7, "recover", "skipped"],
    [8, "receipt", "skipped"],
  ].map(([id, name, conclusion = "success"]) => ({
    id,
    name,
    conclusion,
    run_id,
    head_sha: sha,
    run_attempt: 1,
    status: "completed",
    steps: [
      {
        name: "Submit once using OIDC",
        status: "completed",
        conclusion: "success",
      },
    ],
  }));
  const check = (jobs) => checkJobs({ total_count: 8, jobs }, run_id);
  check(jobs);
  for (const other of [
    { id: 1 },
    { run_id: 2 },
    { run_attempt: 2 },
    { head_sha: "a".repeat(40) },
    { conclusion: "skipped" },
    { steps: [] },
    { steps: [...jobs[3].steps, ...jobs[3].steps] },
    { steps: [{ ...jobs[3].steps[0], conclusion: "failure" }] },
  ])
    assert.throws(() => check(jobs.with(3, { ...jobs[3], ...other })));
  assert.throws(() => check(jobs.with(7, { ...jobs[7], name: "publish" })));
  assert.throws(() => check(jobs.slice(1)));
  assert.throws(() => checkProof({}, Buffer.from("wrong")));
  const oid = "1588af34148a1f4c2f9e603446a3051a19172c80";
  assert.throws(() =>
    checkMarker(
      {
        ref: "refs/tags/release-attempt/" + tag,
        object: { sha: oid, type: "tag" },
      },
      {
        tag: "release-attempt/" + tag,
        sha: oid,
        object: ref.object,
        message: "{}",
      },
    ),
  );
});
test("create only after absence and exact readback, never retry ambiguous writes", async () => {
  const empty = { refs: [], releases: [] },
    tagged = { refs: [ref], releases: [] },
    done = { refs: [ref], releases: [release] };
  const calls = [];
  function scenario(states, reply = [ref, release], failAt = 0) {
    calls.length = 0;
    let guards = 0;
    return createPair(
      () => states.shift(),
      async (p, data) => {
        calls.push([p, data]);
        const response = reply.shift();
        if (!response) throw Error("lost response");
        return response;
      },
      () => {
        if (++guards === failAt) throw Error("main moved");
      },
      "notes",
    );
  }
  await scenario([empty, tagged, done]);
  assert.deepEqual(calls, [
    ["/git/refs", { ref: ref.ref, sha }],
    [
      "/releases",
      {
        tag_name: tag,
        name: tag,
        body: "notes",
        target_commitish: sha,
        draft: false,
        prerelease: false,
      },
    ],
  ]);
  for (const state of [
    tagged,
    done,
    { refs: [], releases: [release] },
    { refs: [ref, ref], releases: [] },
  ]) {
    await assert.rejects(scenario([state]));
    assert.equal(calls.length, 0);
  }
  for (const state of [
    empty,
    done,
    { refs: [{ ...ref, object: { type: "tag", sha } }], releases: [] },
    {
      refs: [{ ...ref, object: { type: "commit", sha: "b".repeat(40) } }],
      releases: [],
    },
  ]) {
    await assert.rejects(scenario([empty, state]));
    assert.equal(calls.length, 1);
  }
  await assert.rejects(scenario([empty, tagged], [], 0));
  assert.equal(calls.length, 1);
  await assert.rejects(scenario([empty, tagged], [ref], 2));
  assert.equal(calls.length, 1);
  await assert.rejects(scenario([empty, tagged], [ref]));
  assert.equal(calls.length, 2);
  for (const releases of [
    [release, release],
    [{ ...release, body: "other" }],
    [{ ...release, id: 9 }],
    [{ ...release, draft: true }],
  ]) {
    await assert.rejects(scenario([empty, tagged, { refs: [ref], releases }]));
    assert.equal(calls.length, 2);
  }
});
test("no OIDC, npm writes or package execution in writer", () => {
  const yaml = readFileSync(".github/workflows/finish-020.yml", "utf8");
  assert.doesNotMatch(
    yaml,
    /id-token|npm publish|secrets\.|environment:|pull_request:|push:/,
  );
  const writer = yaml.split("\n  finish:")[1];
  assert.match(writer, /needs: verify/);
  assert.match(writer, /needs.verify.result == 'success'/);
  assert.doesNotMatch(writer, /npm|pnpm|install|download-artifact/);
  assert.equal(yaml.match(/contents: write/g).length, 1);
});
