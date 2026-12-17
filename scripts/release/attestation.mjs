// Offline protocol exercise only. Never used by the deployment gate.
import assert from "node:assert/strict";
import { KeyObject, verify } from "node:crypto";
import { greater, hash, name, repo, workflow } from "./policy.mjs";

const domain = "zudo-image-compressor/offline-ui-observation/v1";
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const id = (n) => Number.isSafeInteger(n) && n > 0;

export function offlineAttemptId(runId, attempt) {
  return hash(canonical([domain, 1500327437, runId, attempt]));
}

// Do not project a broader caller contract into narrower signed facts.
export function exactFields(value, fields) {
  assert(
    value && Object.getPrototypeOf(value) === Object.prototype,
    "Expected plain fields",
  );
  const keys = Reflect.ownKeys(value);
  assert(
    keys.length === fields.length &&
      keys.every((key) => {
        const d = Object.getOwnPropertyDescriptor(value, key);
        return (
          fields.includes(key) && d.enumerable && Object.hasOwn(d, "value")
        );
      }),
    "Unexpected, missing or non-data fields",
  );
}

function denseArray(value, min, max = min) {
  assert(
    Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype,
  );
  assert(value.length >= min && value.length <= max);
  assert.equal(
    Reflect.ownKeys(value).length,
    value.length + 1,
    "Unexpected array fields",
  );
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    assert(
      d?.enumerable && Object.hasOwn(d, "value"),
      "Missing or non-data array fields",
    );
  }
}

function snapshot(env, expectedName) {
  exactFields(env, [
    "name",
    "id",
    "ruleId",
    "customBranchPolicies",
    "protectedBranches",
    "targets",
    "preventSelfReview",
    "reviewerIds",
  ]);
  denseArray(env.targets, 1);
  exactFields(env.targets[0], ["type", "name"]);
  assert(id(env.id) && id(env.ruleId) && env.name === expectedName);
  const ids = env.reviewerIds;
  denseArray(ids, 1, 6);
  assert(ids.every((n, i) => id(n) && (!i || n > ids[i - 1])));
  // Reject extra rules (including tags), missing fields and ambiguous projections.
  assert.deepEqual(env, {
    name: expectedName,
    id: env.id,
    ruleId: env.ruleId,
    customBranchPolicies: true,
    protectedBranches: false,
    targets: [{ type: "branch", name: "main" }],
    preventSelfReview: true,
    reviewerIds: ids,
  });
}

// Deterministic JSON for this closed schema of ASCII strings, booleans,
// positive safe integers, arrays and objects. Reject alternate wire encodings.
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(value[k]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

// The caller supplies trusted facts, never copied from the signed statement.
// No production trust roots exist. Offline pins cannot enable production mode.
export function verifyAttestation(input) {
  exactFields(input, [
    "mode",
    "payload",
    "signature",
    "publicKey",
    "pin",
    "expected",
    "archive",
    "now",
    "claim",
  ]);
  const {
    mode,
    payload,
    signature,
    publicKey,
    pin,
    expected,
    archive,
    now,
    claim,
  } = input;
  assert.equal(mode, "offline", "No production signers enrolled");
  assert(Buffer.isBuffer(payload) && payload.length <= 8192);
  assert(Buffer.isBuffer(signature) && signature.length === 64);
  assert(
    publicKey instanceof KeyObject &&
      publicKey.type === "public" &&
      publicKey.asymmetricKeyType === "ed25519",
  );
  exactFields(pin, ["domain", "reviewerId", "spkiSha256"]);
  exactFields(expected, [
    "operation",
    "runId",
    "attempt",
    "actorId",
    "triggeringActorId",
    "reviewerId",
    "workflowSha",
    "sourceSha",
    "version",
    "rehearsalId",
    "archiveSha256",
    "challengeAt",
    "nonce",
    "environments",
  ]);
  const fingerprint = hash(publicKey.export({ format: "der", type: "spki" }));
  assert.deepEqual(pin, {
    domain,
    reviewerId: expected.reviewerId,
    spkiSha256: fingerprint,
  });
  assert(verify(null, payload, publicKey, signature), "Invalid signature");
  const statement = JSON.parse(payload.toString("utf8"));
  const { observedAt, issuedAt, expiresAt } = statement;
  const { challengeAt } = expected;
  assert([challengeAt, observedAt, issuedAt, expiresAt, now].every(id));
  assert(
    challengeAt <= observedAt &&
      observedAt <= issuedAt &&
      issuedAt <= now &&
      now < expiresAt &&
      expiresAt - challengeAt <= 300,
    "Stale or invalid observation",
  );

  const {
    operation,
    runId,
    attempt,
    actorId,
    triggeringActorId,
    reviewerId,
    workflowSha,
    sourceSha,
    version,
    rehearsalId,
    archiveSha256,
    nonce,
    environments,
  } = expected;
  assert(["publish", "resume"].includes(operation));
  assert(
    [runId, actorId, triggeringActorId, reviewerId, rehearsalId].every(id),
  );
  assert.equal(attempt, 1);
  assert.notEqual(runId, rehearsalId);
  assert(
    ![actorId, triggeringActorId, 128233].includes(reviewerId),
    "Observer must be independent of dispatcher and repository owner",
  );
  denseArray(environments, 2);
  snapshot(environments[0], "npm-release");
  snapshot(environments[1], "release-recovery");
  assert.notEqual(environments[0].id, environments[1].id);
  const target = environments[operation === "publish" ? 0 : 1];
  assert(target.reviewerIds.includes(reviewerId));
  assert.match(workflowSha, sha);
  assert.match(sourceSha, sha);
  if (operation === "publish") assert.equal(workflowSha, sourceSha);
  assert(greater(version, "0.0.0"));
  assert.match(nonce, digest);
  assert.match(archiveSha256, digest);
  assert(
    Buffer.isBuffer(archive) &&
      archive.length > 0 &&
      hash(archive) === archiveSha256,
  );

  const body = {
    domain,
    repository: repo,
    repositoryId: 1500327437,
    ownerId: 128233,
    package: name,
    workflow,
    workflowSha,
    ref: "refs/heads/main",
    operation,
    runId,
    attempt,
    actorId,
    triggeringActorId,
    reviewerId,
    spkiSha256: fingerprint,
    version,
    sourceSha,
    rehearsalId,
    archiveSha256,
    nonce,
    challengeAt,
    observedAt,
    issuedAt,
    expiresAt,
    environments: environments.map((env) => ({
      ...env,
      ui: {
        observerId: reviewerId,
        independentlyObserved: true,
        administratorBypass: false,
      },
    })),
  };
  assert(
    payload.equals(Buffer.from(canonical(body))),
    "Noncanonical or mismatched statement",
  );
  // Consume only after every check. The claim must be synchronous and exclusive.
  const statementSha256 = hash(payload);
  assert.equal(
    claim({
      attemptId: offlineAttemptId(runId, attempt),
      nonce,
      runId,
      attempt,
      operation,
      reviewerId,
      spkiSha256: fingerprint,
      statementSha256,
    }),
    true,
    "Replay or claim unavailable",
  );
  return { offline: true, statementSha256 };
}
