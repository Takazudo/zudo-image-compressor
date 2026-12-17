// Inputs must come from the owner, source, CI and rehearsal gates.
// One workflow dispatch has one immutable version and only attempt 1 is eligible.
import assert from "node:assert/strict";
import { channel, hash, name, repo, workflow } from "./policy.mjs";

function receipt(facts, archive) {
  const {
    version,
    source,
    pr,
    head,
    base,
    tree,
    prCI,
    prCIAttempt,
    prReceipt,
    mainCI,
    mainCIAttempt,
    rehearsal,
    digest,
    run,
  } = facts;
  const record = {
    operation: "publish",
    attempt: 1,
    run,
    owner: 128233,
    repository: repo,
    workflow,
    control: source,
    source,
    pr,
    base,
    head,
    tree,
    prCI,
    prCIAttempt,
    prReceipt,
    mainCI,
    mainCIAttempt,
    rehearsal,
    package: name,
    version,
    channel: channel(version),
    digest,
  };
  assert.deepEqual(facts, record);
  for (const sha of [source, base, head, tree])
    assert.match(sha, /^[a-f0-9]{40}$/);
  for (const id of [
    pr,
    prCI,
    mainCI,
    rehearsal,
    run,
    prCIAttempt,
    mainCIAttempt,
  ])
    assert(Number.isSafeInteger(id) && id > 0);
  assert.equal(new Set([prCI, mainCI, rehearsal, run]).size, 4);
  assert.match(prReceipt, /^[a-f0-9]{64}$/);
  assert(Buffer.isBuffer(archive) && archive.length);
  assert.equal(hash(archive), digest);
  return {
    tag: "release-attempt/v" + version,
    message: JSON.stringify(record) + "\n",
    type: "commit",
    object: source,
  };
}

async function api(token, path, body) {
  assert(token);
  const result = await fetch(
    "https://api.github.com/repos/" + repo + "/git/" + path,
    {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
      },
      body: JSON.stringify(body),
    },
  );
  assert.equal(
    result.status,
    body ? 201 : 200,
    "Stop and reconcile. Never retry a claim.",
  );
  return result.json();
}

function checkRef(value, tag, oid) {
  assert.equal(value.ref, "refs/tags/" + tag);
  assert.equal(value.object.type, "tag");
  assert.equal(value.object.sha, oid);
}
async function readback(token, expected, oid) {
  assert.match(oid, /^[a-f0-9]{40}$/);
  checkRef(await api(token, "ref/tags/" + expected.tag), expected.tag, oid);
  const tag = await api(token, "tags/" + oid);
  assert.equal(tag.sha, oid);
  assert.equal(tag.tag, expected.tag);
  assert.equal(tag.message, expected.message);
  assert.equal(tag.object.type, "commit");
  assert.equal(tag.object.sha, expected.object);
}

// Only this invocation's successful create AND readback can emit an output.
// Never catch a failed write and adopt an existing marker.
export async function reserve(token, facts, archive) {
  const expected = receipt(facts, archive);
  const { sha } = await api(token, "tags", expected);
  assert.match(sha, /^[a-f0-9]{40}$/);
  const ref = await api(token, "refs", {
    ref: "refs/tags/" + expected.tag,
    sha,
  });
  checkRef(ref, expected.tag, sha);
  await readback(token, expected, sha);
  return sha;
}

// needs must be the direct GitHub job dependency, never inputs or an artifact.
// The publish job must separately check github.run_attempt and the owner gate.
export async function verifyReservation(token, facts, archive, needs) {
  assert.equal(needs.result, "success");
  await readback(token, receipt(facts, archive), needs.outputs.claim);
}

// Reconstruct the original publication independently of the recovery run.
// This returns evidence only and never produces a live job dependency.
export async function verifyOriginal(token, facts, archive) {
  const expected = receipt(facts, archive);
  const ref = await api(token, "ref/tags/" + expected.tag);
  await readback(token, expected, ref.object.sha);
  return ref.object.sha;
}
