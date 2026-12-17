import { check, dimensions, limits, orientation, tag, view } from "./shared.ts";
export function inspectJPEG(a: Uint8Array) {
  const v = view(a);
  check(v.getUint16(0) === 0xffd8);
  let w = 0,
    h = 0,
    o = 0,
    frame = 0,
    segments = 0,
    metadata = 0,
    scans = 0;
  const ids = new Set<number>(),
    scanned = new Set<number>();
  for (let i = 2; i < a.length; ) {
    check(++segments <= 4096, "LIMIT_EXCEEDED");
    check(a[i++] === 255);
    while (a[i] === 255) i++;
    const m = a[i++];
    if (m === 0xd9) {
      check(scans && scanned.size === ids.size && i === a.length);
      return dimensions(w, h, o || 1);
    }
    check(m !== 0xd8 && m !== 0xdc && m !== 0 && !(m >= 0xd0 && m <= 0xd7));
    const n = v.getUint16(i),
      end = i + n;
    check(n >= 2 && end <= a.length);
    const b = a.subarray(i + 2, end);
    i = end;
    if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) {
      metadata += n;
      check(metadata <= 1048576, "LIMIT_EXCEEDED");
      if (m === 0xe2 && tag(b, 0) === "MPF\0") throw "ANIMATED";
      if (m === 0xe1 && tag(b, 0) === "Exif") {
        check(!o && !frame && b[4] === 0 && b[5] === 0);
        o = orientation(b.subarray(6));
      }
      continue;
    }
    if (m === 0xc0 || m === 0xc2) {
      check(
        !frame && b[0] === 8 && [1, 3].includes(b[5]) && n === 8 + 3 * b[5],
      );
      frame = m;
      h = view(b).getUint16(1);
      w = view(b).getUint16(3);
      limits(w, h);
      for (let j = 6; j < b.length; j += 3) {
        const x = b[j + 1] >> 4,
          y = b[j + 1] & 15;
        check(
          !ids.has(b[j]) &&
            x >= 1 &&
            x <= 4 &&
            y >= 1 &&
            y <= 4 &&
            b[j + 2] <= 3,
        );
        ids.add(b[j]);
      }
    } else if (m === 0xda) {
      check(frame && b[0] && b[0] <= ids.size && n === 6 + 2 * b[0]);
      check(++scans <= 256, "LIMIT_EXCEEDED");
      const current = new Set<number>();
      for (let j = 1; j <= 2 * b[0]; j += 2) {
        check(
          ids.has(b[j]) &&
            !current.has(b[j]) &&
            (frame === 0xc2 || !scanned.has(b[j])),
        );
        current.add(b[j]);
        scanned.add(b[j]);
      }
      const [ss, se, ah] = b.subarray(-3);
      check(
        frame === 0xc0
          ? ss === 0 && se === 63 && ah === 0
          : ss <= se && se <= 63 && (ss === 0 ? se === 0 : b[0] === 1),
      );
      const start = i;
      while (i < a.length) {
        if (a[i++] !== 255) continue;
        const marker = i - 1;
        while (a[i] === 255) i++;
        if (a[i] === 0 || (a[i] >= 0xd0 && a[i] <= 0xd7)) {
          i++;
          continue;
        }
        i = marker;
        break;
      }
      check(i > start);
    } else if (m === 0xdd) check(n === 4);
    else if (m === 0xdb || m === 0xc4) check(n > 2);
    else throw "UNSUPPORTED_FORMAT";
  }
  throw "INVALID_IMAGE";
}
export async function jpeg(a: Uint8Array, input: Blob) {
  const { width, height } = inspectJPEG(a);
  try {
    const bitmap = await createImageBitmap(input, {
      imageOrientation: "from-image",
    });
    let canvas: OffscreenCanvas;
    let ctx: OffscreenCanvasRenderingContext2D | null;
    try {
      check(
        width === bitmap.width && height === bitmap.height,
        "DECODE_FAILED",
      );
      canvas = new OffscreenCanvas(width, height);
      ctx = canvas.getContext("2d", { colorSpace: "srgb" });
      check(ctx, "DECODE_FAILED");
      ctx.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }
    try {
      const rgba = new Uint8Array(
        ctx.getImageData(0, 0, width, height).data.buffer,
      );
      return { width, height, rgba, mimeType: "image/jpeg" };
    } finally {
      canvas.width = canvas.height = 0;
    }
  } catch {
    throw "DECODE_FAILED";
  }
}
