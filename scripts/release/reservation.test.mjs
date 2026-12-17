import test from "node:test";
import assert from "node:assert/strict";
import { reserve, verifyReservation } from "./reservation.mjs";
import { name, repo, workflow, hash } from "./policy.mjs";

const bytes = Buffer.from("archive"),
  source = "a".repeat(40),
  oid = "b".repeat(40);
const facts = {
  operation: "publish",
  attempt: 1,
  run: 13,
  owner: 128233,
  repository: repo,
  workflow,
  control: source,
  source,
  pr: 3,
  base: "c".repeat(40),
  head: "d".repeat(40),
  tree: "e".repeat(40),
  prCIAttempt: 1,
  mainCIAttempt: 1,
  prReceipt: "f".repeat(64),
  prCI: 10,
  mainCI: 11,
  rehearsal: 12,
  package: name,
  version: "0.1.0",
  channel: "latest",
  digest: hash(bytes),
};
const tag = "release-attempt/v0.1.0",
  ref = { ref: "refs/tags/" + tag, object: { type: "tag", sha: oid } };
const claim = () => reserve("fixture", facts, bytes);
function provider(t, fault) {
  let exists = fault === "preempt",
    message,
    posts = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = url.slice(
      ("https://api.github.com/repos/" + repo + "/git/").length,
    );
    assert.equal(init.redirect, "error");
    if (init.method === "POST") {
      const body = JSON.parse(init.body);
      if (path === "tags") {
        assert.equal(body.tag, tag);
        message = body.message;
        return Response.json({ sha: oid }, { status: 201 });
      }
      assert.equal(path, "refs");
      assert.deepEqual(body, { ref: ref.ref, sha: oid });
      posts++;
      if (exists) return Response.json(ref, { status: 422 });
      exists = true;
      if (fault === "lost") throw Error("timeout");
      return Response.json(ref, { status: fault === "ambiguous" ? 200 : 201 });
    }
    assert.equal(init.method, "GET");
    assert(exists);
    if (path === "ref/tags/" + tag)
      return Response.json(ref, { status: fault === "stale" ? 404 : 200 });
    assert.equal(path, "tags/" + oid);
    return Response.json({
      tag,
      sha: oid,
      message: fault === "changed" ? "wrong" : message,
      object: { type: "commit", sha: source },
    });
  });
  return () => posts;
}
test("one successful creator, then independent same-run receipt and byte checks", async (t) => {
  provider(t);
  const results = await Promise.allSettled([claim(), claim()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [
    "fulfilled",
    "rejected",
  ]);
  const needs = {
    result: "success",
    outputs: { claim: results.find((r) => r.status === "fulfilled").value },
  };
  await verifyReservation("read", facts, bytes, needs);
  for (const patch of [
    { run: 42 },
    { attempt: 2 },
    { operation: "resume" },
    { control: facts.head },
    { prCI: 31 },
    { prCIAttempt: 2 },
    { prReceipt: "a".repeat(64) },
    { extra: true },
  ]) {
    await assert.rejects(
      verifyReservation("read", { ...facts, ...patch }, bytes, needs),
    );
  }
  await assert.rejects(
    verifyReservation("read", facts, Buffer.from("wrong"), needs),
  );
  for (const result of ["skipped", "failure", "cancelled"])
    await assert.rejects(
      verifyReservation("read", facts, bytes, { ...needs, result }),
    );
});
for (const fault of ["preempt", "lost", "ambiguous", "stale", "changed"])
  test("no output or automatic retry on " + fault, async (t) => {
    const posts = provider(t, fault);
    await assert.rejects(claim());
    assert.equal(posts(), 1);
    // A second independent invocation cannot adopt even the exact same object.
    await assert.rejects(claim());
    assert.equal(posts(), 2);
  });
