import type { CompressionErrorCode } from "./index";
export function check(
  ok: unknown,
  code: CompressionErrorCode = "INVALID_IMAGE",
): asserts ok {
  if (!ok) throw code;
}
export function limits(w: number, h: number) {
  check(w && h);
  check(w <= 8192 && h <= 8192 && w * h <= 8388608, "LIMIT_EXCEEDED");
}
export function view(a: Uint8Array) {
  return new DataView(a.buffer, a.byteOffset, a.byteLength);
}
export function tag(a: Uint8Array, i: number) {
  return String.fromCharCode(...a.subarray(i, i + 4));
}
export function orientation(a: Uint8Array) {
  const v = view(a),
    le = v.getUint16(0) === 0x4949;
  check(le || v.getUint16(0) === 0x4d4d);
  const short = (i: number) => v.getUint16(i, le);
  check(short(2) === 42);
  const off = v.getUint32(4, le);
  check(off >= 8);
  const n = short(off);
  check(n <= 1024 && off + 6 + n * 12 <= a.length);
  let result = 0;
  for (let i = off + 2; i < off + 2 + n * 12; i += 12) {
    if (short(i) !== 274) continue;
    check(!result && short(i + 2) === 3 && v.getUint32(i + 4, le) === 1);
    result = short(i + 8);
    check(result >= 1 && result <= 8);
  }
  return result || 1;
}
export function dimensions(w: number, h: number, o: number) {
  return o >= 5 ? { width: h, height: w } : { width: w, height: h };
}
