import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";

const files = dir => readdirSync(dir, { recursive: true })
  .filter(path => /\.mdx?$/.test(path)).sort();
const en = "src/content/docs";
const ja = "src/content/docs-ja";
const pages = files(en);
assert.ok(pages.length);
assert.deepEqual(files(ja), pages, "Locale paths differ");

for (const path of pages) {
  const examples = [en, ja].map(dir => {
    const source = readFileSync(`${dir}/${path}`, "utf8");
    const slug = path.replace(/(^|\/)index\.mdx?$/, "$1").replace(/\.mdx?$/, "");
    const prefix = dir === ja ? "ja/" : "";
    assert.ok(statSync(`dist/${prefix}docs/${slug}/index.html`).size);
    return source.match(/```[\s\S]*?```/g) ?? [];
  });
  assert.deepEqual(...examples, `Examples differ in ${path}`);
}
console.log(`Verified ${pages.length} EN/JA page pairs and their snippets`);
