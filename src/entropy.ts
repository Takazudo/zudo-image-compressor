// JPEG T.81 Annexes F and G. Walk the coded blocks without reconstructing
// pixels. Progressive AC refinement only needs the nonzero coefficient map.
import { check } from "./shared.ts";

class Bits {
  left = 0;
  byte = 0;
  constructor(
    readonly data: Uint8Array,
    public pos: number,
  ) {}
  read(count: number) {
    let value = 0;
    while (count--) {
      if (!this.left) {
        check(this.pos < this.data.length);
        this.byte = this.data[this.pos++];
        if (this.byte === 255) check(this.data[this.pos++] === 0);
        this.left = 8;
      }
      value = value * 2 + ((this.byte >> --this.left) & 1);
    }
    return value;
  }
  align() {
    const mask = (1 << this.left) - 1;
    check((this.byte & mask) === mask);
    this.left = 0;
  }
  restart(index: number) {
    this.align();
    check(this.data[this.pos++] === 255);
    while (this.data[this.pos] === 255) this.pos++;
    check(this.data[this.pos++] === 0xd0 + (index % 8));
  }
}

export class Huffman {
  constructor(
    readonly counts: Uint8Array,
    readonly symbols: Uint8Array,
  ) {}
  decode(bits: Bits) {
    let code = 0,
      offset = 0;
    for (const count of this.counts) {
      code = code * 2 + bits.read(1);
      if (code < count) return this.symbols[offset + code];
      code -= count;
      offset += count;
    }
    throw "INVALID_IMAGE";
  }
}

interface Component {
  x: number;
  y: number;
  q: number;
  // -1 means unseen, 0 means the final bit plane was received.
  planes: Int8Array;
  nonzero?: Uint8Array;
}
export class Entropy {
  tables = new Map<number, Huffman>();
  quant = new Set<number>();
  components = new Map<number, Component>();
  add(id: number, x: number, y: number, q: number) {
    this.components.set(id, { x, y, q, planes: new Int8Array(64).fill(-1) });
  }
  finish() {
    for (const c of this.components.values())
      check(c.planes.every((p) => p === 0));
  }
  scan(
    data: Uint8Array,
    start: number,
    header: Uint8Array,
    w: number,
    h: number,
    progressive: boolean,
    interval: number,
  ) {
    const bits = new Bits(data, start);
    const all = [...this.components.values()];
    const maxX = Math.max(...all.map((c) => c.x)),
      maxY = Math.max(...all.map((c) => c.y));
    check(
      all.reduce((n, c) => n + c.x * c.y, 0) <= 10 &&
        all.every((c) => maxX % c.x === 0 && maxY % c.y === 0),
      "UNSUPPORTED_FORMAT",
    );
    const [ss, se, approx] = header.subarray(-3);
    const high = approx >> 4,
      low = approx & 15;
    const interleaved = header[0] > 1;
    const channels = [];
    let units = Math.ceil(w / (8 * maxX)) * Math.ceil(h / (8 * maxY));
    for (let j = 1; j <= header[0] * 2; j += 2) {
      const c = this.components.get(header[j])!;
      check(this.quant.has(c.q));
      if (!interleaved)
        units =
          Math.ceil((w * c.x) / (8 * maxX)) * Math.ceil((h * c.y) / (8 * maxY));
      if (ss > 0) check(c.planes[0] >= 0);
      for (let k = ss; k <= se; k++) {
        check(c.planes[k] === (high ? high : -1));
        c.planes[k] = low;
      }
      const spec = header[j + 1];
      const dc = this.tables.get(spec >> 4),
        ac = this.tables.get(16 + (spec & 15));
      if (!ss && !high) check(dc);
      if (se) check(ac);
      if (progressive && ss && !c.nonzero)
        c.nonzero = new Uint8Array(units * 8);
      channels.push({
        dc,
        ac,
        blocks: interleaved ? c.x * c.y : 1,
        map: c.nonzero,
      });
    }
    let eob = 0,
      nextRestart = 0;
    for (let unit = 0; unit < units; unit++) {
      if (interval && unit && unit % interval === 0) {
        check(!eob);
        bits.restart(nextRestart++);
      }
      for (const { dc, ac, blocks, map } of channels) {
        for (let block = 0; block < blocks; block++) {
          if (ss === 0) {
            const size = high ? 1 : dc!.decode(bits);
            check(size <= 11);
            bits.read(size);
          }
          if (!se) continue;
          let k = ss || 1;
          const base = unit * 8;
          while (k <= se) {
            if (eob) {
              // Even an end-of-band run carries correction bits for existing ACs.
              if (high)
                for (; k <= se; k++)
                  if (map![base + (k >> 3)] & (1 << (k & 7))) bits.read(1);
              eob--;
              break;
            }
            const symbol = ac!.decode(bits),
              size = symbol & 15;
            let zeros = symbol >> 4;
            if (!size && zeros < 15) {
              check(progressive || zeros === 0);
              eob = (1 << zeros) + bits.read(zeros);
              continue;
            }
            check(high ? size <= 1 : size <= 10);
            if (size) bits.read(size);
            // A ZRL consumes exactly 16 still-zero positions. A nonzero symbol
            // consumes its run followed by one newly significant coefficient.
            for (; ; k++) {
              check(k <= se);
              const index = base + (k >> 3),
                mask = 1 << (k & 7);
              if (high && map![index] & mask) {
                bits.read(1);
                continue;
              }
              if (zeros-- === 0) {
                if (size && map) map[index] |= mask;
                k++;
                break;
              }
            }
          }
        }
      }
    }
    check(!eob);
    bits.align();
    check(data[bits.pos] === 255);
    return bits.pos;
  }
}
