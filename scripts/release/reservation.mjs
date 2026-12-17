// No workflow imports this adapter. Only a separately authenticated, protected
// writer may call reserve after independently verifying the release evidence.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { channel, hash, name, repo, workflow } from "./policy.mjs";

const branch = "refs/heads/release-reservations";
const repositoryId = "R_kgDOWW0uDQ";
const oid = /^[0-9a-f]{40}$/;

// Use an isolated gh identity per process. Never pass write credentials to
// the publishing job. No --retry, upsert fallback or automatic reconciliation.
export function github(query, variables) {
  return JSON.parse(
    execFileSync(
      "gh",
      ["api", "--hostname", "github.com", "graphql", "--input", "-"],
      {
        input: JSON.stringify({ query, variables }),
        encoding: "utf8",
        timeout: 30000,
      },
    ),
  );
}
function data(request, query, variables) {
  const result = request(query, variables);
  assert(!result.errors && result.data, "Ambiguous GitHub response");
  return result.data;
}
export function readTip(read, ref = branch) {
  const { node } = data(
    read,
    `query($id:ID!,$ref:String!){node(id:$id){... on Repository{
 nameWithOwner ref(qualifiedName:$ref){id prefix name target{oid}}}}}`,
    { id: repositoryId, ref },
  );
  assert.equal(node.nameWithOwner, repo);
  const value = node.ref;
  assert.equal(value.prefix + value.name, ref);
  assert.match(value.target.oid, oid);
  assert.match(value.id, /^REF_[A-Za-z0-9_-]+$/);
  return { id: value.id, sha: value.target.oid };
}
function receipt(input) {
  const {
    version,
    run,
    pr,
    base,
    head,
    source,
    prCI,
    mainCI,
    rehearsal,
    digest,
  } = input;
  const record = {
    schema: 1,
    operation: "publish",
    repository: repo,
    owner: 128233,
    workflow,
    control: source,
    source,
    pr,
    base,
    head,
    prCI,
    mainCI,
    rehearsal,
    package: name,
    version,
    channel: channel(version),
    digest,
    run,
    attempt: 1,
  };
  assert.deepEqual(input, record);
  for (const value of [run, pr, prCI, mainCI, rehearsal])
    assert(Number.isSafeInteger(value) && value > 0);
  assert.equal(new Set([run, prCI, mainCI, rehearsal]).size, 4);
  for (const value of [source, head, base]) assert.match(value, oid);
  assert.match(digest, /^[0-9a-f]{64}$/);
  return JSON.stringify(record) + "\n";
}
const commitQuery = `query($id:ID!,$sha:GitObjectID!){node(id:$id){... on Repository{
 object(oid:$sha){... on Commit{oid parents(first:2){totalCount nodes{oid}}
 tree{entries{name mode object{... on Blob{isTruncated text}}}}}}}}}`;

export function readCommit(read, sha) {
  assert.match(sha, oid);
  return data(read, commitQuery, { id: repositoryId, sha }).node.object;
}

// One canonical receipt per commit. Validate every parent back to the
// externally pinned empty root. Earlier reservations survive file replacement.
function scan(read, pin, wanted) {
  assert.match(pin.root, oid);
  const tip = readTip(read);
  assert.equal(tip.id, pin.ref);
  const versions = new Set(),
    runs = new Set(),
    seen = new Set();
  let sha = tip.sha,
    match = null;
  for (;;) {
    assert(!seen.has(sha));
    seen.add(sha);
    const commit = readCommit(read, sha);
    assert.equal(commit.oid, sha);
    const entries = commit.tree.entries;
    if (sha === pin.root) {
      assert.deepEqual(entries, []);
      assert.deepEqual(commit.parents, { totalCount: 0, nodes: [] });
      break;
    }
    assert.equal(commit.parents.totalCount, 1);
    assert.equal(commit.parents.nodes.length, 1);
    const parent = commit.parents.nodes[0].oid;
    assert.match(parent, oid);
    assert.equal(entries.length, 1);
    const file = entries[0];
    assert.equal(file.name, "receipt.json");
    assert.equal(file.mode, 33188);
    assert.equal(file.object.isTruncated, false);
    const text = file.object.text;
    const record = JSON.parse(text);
    assert.equal(receipt(record), text);
    assert(
      !versions.has(record.version) && !runs.has(record.run),
      "Duplicate reservation",
    );
    versions.add(record.version);
    runs.add(record.run);
    if (record.run === wanted.run || record.version === wanted.version) {
      assert.equal(text, receipt(wanted), "Conflicting reservation");
      match = { sha, parent };
    }
    sha = parent;
  }
  return { tip, match };
}

// Read-only reconciliation never supplies a submission capability.
export function inspect(read, pin, record) {
  receipt(record);
  return scan(read, pin, record).match ? "consumed" : "unobserved";
}

export function reserve({ read, write, pin }, record, archive) {
  const text = receipt(record);
  assert(Buffer.isBuffer(archive) && archive.length > 0);
  assert.equal(hash(archive), record.digest);
  const { tip, match } = scan(read, pin, record);
  assert(!match, "Already consumed");
  const input = {
    branch: { id: tip.id },
    expectedHeadOid: tip.sha,
    message: { headline: "Reserve " + name + "@" + record.version },
    fileChanges: {
      additions: [
        {
          path: "receipt.json",
          contents: Buffer.from(text).toString("base64"),
        },
      ],
    },
  };
  try {
    const result = data(
      write,
      `mutation($input:CreateCommitOnBranchInput!){
   createCommitOnBranch(input:$input){commit{oid}}}`,
      { input },
    );
    const sha = result.createCommitOnBranch.commit.oid;
    assert.match(sha, oid);
    const after = scan(read, pin, record);
    assert.equal(after.tip.sha, sha);
    assert.deepEqual(after.match, { sha, parent: tip.sha });
    return sha;
  } catch (cause) {
    throw Error(
      "Reservation uncertain. Stop and reconcile. Never retry submission.",
      { cause },
    );
  }
}
