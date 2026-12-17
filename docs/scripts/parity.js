import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readdirSync, readFileSync, statSync } from "node:fs";

const files = dir => readdirSync(dir, { recursive: true })
  .filter(path => /\.mdx?$/.test(path)).sort();
const en = "src/content/docs";
const ja = "src/content/docs-ja";
const pages = files(en);
assert.ok(pages.length);
assert.deepEqual(files(ja), pages, "Locale paths differ");

const snippets = [];
for (const path of pages) {
  const examples = [en, ja].map(dir => {
    const source = readFileSync(`${dir}/${path}`, "utf8");
    const slug = path.replace(/(^|\/)index\.mdx?$/, "$1").replace(/\.mdx?$/, "");
    const prefix = dir === ja ? "ja/" : "";
    assert.ok(statSync(`dist/${prefix}docs/${slug}/index.html`).size);
    return source.match(/```[\s\S]*?```/g) ?? [];
  });
  snippets.push(...examples[0].filter(block => block.startsWith("```ts\n")));
  assert.deepEqual(...examples, `Examples differ in ${path}`);
}
console.log(`Verified ${pages.length} EN/JA page pairs and their snippets`);

// Check the examples against the same installed declarations used by the guide.
const dir = mkdtempSync(".zfb-build/examples-");
try {
  const inputs = snippets.map((block, index) => {
    const path = `${dir}/example-${index}.ts`;
    writeFileSync(path, block.split("\n").slice(1, -1).join("\n"));
    return path;
  });
  execFileSync("tsc", ["--ignoreConfig", "--strict", "--noEmit", "--skipLibCheck",
    "--module", "esnext", "--moduleResolution", "bundler", "--target", "es2022", ...inputs],
    { stdio: "inherit" });
  console.log(`Type-checked ${inputs.length} examples`);
} finally {
  rmSync(dir, { recursive: true });
}
