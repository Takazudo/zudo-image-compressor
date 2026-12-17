import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  available,
  identity,
  repo,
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
import {
  authority,
  versionOnly,
  ciDigest,
  ci as verifyCI,
} from "./binding.mjs";
const v = "0.1.0";
const pkg = {
  name,
  version: v,
  type: "module",
  repository: { type: "git", url: "git+" + url + ".git" },
  license: "MIT",
  exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
};
const staged = {
  name,
  _id: name,
  versions: {
    [placeholder]: {
      name,
      version: placeholder,
      _id: name + "@" + placeholder,
    },
  },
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
const bytes = Buffer.from("neutral rehearsal bytes");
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
  _id: name,
  versions: { [v]: { ...pkg, _id: name + "@" + v, dist } },
  "dist-tags": { latest: v },
};
function bundle(sha, override = {}) {
  const proof = {
    predicateType: type,
    subject: [
      {
        name: "pkg:npm/%40takazudo/zudo-image-compressor@" + v,
        digest: { sha512: hash(bytes, "sha512") },
      },
    ],
    predicate: {
      runDetails: {
        metadata: {
          invocationId:
            override.invocationId ?? url + "/actions/runs/43/attempts/1",
        },
      },
      buildDefinition: {
        externalParameters: {
          workflow: { path: workflow, ref: "refs/heads/main", repository: url },
        },
        resolvedDependencies: [
          {
            uri: "git+" + url + "@refs/heads/main",
            digest: { gitCommit: sha },
          },
        ],
      },
    },
  };
  Object.assign(proof.subject[0], override.subject);
  Object.assign(
    proof.predicate.buildDefinition.resolvedDependencies[0],
    override.source,
  );
  Object.assign(
    proof.predicate.buildDefinition.externalParameters.workflow,
    override.workflow,
  );
  const payload = Buffer.from(JSON.stringify(proof)).toString("base64");
  return {
    attestations: [
      { predicateType: type, bundle: { dsseEnvelope: { payload } } },
    ],
  };
}
test("release metadata only advances version", () => {
  const base = { ...pkg, version: "0.0.0" };
  versionOnly(base, pkg, v);
  for (const patch of [
    { scripts: { build: "changed" } },
    { dependencies: { extra: "1" } },
    { devDependencies: { extra: "1" } },
    { exports: { ".": "./other.js" } },
    { files: ["other"] },
    { version: "0.2.0" },
  ])
    assert.throws(() => versionOnly(base, { ...pkg, ...patch }, v));
});
test("compare registry and installed package identities to approved source", () => {
  published(pack, v, bytes, pkg);
  identity({ ...pkg, dependencies: {} }, pkg);
  for (const patch of [
    { name: "other" },
    { version: "0.2.0" },
    { license: "ISC" },
    { repository: { type: "git", url: "git+https://example.org/other.git" } },
    { exports: { ".": "./other.js" } },
    { exports: { ".": { default: "./index.js", types: "./index.d.ts" } } },
    { dependencies: { unexpected: "1" } },
    { optionalDependencies: { unexpected: "1" } },
    { peerDependencies: { unexpected: "1" } },
  ]) {
    assert.throws(() => identity({ ...pkg, ...patch }, pkg));
    assert.throws(() =>
      published(
        { ...pack, versions: { [v]: { ...pack.versions[v], ...patch } } },
        v,
        bytes,
        pkg,
      ),
    );
  }
  for (const patch of [
    { _id: "wrong" },
    { versions: { [v]: { ...pack.versions[v], _id: "wrong" } } },
    { "dist-tags": { latest: placeholder } },
  ])
    assert.throws(() => published({ ...pack, ...patch }, v, bytes, pkg));
  assert.throws(() => published(pack, v, Buffer.from("changed"), pkg));
});
test("SLSA binds exact package URL, binary, workflow and Git URI independently of npm audit", () => {
  provenance(bundle("sha"), bytes, "sha", v);
  for (const change of [
    { source: { uri: "git+https://example.org/other@refs/heads/main" } },
    { invocationId: url + "/actions/runs/43/attempts/2" },
    { invocationId: "https://example.org/actions/runs/43/attempts/1" },
    { workflow: { path: "other.yml" } },
    { subject: { name: "pkg:npm/%40takazudo/wrong@" + v } },
    { subject: { name: "pkg:npm/%40takazudo/zudo-image-compressor@0.1.1" } },
  ])
    assert.throws(() => provenance(bundle("sha", change), bytes, "sha", v));
  assert.throws(() => provenance(bundle("sha"), bytes, "other", v));
  assert.throws(() => provenance(bundle("sha"), Buffer.from("bad"), "sha", v));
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
const owner = { id: 128233, login: "Takazudo", type: "User" };
const repository = { id: 1500327437, full_name: repo, owner };
const dispatch = {
  id: 43,
  repository,
  head_repository: repository,
  actor: owner,
  triggering_actor: owner,
};
test("only a first-attempt owner dispatch binds the exact main workflow and request", () => {
  const sha = "a".repeat(40);
  const inputs = {
    mode: "publish",
    version: v,
    pr: "3",
    source: sha,
    control: sha,
    rehearsal: "42",
    digest: "b".repeat(64),
  };
  const run = {
    ...dispatch,
    path: workflow,
    head_sha: sha,
    head_branch: "main",
    event: "workflow_dispatch",
    run_attempt: 1,
  };
  const event = { sender: owner, repository, inputs, ref: "main" };
  const check = (patch = {}, payload = {}, request = inputs) =>
    authority(
      (path) => {
        assert.equal(path, "/actions/runs/43");
        return { ...run, ...patch };
      },
      "43",
      request,
      sha,
      { ...event, ...payload },
    );
  check();
  for (const patch of [
    { id: 44 },
    { actor: { ...owner, id: 7 } },
    { triggering_actor: { ...owner, type: "Bot" } },
    { actor: { ...owner, login: "alternate" } },
    { repository: { ...repository, id: 7 } },
    { head_repository: { ...repository, owner: { id: 1 } } },
    { run_attempt: 2 },
    { event: "push" },
    { path: "other.yml" },
    { head_sha: "wrong" },
    { head_branch: "other" },
  ])
    assert.throws(() => check(patch));
  for (const payload of [
    { ref: "other" },
    { sender: { ...owner, id: 7 } },
    { inputs: { ...inputs, override: true } },
    ...Object.keys(inputs).map((key) => ({
      inputs: { ...inputs, [key]: "changed" },
    })),
  ])
    assert.throws(() => check({}, payload));
  for (const key of ["control", "source"]) {
    const changed = { ...inputs, [key]: "c".repeat(40) };
    assert.throws(() => check({}, { inputs: changed }, changed));
  }
});
test("no automatic trigger, local submission or resume publication", () => {
  const yaml = readFileSync(workflow, "utf8");
  assert.match(yaml, /on:\n  workflow_dispatch:/);
  assert.match(yaml, /if: inputs.mode == 'publish' && .*refs\/heads\/main/);
  assert.match(
    yaml,
    /publish:\n    needs: \[candidate, policy, claim\]\n    environment: npm-release/,
  );
  assert.doesNotMatch(yaml, /release-recovery/);
  const claimJob = yaml.split("\n  claim:\n")[1].split("\n  publish:")[0];
  assert.match(claimJob, /needs: \[candidate, policy\]/);
  assert.match(claimJob, /contents: write/);
  assert.doesNotMatch(claimJob, /id-token|strategy:|npm publish/);
  assert.match(yaml, /CLAIM_JOB: \$\{\{ toJSON\(needs.claim\) \}\}/);
  assert.match(yaml, /needs.claim.result == 'success'/);
  assert.match(yaml, /finish:[\s\S]*?if: .*inputs.mode == 'publish'/);
  for (const path of [
    ".github/workflows/rehearse-release-boundary.yml",
    "scripts/release/provider-trial.yml",
  ]) {
    const [rehearsal, inspection] = readFileSync(path, "utf8").split(
      "\n  protections:",
    );
    if (path.startsWith(".")) {
      assert.match(inspection, /actions: read\s+contents: read/);
      assert.doesNotMatch(
        inspection,
        /: write|id-token|environment:|npm publish|secrets\./,
      );
      assert.match(inspection, /requireDeploymentPolicy\(\)/);
    }
    assert.doesNotMatch(
      rehearsal,
      /id-token:|npm publish|secrets\.|uses: actions\/checkout/,
    );
    if (path.startsWith("scripts"))
      assert.match(rehearsal, /github.repository_id != '1500327437'/);
    else assert.doesNotMatch(rehearsal, /: write|github.token/);
  }
  assert.match(yaml, /run: node scripts\/release\/gate.mjs policy/);
  const gate = readFileSync("scripts/release/gate.mjs", "utf8");
  assert.match(
    gate,
    /step === "policy"[\s\S]*?ownerRequest\(\);\s*main\(\);\s*requireDeploymentPolicy\(\)/,
  );
  assert.match(gate, /case "submit":[\s\S]*?verifyReservation/);
  assert.match(
    gate,
    /await verifyReservation[\s\S]*?main\(\);[\s\S]*?channel=/,
  );
  assert.equal(yaml.match(/id-token: write/g)?.length, 1);
  assert.equal(yaml.match(/npm publish /g)?.length, 1);
  assert.match(yaml, /--provenance --ignore-scripts --fetch-retries=0/);
  assert.doesNotMatch(
    readFileSync(".github/workflows/release-candidate.yml", "utf8"),
    /: write|npm publish/,
  );
});
test("real Git fixture binds admission and recovers only original registry bytes after main moves and artifact expires", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "c4-history-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (file, value, mode = 0o600) =>
    writeFileSync(join(cwd, file), value, { mode });
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        ...args,
      ],
      { cwd, encoding: "utf8" },
    ).trim();
  const commit = () => {
    git("add", ".");
    git("commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const meta = { ...pkg, packageManager: "pnpm@11.25.0" };
  write("package.json", JSON.stringify({ ...meta, version: "0.0.0" }));
  write("pnpm-lock.yaml", "lockfileVersion: 9");
  const base = commit();
  write("package.json", JSON.stringify(meta));
  write("CHANGELOG.md", "# Changelog\n\n## 0.1.0\n\nInitial release");
  const sha = commit(),
    tree = git("rev-parse", "HEAD^{tree}");
  write("package.json", JSON.stringify({ ...meta, version: "0.2.0" }));
  const later = commit();
  const branch = "release/v" + v;
  const side = (ref, sha) => ({
    ref,
    sha,
    repo: { id: 1500327437, full_name: repo },
  });
  const pull = {
    number: 3,
    merged: true,
    head: side(branch, sha),
    base: side("main", base),
    merge_commit_sha: sha,
  };
  const run = {
    event: "workflow_dispatch",
    path: workflow,
    head_branch: "main",
    head_sha: sha,
    conclusion: "success",
    run_attempt: 1,
    display_title: "Release dry-run " + v + " PR 3",
  };
  const ci = (event, head_branch) => ({
    event,
    head_branch,
    head_sha: sha,
    status: "completed",
    conclusion: "success",
    id: event === "push" ? 2 : 1,
    path: ".github/workflows/ci.yml",
    repository,
    head_repository: repository,
    workflow_id: 457646358,
    run_attempt: 1,
    pull_requests: [],
  });
  const jobPath = "/actions/runs/43/attempts/1/jobs?per_page=100";
  const oid = "a".repeat(40);
  const tag = "release-attempt/v" + v;
  const message =
    JSON.stringify({
      operation: "publish",
      attempt: 1,
      run: 43,
      owner: 128233,
      repository: repo,
      workflow,
      control: sha,
      source: sha,
      pr: 3,
      base,
      head: sha,
      tree,
      prCI: 1,
      prCIAttempt: 1,
      prReceipt: ciDigest(pull, tree, 1, 1),
      mainCI: 2,
      mainCIAttempt: 1,
      rehearsal: 42,
      package: name,
      version: v,
      channel: "latest",
      digest: hash(bytes),
    }) + "\n";
  const routes = {
    ...policies(),
    [jobPath]: {
      total_count: 1,
      jobs: [
        {
          name: "Reserve release attempt",
          run_id: 43,
          run_attempt: 1,
          head_sha: sha,
          status: "completed",
          conclusion: "success",
        },
      ],
    },
    ["/pulls/3"]: pull,
    ["/commits/" + sha]: { sha, commit: { tree: { sha: tree } } },
    ["/git/matching-refs/tags/v" + v]: [],
    ["/actions/runs/42"]: { ...run, id: 42, status: "completed" },
    ["/actions/runs/42/jobs?per_page=100"]: {
      jobs: [
        {
          name: "Rehearsed SHA256 " + hash(bytes),
          conclusion: "success",
          head_sha: sha,
        },
      ],
    },
    ["/actions/runs/43"]: {
      ...run,
      head_sha: later,
      ...dispatch,
    },
  };
  const ciPath = (event) =>
    "/actions/workflows/ci.yml/runs?event=" +
    event +
    "&head_sha=" +
    sha +
    "&per_page=1";
  const marker = "/git/ref/tags/" + tag;
  routes[marker] = {
    ref: "refs/tags/" + tag,
    object: { type: "tag", sha: oid },
  };
  routes["/git/tags/" + oid] = { message };
  for (const [event, ref] of [
    ["pull_request", branch],
    ["push", "main"],
  ]) {
    const run = ci(event, ref);
    routes[ciPath(event)] = { workflow_runs: [run] };
    const path = "/actions/runs/" + run.id + "/attempts/1";
    routes[path] = run;
    const jobs = [
      "package",
      ...(event === "push"
        ? []
        : ["Package receipt " + ciDigest(pull, tree, 1, 1)]),
    ].map((name) => ({
      name,
      run_id: run.id,
      run_attempt: 1,
      head_sha: sha,
      status: "completed",
      conclusion: "success",
    }));
    routes[path + "/jobs?per_page=100"] = { jobs, total_count: jobs.length };
  }
  write(
    "gh",
    `#!/usr/bin/env node
const routes=JSON.parse(process.getBuiltinModule('fs').readFileSync('routes'))
const url=process.argv.at(-1).slice('repos/${repo}'.length)
if(!Object.hasOwn(routes,url))process.exit(1)
console.log(JSON.stringify(routes[url]))
`,
    0o700,
  );
  write(
    "registry.mjs",
    `globalThis.fetch=async url=>{
 if(url.includes('/git/ref/')&&process.env.NO_CLAIM)return Response.json({},{status:404})
 if(url==='https://api.github.com/repos/${repo}/git/ref/tags/${tag}')return Response.json({ref:'refs/tags/${tag}',object:{type:'tag',sha:'${oid}'}})
 if(url==='https://api.github.com/repos/${repo}/git/tags/${oid}')return Response.json({sha:'${oid}',tag:'${tag}',message:process.env.WRONG_CLAIM||${JSON.stringify(message)},object:{type:'commit',sha:'${sha}'}})
 if(url==='${registry}/@takazudo%2fzudo-image-compressor')return Response.json(process.env.MODE==='resume'?${JSON.stringify(pack)}:${JSON.stringify(staged)})
 if(url==='${dist.tarball}')return new Response(process.env.BAD?'substitute':${JSON.stringify(bytes.toString())})
 if(url==='${dist.attestations.url}')return Response.json(${JSON.stringify(bundle(sha))})
 throw Error('unexpected request')
 }`,
  );
  const output = join(cwd, "result.tgz");
  const env = {
    PATH: cwd + ":" + process.env.PATH,
    GITHUB_REPOSITORY: repo,
    GITHUB_REF: "refs/heads/main",
    GITHUB_WORKFLOW_REF: repo + "/" + workflow + "@refs/heads/main",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_RUN_ATTEMPT: "1",
    GH_TOKEN: "fixture",
    GITHUB_RUN_ID: "43",
    GITHUB_EVENT_PATH: join(cwd, "event.json"),

    GITHUB_STEP_SUMMARY: join(cwd, "summary"),
    REHEARSAL: "42",
    APPROVED: hash(bytes),
    PR: "3",
    VERSION: v,
    SOURCE: sha,
    NODE_OPTIONS: "--import=" + join(cwd, "registry.mjs"),
  };
  const call = (mode, patch = {}, change = () => {}, step) => {
    const revision = mode === "resume" ? later : sha;
    const data = structuredClone(routes);
    data["/commits/main"] = { sha: revision };
    if (mode === "resume") {
      delete data[ciPath("pull_request")];
      delete data[ciPath("push")];
      data["/actions/runs/44"] = { ...data["/actions/runs/43"], id: 44 };
      Object.assign(data["/actions/runs/43"], {
        head_sha: sha,
        display_title: "Release publish " + v + " PR 3",
      });
      data["/git/matching-refs/tags/v" + v] = [
        { ref: "refs/tags/v" + v, object: { type: "commit", sha } },
      ];
      data["/releases/tags/v" + v] = {
        name: "v" + v,
        tag_name: "v" + v,
        html_url: url + "/releases/tag/v" + v,
        body: "Initial release\n\nSource " + sha + "\n\nSHA-256 " + hash(bytes),
        draft: false,
        prerelease: false,
      };
    }
    change(data);
    write("routes", JSON.stringify(data));
    write(
      "event.json",
      JSON.stringify({
        sender: owner,
        repository,
        ref: "main",
        inputs: {
          mode,
          version: v,
          pr: "3",
          source: sha,
          control: revision,
          rehearsal: "42",
          digest: hash(bytes),
        },
      }),
    );
    execFileSync(
      process.execPath,
      [
        resolve("scripts/release/gate.mjs"),
        step ?? (mode === "resume" ? "recover" : "admit"),
        step === "submit" ? join(cwd, "candidate.tgz") : output,
      ],
      {
        cwd,
        env: {
          ...env,
          GITHUB_RUN_ID: mode === "resume" ? "44" : "43",
          CONTROL: revision,
          GITHUB_WORKFLOW_SHA: revision,
          GITHUB_SHA: revision,
          MODE: mode,
          ...patch,
        },
        stdio: "pipe",
      },
    );
  };
  git("switch", "--detach", "-q", sha);
  call("dry-run");
  call("publish");
  write("candidate.tgz", bytes);
  const submit = (patch = {}, mutate = () => {}) =>
    call(
      "publish",
      {
        GITHUB_JOB: "publish",
        GITHUB_ACTIONS: "true",
        ACTIONS_ID_TOKEN_REQUEST_URL: "https://fixture.invalid",
        GITHUB_OUTPUT: join(cwd, "outputs"),
        GH_TOKEN: "fixture",
        CLAIM_JOB: JSON.stringify({
          result: "success",
          outputs: { claim: oid },
        }),
        ...patch,
      },
      (data) => {
        data["/actions/runs/43"].head_sha = sha;
        mutate(data[jobPath]);
      },
      "submit",
    );
  submit();
  assert.equal(readFileSync(join(cwd, "outputs"), "utf8"), "channel=latest\n");
  const rejectsGate = (fn) =>
    assert.throws(fn, (e) => e.stderr.toString().includes("AssertionError"));
  for (const patch of [
    { run_id: 44 },
    { run_attempt: 2 },
    { head_sha: later },
    { conclusion: "failure" },
    { status: "queued" },
    { name: "other" },
  ])
    rejectsGate(() => submit({}, (page) => Object.assign(page.jobs[0], patch)));
  rejectsGate(() => submit({}, (page) => page.total_count++));
  rejectsGate(() => submit({ GITHUB_JOB: "claim" }));
  for (const info of [
    { result: "failure", outputs: { claim: oid } },
    { result: "success", outputs: { claim: "b".repeat(40) } },
  ])
    rejectsGate(() => submit({ CLAIM_JOB: JSON.stringify(info) }));
  write("candidate.tgz", "substitute");
  assert.throws(submit, (error) =>
    error.stderr.toString().includes("AssertionError"),
  );
  for (const mutate of [
    (data) => (data["/actions/runs/42"].id = 41),
    (data) => (data["/actions/runs/42"].status = "queued"),
    (data) => (data["/commits/main"].sha = later),
    (data) => (data["/commits/" + sha].commit.tree.sha = "wrong"),
    (data) => (data["/pulls/3"].merge_commit_sha = "wrong"),
    (data) =>
      (data[ciPath("pull_request")].workflow_runs[0].pull_requests = [
        { ...pull, number: 5 },
      ]),
    (data) =>
      (data[ciPath("pull_request")].workflow_runs[0].pull_requests = [
        { ...pull, base: side("main", "other") },
      ]),
    (data) =>
      (data[ciPath("pull_request")].workflow_runs[0].head_sha = "wrong"),
    (data) => (data[ciPath("push")].workflow_runs[0].head_sha = "wrong"),
    (data) => (data[ciPath("push")].workflow_runs[0].conclusion = "failure"),
    (data) => (data["/actions/runs/42"].display_title = "other"),
    (data) =>
      (data["/git/matching-refs/tags/v" + v] = [
        { ref: "refs/tags/v" + v, object: { type: "commit", sha } },
      ]),
  ])
    assert.throws(() => call("publish", {}, mutate));
  for (const patch of [
    { GITHUB_REF: "refs/heads/other" },
    { GITHUB_WORKFLOW_REF: "other" },
    { GITHUB_RUN_ATTEMPT: "2" },
    { VERSION: "0.1.1" },
    { SOURCE: later },
    { REHEARSAL: "" },
  ])
    assert.throws(() => call("publish", patch));
  write(
    "missing.mjs",
    'globalThis.fetch=async()=>Response.json({error:"Not found"},{status:404})',
  );
  const missing = { NODE_OPTIONS: "--import=" + join(cwd, "missing.mjs") };
  call("dry-run", missing);
  assert.throws(() => call("publish", missing));
  write(
    "missing.mjs",
    "globalThis.fetch=async()=>Response.json({},{status:503})",
  );
  assert.throws(() => call("dry-run", missing));
  git("switch", "-q", "main");
  assert.throws(() => call("publish"));
  for (const mutate of [
    (data) => (data["/actions/runs/43"].actor = { ...owner, id: 7 }),
    (data) => (data["/actions/runs/43"].triggering_actor = { ...owner, id: 7 }),
    (data) => (data["/actions/runs/42/jobs?per_page=100"].jobs = []),
    (data) =>
      (data["/git/matching-refs/tags/v" + v] = [
        { ref: "refs/tags/v" + v, object: { type: "commit", sha: later } },
      ]),
  ])
    assert.throws(() => call("resume", {}, mutate));
  for (const change of [
    (d) => delete d[marker],
    (d) =>
      (d["/git/tags/" + oid].message = JSON.stringify({
        ...JSON.parse(message),
        prCIAttempt: 2,
      })),
    (d) => (d["/actions/runs/1/attempts/1"].id = 123),
    (d) => delete d["/releases/tags/v" + v],
    (d) => (d["/releases/tags/v" + v].body = "other"),
    (d) => (d["/releases/tags/v" + v].draft = true),
    (d) => (d["/git/matching-refs/tags/v" + v] = []),
    (d) => (d[jobPath].jobs[0].conclusion = "failure"),
    (d) => (d["/actions/runs/43"].run_attempt = 2),
  ])
    assert.throws(() => call("resume", {}, change));
  assert.throws(() => call("resume", { NO_CLAIM: "1" }));
  assert.throws(() => call("resume", { WRONG_CLAIM: "different" }));
  assert.throws(() => call("resume", { BAD: "1" }));
  assert.throws(() => call("resume", { APPROVED: "b".repeat(64) }));
  assert.throws(() => call("resume", { GITHUB_WORKFLOW_SHA: sha }));
  call("resume");
  assert(readFileSync(output).equals(bytes));
  rejectsGate(() => call("resume", {}, undefined, "finish"));
});

test("supplemental registry fields match when returned, installed metadata is strict", () => {
  const expected = {
    ...pkg,
    scripts: { build: "fixture" },
    engines: { node: ">=22" },
    typesVersions: {
      ">=5": { "*": ["modern/*"] },
      "*": { "*": ["fallback/*"] },
    },
  };
  const check = (extra) =>
    published(
      { ...pack, versions: { [v]: { ...pack.versions[v], ...extra } } },
      v,
      bytes,
      expected,
    );
  check({});
  check(expected);
  assert.throws(() => identity(pkg, expected));
  identity(expected, expected);
  for (const patch of [
    { scripts: { build: "changed" } },
    { scripts: null },
    { engines: { node: ">=20" } },
    {
      typesVersions: {
        "*": { "*": ["fallback/*"] },
        ">=5": { "*": ["modern/*"] },
      },
    },
    { typesVersions: { "*": { "*": ["other/*"] } } },
  ]) {
    assert.throws(() => check(patch));
    assert.throws(() => identity({ ...expected, ...patch }, expected));
  }
  assert.throws(() => published(pack, v, Buffer.from("other bytes"), expected));
});

test("publish environment requires exact main and complete pagination without reviewers", async () => {
  const { inspectPolicies, requireDeploymentPolicy } =
    await import("./environments.mjs");
  const scopes = ["npm-release"];
  const branch = { name: "main", type: "branch" };
  const page = { total_count: 1, branch_policies: [branch] };
  const responses = () =>
    scopes.map((name, i) => ({
      env: {
        name,
        id: i + 1,
        deployment_branch_policy: {
          custom_branch_policies: true,
          protected_branches: false,
        },
        protection_rules: [{ type: "branch_policy" }],
      },
      pages: [structuredClone(page)],
    }));
  function read(data) {
    return (path, paginate = false) => {
      const i = scopes.findIndex(
        (name) =>
          path ===
          "repos/" +
            repo +
            "/environments/" +
            name +
            (paginate ? "/deployment-branch-policies?per_page=100" : ""),
      );
      assert(i >= 0);
      const entry = data[i];
      if (entry.denied) throw Error("403");
      return paginate ? entry.pages : entry.env;
    };
  }
  assert.deepEqual(inspectPolicies(read(responses())), [1]);
  for (const i of [0]) {
    for (const mutate of [
      (x) => (x.denied = true),
      (x) => (x.env = null),
      (x) => delete x.env.protection_rules,
      (x) => (x.env.protection_rules = []),
      (x) => x.env.protection_rules.push({ type: "branch_policy" }),
      (x) => x.env.protection_rules.push({ type: "required_reviewers" }),
      (x) => x.env.protection_rules.push({ type: "unknown" }),
      (x) => (x.env.deployment_branch_policy.protected_branches = true),
      (x) => (x.env.deployment_branch_policy.custom_branch_policies = false),
      (x) => (x.pages = undefined),
      (x) => (x.pages = []),
      (x) => (x.pages[0].branch_policies = []),
      (x) => delete x.pages[0].total_count,
      (x) => (x.pages[0].total_count = 2),
      (x) => (x.pages[0].branch_policies[0].type = "tag"),
      (x) => delete x.pages[0].branch_policies[0].type,
      (x) => (x.pages[0].branch_policies[0].name = "main*"),
      (x) => (x.pages[0].branch_policies[0].name = "release"),
      (x) => x.pages[0].branch_policies.push({ type: "branch", name: "other" }),
      (x) =>
        x.pages.push({
          total_count: 2,
          branch_policies: [{ type: "tag", name: "main" }],
        }),
    ]) {
      const data = responses();
      mutate(data[i]);
      assert.throws(() => inspectPolicies(read(data)), String(mutate));
    }
  }
});
function policies() {
  return {
    "/rules/branches/main?per_page=100": [
      [
        { type: "pull_request" },
        { type: "deletion" },
        { type: "non_fast_forward" },
        {
          type: "required_status_checks",
          parameters: {
            strict_required_status_checks_policy: true,
            required_status_checks: [
              { context: "package", integration_id: 15368 },
            ],
          },
        },
      ],
    ],
    "/rulesets?includes_parents=false&per_page=100": [
      [{ id: 1, target: "tag", enforcement: "active" }],
    ],
    "/rulesets/1": {
      id: 1,
      target: "tag",
      enforcement: "active",
      conditions: {
        ref_name: {
          include: ["refs/tags/release-attempt/*", "refs/tags/v*"],
          exclude: [],
        },
      },
      current_user_can_bypass: "never",
      rules: [{ type: "update" }, { type: "deletion" }],
    },
    "/environments/npm-release": {
      name: "npm-release",
      id: 1,
      deployment_branch_policy: {
        custom_branch_policies: true,
        protected_branches: false,
      },
      protection_rules: [{ type: "branch_policy" }],
    },
    "/environments/npm-release/deployment-branch-policies?per_page=100": [
      { total_count: 1, branch_policies: [{ name: "main", type: "branch" }] },
    ],
  };
}
test("missing main or immutable tag protections stop deployment", async () => {
  const { requireDeploymentPolicy } = await import("./environments.mjs");
  const check = (data) =>
    requireDeploymentPolicy(
      (path) => data[path.slice(("repos/" + repo).length)],
    );
  check(policies());
  for (const change of [
    (tags, main) => main.shift(),
    (tags, main) =>
      (main[3].parameters.strict_required_status_checks_policy = false),
    (tags, main) =>
      (main[3].parameters.required_status_checks[0].context = "other"),
    (tags) => (tags.conditions.ref_name.exclude = ["*"]),
    (tags) => tags.conditions.ref_name.include.shift(),
    (tags) => (tags.enforcement = "evaluate"),
    (tags) => (tags.bypass_actors = [{}]),
    (tags) => delete tags.current_user_can_bypass,
    (tags) => (tags.current_user_can_bypass = "always"),
    (tags) => tags.rules.pop(),
  ]) {
    const data = policies();
    change(data["/rulesets/1"], data["/rules/branches/main?per_page=100"][0]);
    assert.throws(() => check(data));
  }
});

test("post-merge CI needs an exact checkout receipt even with an association", () => {
  const sha = "a".repeat(40),
    tree = "b".repeat(40);
  const pull = {
    number: 17,
    base: { repo: repository, sha: "c".repeat(40), ref: "main" },
    head: { repo: repository, sha, ref: "release/v0.1.0" },
  };
  const run = {
    id: 11,
    run_attempt: 2,
    workflow_id: 457646358,
    path: ".github/workflows/ci.yml",
    repository,
    head_repository: repository,
    head_sha: sha,
    head_branch: pull.head.ref,
    event: "pull_request",
    status: "completed",
    conclusion: "success",
    pull_requests: [],
  };
  const digest = ciDigest(pull, tree, 11, 2);
  const page = {
    total_count: 2,
    jobs: ["package", "Package receipt " + digest].map((name) => ({
      name,
      run_id: 11,
      run_attempt: 2,
      head_sha: sha,
      status: "completed",
      conclusion: "success",
    })),
  };
  const check = (r = run, p = pull, t = tree, j = page) =>
    verifyCI(r, "pull_request", p, sha, t, j);
  assert.equal(check(), digest);
  assert.equal(check({ ...run, pull_requests: [pull] }), digest);
  for (const change of [
    { id: 12 },
    { run_attempt: 3 },
    { workflow_id: 1 },
    { repository: { ...repository, id: 4 } },
    { path: "other" },
    { pull_requests: [{ ...pull, number: 20 }] },
  ])
    assert.throws(() => check({ ...run, ...change }));
  for (const change of [
    { number: 1 },
    { base: { ...pull.base, sha } },
    { head: { ...pull.head, sha: tree } },
  ])
    assert.throws(() => check(run, { ...pull, ...change }));
  assert.throws(() => check(run, pull, sha));
  for (const change of [
    (p) => p.total_count++,
    (p) => (p.jobs[0].conclusion = "failure"),
    (p) => p.jobs[1].run_attempt++,
    (p) => (p.jobs[1].head_sha = tree),
    (p) => p.jobs[1].run_id++,
    (p) => (p.jobs[1].name = "fake"),
    (p) => (p.jobs[1].conclusion = "skipped"),
    (p) => {
      p.jobs.pop();
      p.total_count--;
    },
  ]) {
    const copy = structuredClone(page);
    change(copy);
    for (const pull_requests of [[], [pull]])
      assert.throws(() => check({ ...run, pull_requests }, pull, tree, copy));
  }
});
