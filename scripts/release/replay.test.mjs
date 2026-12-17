import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { offlineAttemptId } from "./attestation.mjs";
import { hash } from "./policy.mjs";
import {
  initializeOfflineLedger,
  inspectReservation,
  reserveOffline,
} from "./replay.mjs";

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "offline-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return initializeOfflineLedger(join(dir, "synthetic.db"));
}
function sample(runId = 10, nonceId = 20) {
  return {
    attemptId: offlineAttemptId(runId, 1),
    nonce: hash("nonce-" + nonceId),
    runId,
    attempt: 1,
    operation: "publish",
    reviewerId: 33,
    spkiSha256: hash("synthetic signer"),
    statementSha256: hash("statement-" + runId + "-" + nonceId),
  };
}

// A separate process for every writer and reconciliation read. Fault injection
// lives only in this child, never in the verifier or the ledger implementation.
const worker = `
 import {DatabaseSync} from "node:sqlite";
 import {reserveOffline,inspectReservation} from "${new URL("./replay.mjs", import.meta.url).href}";
 const [ledger,record,mode]=JSON.parse(process.argv[1]);
 if(mode==="inspect")console.log(inspectReservation(ledger,record));
 else if(mode==="race"){
   process.once("message",()=>{
     try{reserveOffline(ledger,record);process.send("winner")}
     catch(e){if(!e.message.includes("already reserved"))throw e;process.send("duplicate")}
     process.disconnect();
   });
   process.send("ready");
 }else{
   const exec=DatabaseSync.prototype.exec;
   let committed=false;
   DatabaseSync.prototype.exec=function(sql){
     if(sql==="COMMIT"&&mode==="before")process.kill(process.pid,"SIGKILL");
     if(committed&&mode==="read-failure")throw Error("read unavailable");
     const result=exec.call(this,sql);
     if(sql==="COMMIT"){
       committed=true;
       if(mode==="after")process.kill(process.pid,"SIGKILL");
     }
     return result;
   };
   reserveOffline(ledger,record);
 }
`;
const args = (...params) => [
  "--input-type=module",
  "--eval",
  worker,
  JSON.stringify(params),
];
function restart(ledger, record, mode = "inspect") {
  return spawnSync(process.execPath, args(ledger, record, mode), {
    encoding: "utf8",
    timeout: 10000,
  });
}
function read(ledger, record) {
  const result = restart(ledger, record);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test(
  "one winner across independent writers and a fresh process restart",
  { timeout: 20000 },
  async (t) => {
    const ledger = setup(t),
      record = sample();
    const writers = Array.from({ length: 6 }, () => {
      const child = spawn(process.execPath, args(ledger, record, "race"), {
        stdio: ["ignore", "ignore", "inherit", "ipc"],
        timeout: 12000,
      });
      const exit = once(child, "exit");
      const message = () =>
        Promise.race([
          once(child, "message").then(([reply]) => reply),
          exit.then(() => {
            throw Error("early worker exit");
          }),
        ]);
      return { child, exit, message };
    });
    await Promise.all(
      writers.map(async (w) => assert.equal(await w.message(), "ready")),
    );
    const results = await Promise.all(
      writers.map(async (w) => {
        const reply = w.message();
        w.child.send("go");
        const value = await reply;
        assert.deepEqual(await w.exit, [0, null]);
        return value;
      }),
    );
    assert.deepEqual(results.sort(), [...Array(5).fill("duplicate"), "winner"]);
    assert.equal(read(ledger, record), "reserved");
    const duplicate = restart(ledger, record, "reserve");
    assert.equal(duplicate.status, 1);
    assert.match(duplicate.stderr, /already reserved/);
  },
);

test("each collision leaves the other identifier free, and crossed reservations conflict", (t) => {
  const ledger = setup(t);
  assert.equal(reserveOffline(ledger, sample()), true);
  for (const collision of [sample(10, 21), sample(11, 20)]) {
    assert.throws(() => reserveOffline(ledger, collision), /already reserved/);
    assert.equal(inspectReservation(ledger, collision), "conflict");
  }
  assert.equal(read(ledger, sample(11, 21)), "absent");
  assert.equal(reserveOffline(ledger, sample(11, 21)), true);
  assert.equal(read(ledger, sample(10, 21)), "conflict");
  assert.equal(read(ledger, sample()), "reserved");
});

test("receipt binds operation, run, attempt, reviewer, signer and exact statement", (t) => {
  const ledger = setup(t),
    record = sample();
  reserveOffline(ledger, record);
  for (const patch of [
    { operation: "resume" },
    { reviewerId: 44 },
    { spkiSha256: hash("other") },
    { statementSha256: hash("changed") },
  ]) {
    const altered = { ...record, ...patch };
    assert.equal(inspectReservation(ledger, altered), "conflict");
    assert.throws(() => reserveOffline(ledger, altered), /already reserved/);
  }
  for (const patch of [
    { attempt: 2 },
    { runId: 42 },
    { attemptId: hash("wrong") },
    { operation: "other" },
  ])
    assert.throws(() => reserveOffline(ledger, { ...record, ...patch }));
  assert.throws(() => initializeOfflineLedger(ledger.path), { code: "EEXIST" });
  const db = new DatabaseSync(ledger.path);
  try {
    for (const sql of [
      "UPDATE claims SET reviewerId=99",
      "DELETE FROM claims",
      "INSERT OR REPLACE INTO claims SELECT * FROM claims",
    ])
      assert.throws(() => db.exec(sql), /immutable|already reserved/);
  } finally {
    db.close();
  }
  assert.equal(read(ledger, record), "reserved");
});

test("interruption before commit leaves neither identifier, loss of acknowledgement consumes both", (t) => {
  for (const mode of ["before", "after", "read-failure"]) {
    const ledger = setup(t),
      record = sample();
    const result = restart(ledger, record, mode);
    if (mode === "read-failure") {
      assert.equal(result.status, 1);
      assert.match(result.stderr, /read unavailable/);
    } else assert.equal(result.signal, "SIGKILL");
    assert.equal(
      read(ledger, record),
      mode === "before" ? "absent" : "reserved",
    );
    for (const partial of [sample(11, 20), sample(10, 21)])
      assert.equal(
        read(ledger, partial),
        mode === "before" ? "absent" : "conflict",
      );
    if (mode !== "before")
      assert.throws(() => reserveOffline(ledger, record), /already reserved/);
  }
});

test("missing or substituted ledger is unavailable, never empty", (t) => {
  const ledger = setup(t),
    record = sample();
  reserveOffline(ledger, record);
  const replacement = setup(t);
  for (const path of [ledger.path + ".missing", replacement.path]) {
    const changed = { ...ledger, path };
    assert.throws(() => inspectReservation(changed, record));
    assert.throws(() => reserveOffline(changed, record));
  }
  assert.equal(read(replacement, record), "absent");
  assert.equal(read(ledger, record), "reserved");
});
