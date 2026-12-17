import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { inspect, reserve } from "./reservation.mjs";
import { hash, repo, name, workflow } from "./policy.mjs";

const bytes = Buffer.from("archive");
const claim = {
  schema: 1,
  operation: "publish",
  repository: repo,
  owner: 128233,
  workflow,
  control: "a".repeat(40),
  source: "a".repeat(40),
  pr: 3,
  base: "b".repeat(40),
  head: "c".repeat(40),
  prCI: 10,
  mainCI: 11,
  rehearsal: 12,
  package: name,
  version: "0.1.0",
  channel: "latest",
  digest: hash(bytes),
  run: 13,
  attempt: 1,
};
const other = { ...claim, version: "0.1.1", run: 14 };

// Map the two provider reads and one compare-and-append to disposable bare Git.
// update-ref checks the expected old tip under Git's ref lock.
function ledger(t) {
  const cwd = mkdtempSync(join(tmpdir(), "claim-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (input, ...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd, input, encoding: "utf8", stdio: "pipe" },
    ).trimEnd();
  git("", "init", "--bare", "-q");
  const ref = "refs/heads/release-reservations";
  const root = git("root", "commit-tree", git("", "mktree"));
  git("", "update-ref", ref, root);
  const pin = { root, ref: "REF_test" };
  function read(query, v) {
    if (v.ref) {
      assert.equal(v.ref, ref);
      return {
        data: {
          node: {
            nameWithOwner: repo,
            ref: {
              id: pin.ref,
              prefix: "refs/heads/",
              name: "release-reservations",
              target: { oid: git("", "rev-parse", ref) },
            },
          },
        },
      };
    }
    const parent = git("", "show", "-s", "--format=%P", v.sha);
    const nodes = parent ? [{ oid: parent }] : [];
    const entries = parent
      ? [
          {
            name: "receipt.json",
            mode: 33188,
            object: {
              text: git("", "show", v.sha + ":receipt.json") + "\n",
              isTruncated: false,
            },
          },
        ]
      : [];
    return {
      data: {
        node: {
          object: {
            oid: v.sha,
            parents: { nodes, totalCount: nodes.length },
            tree: { entries },
          },
        },
      },
    };
  }
  function write(query, { input }) {
    assert.match(query, /createCommitOnBranch/);
    assert.deepEqual(input.branch, { id: pin.ref });
    const [file] = input.fileChanges.additions;
    assert.equal(file.path, "receipt.json");
    const blob = git(
      Buffer.from(file.contents, "base64"),
      "hash-object",
      "-w",
      "--stdin",
    );
    const tree = git("100644 blob " + blob + "\treceipt.json\n", "mktree");
    const oid = git(
      "reserve",
      "commit-tree",
      tree,
      "-p",
      input.expectedHeadOid,
    );
    git("", "update-ref", ref, oid, input.expectedHeadOid);
    return { data: { createCommitOnBranch: { commit: { oid } } } };
  }
  return { read, write, pin };
}
test("Git compare-and-append rejects stale writer and retains both indexes across later commits", (t) => {
  const db = ledger(t);
  const race = (...args) => {
    reserve(db, claim, bytes);
    return db.write(...args);
  };
  assert.throws(
    () => reserve({ ...db, write: race }, other, bytes),
    /uncertain/,
  );
  assert.equal(inspect(db.read, db.pin, other), "unobserved");
  reserve(db, { ...other, run: 15, version: "0.1.2" }, bytes);
  assert.equal(inspect(db.read, db.pin, claim), "consumed");
  for (const record of [
    claim,
    { ...other, run: 13 },
    { ...other, version: claim.version },
    { ...claim, head: other.base },
  ])
    assert.throws(() => reserve(db, record, bytes), /consumed|Conflicting/);
});
test("lost response, stale readback and partial GraphQL errors stop after one write", (t) => {
  for (const fault of ["lost", "stale", "error", "wrong"]) {
    const db = ledger(t);
    let writes = 0;
    const write = (...args) => {
      writes++;
      const result = db.write(...args);
      if (fault === "lost") throw Error("timeout");
      if (fault === "error") result.errors = [{}];
      if (fault === "wrong")
        result.data.createCommitOnBranch.commit.oid = db.pin.root;
      return result;
    };
    const read = (q, v) => {
      const response = db.read(q, v);
      if (writes && v.ref && fault === "stale")
        response.data.node.ref.target.oid = db.pin.root;
      return response;
    };
    assert.throws(
      () => reserve({ ...db, read, write }, claim, bytes),
      /uncertain/,
    );
    assert.equal(writes, 1);
    assert.equal(inspect(db.read, db.pin, claim), "consumed");
    assert.throws(() => reserve(db, claim, bytes), /consumed/);
  }
});
test("pin, receipt, archive and history corruption fail before mutation", (t) => {
  const db = ledger(t);
  reserve(db, claim, bytes);
  let writes = 0;
  const check = (patch = {}, record = other, archive = bytes) =>
    assert.throws(() =>
      reserve(
        {
          ...db,
          write: () => {
            writes++;
          },
          ...patch,
        },
        record,
        archive,
      ),
    );
  check({ pin: { ...db.pin, root: "f".repeat(40) } });
  check({ pin: { ...db.pin, ref: "REF_wrong" } });
  check({}, other, Buffer.from("different"));
  for (const patch of [
    { extra: true },
    { operation: "resume" },
    { attempt: 2 },
    { control: other.base },
    { owner: 1 },
    { channel: "next" },
  ])
    check({}, { ...other, ...patch });
  for (const change of [
    (c) => c.parents.totalCount++,
    (c) => (c.tree.entries[0].object.isTruncated = true),
    (c) => (c.tree.entries[0].object.text += " "),
    (c) => (c.tree.entries[0].mode = 40960),
  ]) {
    check({
      read: (q, v) => {
        const r = db.read(q, v);
        if (v.sha) change(r.data.node.object);
        return r;
      },
    });
  }
  assert.equal(writes, 0);
});
