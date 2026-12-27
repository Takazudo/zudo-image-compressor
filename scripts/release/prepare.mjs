import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  repo,
  url,
  read,
  metadata,
  choose,
  available,
  record,
  placeholder,
  source,
} from "./policy.mjs";
const run = (...args) =>
  execFileSync(args.shift(), args, { encoding: "utf8" }).trim();
const git = (...args) => run("git", ...args);
const api = (path) => JSON.parse(run("gh", "api", "repos/" + repo + path));
const { values: opts } = parseArgs({
  options: {
    version: { type: "string" },
    notes: { type: "string" },
    "confirm-major": { type: "string" },
  },
});
assert.equal(git("status", "--porcelain"), "", "Need a clean checkout");
assert.equal(git("branch", "--show-current"), "main");
for (const flag of [[], ["--push"]])
  assert(
    [url, url + ".git", "git@github.com:" + repo + ".git"].includes(
      git("remote", "get-url", ...flag, "origin"),
    ),
  );
const project = api("");
assert(
  project.permissions.push &&
    ["main", "develop"].includes(project.default_branch) &&
    !project.private &&
    !project.archived,
);
assert.equal(
  api("/actions/workflows/publish-zudo-image-compressor.yml").state,
  "active",
);
assert.equal(git("rev-parse", "HEAD"), api("/commits/main").sha);
assert.equal(process.version, "v24.19.0");
assert.equal(run("npm", "--version"), "11.21.3");
const pkg = read("package.json");
metadata(pkg, pkg.version);
assert.equal(pkg.packageManager, "pnpm@11.25.0");
assert.equal(run("pnpm", "--version"), "11.25.0");
assert(existsSync("pnpm-lock.yaml"));
const pack = await record(true);
const prior = pack?.["dist-tags"]?.latest;
const base = prior && prior !== placeholder ? prior : "0.0.0";
const log = git(
  "log",
  "--format=%s%n%b",
  ...(base === "0.0.0" ? [] : ["v" + base + "..HEAD"]),
);
const suggested = /BREAKING CHANGE:|^\w+(?:\(.*\))?!:/m.test(log)
  ? "major"
  : base === "0.0.0" || /^feat(?:\(.*\))?:/m.test(log)
    ? "minor"
    : "patch";
console.log({ base, suggested, registered: !!pack });
if (!opts.version) {
  assert(!opts.notes);
  process.exit(0);
}
const v = choose(base, opts.version, opts["confirm-major"]);
if (pack) available(pack, v);
assert(
  !git(
    "ls-remote",
    "origin",
    "refs/tags/v" + v,
    "refs/tags/release-attempt/v" + v,
    "refs/heads/release/v" + v,
  ),
);
const notes = readFileSync(opts.notes, "utf8").trim();
assert(notes && !/^## /m.test(notes));
const changelog = existsSync("CHANGELOG.md")
  ? readFileSync("CHANGELOG.md", "utf8")
  : "# Changelog\n";
assert(
  changelog.startsWith("# Changelog\n") &&
    !changelog.split("\n").includes("## " + v),
);
pkg.version = v;
metadata(pkg, v);
git("switch", "-c", "release/v" + v);
writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
writeFileSync(
  "CHANGELOG.md",
  "# Changelog\n\n## " +
    v +
    "\n\n" +
    notes +
    (changelog.slice(12).trim() ? "\n\n" + changelog.slice(12).trim() : "") +
    "\n",
);
source(v);
console.log(
  "Review files, build and commit the exact inventory before opening the PR.",
);
