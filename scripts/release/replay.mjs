// Disposable local model for the offline observation verifier. No remote I/O.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { offlineAttemptId } from "./attestation.mjs";
import { hash } from "./policy.mjs";

function connect(path, action) {
  assert(isAbsolute(path) && lstatSync(path).isFile());
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA synchronous=EXTRA");
    assert.equal(
      db.prepare("PRAGMA journal_mode").get().journal_mode,
      "delete",
    );
    return action(db);
  } finally {
    db.close(); // Rolls back any unfinished transaction.
  }
}

export function initializeOfflineLedger(path) {
  assert(isAbsolute(path));
  closeSync(openSync(path, "wx", 0o600));
  const id = randomUUID();
  connect(path, (db) => {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE ledger (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE claims (
        attemptId TEXT PRIMARY KEY,
        nonceHash TEXT NOT NULL UNIQUE,
        runId INTEGER NOT NULL,
        attempt INTEGER NOT NULL CHECK (attempt=1),
        operation TEXT NOT NULL CHECK (operation IN ('publish','resume')),
        reviewerId INTEGER NOT NULL,
        spkiSha256 TEXT NOT NULL,
        statementSha256 TEXT NOT NULL,
        UNIQUE(runId, attempt)
      ) STRICT;
      CREATE TRIGGER immutable BEFORE UPDATE ON claims
        BEGIN SELECT RAISE(ABORT,'immutable'); END;
      CREATE TRIGGER retained BEFORE DELETE ON claims
        BEGIN SELECT RAISE(ABORT,'immutable'); END;
      CREATE TRIGGER exclusive BEFORE INSERT ON claims
        WHEN EXISTS (SELECT 1 FROM claims WHERE attemptId=NEW.attemptId
          OR nonceHash=NEW.nonceHash OR (runId=NEW.runId AND attempt=NEW.attempt))
        BEGIN SELECT RAISE(ABORT,'already reserved'); END;
    `);
    db.prepare("INSERT INTO ledger VALUES (?)").run(id);
    db.exec("COMMIT");
  });
  return Object.freeze({ path, id });
}

function record({
  attemptId,
  nonce,
  runId,
  attempt,
  operation,
  reviewerId,
  spkiSha256,
  statementSha256,
}) {
  assert([runId, reviewerId].every((n) => Number.isSafeInteger(n) && n > 0));
  assert.equal(attempt, 1);
  assert.equal(attemptId, offlineAttemptId(runId, attempt));
  assert(["publish", "resume"].includes(operation));
  for (const value of [nonce, spkiSha256, statementSha256])
    assert.match(value, /^[0-9a-f]{64}$/);
  return {
    attemptId,
    nonceHash: hash(nonce),
    runId,
    attempt,
    operation,
    reviewerId,
    spkiSha256,
    statementSha256,
  };
}

function checkLedger(db, id) {
  assert.equal(typeof id, "string");
  assert.deepEqual(
    db
      .prepare("SELECT id FROM ledger")
      .all()
      .map((row) => row.id),
    [id],
    "Unexpected ledger",
  );
}

// A matching reservation means consumed, even if the original writer never
// received a response. This read cannot grant permission to proceed.
export function inspectReservation(ledger, input) {
  const expected = record(input);
  return connect(ledger.path, (db) => {
    db.exec("BEGIN");
    checkLedger(db, ledger.id);
    const rows = db
      .prepare("SELECT * FROM claims WHERE attemptId=? OR nonceHash=?")
      .all(expected.attemptId, expected.nonceHash);
    if (!rows.length) return "absent";
    if (
      rows.length === 1 &&
      Object.entries(expected).every(([key, value]) => rows[0][key] === value)
    )
      return "reserved";
    return "conflict";
  });
}

export function reserveOffline(ledger, input) {
  const row = record(input);
  connect(ledger.path, (db) => {
    db.exec("BEGIN IMMEDIATE");
    checkLedger(db, ledger.id);
    const result = db
      .prepare("INSERT INTO claims VALUES (?,?,?,?,?,?,?,?)")
      .run(...Object.values(row));
    assert.equal(result.changes, 1);
    db.exec("COMMIT");
  });
  // No retry or success inference after an uncertain commit or failed read.
  assert.equal(inspectReservation(ledger, input), "reserved");
  return true;
}
