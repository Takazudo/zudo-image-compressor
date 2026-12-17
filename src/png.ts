// Use only the pinned scanline decoders. Neither the container parser nor
// the general-purpose inflater receives attacker-controlled chunks.
import { decodeInterlaceNull } from "../node_modules/fast-png/lib/helpers/decode_interlace_null.js";
import { decodeInterlaceAdam7 } from "../node_modules/fast-png/lib/helpers/decode_interlace_adam7.js";
import { check, dimensions, limits, orientation, tag, view } from "./shared.ts";

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});
function crc(a: Uint8Array) {
  let c = -1;
  for (const x of a) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
const adam = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];
function inflatedSize(w: number, h: number, bits: number, interlace: number) {
  let size = 0;
  for (const [x, y, sx, sy] of interlace ? adam : [[0, 0, 1, 1]]) {
    if (x < w && y < h)
      size +=
        Math.ceil((h - y) / sy) *
        (1 + Math.ceil((Math.ceil((w - x) / sx) * bits) / 8));
  }
  return size;
}

// One input slice per pull limits expansion queued by a transform call.
// The deflate wrapper must enforce Adler-32, end-of-stream and no extra bytes.
async function inflate(parts: Uint8Array[], expected: number) {
  let i = 0,
    offset = 0;
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      while (i < parts.length && offset === parts[i].length) {
        i++;
        offset = 0;
      }
      if (i === parts.length) return controller.close();
      const slice = parts[i].slice(offset, offset + 1024);
      offset += slice.length;
      controller.enqueue(slice);
    },
  });
  const reader = stream
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  const data = new Uint8Array(expected);
  let pos = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      check(pos + value.length <= expected);
      data.set(value, pos);
      pos += value.length;
    }
    check(pos === expected);
    return data;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function png(a: Uint8Array) {
  const v = view(a);
  check(v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a);
  let width = 0,
    height = 0,
    depth = 0,
    type = 0,
    channels = 0,
    interlace = 0,
    o = 1;
  let palette: Uint8Array | undefined, alpha: Uint8Array | undefined;
  const parts: Uint8Array[] = [],
    seen = new Set<string>();
  let count = 0,
    metadata = 0,
    ended = false,
    last = "";
  for (let i = 8; i < a.length; ) {
    check(++count <= 4096, "LIMIT_EXCEEDED");
    const n = v.getUint32(i),
      name = tag(a, i + 4),
      end = i + 12 + n;
    check(end <= a.length && /^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(name));
    check(crc(a.subarray(i + 4, end - 4)) === v.getUint32(end - 4));
    const b = a.subarray(i + 8, end - 4);
    if (name !== "IDAT") {
      metadata += n;
      check(metadata <= 1048576, "LIMIT_EXCEEDED");
      if (!["tEXt", "zTXt", "iTXt", "sPLT"].includes(name))
        check(!seen.has(name));
      seen.add(name);
    }
    check(width || name === "IHDR");
    switch (name) {
      case "IHDR":
        check(n === 13);
        width = v.getUint32(i + 8);
        height = v.getUint32(i + 12);
        limits(width, height);
        depth = b[8];
        type = b[9];
        interlace = b[12];
        channels = [1, 0, 3, 1, 2, 0, 4][type];
        check(channels && b[10] === 0 && b[11] === 0 && interlace <= 1);
        check(
          depth === 8 ||
            ([0, 3].includes(type) && [1, 2, 4].includes(depth) && !interlace),
          "UNSUPPORTED_FORMAT",
        );
        break;
      case "acTL":
      case "fcTL":
      case "fdAT":
        throw "ANIMATED";
      case "PLTE":
        check(
          !alpha &&
            !parts.length &&
            type !== 0 &&
            type !== 4 &&
            n > 0 &&
            n % 3 === 0 &&
            n <= 768 &&
            (type !== 3 || n <= 3 * (1 << depth)),
        );
        palette = b;
        break;
      case "tRNS":
        check(!parts.length);
        if (type === 3) check(palette && n > 0 && n <= palette.length / 3);
        else {
          check((type === 0 && n === 2) || (type === 2 && n === 6));
          for (let j = 0; j < n; j += 2)
            check(view(b).getUint16(j) < 1 << depth);
        }
        alpha = b;
        break;
      case "eXIf":
        o = orientation(b);
        break;
      case "sRGB":
        check(!palette && !parts.length && n === 1 && b[0] < 4);
        break;
      case "gAMA":
        check(!palette && !parts.length && n === 4);
        check(view(b).getUint32(0) === 45455, "UNSUPPORTED_FORMAT");
        break;
      case "cHRM":
        check(!palette && !parts.length && n === 32);
        check(
          [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000].every(
            (x, j) => view(b).getUint32(j * 4) === x,
          ),
          "UNSUPPORTED_FORMAT",
        );
        break;
      case "IDAT":
        check((!parts.length || last === "IDAT") && (type !== 3 || palette));
        parts.push(b);
        break;
      case "IEND":
        check(n === 0 && parts.length && end === a.length);
        ended = true;
        break;
      case "tEXt":
      case "zTXt":
      case "iTXt":
      case "tIME":
        break;
      case "pHYs":
        check(!parts.length && n === 9 && b[8] <= 1);
        break;
      case "bKGD":
        check(
          !parts.length &&
            (type === 3
              ? palette && n === 1 && b[0] < palette.length / 3
              : n === (type === 0 || type === 4 ? 2 : 6)),
        );
        break;
      default:
        throw "UNSUPPORTED_FORMAT";
    }
    last = name;
    i = end;
  }
  check(ended);
  check(typeof DecompressionStream !== "undefined", "DECODE_FAILED");
  const data = await inflate(
    parts,
    inflatedSize(width, height, channels * depth, interlace),
  );
  const samples = (interlace ? decodeInterlaceAdam7 : decodeInterlaceNull)({
    data,
    width,
    height,
    channels,
    depth,
  });
  const stride = Math.ceil((width * channels * depth) / 8);
  check(samples instanceof Uint8Array && samples.length === height * stride);
  const rgba = new Uint8Array(width * height * 4);
  const mask = (1 << depth) - 1;
  const flipX = [2, 3, 7, 8].includes(o),
    flipY = [3, 4, 6, 7].includes(o);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * stride + Math.floor((x * channels * depth) / 8);
      const s = (samples[i] >> (8 - depth - ((x * depth) % 8))) & mask;
      const u = flipX ? width - 1 - x : x;
      const t = flipY ? height - 1 - y : y;
      const j = 4 * (o >= 5 ? u * height + t : t * width + u);
      if (type === 3) {
        check(palette && s * 3 < palette.length);
        rgba[j] = palette[3 * s];
        rgba[j + 1] = palette[3 * s + 1];
        rgba[j + 2] = palette[3 * s + 2];
        rgba[j + 3] = alpha?.[s] ?? 255;
      } else if (type === 0 || type === 4) {
        rgba[j] = rgba[j + 1] = rgba[j + 2] = (s * 255) / mask;
        rgba[j + 3] = type === 4 ? samples[i + 1] : alpha?.[1] === s ? 0 : 255;
      } else {
        const g = samples[i + 1],
          b = samples[i + 2];
        rgba[j] = s;
        rgba[j + 1] = g;
        rgba[j + 2] = b;
        rgba[j + 3] =
          type === 6
            ? samples[i + 3]
            : alpha && alpha[1] === s && alpha[3] === g && alpha[5] === b
              ? 0
              : 255;
      }
    }
  return { ...dimensions(width, height, o), rgba, mimeType: "image/png" };
}
