import { cpSync } from "node:fs";

for (const file of ["dist/index.js", "dist/source.js", "dist/worker.js", "LICENSE", "THIRD_PARTY_NOTICES"]) {
  cpSync(`node_modules/@takazudo/zudo-image-compressor/${file}`, `public/compressor/${file}`, { recursive: true });
}
