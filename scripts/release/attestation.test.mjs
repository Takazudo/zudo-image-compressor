import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyAttestation } from "./attestation.mjs";
import { initializeOfflineLedger, reserveOffline } from "./replay.mjs";
import { hash, name, repo, workflow } from "./policy.mjs";

// Independent serialization of the fixed test schema.
function encode(value) {
  return Buffer.from(
    JSON.stringify(value, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    ),
  );
}
function fixture(operation = "publish") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const archive = Buffer.from("neutral offline test archive");
  const pin = {
    domain: "zudo-image-compressor/offline-ui-observation/v1",
    reviewerId: 33,
    spkiSha256: hash(publicKey.export({ format: "der", type: "spki" })),
  };
  const expected = {
    operation,
    runId: 101,
    attempt: 1,
    actorId: 11,
    triggeringActorId: 22,
    reviewerId: 33,
    workflowSha: "a".repeat(40),
    sourceSha: (operation === "publish" ? "a" : "b").repeat(40),
    version: "0.1.0",
    rehearsalId: 99,
    archiveSha256: hash(archive),
    challengeAt: 1000,
    nonce: randomBytes(32).toString("hex"),
    environments: ["npm-release", "release-recovery"].map((name, i) => ({
      name,
      id: 501 + i,
      ruleId: 601 + i,
      targets: [{ name: "main", type: "branch" }],
      customBranchPolicies: true,
      protectedBranches: false,
      preventSelfReview: true,
      reviewerIds: [33, 44],
    })),
  };
  const body = {
    ...structuredClone(expected),
    ...pin,
    repository: repo,
    repositoryId: 1500327437,
    ownerId: 128233,
    package: name,
    workflow,
    ref: "refs/heads/main",
    observedAt: 1000,
    issuedAt: 1010,
    expiresAt: 1300,
  };
  for (const env of body.environments)
    env.ui = {
      observerId: 33,
      independentlyObserved: true,
      administratorBypass: false,
    };
  function signed(payload = encode(body)) {
    return {
      mode: "offline",
      payload,
      signature: sign(null, payload, privateKey),
      pin,
      publicKey,
      expected,
      archive,
      now: 1020,
      claim: () => assert.fail("invalid input reached replay store"),
    };
  }
  return { body, expected, signed };
}
function denied(input) {
  assert.throws(
    () => verifyAttestation(input),
    (err) => !String(err).includes("invalid input reached replay store"),
  );
}
test("offline publish and historical recovery bind a single local attempt and nonce", (t) => {
  for (const operation of ["publish", "resume"]) {
    const dir = mkdtempSync(join(tmpdir(), "offline-attestation-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const ledger = initializeOfflineLedger(join(dir, "offline.db"));
    const claim = (input) => reserveOffline(ledger, input);
    const { body, expected, signed } = fixture(operation);
    const verify = () => verifyAttestation({ ...signed(), claim });
    const nonce = expected.nonce;
    assert.deepEqual(verify(), {
      offline: true,
      statementSha256: hash(encode(body)),
    });
    assert.throws(verify, /already reserved/);
    expected.nonce = body.nonce = randomBytes(32).toString("hex");
    assert.throws(verify, /already reserved/);
    expected.runId = body.runId = 102;
    expected.nonce = body.nonce = nonce;
    assert.throws(verify, /already reserved/);
  }
});
test("recovery signs historical source separately from the current control commit", () => {
  const { signed, expected } = fixture("resume");
  assert.notEqual(expected.sourceSha, expected.workflowSha);
  expected.sourceSha = expected.workflowSha;
  denied(signed());
});
test("offline pins, keys and domains cannot authorize production", () => {
  const { signed, body } = fixture();
  const a = signed();
  for (const patch of [
    { mode: "production" },
    { mode: undefined },
    { pin: undefined },
    { pin: { ...a.pin, reviewerId: 44 } },
    { pin: { ...a.pin, spkiSha256: "1".repeat(64) } },
    { pin: { ...a.pin, domain: "live" } },
    { publicKey: fixture().signed().publicKey },
    { archive: Buffer.from("other") },
    { signature: Buffer.alloc(64) },
    { signature: Buffer.alloc(63) },
  ])
    denied({ ...a, ...patch });
  for (const claim of [() => false, () => Promise.resolve(true), undefined])
    assert.throws(() => verifyAttestation({ ...a, claim }));
  const bytes = encode(body).toString();
  for (const altered of [
    bytes + "\n",
    JSON.stringify(body),
    bytes.replace("{", '{"actorId":11,'),
    bytes.replace("main", "ma\\u0069n"),
  ])
    denied(signed(Buffer.from(altered)));
});
test("reject correctly signed substitutions, stale statements and ambiguous UI evidence", () => {
  const { body, signed } = fixture();
  for (const patch of [
    { domain: "production" },
    { repository: "other" },
    { repositoryId: 7 },
    { ownerId: 7 },
    { package: "other" },
    { workflow: "other.yml" },
    { ref: "refs/tags/main" },
    { workflowSha: "c".repeat(40) },
    { sourceSha: "d".repeat(40) },
    { operation: "resume" },
    { attempt: 2 },
    { runId: 102 },
    { rehearsalId: 102 },
    { archiveSha256: "f".repeat(64) },
    { version: "0.2.0" },
    { nonce: "f".repeat(64) },
    { reviewerId: 44 },
    { spkiSha256: "1".repeat(64) },
    { unknown: true },
    { observedAt: 999 },
    { observedAt: 1011 },
    { issuedAt: 1021 },
    { expiresAt: 1020 },
    { expiresAt: 1301 },
    { observedAt: undefined },
  ]) {
    denied(signed(encode({ ...body, ...patch })));
  }
  for (const i of [0, 1]) {
    for (const modify of [
      (e) => e.id++,
      (e) => e.ruleId++,
      (e) => (e.targets[0].type = "tag"),
      (e) => (e.targets[0].name = "main*"),
      (e) => e.targets.push({ type: "branch", name: "other" }),
      (e) => (e.reviewerIds = [44]),
      (e) => (e.preventSelfReview = false),
      (e) => (e.ui.observerId = 11),
      (e) => (e.ui.independentlyObserved = false),
      (e) => (e.ui.administratorBypass = true),
      (e) => delete e.ui.administratorBypass,
      (e) => delete e.ui,
    ]) {
      const copy = structuredClone(body);
      modify(copy.environments[i]);
      denied(signed(encode(copy)));
    }
  }
});
test("unsafe trusted inputs still fail when signer agrees", () => {
  for (const change of [
    (e) => (e.actorId = 33),
    (e) => (e.triggeringActorId = 33),
    (e) => (e.attempt = 2),
    (e) => (e.runId = e.rehearsalId),
    (e) => (e.workflowSha = "b".repeat(40)),
    (e) => (e.version = "0.0.0-stage"),
    (e) => (e.nonce = "short"),
    (e) => e.environments.reverse(),
    (e) => e.environments.pop(),
    (e) => (e.environments[1].id = e.environments[0].id),
    (e) => (e.environments[0].reviewerIds = [44]),
    (e) => (e.environments[1].targets[0].type = "tag"),
    (e) => e.environments[0].targets.push({ type: "branch", name: "sibling" }),
    (e) => (e.environments[1].preventSelfReview = false),
  ]) {
    const { body, expected, signed } = fixture();
    change(expected);
    change(body);
    denied(signed());
  }
});

test("unknown authority fields cannot be silently discarded before signing checks", () => {
  const { signed } = fixture();
  for (const extra of [{ role: "admin" }, { scope: "other" }]) {
    const input = signed();
    denied({ ...input, ...extra });
    denied({ ...input, expected: { ...input.expected, ...extra } });
    denied({ ...input, pin: { ...input.pin, ...extra } });
    const altered = fixture().signed();
    Object.assign(altered.expected.environments[0].reviewerIds, extra);
    denied(altered);
  }
});
