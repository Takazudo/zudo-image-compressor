import assert from "node:assert/strict";

// Offline decision model. No credentials or publishing capabilities.
// Production authority remains with RELEASE.md and scripts/release/gate.mjs.
export const checks = ["package", "docs", "claim", "check", "protections"];
export function decide({ target, round, approval, evidence, ledger }) {
  if (target === "develop") return [];
  assert.equal(target, "main");
  const { base, head, frozen, accepted, destinations } = round;
  assert.deepEqual(round, { base, head, frozen, accepted, destinations });
  assert(Array.isArray(destinations));
  for (const sha of [base, head, frozen, accepted])
    assert.match(sha, /^[0-9a-f]{40}$/);
  assert(
    destinations.length && new Set(destinations).size === destinations.length,
  );
  for (const d of destinations) assert.match(d, /^[a-z0-9@][a-z0-9@./-]*$/);
  assert.deepEqual(approval, { ...round, authorized: true });
  assert.deepEqual(evidence, {
    ...round,
    results: Object.fromEntries(checks.map((k) => [k, "success"])),
  });
  assert.deepEqual(
    ledger.map((row) => row.destination).sort(),
    [...destinations].sort(),
  );
  const actions = [];
  for (const row of ledger) {
    const { destination, state } = row;
    if (state === "unused") {
      assert.deepEqual(row, {
        destination,
        state,
        attempted: false,
        registry: "confirmed-free",
        claim: "absent",
      });
      actions.push({ destination, action: "prepare", frozen });
    } else {
      assert(["verified", "missing-metadata"].includes(state));
      assert.deepEqual(row, {
        destination,
        state,
        attempted: true,
        registry: "matching",
        provenance: accepted,
      });
      if (state === "missing-metadata")
        actions.push({ destination, action: "metadata-review-only", frozen });
    }
  }
  return actions;
}
