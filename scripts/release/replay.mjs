// Disposable local model for the offline observation verifier. No remote I/O.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exactFields, offlineAttemptId } from "./attestation.mjs";
import { hash } from "./policy.mjs";

function connect(path, action, readOnly = false) {
  assert(isAbsolute(path));
  const stat = lstatSync(path);
  assert(stat.isFile());
  assert(readOnly || stat.mode & 0o200, "Read-only ledger");
  const db = new DatabaseSync(path, { timeout: 5000, readOnly });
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

const schema = `
      PRAGMA application_id=0x5a524c31;
      PRAGMA user_version=1;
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
    `;

// Derive the reference from the checked-in DDL with this SQLite build.
// Never learn the expected schema from the file being inspected.
function describe(db) {
  return {
    application: db.prepare("PRAGMA application_id").get(),
    format: db.prepare("PRAGMA user_version").get(),
    generation: db.prepare("PRAGMA schema_version").get(),
    objects: db
      .prepare(
        "SELECT type,name,tbl_name,sql FROM main.sqlite_schema ORDER BY type,name",
      )
      .all(),
    indexes: ["ledger", "claims"].map((table) =>
      db
        .prepare(
          `
      SELECT i.name, i.[unique], i.origin, i.partial, x.seqno, x.cid,
             x.name AS column_name, x.[desc], x.coll, x.key
      FROM pragma_index_list(?) AS i JOIN pragma_index_xinfo(i.name) AS x
      ORDER BY i.name, x.seqno`,
        )
        .all(table),
    ),
  };
}
const reference = (() => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(schema);
    return describe(db);
  } finally {
    db.close();
  }
})();
function checkSchema(db) {
  assert.deepEqual(describe(db), reference, "Unexpected ledger schema");
  assert.deepEqual(
    db
      .prepare("PRAGMA integrity_check")
      .all()
      .map((r) => r.integrity_check),
    ["ok"],
    "Ledger integrity check failed",
  );
}

export function initializeOfflineLedger(path) {
  assert(isAbsolute(path));
  closeSync(openSync(path, "wx", 0o600));
  const id = randomUUID();
  connect(path, (db) => {
    db.exec("BEGIN IMMEDIATE");
    db.exec(schema);
    checkSchema(db);
    db.prepare("INSERT INTO ledger VALUES (?)").run(id);
    db.exec("COMMIT");
  });
  return Object.freeze({ path, id });
}

function record(input) {
  exactFields(input, [
    "attemptId",
    "nonce",
    "runId",
    "attempt",
    "operation",
    "reviewerId",
    "spkiSha256",
    "statementSha256",
  ]);
  const {
    attemptId,
    nonce,
    runId,
    attempt,
    operation,
    reviewerId,
    spkiSha256,
    statementSha256,
  } = input;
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
  checkSchema(db);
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
  exactFields(ledger, ["path", "id"]);
  const expected = record(input);
  return connect(
    ledger.path,
    (db) => {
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
    },
    true,
  );
}

export function reserveOffline(ledger, input) {
  exactFields(ledger, ["path", "id"]);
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
