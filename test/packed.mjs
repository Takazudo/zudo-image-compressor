import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { build, createServer as viteServer } from "vite";
import webpack from "webpack";
import { chromium, firefox, webkit } from "playwright";

const root = mkdtempSync(join(tmpdir(), "consumer-"));
const packageName = "@takazudo/zudo-image-compressor";
const run = (cmd, args, cwd = root) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8" });
const put = (file, data) => writeFileSync(join(root, file), data);
const fixtures = (mode) =>
  console.log(run("python3", [resolve("test/fixtures.py"), root, mode]));
const base = "/nested/app/";
const entry =
  "import {compressImage} from " +
  JSON.stringify(packageName) +
  "; window.compress=compressImage";
const pageHTML = '<script type="module" src="./app.js"></script>';
const out = join(root, "dist");
const serve = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname.slice(base.length) || "index.html";
  if (!url.pathname.startsWith(base) || path.includes(".."))
    return res.writeHead(404).end();
  const policy = url.searchParams.get("policy");
  const workers =
    policy === "deny"
      ? "'none'"
      : policy === "external"
        ? "'self'"
        : "'self' blob:";
  const scripts = policy === "wasm" ? "'self'" : "'self' 'wasm-unsafe-eval'";
  res.setHeader(
    "Content-Security-Policy",
    `worker-src ${workers}; script-src ${scripts}`,
  );
  res.setHeader(
    "Content-Type",
    path.endsWith("html") ? "text/html" : "text/javascript",
  );
  try {
    res.end(readFileSync(join(out, path)));
  } catch {
    res.writeHead(404).end();
  }
});
async function request(page, name, mode = "default") {
  const src = readFileSync(join(root, name)).toString("base64");
  const result = await page.evaluate(
    async ({ src, mode }) => {
      const input = new File(
        [Uint8Array.from(atob(src), (c) => c.charCodeAt(0))],
        "wrong.gif",
        { type: "image/gif" },
      );
      const start = performance.now();
      try {
        const options =
          mode === "external"
            ? { workerUrl: new URL("worker.js", location.href) }
            : {};
        const r = await window.compress(input, options);
        const ms = performance.now() - start;
        const { blob, ...rest } = r;
        return {
          ...rest,
          ms,
          identity: blob === input,
          bytes: r.compressed
            ? Array.from(new Uint8Array(await blob.arrayBuffer()))
            : [],
        };
      } catch (e) {
        return { error: e.code || String(e) };
      }
    },
    { src, mode },
  );
  return result;
}
async function suite(browser, url, lane) {
  const full = lane === "vite-production";
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => console.warn(e.message));
  await page.route("**/*", (route) =>
    route.request().url().startsWith(url) ||
    route.request().url().startsWith("blob:")
      ? route.continue()
      : route.abort(),
  );
  async function visit(policy = "default") {
    await page.goto(url + "?policy=" + policy);
    await page.waitForFunction(() => typeof window.compress === "function");
    assert.equal(await page.evaluate(() => window.buildLane), lane);
    if (lane === "vite-dev")
      assert.equal(
        await page.locator('script[src="/nested/app/@vite/client"]').count(),
        1,
      );
    if (full)
      assert.match(
        await page
          .locator("script[type=module][src]")
          .first()
          .getAttribute("src"),
        /^\/nested\/app\/assets\/index-[\w-]+\.js$/,
      );
  }
  await visit();
  const files = full
    ? readdirSync(root).filter((n) => /\.(png|jpg|bad)$/.test(n))
    : ["rgba6.png"];
  const times = [];
  for (const name of files) {
    const r = await request(page, name);
    if (name.endsWith(".bad")) {
      const expected = name.includes("-")
        ? name.split("-")[0]
        : "INVALID_IMAGE";
      assert.equal(r.error, expected, name);
      continue;
    }
    assert.equal(r.error, undefined, name);
    assert.equal(r.originalSize, readFileSync(join(root, name)).length);
    if (name === "small.png") {
      assert.equal(r.identity, true, name);
      assert.equal(r.mimeType, "image/png");
      assert.equal(r.originalSize, r.size);
      assert.equal(r.compressed, false);
      continue;
    }
    assert.ok(
      r.compressed &&
        r.size < r.originalSize &&
        r.size === r.bytes.length &&
        r.mimeType === "image/webp",
      name,
    );
    if (/^(rgba|photo)/.test(name))
      assert.deepEqual(
        [r.width, r.height],
        /[5-8]\./.test(name) ? [48, 96] : [96, 48],
        name,
      );
    put(name + ".webp", Buffer.from(r.bytes));
    times.push(r.ms);
    if (name === "limit.png") console.log("8MP", r.ms);
  }
  console.log(
    "checks",
    files.length,
    "first ms",
    times[0],
    "median",
    times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)],
  );
  if (full) fixtures("verify");
  await visit("external");
  const external = await request(page, "rgba6.png", "external");
  assert.equal(external.compressed, true, "external worker");
  assert.deepEqual(
    Buffer.from(external.bytes),
    readFileSync(join(root, "rgba6.png.webp")),
    "both delivery modes produce identical WebP",
  );
  if (full) {
    await visit("deny");
    assert.equal((await request(page, "rgba1.png")).error, "WORKER_FAILED");
    await visit("wasm");
    assert.equal((await request(page, "rgba1.png")).error, "WASM_FAILED");
    await visit();
    const limit = readFileSync(join(root, "limit.png")).toString("base64");
    assert.equal(
      await page.evaluate(async (s) => {
        const ctrl = new AbortController();
        const input = new Blob([
          Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
        ]);
        const task = window.compress(input, { signal: ctrl.signal });
        setTimeout(() => ctrl.abort("cancelled"), 20);
        return task.then(
          () => false,
          (e) => e,
        );
      }, limit),
      "cancelled",
    );
    assert.equal((await request(page, "rgba1.png")).compressed, true);
  }
  await page.close();
}
let dev;
try {
  const [pack] = JSON.parse(
    run("npm", ["pack", "--json", "--pack-destination", root], process.cwd()),
  );
  console.log("packed/unpacked", pack.size, pack.unpackedSize);
  const archive = readFileSync(join(root, pack.filename));
  const [repeat] = JSON.parse(
    run("npm", ["pack", "--json", "--pack-destination", root], process.cwd()),
  );
  assert.equal(repeat.filename, pack.filename);
  assert.ok(
    archive.equals(readFileSync(join(root, repeat.filename))),
    "npm pack output changed",
  );
  assert.ok(
    pack.files.every((f) => f.mode === 0o644),
    "all tar members must be 0644",
  );
  assert.equal(
    pack.integrity,
    "sha512-" + createHash("sha512").update(archive).digest("base64"),
  );
  console.log(
    "two identical archives",
    pack.filename,
    "SHA-256",
    createHash("sha256").update(archive).digest("hex"),
    "integrity",
    pack.integrity,
  );

  assert.deepEqual(pack.files.map((x) => x.path).sort(), [
    "LICENSE",
    "README.md",
    "THIRD_PARTY_NOTICES",
    "dist/index.d.ts",
    "dist/index.js",
    "dist/source.js",
    "dist/worker.js",
    "package.json",
  ]);
  const pkg = JSON.parse(
    run("tar", ["-xOzf", pack.filename, "package/package.json"]),
  );
  assert.equal(pkg.name, packageName);
  assert.equal(pkg.version, JSON.parse(readFileSync("package.json")).version);
  assert.deepEqual(pkg.repository, {
    type: "git",
    url: "git+https://github.com/Takazudo/zudo-image-compressor.git",
  });
  assert.deepEqual(Object.keys(pkg.exports), [".", "./worker.js"]);
  put("package.json", JSON.stringify({ private: true, type: "module" }));
  run("npm", [
    "install",
    "--offline",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "./" + pack.filename,
  ]);
  run("node", [
    "--input-type=module",
    "-e",
    `import {compressImage} from '${packageName}'; if(typeof compressImage!=='function')throw Error()`,
  ]);
  put(
    "usage.ts",
    `import { compressImage, CompressionError, type CompressOptions, type CompressionResult } from "${packageName}";
    const opts: CompressOptions = {signal: new AbortController().signal};
    const result: CompressionResult = await compressImage(new Blob(),opts);
    const mime: "image/webp" | "image/png" | "image/jpeg"=result.mimeType;
    const error = new CompressionError("TIMEOUT");`,
  );
  run(process.execPath, [
    resolve("node_modules/typescript/bin/tsc"),
    "--strict",
    "--noEmit",
    "--target",
    "es2022",
    "--module",
    "nodenext",
    "usage.ts",
  ]);
  put(
    "app.js",
    entry +
      ';window.buildLane=import.meta.env.PROD?"vite-production":"vite-dev"',
  );
  put("index.html", pageHTML);
  mkdirSync(join(root, "public"));
  const worker = run("node", [
    "-p",
    `require.resolve('${packageName}/worker.js')`,
  ]).trim();
  copyFileSync(worker, join(root, "public/worker.js"));
  fixtures("generate");
  await build({ root, base, logLevel: "warn" });
  await new Promise((ok) => serve.listen(0, "127.0.0.1", ok));
  const url = "http://127.0.0.1:" + serve.address().port + base;
  for (const engine of [chromium, firefox, webkit]) {
    const b = await engine.launch(
      engine === chromium ? { executablePath: process.env.CHROMIUM } : {},
    );
    try {
      console.log("Vite production", engine.name(), b.version());
      await suite(b, url, "vite-production");
    } finally {
      await b.close();
    }
  }
  // Complete the Vite matrix before replacing any served assets.
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try {
    console.log("Vite dev");
    // Vite build() sets NODE_ENV to production in this same process.
    process.env.NODE_ENV = "development";
    dev = await viteServer({
      root,
      base,
      server: { host: "127.0.0.1", port: 0 },
      logLevel: "warn",
    });
    await dev.listen();
    await suite(b, dev.resolvedUrls.local[0], "vite-dev");
    await dev.close();
    process.env.NODE_ENV = "production";
    dev = null;
    console.log("webpack production");
    put("app.js", entry + ';window.buildLane="webpack"');
    await new Promise((ok, fail) =>
      webpack(
        {
          context: root,
          mode: "production",
          entry: "./app.js",
          output: { path: out, filename: "app.js", publicPath: base },
        },
        (err, stats) =>
          err || stats.hasErrors()
            ? fail(err || Error(stats.toString()))
            : ok(),
      ),
    );
    put("dist/index.html", pageHTML);
    await suite(b, url, "webpack");
    console.log("native ESM");
    for (const file of ["index.js", "source.js"])
      copyFileSync(join(worker, "..", file), join(out, file));
    put(
      "dist/app.js",
      entry.replace(packageName, "./index.js") + ';window.buildLane="native"',
    );
    await suite(b, url, "native");
  } finally {
    await b.close();
  }
} finally {
  serve.close();
  await dev?.close();
  rmSync(root, { recursive: true, force: true });
}
