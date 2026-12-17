# @takazudo/zudo-image-compressor

Compress one static PNG or JPEG locally in a browser worker. The ESM entry is safe to import during server rendering. Call it in a browser with a File or Blob.

```ts
import { compressImage } from "@takazudo/zudo-image-compressor";

const controller = new AbortController();
const result = await compressImage(file, { signal: controller.signal });
console.log(result.mimeType, result.width, result.height);
console.log(result.originalSize, result.size, result.compressed);
const image = result.blob;
```

A successful conversion returns a smaller WebP. Otherwise the result holds the **same input object** with equal byte counts and `compressed: false`. Use `result.mimeType` even if the input label disagrees. Width and height are oriented display pixels. Conversions discard metadata. Only the unchanged original retains it.

- PNG uses lossless WebP with exact RGBA8, including RGB under transparent pixels. Supported inputs include grayscale, truecolor, indexed color, alpha, tRNS, and 8-bit Adam7. Noninterlaced grayscale and indexed inputs can also use 1, 2 or 4 bits. Embedded ICC, non-sRGB color descriptions, higher precision, unrecognized chunks and APNG are rejected.
- JPEG uses the browser's oriented sRGB decode and lossy WebP at quality 82. Supports 8-bit baseline and progressive single images with one or three components. MPO, conflicting frames, ambiguous EXIF and trailing payloads are rejected. Before browser decode, a Huffman scan validator counts the required blocks, checks restart intervals and end padding, and tracks progressive coefficient coverage. Incomplete scans are rejected. Conservative exclusions include progressive images that omit bands or final bit planes and fractional sampling ratios. JPEG has no general integrity checksum, so a changed bitstream that still encodes a complete valid image cannot be detected reliably.
- Limits per call are 32 MiB input, 8,192 pixels per edge, 8,388,608 pixels total, 4,096 chunks or segments, 1 MiB metadata and 256 JPEG scans. One worker runs at a time per module instance. A 30-second deadline starts when a call leaves the queue. The 128 MiB WASM memory limit is separate from browser memory. Complex images can exhaust codec memory even within the input limits.

Abort a queued or active call with `controller.abort()`. The promise rejects with `signal.reason`. Cancel superseded calls yourself. Each job owns its worker and transfers only its output. No image upload, CDN or alias is required.

Failures reject with `CompressionError`. Inspect `code` for `UNSUPPORTED_FORMAT`, `ANIMATED`, `INVALID_IMAGE`, `LIMIT_EXCEEDED`, `DECODE_FAILED`, `WORKER_FAILED`, `WASM_FAILED`, `ENCODE_FAILED` or `TIMEOUT`. No retry occurs.

## Worker delivery

The default lazy import loads a self-contained module worker with embedded WASM. Allow the application's JS chunks, `worker-src blob:` and WASM compilation under `script-src` (usually `'wasm-unsafe-eval'`). Use a modern browser with module workers, WebAssembly, DecompressionStream for PNG, and worker createImageBitmap and OffscreenCanvas for JPEG.

For `worker-src 'self'`, copy the exported `@takazudo/zudo-image-compressor/worker.js` from the **same installed version** to a trusted static path at build time. Serve as JavaScript, allow WASM compilation on the worker response itself, and pass a same-origin HTTP(S) URL.

```ts
const workerUrl = new URL("/assets/compressor-worker.js", location.origin);
const result = await compressImage(file, { workerUrl });
```

Only the root and `./worker.js` are public exports. Browser CSP errors can surface as opaque worker failures.

### Bundled Tauri worker

A packaged app served from `tauri://localhost` can explicitly select one local module worker. Copy the same installed `@takazudo/zudo-image-compressor/worker.js` unchanged to the build output at `/assets/compressor-worker.js`. Keep the path under application control. The scheme handler must return that JavaScript directly, without redirects, remote content or an HTML fallback.

```ts
const workerUrl = new URL("tauri://localhost/assets/compressor-worker.js");
const result = await compressImage(file, { workerUrl });
```

The page URL must parse as `tauri://localhost` with no credentials or port. A page route is fine. The parsed page and worker origins, `location.origin` and `globalThis.origin` must each equal `tauri://localhost`. The serialized worker URL must match the example exactly, including the path and absence of a query or fragment. Opaque origins fail. An invalid URL rejects with `WORKER_FAILED`. An explicit URL never falls back to a Blob worker. Omitting the option keeps the default Blob behavior.

Verify module worker loading under `worker-src 'self'` and WASM compilation under the effective worker policy. Check the worker response separately from the page CSP. Keep the original file if the runtime cannot meet these requirements.

An isolated bundled macOS WKWebView reporting WebKit 605.1.15 passed PNG alpha, JPEG orientation, cancellation, subsequent compression and original retention checks. This observation establishes no minimum OS version. Release-mode macOS builds and packaged Linux WebKitGTK remain unverified. Test each target before enabling compression. HTTP(S) webviews continue to use the ordinary same-origin option above.

## Development

On x86-64 Linux use Node 24, pnpm 11.25.0, Python 3.12 with pip, curl, tar and unzip.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
python3 -m pip install Pillow==13.0.0
pnpm exec playwright install --with-deps chromium firefox webkit
pnpm test:packed
```

The build downloads SHA-256 pinned libwebp 1.6.0 and Zig 0.14.1, compiles a fresh WASI reactor and checks its digest and imports. Run the build twice to reproduce the byte comparison. The worker bundles only the pinned fast-png scanline helpers. Native streaming deflate enforces stream integrity and the worker counts output against the exact expected scanline size before unfiltering. No compressed metadata goes to an inflater.

The build sets all eight shipped files to mode 0644. The packed test compares two npm archives byte for byte, logs SHA-256 and npm integrity, and installs the local npm tarball offline into a temporary app. It exercises Vite under a nested base, webpack, native ESM, CSP restrictions and independent Pillow comparisons. See LICENSE and THIRD_PARTY_NOTICES for distribution terms.
