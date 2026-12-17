import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  available,
  choose,
  provenance,
  hash,
  metadata,
  parse,
  name,
  url,
  workflow,
  placeholder,
  published,
  registry,
  channel,
} from "./policy.mjs";
const v = "0.1.0";
const pkg = {
  name,
  version: v,
  type: "module",
  repository: { type: "git", url: "git+" + url + ".git" },
  license: "MIT",
};
const staged = {
  name,
  versions: { [placeholder]: {} },
  "dist-tags": { latest: placeholder },
};
test("stable defaults, next, promotion and explicit major", () => {
  assert.equal(choose("0.0.0", "minor"), v);
  assert.equal(choose(v, "patch"), "0.1.1");
  assert.equal(choose(v, "major", "1.0.0"), "1.0.0");
  assert.throws(() => choose(v, "1.0.0-next.1"));
  assert.throws(() => choose(v, "major", "2.0.0"));
  assert.equal(choose("0.1.0-next.9", "0.1.0-next.10"), "0.1.0-next.10");
  assert.equal(choose("0.1.0-next.10", v), v);
  assert.equal(channel(v), "latest");
  assert.equal(channel("0.1.0-next.1"), "next");
  for (const bad of [
    "v0.1.0",
    placeholder,
    "01.0.0",
    "1.0.0-next.0",
    "1.0.0;echo",
    "1.0.0+other",
  ])
    assert.throws(() => parse(bad));
});
test("ambiguous, previously published and backwards registry states stop", () => {
  available(staged, v);
  for (const bad of [
    null,
    {},
    { ...staged, time: { [v]: "once" } },
    { ...staged, versions: { [placeholder]: {}, [v]: {} } },
    { ...staged, versions: { [placeholder]: {}, "1.0.0": {} } },
    { ...staged, "dist-tags": { latest: "0.0.1" } },
  ])
    assert.throws(() => available(bad, v));
});
test("no alternate package, registry or repository", () => {
  metadata(pkg, v);
  for (const change of [
    { name: "other" },
    { version: "0.1.1" },
    { repository: { url: "other" } },
    { private: true },
    { publishConfig: { registry: "https://example.org" } },
    { scripts: { install: "true" } },
  ])
    assert.throws(() => metadata({ ...pkg, ...change }, v));
});
test("compare public metadata, SRI, workflow, source and SLSA subject", () => {
  const bytes = Buffer.from("fixture");
  const type = "https://slsa.dev/provenance/v1";
  const dist = {
    integrity: "sha512-" + hash(bytes, "sha512", "base64"),
    tarball: registry + "/" + name + "/-/zudo-image-compressor-" + v + ".tgz",
    attestations: {
      url:
        registry +
        "/-/npm/v1/attestations/@takazudo%2fzudo-image-compressor@" +
        v,
      provenance: { predicateType: type },
    },
  };
  const pack = {
    name,
    versions: { [v]: { ...pkg, dist } },
    "dist-tags": { latest: v },
  };
  published(pack, v, bytes);
  assert.throws(() => published(pack, v, Buffer.from("bad")));
  assert.throws(() =>
    published({ ...pack, "dist-tags": { latest: placeholder } }, v, bytes),
  );
  const build = {
    externalParameters: {
      workflow: { path: workflow, ref: "refs/heads/main", repository: url },
    },
    resolvedDependencies: [{ digest: { gitCommit: "sha" } }],
  };
  function bundle() {
    const payload = Buffer.from(
      JSON.stringify({
        predicateType: type,
        subject: [{ digest: { sha512: hash(bytes, "sha512") } }],
        predicate: { buildDefinition: build },
      }),
    ).toString("base64");
    return {
      attestations: [
        { predicateType: type, bundle: { dsseEnvelope: { payload } } },
      ],
    };
  }
  provenance(bundle(), bytes, "sha");
  assert.throws(() => provenance(bundle(), bytes, "other"));
  assert.throws(() => provenance(bundle(), Buffer.from("bad"), "sha"));
  build.externalParameters.workflow.path = "other.yml";
  assert.throws(() => provenance(bundle(), bytes, "sha"));
});
test("synthetic npm archive matches exact inventory, rejects extras, traversal and links", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "c4-fixture-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (cmd, ...args) =>
    execFileSync(cmd, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  const write = (file, value) => writeFileSync(join(cwd, file), value);
  write("package.json", JSON.stringify(pkg));
  write("index.js", "export const fixture = true");
  const archive = run("npm", "pack", "--silent", "--ignore-scripts").trim();
  const check = (file, ...args) =>
    run("python3", resolve("scripts/release/archive.py"), file, ...args);
  const paths = check(archive, "--list");
  assert.deepEqual(JSON.parse(paths), [
    "package/index.js",
    "package/package.json",
  ]);
  run("mkdir", "-p", "scripts/release");
  write("scripts/release/files.json", paths);
  check(archive);
  write("extra", "unexpected");
  assert.throws(() =>
    check(run("npm", "pack", "--silent", "--ignore-scripts").trim()),
  );
  for (const path of [
    "package/../escape",
    "/absolute",
    "package/link",
    "package/index.js",
  ]) {
    run(
      "python3",
      "-c",
      `import tarfile, sys
with tarfile.open('bad.tgz','w:gz') as tar:
 tar.add('package.json','package/package.json')
 tar.add('index.js','package/index.js')
 m=tarfile.TarInfo(sys.argv[1])
 if m.name.endswith('link'): m.type=tarfile.SYMTYPE
 tar.addfile(m)`,
      path,
    );
    assert.throws(() => check("bad.tgz", "--list"));
  }
});
test("no automatic trigger, local submission or resume publication", () => {
  const yaml = readFileSync(workflow, "utf8");
  assert.match(yaml, /on:\n  workflow_dispatch:/);
  assert.match(yaml, /if: inputs.mode == 'publish' && .*refs\/heads\/main/);
  assert.equal(yaml.match(/id-token: write/g)?.length, 1);
  assert.equal(yaml.match(/npm publish /g)?.length, 1);
  assert.match(yaml, /--provenance --ignore-scripts --fetch-retries=0/);
  assert.doesNotMatch(
    readFileSync(".github/workflows/release-candidate.yml", "utf8"),
    /: write|npm publish/,
  );
});
test("manual gate binds accepted PR, main, CI and successful rehearsal before any live work", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "c4-admit-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const sha = "a".repeat(40);
  const write = (file, value, mode = 0o600) =>
    writeFileSync(join(cwd, file), value, { mode });
  write(
    "package.json",
    JSON.stringify({ ...pkg, packageManager: "pnpm@11.25.0" }),
  );
  write("pnpm-lock.yaml", "lockfileVersion: 9");
  write("CHANGELOG.md", "# Changelog\n\n## 0.1.0\n\nInitial release");
  write("git", "#!/bin/sh\necho " + sha, 0o700);
  write(
    "gh",
    `#!/usr/bin/env node
const path=process.argv[3]
const branch='release/v0.1.0'
const repo='Takazudo/zudo-image-compressor'
const sha='${sha}'
const fail=process.env.FAIL
const push=path.includes('event=push')
let value
if(path.endsWith('/commits/main'))value={sha:fail==='main'?'wrong':sha}
else if(path.endsWith('/pulls/3'))value={merged:true,base:{ref:'main'},head:{repo:{full_name:repo},ref:branch,sha:'pr'},merge_commit_sha:fail==='merge'?'wrong':sha,changed_files:2}
else if(path.endsWith('/files'))value=['package.json','CHANGELOG.md'].map(filename=>({filename,status:'modified'}))
else if(path.includes('ci.yml/runs'))value={workflow_runs:[{status:'completed',conclusion:fail==='ci'?'failure':'success',head_sha:push?sha:'pr',head_branch:push?'main':branch,id:1}]}
else if(path.includes('matching-refs'))value=fail==='tag'?[{ref:'refs/tags/v0.1.0',object:{type:'commit',sha:'wrong'}}]:[]
else if(path.endsWith('/runs/42'))value={event:'workflow_dispatch',path:'${workflow}',head_sha:sha,head_branch:'main',conclusion:'success',run_attempt:1,display_title:fail==='dry'?'other':'Release dry-run 0.1.0 PR 3'}
else process.exit(1)
console.log(JSON.stringify(value))
`,
    0o700,
  );
  const env = {
    PATH: cwd + ":" + process.env.PATH,
    GITHUB_SHA: sha,
    GITHUB_REPOSITORY: "Takazudo/zudo-image-compressor",
    GITHUB_REF: "refs/heads/main",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_STEP_SUMMARY: join(cwd, "summary"),
    MODE: "resume",
    REHEARSAL: "42",
    APPROVED: "b".repeat(64),
    PR: "3",
    VERSION: v,
    SOURCE: sha,
  };
  const admit = (changes) =>
    execFileSync(
      process.execPath,
      [resolve("scripts/release/gate.mjs"), "admit"],
      { cwd, env: { ...env, ...changes }, stdio: "pipe" },
    );
  admit({});
  write(
    "registry.mjs",
    'globalThis.fetch=async()=>Response.json({error:"Not found"},{status:404})',
  );
  const missing = { NODE_OPTIONS: "--import=" + join(cwd, "registry.mjs") };
  admit({ ...missing, MODE: "dry-run", REHEARSAL: "", APPROVED: "" });
  assert.match(
    readFileSync(env.GITHUB_STEP_SUMMARY, "utf8"),
    /Registration required/,
  );
  assert.throws(() => admit({ ...missing, MODE: "publish" }));
  write(
    "registry.mjs",
    "globalThis.fetch=async()=>Response.json({},{status:503})",
  );
  assert.throws(() => admit({ ...missing, MODE: "dry-run" }));

  for (const FAIL of ["main", "merge", "ci", "tag", "dry"])
    assert.throws(() => admit({ FAIL }));
  for (const bad of [
    { GITHUB_REF: "refs/heads/other" },
    { SOURCE: "wrong" },
    { VERSION: "0.1.1" },
    { GITHUB_RUN_ATTEMPT: "2" },
    { REHEARSAL: "" },
  ])
    assert.throws(() => admit(bad));
});
