import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  const origin = "http://localhost";
  const root = resolve("dist");
  // Serve only the built tree. No external requests or user images.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    const file = resolve(root, "." + url.pathname);
    if (url.origin !== origin || !file.startsWith(root + sep)) return route.abort();
    const index = resolve(file, "index.html");
    return route.fulfill({ path: existsSync(index) ? index : file });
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
      if (slug === "example") {
        // Keep disabled until C7 verifies the published package.
        const demo = page.getByRole("button", {
          name: lang === "ja" ? "サンプルを圧縮（公開待ち）" : "Compress sample · awaiting release",
          exact: true,
        });
        await demo.waitFor();
        assert.ok(await demo.evaluate(button => button.disabled));
        assert.equal(await page.locator('input[type="file"]').count(), 0);
      }
      console.log("Verified", destination);
    }
  }
} finally {
  await browser.close();
}
