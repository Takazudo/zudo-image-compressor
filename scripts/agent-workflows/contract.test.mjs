import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  cpSync,
  symlinkSync,
  readdirSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { check, names } from "./check.mjs";
import { plan, audit, cli } from "./resolve-bumps.mjs";
import { createHash } from "node:crypto";
import { checks, decide } from "./round.mjs";

const read = (p) => readFileSync(p, "utf8");
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "compressor-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(path, body) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(
      join(root, path),
      typeof body === "string" ? body : JSON.stringify(body),
    );
  }
  const snapshot = () =>
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => [e.parentPath, e.name, read(join(e.parentPath, e.name))]);
  return { root, put, snapshot };
}

test("regular entries, legacy pointers, argument contract and scoped imports in an isolated checkout", (t) => {
  const { root, put, snapshot } = fixture(t);
  for (const file of ["AGENTS.md", "CLAUDE.md", ".agents", ".claude", ".grok"])
    cpSync(file, join(root, file), { recursive: true });
  check(root);
  const alias = join(root, ".agents/skills/linked");
  symlinkSync("l-release", alias, "dir");
  assert.throws(() => check(root, true));
  rmSync(alias);
  const original = snapshot();
  check(root, true);
  check(root, true);
  assert.deepEqual(snapshot(), original);
  for (const client of [".agents", ".claude", ".grok"])
    for (const name of [...names, "l-make-release"]) {
      if (client === ".agents" && name !== "l-make-release") continue;
      const path = join(root, client, "skills", name, "SKILL.md");
      const body = read(path);
      assert.match(
        body,
        /Forward every argument unchanged, including flags, order and quoted values/,
      );
      assert.equal(
        read(join(dirname(path), body.match(/\]\(([^)]+)\)/)[1])),
        read(
          join(
            root,
            ".agents/skills",
            name === "l-make-release" ? "l-release" : name,
            "SKILL.md",
          ),
        ),
      );
      writeFileSync(path, body + "stale");
      assert.throws(() => check(root));
      writeFileSync(path, body);
    }
  rmSync(join(root, ".grok/skills/l-deps-bump/SKILL.md"));
  assert.throws(() => check(root));
  check(root, true);
  put("docs/AGENTS.md", "Docs only");
  assert.throws(() => check(root));
  put("docs/CLAUDE.md", "Docs only");
  assert.throws(() => check(root));
  put("docs/CLAUDE.md", "@AGENTS.md\n");
  check(root);
  put("docs/AGENTS.md", "@CLAUDE.md");
  assert.throws(() => check(root));
  put("docs/AGENTS.md", "Docs only");
  put(".codex/skills/other/SKILL.md", "---\nname: unrelated\n---");
  check(root);
  put(".codex/skills/other/SKILL.md", "---\nname: 'l-release'\n---");
  assert.throws(() => check(root));
  put(".codex/skills/other/SKILL.md", "---\nname: unrelated\n---");
  rmSync(join(root, ".agents/skills/l-release/SKILL.md"));
  assert.throws(() => check(root, true));
});

const a = "@takazudo/a",
  b = "@takazudo/b";
const lookup = () => ({
  "dist-tags": { latest: "1.2.0", next: "1.2.0-next.9" },
  versions: {
    "1.2.0": {},
    "1.2.0-next.10": {},
    "1.2.0-next.9": {},
    "2.0.0-next.11": {},
  },
});
function project(t) {
  const f = fixture(t);
  f.put("pnpm-lock.yaml", "");
  f.put("docs/package-lock.json", {});
  f.put("package.json", {
    dependencies: { [a]: "^1.0.0", [b]: "~1.2.0-next.9", other: "1.1.0" },
    overrides: { other: "1.1.0" },
  });
  f.put("docs/package.json", {
    dependencies: { [a]: "1.0.0" },
    peerDependencies: { [b]: "^1.0.0" },
  });
  for (const dir of [
    "fixtures",
    "node_modules",
    "templates",
    "build",
    "nested",
  ])
    f.put(dir + "/package.json", "invalid");
  f.put("nested/.git", "worktree");
  symlinkSync(f.root, join(f.root, "loop"), "dir");
  return { ...f, lookup };
}
test("stable, prerelease ordering, stale tag and graduation, nested roots, exact filters, approved apply", async (t) => {
  const f = project(t);
  const result = await plan(f);
  assert.deepEqual(
    result.roots.map((r) => r.manager),
    ["pnpm", "npm"],
  );
  assert.deepEqual(
    result.changes.map((c) => c.to),
    ["^1.2.0", "~1.2.0-next.10", "1.2.0"],
  );
  assert(result.changes[1].graduationDecision && result.changes[1].stale);
  assert(result.review.some((r) => r.key === "peer compatibility"));
  const graduated = await plan({
    ...f,
    lookup: () => ({
      "dist-tags": { latest: "1.2.0" },
      versions: { "1.2.0": {} },
    }),
  });
  assert(
    graduated.review.some((row) => row.name === b && row.graduationDecision),
  );
  assert(!graduated.changes.some((row) => row.name === b));
  assert.equal((await cli([a], f)).changes.length, 2);
  await assert.rejects(cli(["@takazudo/*"], f));
  f.put("approved.json", [result.changes[0]]);
  const args = ["--apply", join(f.root, "approved.json")];
  const before = f.snapshot();
  await cli([...args, "--dry-run", "--json"], f);
  assert.deepEqual(f.snapshot(), before);
  await assert.rejects(
    cli(args, {
      ...f,
      lookup: (name) => {
        if (name === b) throw Error("offline");
        return lookup();
      },
    }),
  );
  assert.deepEqual(f.snapshot(), before);
  await cli(args, f);
  assert.equal(
    JSON.parse(read(join(f.root, "package.json"))).dependencies[a],
    "^1.2.0",
  );
  await assert.rejects(cli(args, f));
});
test("preserve indirect specs, reject malformed records and prevent downgrades", async (t) => {
  const f = project(t);
  const specs = [
    "workspace:*",
    "npm:alias@1",
    "catalog:",
    "link:../",
    "file:./",
    "git+ssh://git",
    "https://example.org",
    "next",
    "*",
    "1.x",
    "2.0.0",
  ];
  f.put("package.json", {
    dependencies: Object.fromEntries(specs.map((v, i) => [a + i, v])),
  });
  assert.equal((await plan(f)).changes.length, 1);
  for (const bad of [null, {}, false, 1, []]) {
    f.put("package.json", { dependencies: { [a]: bad } });
    await assert.rejects(plan(f));
  }
  f.put("package.json", "{");
  await assert.rejects(plan(f));
});

test("composite has a single lookup per name, native audits before and after, dry-run never writes", async (t) => {
  const f = project(t),
    calls = [],
    lookups = [];
  const mock =
    (high, status = 0) =>
    (manager, args) => {
      calls.push([manager, ...args]);
      return {
        status,
        stdout: JSON.stringify({
          metadata: {
            vulnerabilities: {
              high,
              low: 0,
              critical: 0,
              info: 0,
              moderate: 0,
            },
          },
        }),
      };
    };
  const opts = {
    ...f,
    lookup: (name) => {
      lookups.push(name);
      return lookup();
    },
    inspect: (r, root) => audit(r, root, mock(1, 1)),
  };
  const before = f.snapshot();
  const result = await cli(
    ["--composite", "--dry-run", "--apply", "missing", "--json"],
    opts,
  );
  assert.deepEqual(lookups, [a, b, "other"]);
  assert.deepEqual(calls, [
    ["pnpm", "audit", "--json"],
    ["npm", "audit", "--json"],
  ]);
  assert(result.before.every((r) => r.status === "advisories"));
  const after = await cli(["--composite", "--after"], {
    ...opts,
    inspect: (r, root) => audit(r, root, mock(0)),
  });
  assert(after.every((r) => r.status === "clear"));
  assert.equal(lookups.length, 3);
  for (const run of [
    mock(-1),
    mock(null),
    mock("0"),
    mock(undefined),
    () => ({ status: 1, stdout: '{"error":"network"}' }),
  ])
    assert.equal(audit(result.roots[0], f.root, run).status, "unavailable");
  assert.deepEqual(f.snapshot(), before);
});

const sha = (c) => c.repeat(40);
function receipt(r) {
  const { pr, tree, run, attempt } = r.ci;
  const record = [
    "package-ci-v1",
    "pull_request",
    1500327437,
    pr,
    r.base,
    r.head,
    tree,
    run,
    attempt,
  ].join(" ");
  return "Package receipt " + createHash("sha256").update(record).digest("hex");
}
function release() {
  const round = {
    head: sha("a"),
    base: sha("b"),
    frozen: sha("c"),
    accepted: sha("d"),
    destinations: ["one", "two"],
    versions: { one: "0.3.0", two: "0.2.1-next.1" },
    ci: { pr: 38, tree: sha("e"), run: 123, attempt: 1 },
  };
  return {
    target: "main",
    round,
    approval: { ...structuredClone(round), authorized: true },
    evidence: {
      ...structuredClone(round),
      results: Object.fromEntries(
        checks.concat(receipt(round)).map((k) => [k, "success"]),
      ),
    },
    ledger: round.destinations.map((destination) => ({
      destination,
      version: round.versions[destination],
      state: "unused",
      attempted: false,
      registry: "confirmed-free",
      claim: "absent",
    })),
  };
}
test("validate every destination before writer, sync and features never ship, bot heads require fresh evidence", () => {
  const writes = [];
  const run = (r) => decide(r).forEach((x) => writes.push(x));
  for (const kind of ["sync", "feature"])
    run({ ...release(), target: "develop", kind });
  for (const corrupt of [
    (r) => (r.round.head = sha("f")),
    (r) => (r.round.base = sha("f")),
    (r) => (r.approval.frozen = sha("f")),
    (r) => r.approval.destinations.pop(),
    (r) => r.round.destinations.push("two"),
    (r) => (r.evidence.results.receipt = "unknown"),
    (r) => (r.ledger[1].state = "unknown"),
    (r) => r.ledger.pop(),
    (r) => r.ledger.push({ ...r.ledger[0], state: "verified" }),
    (r) => (r.ledger[1].registry = "unknown"),
    (r) => delete r.ledger[1].attempted,
    (r) => (r.ledger[1].attempted = true),
    (r) => (r.ledger[1].claim = "spent"),
    ...checks.map((k) => (r) => (r.evidence.results[k] = "skipped")),
  ]) {
    const r = release();
    corrupt(r);
    assert.throws(() => run(r));
  }
  assert.deepEqual(writes, []);
  const r = release();
  r.currentDevelop = sha("e");
  delete r.evidence.results[receipt(r.round)];
  r.round.head = r.approval.head = r.evidence.head = sha("f");
  assert.throws(() => run(r));
  r.evidence.results[receipt(r.round)] = "success";
  run(r);
  assert.deepEqual(
    writes.map((x) => x.frozen),
    [sha("c"), sha("c")],
  );
  r.ledger[0] = {
    destination: "one",
    version: r.round.versions.one,
    state: "verified",
    attempted: true,
    registry: "matching",
    provenance: r.round.accepted,
  };
  assert.deepEqual(
    decide(r).map((x) => x.destination),
    ["two"],
  );
  r.ledger[1] = {
    ...r.ledger[0],
    destination: "two",
    version: r.round.versions.two,
    state: "missing-metadata",
  };
  assert.deepEqual(
    decide(r).map((x) => x.action),
    ["metadata-review-only"],
  );
  r.ledger[1].provenance = "unknown";
  assert.throws(() => run(r));
});
test("independent contenders coalesce behind one create-only reservation", async (t) => {
  const { root } = fixture(t);
  const compete = () =>
    promisify(execFile)(
      process.execPath,
      [
        "-e",
        'try{require("fs").writeFileSync("reservation",String(process.pid),{flag:"wx"});console.log(process.pid)}catch(e){if(e.code!=="EEXIST")throw e;console.log("resume")}',
      ],
      { cwd: root },
    );
  const results = await Promise.all([compete(), compete()]);
  assert.deepEqual(results.map((r) => r.stdout.trim()).sort(), [
    read(join(root, "reservation")),
    "resume",
  ]);
});

test("actual branch routing, check names, publication and archive boundaries", () => {
  const yaml = (name) => read(".github/workflows/" + name + ".yml");
  for (const [file, job] of [
    ["ci", "package"],
    ["docs-checks", "docs"],
  ]) {
    const body = yaml(file);
    assert(
      body.includes("  pull_request:\n") &&
        body.includes("branches: [main, develop]") &&
        body.includes("  " + job + ":"),
    );
    assert.doesNotMatch(body, /paths:|labels|skip ci|contents: write/);
  }
  const rehearsal = yaml("rehearse-release-boundary");
  assert.match(rehearsal, /on: \[pull_request\]/);
  for (const job of checks.slice(2))
    assert(rehearsal.includes("  " + job + ":"));
  assert.match(yaml("docs-deploy"), /branches: \[main\]/);
  for (const file of ["finish-020", "publish-zudo-image-compressor"]) {
    assert.match(yaml(file), /\non:\n  workflow_dispatch:/);
    assert.doesNotMatch(yaml(file), /^  (push|pull_request|schedule):/m);
    assert.match(yaml(file), /refs\/heads\/main/);
  }
  assert.match(yaml("release-candidate"), /workflow_call:/);
  assert.match(
    read("scripts/release/prepare.mjs"),
    /\["main", "develop"\].includes\(project.default_branch\)/,
  );
  assert.doesNotMatch(
    read("docs/zfb.config.ts"),
    /docSources|AGENTS\.md|skills\//,
  );
  assert.doesNotMatch(
    read("scripts/release/files.json"),
    /AGENTS|CLAUDE|skills|agent-workflows/,
  );
  assert.deepEqual(JSON.parse(read("package.json")).files, [
    "dist/index.js",
    "dist/index.d.ts",
    "dist/source.js",
    "dist/worker.js",
    "THIRD_PARTY_NOTICES",
  ]);
});
test("24-hour policy with the sole scoped exemption", () => {
  const policy = read("pnpm-workspace.yaml");
  assert.match(
    policy,
    /minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - '@takazudo\/\*'\n$/,
  );
  const allowed = (name, h) =>
    name.startsWith("@takazudo/") ||
    h * 60 >= Number(policy.match(/minimumReleaseAge: (\d+)/)[1]);
  assert(allowed("@takazudo/new", 1) && allowed("normal", 25));
  assert(!allowed("@other/new", 1) && !allowed("create-example", 1));
});

for (const declaration of [
  '"name": l-release',
  'name: "l-\\u0072elease"',
  "name: >-\n  l-release",
  "name: unrelated\nname: unrelated",
  'name: unrelated\n"na\\u006de": l-release',
]) {
  test(
    "reject hidden or ambiguous registration " + JSON.stringify(declaration),
    (t) => {
      const { root, put } = fixture(t);
      for (const file of [
        "AGENTS.md",
        "CLAUDE.md",
        ".agents",
        ".claude",
        ".grok",
      ])
        cpSync(file, join(root, file), { recursive: true });
      const path = ".codex/skills/elsewhere/SKILL.md";
      put(path, "---\n" + declaration + "\n---\n");
      assert.throws(() => check(root));
    },
  );
}
test("a receipt and authorized versions are mandatory even with otherwise successful checks", () => {
  const r = release();
  for (const o of [r.round, r.approval, r.evidence]) {
    delete o.versions;
    delete o.ci;
  }
  for (const row of r.ledger) delete row.version;
  for (const key in r.evidence.results)
    if (key.startsWith("Package receipt ")) delete r.evidence.results[key];
  assert.throws(() => decide(r));
});
test("auto-deleting the integration PR head cannot reopen the round", (t) => {
  const { root, put } = fixture(t);
  const manual = read("RELEASE.md");
  const skill = read(".agents/skills/l-release/SKILL.md");
  const lock = "refs/heads/release/round-main";
  const head = skill.match(/refs\/heads\/release\/integrate-<D>/)?.[0] ?? lock;
  assert(manual.includes(lock) && manual.includes(head));
  put(lock, "M");
  if (head !== lock) put(head, "integration");
  rmSync(join(root, head));
  assert.throws(
    () => writeFileSync(join(root, lock), "new owner", { flag: "wx" }),
    { code: "EEXIST" },
  );
  assert.equal(read(join(root, lock)), "M");
});

test("reject stale, skipped and missing receipts and version drift before prepare", () => {
  for (const corrupt of [
    (r) => delete r.evidence.results[receipt(r.round)],
    (r) => (r.evidence.results[receipt(r.round)] = "skipped"),
    (r) => {
      for (const o of [r.round, r.approval, r.evidence]) o.ci.attempt++;
    },
    (r) => {
      for (const o of [r.round, r.approval, r.evidence]) o.ci.tree = sha("f");
    },
    (r) => (r.round.versions.one = "1.0.0"),
    (r) => (r.approval.versions.two = "1.0.0"),
    (r) => (r.evidence.versions.one = "1.0.0"),
    (r) => (r.ledger[1].version = "1.0.0"),
    (r) => {
      for (const o of [r.round, r.approval, r.evidence]) delete o.versions.one;
    },
  ]) {
    const r = release();
    corrupt(r);
    assert.throws(() => decide(r));
  }
  assert.deepEqual(
    decide(release()).map((x) => x.version),
    ["0.3.0", "0.2.1-next.1"],
  );
});
