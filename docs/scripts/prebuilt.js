import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";

const root = ".cloudflare/output/v1";
const worker = "workers/default";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const read = path => JSON.parse(readFileSync(path, "utf8"));

function inventory(base, dir = "", files = new Map()) {
  assert.ok(lstatSync(base + "/" + dir.replace(/\/$/, "")).isDirectory());
  for (const name of readdirSync(base + "/" + dir).sort()) {
    assert.ok(!/[\\\r\n]/.test(name));
    const path = dir + name;
    const stat = lstatSync(base + "/" + path);
    if (stat.isDirectory()) inventory(base, path + "/", files);
    else {
      assert.ok(stat.isFile() && stat.nlink === 1, path);
      files.set(path, hash(readFileSync(base + "/" + path)));
    }
  }
  return files;
}

const expected = {
  name: "zudo-image-compressor-docs",
  compatibilityDate: "2024-12-01",
  compatibilityFlags: ["nodejs_compat"],
  assets: { notFoundHandling: "404-page", runWorkerFirst: false },
  domains: ["zudo-image-compressor.zudolab.dev"],
  workersDev: false,
  previewUrls: false,
  env: { ASSETS: { type: "assets" } },
  manifest: {
    type: "complete", mainModule: "_worker.js",
    modules: { "_worker.js": { type: "esm" }, "_zfb_inner.mjs": { type: "esm" } },
  },
};

// Require exactly the tested static files and Worker modules, plus two
// evaluated config files. No additional domains, bindings or preview modes.
const files = inventory(root);
assert.deepEqual(read(root + "/config.json"), { buildContext: { mode: "production", isPreview: false } });
assert.deepEqual(read(root + "/" + worker + "/worker.config.json"), expected);
const wanted = new Map(["config.json", worker + "/worker.config.json"].map(path => [path, files.get(path)]));
const dist = inventory("dist");
for (const path of ["index.html", "ja/index.html", "404.html", "demo.js", "search-index.json",
  "favicon.ico", "favicon-16x16.png", "favicon-32x32.png", ...Object.keys(expected.manifest.modules)]) {
  assert.ok(dist.has(path), path);
}
for (const [path, digest] of dist) {
  if ([".assetsignore", ".zfb-cloudflare-modules.json"].includes(path)) continue;
  assert.ok(!["_headers", "_redirects"].includes(path), path);
  const dir = Object.hasOwn(expected.manifest.modules, path) ? "bundle" : "assets";
  wanted.set(worker + "/" + dir + "/" + path, digest);
}
assert.deepEqual(files, wanted);

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const source = git("rev-parse", "HEAD");
if (process.env.GITHUB_ACTIONS) assert.equal(source, process.env.GITHUB_SHA);
git("diff", "--exit-code", "HEAD", "--", ".");
const manifest = [...files].map(([path, digest]) => Buffer.from(digest + "  " + root + "/" + path + "\n"));
manifest.sort((a, b) => a.subarray(66).compare(b.subarray(66)));
console.error("Verified", files.size, "files at", source, "docs tree", git("rev-parse", "HEAD:docs"));
process.stdout.write(Buffer.concat(manifest));
