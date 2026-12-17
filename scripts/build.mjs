import { build } from "esbuild";
import { chmodSync, readFileSync, copyFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const wasm = readFileSync(".cache/encoder.wasm");
const mod = new WebAssembly.Module(wasm);
assert.deepEqual(WebAssembly.Module.imports(mod), [
  { module: "wasi_snapshot_preview1", name: "random_get", kind: "function" },
]);
assert.deepEqual(
  WebAssembly.Module.exports(mod)
    .map((x) => x.name)
    .sort(),
  [
    "WebPGetEncoderVersion",
    "_initialize",
    "encode",
    "memory",
    "output",
    "prepare",
  ],
);
const opts = { format: "esm", target: "es2022", bundle: true };
await build({
  ...opts,
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  external: ["./source.js"],
});
copyFileSync(".cache/types/index.d.ts", "dist/index.d.ts");
const { metafile } = await build({
  ...opts,
  metafile: true,
  entryPoints: ["src/worker.ts"],
  outfile: "dist/worker.js",
  minify: true,
  define: { WASM: JSON.stringify(wasm.toString("base64")) },
});
for (const name of Object.keys(metafile.inputs)) {
  assert(
    name.startsWith("src/") || name.includes("/fast-png/lib/helpers/"),
    name,
  );
}
writeFileSync(
  "dist/source.js",
  "export default " +
    JSON.stringify(readFileSync("dist/worker.js", "utf8")) +
    ";\n",
);

// npm preserves input mode bits. Make all eight public package files
// non-executable and identical across checkout and build umasks.
for (const file of [
  "LICENSE",
  "README.md",
  "THIRD_PARTY_NOTICES",
  "package.json",
  "dist/index.d.ts",
  "dist/index.js",
  "dist/source.js",
  "dist/worker.js",
])
  chmodSync(file, 0o644);
