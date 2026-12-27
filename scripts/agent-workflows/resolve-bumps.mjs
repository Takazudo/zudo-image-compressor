import { readdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

const skip = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  "out",
  "cache",
  "fixtures",
  "fixture",
  "__fixtures__",
  "vendor",
  "target",
  "generated",
]);
export function inventory(root = ".") {
  const roots = [],
    manifests = [],
    review = [];
  function scan(dir, parent) {
    const entries = readdirSync(join(root, dir), { withFileTypes: true });
    if (dir && entries.some((e) => e.name === ".git")) return;
    const files = entries.filter((e) => e.isFile()).map((e) => e.name);
    const locks = files.filter((f) =>
      ["pnpm-lock.yaml", "package-lock.json"].includes(f),
    );
    assert(locks.length <= 1, "ambiguous locks " + dir);
    if (locks.length) {
      parent = {
        dir: dir || ".",
        manager: locks[0] === "pnpm-lock.yaml" ? "pnpm" : "npm",
      };
      roots.push(parent);
    }
    for (const f of files) {
      const path = join(dir, f);
      if (f === "package.json") {
        const pkg = JSON.parse(readFileSync(join(root, path), "utf8"));
        assert(
          parent && pkg && typeof pkg === "object" && !Array.isArray(pkg),
          path,
        );
        manifests.push({ path, pkg, lock: parent.dir });
        for (const key of [
          "overrides",
          "resolutions",
          "pnpm",
          "catalog",
          "catalogs",
          "packageManager",
          "peerDependenciesMeta",
        ])
          if (pkg[key]) review.push({ path, key, value: pkg[key] });
      }
      if (["pnpm-workspace.yaml", "ZUDO_DEPS_PINS.md"].includes(f))
        review.push({ path, key: "policy, catalogs and pins" });
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      const path = join(dir, e.name);
      if (/^(templates?|examples?|scaffolds?|vendor|generated)$/.test(e.name))
        review.push({ path, key: "manual review" });
      else if (!skip.has(e.name)) scan(path, parent);
    }
  }
  scan("", null);
  return { roots, manifests, review };
}

function version(s) {
  if (typeof s !== "string") return;
  const m =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
      s,
    );
  if (!m) return;
  const pre = m[4]?.split(".") ?? [];
  if (pre.some((p) => /^0\d+$/.test(p))) return;
  return { s, core: m.slice(1, 4), pre };
}
function compare(a, b) {
  const num = (x, y) => (BigInt(x) < BigInt(y) ? -1 : 1);
  for (let i = 0; i < 3; i++)
    if (a.core[i] !== b.core[i]) return num(a.core[i], b.core[i]);
  if (!a.pre.length || !b.pre.length)
    return Math.sign(b.pre.length - a.pre.length);
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i],
      y = b.pre[i];
    if (x === y) continue;
    if (/^\d+$/.test(x)) return /^\d+$/.test(y) ? num(x, y) : -1;
    return /^\d+$/.test(y) ? 1 : x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}
function resolve(old, record, scoped) {
  const tags = record["dist-tags"];
  for (const field of [tags, record.versions])
    assert(
      field && typeof field === "object" && !Array.isArray(field),
      "invalid registry metadata",
    );
  const versions = Object.keys(record.versions)
    .map(version)
    .filter(Boolean)
    .sort(compare);
  const stable = versions.filter((v) => !v.pre.length);
  const latest = stable.find((v) => v.s === tags.latest);
  const line = old.pre[0];
  if (line) {
    const same = versions
      .filter(
        (v) => v.pre[0] === line && v.core.join(".") === old.core.join("."),
      )
      .at(-1);
    const graduated = stable.some((v) => compare(v, old) > 0);
    assert(same || graduated, "missing prerelease line");
    return {
      candidate: same,
      reason: "same prerelease line",
      stale: !same || tags[line] !== same.s,
      graduationDecision: graduated,
    };
  }
  assert(latest, "invalid stable latest");
  const candidate = scoped
    ? latest
    : stable
        .filter((v) => v.core[0] === old.core[0] && compare(v, latest) <= 0)
        .at(-1);
  return {
    candidate,
    reason: scoped ? "stable latest" : "same major up to latest",
    stale: latest !== stable.at(-1),
  };
}

async function registry(name) {
  const response = await fetch(
    "https://registry.npmjs.org/" + encodeURIComponent(name),
    { signal: AbortSignal.timeout(30000) },
  );
  assert(response.ok, name + " lookup " + response.status);
  return response.json();
}
export function audit({ manager, dir }, root, run = spawnSync) {
  const result = run(manager, ["audit", "--json"], {
    cwd: join(root, dir),
    encoding: "utf8",
    maxBuffer: 16000000,
  });
  try {
    const report = JSON.parse(result.stdout);
    const counts = report.metadata.vulnerabilities;
    const values = ["info", "low", "moderate", "high", "critical"].map(
      (k) => counts[k],
    );
    assert(
      !report.error &&
        !result.error &&
        values.every((n) => Number.isSafeInteger(n) && n >= 0),
    );
    assert(
      Object.keys(counts).every((k) =>
        ["info", "low", "moderate", "high", "critical", "total"].includes(k),
      ),
    );
    if ("total" in counts)
      assert.equal(
        counts.total,
        values.reduce((a, b) => a + b, 0),
      );
    const affected = values.some(Boolean);
    assert(result.status === 0 || (affected && result.status === 1));
    return { dir, status: affected ? "advisories" : "clear", report };
  } catch {
    return { dir, status: "unavailable", exit: result.status };
  }
}

export async function plan({
  root = ".",
  filters = ["all"],
  composite = false,
  lookup = registry,
  inspect = audit,
} = {}) {
  const { roots, manifests, review } = inventory(root);
  const before = composite ? roots.map((r) => inspect(r, root)) : [];
  const cache = new Map(),
    changes = [],
    seen = new Set();
  for (const { path, pkg, lock } of manifests) {
    for (const section of [
      "dependencies",
      "optionalDependencies",
      "devDependencies",
      "peerDependencies",
    ]) {
      if (!(section in pkg)) continue;
      const deps = pkg[section];
      assert(deps && typeof deps === "object" && !Array.isArray(deps), path);
      for (const [name, from] of Object.entries(deps)) {
        assert(typeof from === "string" && from.trim(), path);
        const scoped = name.startsWith("@takazudo/");
        if (!scoped && !composite) continue;
        if (!filters.includes("all") && !filters.includes(name)) continue;
        seen.add(name);
        const item = { lock, path, section, name, from };
        const prefix = from.match(/^[~^]/)?.[0] || "";
        const old = version(from.slice(prefix.length));
        if (section === "peerDependencies" || !old || name === "pnpm") {
          review.push({
            ...item,
            key:
              section === "peerDependencies"
                ? "peer compatibility"
                : "preserved spec or tool pin",
          });
          continue;
        }
        if (!cache.has(name)) cache.set(name, await lookup(name));
        const { candidate, ...details } = resolve(old, cache.get(name), scoped);
        if (!candidate || compare(candidate, old) <= 0)
          review.push({ ...item, ...details, key: "no upgrade" });
        else changes.push({ ...item, ...details, to: prefix + candidate.s });
      }
    }
  }
  for (const filter of filters)
    assert(filter === "all" || seen.has(filter), "unknown package " + filter);
  return { roots, before, changes, review };
}

export async function cli(args, options = {}) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      "dry-run": { type: "boolean" },
      composite: { type: "boolean" },
      after: { type: "boolean" },
      apply: { type: "string" },
    },
  });
  const root = options.root ?? ".";
  if (values.after) {
    assert(values.composite && !values.apply);
    return inventory(root).roots.map((r) =>
      (options.inspect ?? audit)(r, root),
    );
  }
  const result = await plan({
    ...options,
    composite: values.composite,
    filters: positionals.length ? positionals : ["all"],
  });
  if (values.apply && !values["dry-run"]) {
    const approved = JSON.parse(readFileSync(values.apply, "utf8"));
    assert(
      Array.isArray(approved) && approved.length,
      "expected approved changes array",
    );
    assert(
      !result.before.some((r) => r.status === "unavailable"),
      "audit unavailable",
    );
    const edits = new Map();
    for (const item of approved) {
      const change = result.changes.find(
        (c) =>
          c.path === item.path &&
          c.section === item.section &&
          c.name === item.name,
      );
      assert.deepEqual(item, change, "stale or unplanned change");
      const path = join(root, change.path);
      assert(lstatSync(path).isFile());
      if (!edits.has(path))
        edits.set(path, JSON.parse(readFileSync(path, "utf8")));
      const deps = edits.get(path)[change.section];
      assert.equal(deps[change.name], change.from);
      deps[change.name] = change.to;
    }
    for (const [path, pkg] of edits)
      writeFileSync(path, JSON.stringify(pkg, null, 2) + "\n");
  }
  return result;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await cli(process.argv.slice(2));
  if (process.argv.includes("--json"))
    console.log(JSON.stringify(result, null, 2));
  else console.dir(result, { depth: null });
  if ((result.before ?? result).some?.((r) => r.status === "unavailable"))
    process.exitCode = 1;
}
