import { jpeg } from "./jpeg.ts";
import { png } from "./png.ts";
import { check, tag, view } from "./shared.ts";

interface Encoder {
  memory: WebAssembly.Memory;
  _initialize(): void;
  WebPGetEncoderVersion(): number;
  prepare(w: number, h: number, n: number): number;
  encode(lossless: number): number;
  output(): number;
}
async function init() {
  const bytes = Uint8Array.from(atob(WASM), (c) => c.charCodeAt(0));
  const { instance } = await WebAssembly.instantiate(bytes, {
    wasi_snapshot_preview1: {
      random_get(ptr: number, n: number) {
        crypto.getRandomValues(new Uint8Array(enc.memory.buffer, ptr, n));
        return 0;
      },
    },
  });
  const enc = instance.exports as unknown as Encoder;
  enc._initialize();
  check(enc.WebPGetEncoderVersion() === 0x010600, "WASM_FAILED");
  return enc;
}
function verify(b: Uint8Array, w: number, h: number, lossless: boolean) {
  const v = view(b);
  check(
    tag(b, 0) === "RIFF" &&
      v.getUint32(4, true) + 8 === b.length &&
      tag(b, 8) === "WEBP",
    "ENCODE_FAILED",
  );
  if (lossless) {
    const bits = v.getUint32(21, true);
    return (
      tag(b, 12) === "VP8L" &&
      b[20] === 47 &&
      (bits & 16383) + 1 === w &&
      ((bits >>> 14) & 16383) + 1 === h
    );
  }
  return (
    tag(b, 12) === "VP8 " &&
    v.getUint16(26, true) === w &&
    v.getUint16(28, true) === h
  );
}
onmessage = async ({ data: input }: MessageEvent<Blob>) => {
  let stage = "INVALID_IMAGE";
  try {
    check(input instanceof Blob && input.size > 0);
    check(input.size <= 33554432, "LIMIT_EXCEEDED");
    const a = new Uint8Array(await input.arrayBuffer());
    const lossless = a[0] === 137;
    check(lossless || (a[0] === 255 && a[1] === 216), "UNSUPPORTED_FORMAT");
    const { width, height, rgba, mimeType } = await (lossless
      ? png(a)
      : jpeg(a, input));
    stage = "WASM_FAILED";
    const enc = await init();
    stage = "ENCODE_FAILED";
    const ptr = enc.prepare(width, height, input.size);
    check(ptr && rgba.length === width * height * 4, "ENCODE_FAILED");
    new Uint8Array(enc.memory.buffer, ptr, rgba.length).set(rgba);
    const n = enc.encode(+lossless);
    check(n >= 0 && n < input.size, "ENCODE_FAILED");
    let bytes = null;
    if (n) {
      const out = new Uint8Array(enc.memory.buffer, enc.output(), n);
      check(verify(out, width, height, lossless), "ENCODE_FAILED");
      bytes = out.slice().buffer;
    }
    postMessage({ width, height, mimeType, bytes }, bytes ? [bytes] : []);
  } catch (e) {
    postMessage({ error: typeof e === "string" ? e : stage });
  }
};
