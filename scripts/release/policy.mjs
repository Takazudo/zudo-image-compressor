import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
export const repo = "Takazudo/zudo-image-compressor";
export const name = "@takazudo/zudo-image-compressor";
export const url = "https://github.com/" + repo;
export const workflow = ".github/workflows/publish-zudo-image-compressor.yml";
export const registry = "https://registry.npmjs.org";
export const placeholder = "0.0.0-stage";
export const read = (path) => JSON.parse(readFileSync(path, "utf8"));
export const hash = (data, algo = "sha256", format = "hex") =>
  createHash(algo).update(data).digest(format);
export function parse(v) {
  assert.match(
    v,
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-next\.([1-9]\d*))?$/,
  );
  const numbers = v.split(/\.|-next\./).map(Number);
  assert(numbers.every(Number.isSafeInteger));
  return numbers;
}
export function greater(v, base) {
  const a = parse(v),
    b = parse(base);
  for (let i = 0; i < 4; i++) {
    if (a[i] !== b[i]) return (a[i] ?? Infinity) > (b[i] ?? Infinity);
  }
  return false;
}
export function choose(base, choice, confirmed) {
  const [a, b, c] = parse(base);
  const version =
    {
      patch: a + "." + b + "." + (c + 1),
      minor: a + "." + (b + 1) + ".0",
      major: a + 1 + ".0.0",
    }[choice] ?? choice;
  const [major] = parse(version);
  assert(greater(version, base), "Version must advance");
  assert(
    major === a || confirmed === version,
    "Confirm the exact major with --confirm-major VERSION",
  );
  return version;
}
export function metadata(pkg, v) {
  parse(v);
  assert.equal(pkg.name, name);
  assert.equal(pkg.version, v);
  assert.equal(pkg.repository.url, "git+" + url + ".git");
  assert.equal(pkg.repository.type, "git");
  assert(
    !pkg.private &&
      pkg.type === "module" &&
      pkg.license &&
      pkg.license !== "UNLICENSED",
  );
  assert(
    !pkg.publishConfig ||
      Object.entries(pkg.publishConfig).every(
        ([k, val]) =>
          ({ access: "public", registry, provenance: true })[k] === val,
      ),
  );
  for (const field of ["preinstall", "install", "postinstall"])
    assert(!pkg.scripts?.[field]);
}
export function identity(pkg, approved, { packument = false } = {}) {
  metadata(pkg, approved.version);
  metadata(approved, approved.version);
  // npm may omit supplemental fields from its registry projection.
  // The installed manifest is always compared without that exception.
  for (const key of ["scripts", "engines", "typesVersions"]) {
    if (packument && !Object.hasOwn(pkg, key)) continue;
    const actual = pkg[key] === undefined ? {} : pkg[key];
    const expected = approved[key] === undefined ? {} : approved[key];
    assert.deepEqual(actual, expected, "Unexpected " + key);
    if (key === "typesVersions") {
      assert.equal(
        JSON.stringify(actual),
        JSON.stringify(expected),
        "typesVersions resolution order changed",
      );
    }
  }
  for (const key of [
    "name",
    "version",
    "type",
    "license",
    "repository",
    "exports",
    "main",
    "types",
    "module",
    "browser",
    "sideEffects",
    "bin",
    "dependencies",
    "peerDependencies",
    "peerDependenciesMeta",
    "optionalDependencies",
    "bundledDependencies",
    "bundleDependencies",
  ]) {
    const normalize = (value) =>
      [
        "dependencies",
        "peerDependencies",
        "peerDependenciesMeta",
        "optionalDependencies",
      ].includes(key) && value === undefined
        ? {}
        : value;
    assert.deepEqual(
      normalize(pkg[key]),
      normalize(approved[key]),
      "Unexpected " + key,
    );
  }
  assert.equal(
    JSON.stringify(pkg.exports),
    JSON.stringify(approved.exports),
    "Export condition order changed",
  );
}
export function registryIdentity(pack) {
  assert.equal(pack.name, name);
  assert.equal(pack._id, name);
  assert(pack.versions && pack["dist-tags"]);
  for (const [version, pkg] of Object.entries(pack.versions)) {
    assert.equal(pkg.name, name);
    assert.equal(pkg.version, version);
    assert.equal(pkg._id, name + "@" + version);
  }
}
export function source(v, load = (path) => readFileSync(path, "utf8")) {
  metadata(JSON.parse(load("package.json")), v);
  assert.equal(JSON.parse(load("package.json")).packageManager, "pnpm@11.25.0");
  assert(load("pnpm-lock.yaml").includes("lockfileVersion:"));
  const notes = load("CHANGELOG.md").split(/^## /m)[1];
  assert(
    notes?.startsWith(v + "\n") && notes.slice(v.length).trim(),
    "Missing version notes",
  );
  return notes.slice(v.length).trim();
}
export const channel = (v) => (parse(v).length === 4 ? "next" : "latest");
export function available(pack, v) {
  parse(v);
  registryIdentity(pack);
  assert(greater(v, "0.0.0"));
  assert(
    pack?.name === name && pack.versions && pack["dist-tags"],
    "Missing registration",
  );
  assert(
    !Object.hasOwn(pack.versions, v) && !pack.time?.[v],
    "Version already used",
  );
  const tags = pack["dist-tags"];
  assert(tags.latest && pack.versions[tags.latest], "Unknown latest");
  for (const tag of new Set(["latest", channel(v)])) {
    const value = tags[tag];
    if (value !== undefined) {
      assert(pack.versions[value]);
      if (value !== placeholder)
        assert(greater(v, value), "Would rewind " + tag);
    }
  }
  for (const existing of Object.keys(pack.versions)) {
    if (existing !== placeholder && channel(existing) === "latest")
      assert(greater(v, existing), "Older than public stable");
  }
}
export async function get(path, binary = false, missing = false) {
  const response = await fetch(registry + path, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: { "cache-control": "no-cache" },
  });
  if (
    missing &&
    response.status === 404 &&
    (await response.json()).error === "Not found"
  )
    return null;
  if (response.status !== 200)
    throw Object.assign(Error("Registry read failed " + response.status), {
      pending: [404, 429, 500, 502, 503, 504].includes(response.status),
    });
  return binary ? Buffer.from(await response.arrayBuffer()) : response.json();
}
export const record = (missing = false) =>
  get("/" + name.replace("/", "%2f"), false, missing);
export function published(pack, v, bytes, approved) {
  registryIdentity(pack);
  assert.equal(approved.version, v);
  assert.equal(pack["dist-tags"][channel(v)], v);
  const pkg = pack.versions[v];
  identity(pkg, approved, { packument: true });
  assert.equal(pkg.dist.integrity, "sha512-" + hash(bytes, "sha512", "base64"));
  assert.equal(
    pkg.dist.tarball,
    registry + "/" + name + "/-/zudo-image-compressor-" + v + ".tgz",
  );
  assert.equal(
    pkg.dist.attestations.provenance.predicateType,
    "https://slsa.dev/provenance/v1",
  );
  assert.equal(
    pkg.dist.attestations.url,
    registry + "/-/npm/v1/attestations/" + name.replace("/", "%2f") + "@" + v,
  );
  return pkg.dist;
}
export function provenance(bundle, bytes, sha, v) {
  const type = "https://slsa.dev/provenance/v1";
  const proofs = bundle.attestations.filter(
    (item) => item.predicateType === type,
  );
  assert.equal(proofs.length, 1);
  const proof = JSON.parse(
    Buffer.from(proofs[0].bundle.dsseEnvelope.payload, "base64"),
  );
  assert.equal(proof.predicateType, type);
  parse(v);
  assert.deepEqual(proof.subject, [
    {
      name: "pkg:npm/" + name.replace("@", "%40") + "@" + v,
      digest: { sha512: hash(bytes, "sha512") },
    },
  ]);
  const build = proof.predicate.buildDefinition;
  assert.deepEqual(build.externalParameters.workflow, {
    path: workflow,
    ref: "refs/heads/main",
    repository: url,
  });
  assert.deepEqual(build.resolvedDependencies, [
    { uri: "git+" + url + "@refs/heads/main", digest: { gitCommit: sha } },
  ]);
  const invocation = proof.predicate.runDetails.metadata.invocationId;
  const prefix = url + "/actions/runs/";
  assert(invocation.startsWith(prefix));
  const match = /^([1-9]\d*)\/attempts\/1$/.exec(
    invocation.slice(prefix.length),
  );
  assert(
    match && Number.isSafeInteger(Number(match[1])),
    "Wrong provenance invocation",
  );
  return Number(match[1]);
}
