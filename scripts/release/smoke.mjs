import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { name, identity, read, registry } from "./policy.mjs";

export async function smoke(approved, archive) {
  const v = approved.version;
  const dir = mkdtempSync(join(tmpdir(), "compressor-"));
  const run = (cmd, ...args) =>
    execFileSync(cmd, args, { cwd: dir, stdio: "inherit", timeout: 120000 });
  try {
    writeFileSync(
      join(dir, "package.json"),
      '{"private":true,"type":"module"}',
    );
    run(
      "npm",
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      "--registry=" + registry,
      archive || name + "@" + v,
    );
    const root = join(dir, "node_modules", name);
    identity(read(join(root, "package.json")), approved);
    if (!archive) run("npm", "audit", "signatures", "--registry=" + registry);
    writeFileSync(
      join(dir, "use.ts"),
      `import { compressImage } from "${name}";
 async function check(input:Blob):Promise<Blob>{return (await compressImage(input)).blob}`,
    );
    run(
      resolve("node_modules/.bin/tsc"),
      "--noEmit",
      "--strict",
      "--module",
      "NodeNext",
      "--target",
      "ES2022",
      "use.ts",
    );
    const entry = execFileSync(
      "node",
      [
        "--input-type=module",
        "-e",
        `console.log(import.meta.resolve("${name}"))`,
      ],
      { cwd: dir, encoding: "utf8" },
    ).trim();
    assert(entry.startsWith(pathToFileURL(root).href + "/"));
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.route("**/*", (route) => {
        const u = new URL(route.request().url());
        if (u.origin !== "https://smoke.invalid") return route.abort();
        if (u.pathname === "/")
          return route.fulfill({
            contentType: "text/html",
            body: "<!doctype html>",
          });
        const path = resolve(root, "." + u.pathname);
        if (!path.startsWith(root + "/")) return route.abort();
        return route.fulfill({
          body: readFileSync(path),
          contentType: path.endsWith(".wasm")
            ? "application/wasm"
            : "text/javascript",
        });
      });
      await page.goto("https://smoke.invalid/");
      const result = await page.evaluate(
        async (path) => {
          const { compressImage } = await import(path);
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 256;
          canvas.getContext("2d").fillRect(0, 0, 256, 256);
          const input = await new Promise((r) => canvas.toBlob(r, "image/png"));
          const out = await compressImage(input);
          const decoded = await createImageBitmap(out.blob);
          return [
            out.compressed,
            out.blob.type,
            out.size < input.size,
            decoded.width,
            decoded.height,
          ];
        },
        entry.slice(pathToFileURL(root).href.length),
      );
      assert.deepEqual(result, [true, "image/webp", true, 256, 256]);
    } finally {
      await browser.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
