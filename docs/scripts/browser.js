import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  const origin = "http://localhost";
  const root = resolve("dist");
  let policy = "worker-src blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'";
  for (const file of ["dist/index.js", "dist/source.js", "dist/worker.js", "LICENSE", "THIRD_PARTY_NOTICES"]) {
    assert.deepEqual(readFileSync("dist/compressor/" + file),
      readFileSync("node_modules/@takazudo/zudo-image-compressor/" + file));
  }
  const unexpected = [];
  // Serve only the built tree. No external requests or user images.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    const file = resolve(root, "." + url.pathname);
    if (url.origin !== origin || !file.startsWith(root + sep) || route.request().method() !== "GET") {
      unexpected.push(url.href);
      return route.abort();
    }
    const index = resolve(file, "index.html");
    return route.fulfill({
      path: existsSync(index) ? index : file,
      headers: { "Content-Security-Policy": policy },
    });
  });

  for (const slug of ["installation", "example"]) {
    const path = "/docs/getting-started/" + slug;
    await page.goto(origin + path);
    for (const [lang, prefix] of [["ja", "/ja"], ["en", ""]]) {
      await page.locator("#language-toggle-header").click();
      const link = page.locator(`header a[hreflang="${lang}"]:visible`);
      const destination = origin + prefix + path;
      assert.equal(await link.evaluate(a => a.href), destination);
      await link.click();
      await page.waitForURL(destination);
      await page.locator(`html[lang="${lang}"] main h1`).waitFor();
      if (slug === "installation") {
        // Playwright intercepts /favicon.ico itself. Decode the exact files
        // from the built tree and check the page references independently.
        for (const [path, type, size] of [
          ["favicon.ico", "x-icon", 32], ["favicon-16x16.png", "png", 16], ["favicon-32x32.png", "png", 32],
        ]) {
          assert.equal(await page.locator(`link[rel="icon"][href="/${path}"]`).count(), 1);
          const dimensions = await page.evaluate(async src => {
            const image = new Image();
            image.src = src;
            await image.decode();
            return [image.naturalWidth, image.naturalHeight];
          }, `data:image/${type};base64,${readFileSync("dist/" + path, "base64")}`);
          assert.deepEqual(dimensions, [size, size]);
        }
      }
      if (slug === "example") {
        const demo = page.locator("#compressor-demo");
        const sample = demo.getByRole("button", { name: lang === "ja" ? "サンプルを圧縮" : "Compress sample" });
        const status = demo.getByRole("status");
        const file = demo.getByLabel(lang === "ja" ? "PNG または JPEG を選択" : "Choose PNG or JPEG");
        const image = demo.getByRole("img");
        await sample.press("Enter");
        await status.filter({ hasText: "image/webp" }).waitFor();
        await image.evaluate(img => img.decode());
        assert.deepEqual(await image.evaluate(img => [img.naturalWidth, img.naturalHeight]), [256, 256]);
        const [before, after] = (await status.innerText()).match(/(\d+) → (\d+)/).slice(1).map(Number);
        assert.ok(after < before);
        const url = await demo.getByRole("link").getAttribute("href");
        assert.equal(await page.evaluate(async url => (await (await fetch(url)).blob()).size, url), after);
        console.log(lang, "PNG → WebP", before, after);
        await demo.locator("#clear").press("Enter");
        assert.ok(await sample.evaluate(el => document.activeElement === el));
        assert.ok(await page.evaluate(url => fetch(url).then(() => false, () => true), url));
        await demo.evaluate(el => {
          el.querySelector("#sample").click();
          el.querySelector("#clear").click();
        });
        await status.filter({ hasText: /Cancelled|キャンセルしました/ }).waitFor();
        await file.setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("not a PNG") });
        await status.filter({ hasText: /UNSUPPORTED_FORMAT|INVALID_IMAGE/ }).waitFor();
        assert.equal(await image.count(), 0);

        // A tiny, high-entropy PNG costs more as lossless WebP.
        const png = await page.evaluate(() => {
          const tile = document.createElement("canvas");
          tile.width = tile.height = 8;
          const ctx = tile.getContext("2d");
          const pixels = ctx.createImageData(8, 8);
          let seed = 1;
          for (let i = 0; i < 256; ++i) pixels.data[i] = (seed = seed * 16807 % 2147483647) % 256;
          ctx.putImageData(pixels, 0, 0);
          return tile.toDataURL().split(",")[1];
        });
        await file.setInputFiles({ name: "tiny.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
        await status.filter({ hasText: /Original kept|元の画像を保持/ }).waitFor();
        assert.equal(await demo.getByRole("link").count(), 0);
        assert.equal(await image.evaluate(async img => (await (await fetch(img.src)).blob()).size), Buffer.from(png, "base64").length);
      }
      console.log("Verified", destination);
    }
  }

  // The default Blob worker must fail under self-only CSP. A matching
  // same-origin worker must still convert a JPEG under that same policy.
  policy = "worker-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'";
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  const demo = page.locator("#compressor-demo");
  await demo.locator("#sample").click();
  await demo.getByRole("status").filter({ hasText: "WORKER_FAILED" }).waitFor();
  assert.ok(await demo.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  const jpeg = await page.evaluate(async () => {
    const { compressImage } = await import("/compressor/dist/index.js");
    const tile = document.createElement("canvas");
    tile.width = tile.height = 256;
    const input = await new Promise(resolve => tile.toBlob(resolve, "image/jpeg"));
    const workerUrl = new URL("/compressor/dist/worker.js", location.origin);
    const result = await compressImage(input, { workerUrl });
    const decoded = await createImageBitmap(result.blob);
    return [result.mimeType, decoded.width, decoded.height, input.size, result.size];
  });
  assert.deepEqual(jpeg.slice(0, 3), ["image/webp", 256, 256]);
  assert.ok(jpeg[3] > jpeg[4]);
  assert.deepEqual(unexpected, []);
  console.log("Same-origin JPEG → WebP", jpeg[3], jpeg[4]);
} finally {
  await browser.close();
}
