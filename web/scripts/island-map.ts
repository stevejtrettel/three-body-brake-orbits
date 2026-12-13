// The quasiperiodic page's map of the island at masses 2, 3, 4, cut from the escape run's picture.
//   node scripts/island-map.ts   →  data/island/island-234.png
//
// Source: data/island/2-3-4-sweep-15x-anosova-black.png (4671 × 3553, 1 bit), the black region of the
// escape-time picture of the paper's figure "island times": black where no body was seen to escape.
// Its pixel (i, j) is the start (x, y) with i = −2248.1 + 63004.3 x, j = 3550.4 − 63005.7 y.
//
// What this does:
//   1. finds the connected pieces of black (pixels touching by a side or a corner);
//   2. keeps the pieces of at least MIN_PIECE pixels, and makes every other black pixel white;
//   3. cuts out the rectangle WINDOW around what is kept and writes it, 1 bit per pixel.
// It prints the pieces kept, how much was removed, and the frame of the picture it wrote.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";

const MIN_PIECE = 100;
const WINDOW = { x0: 0.0625, x1: 0.089, y1: 0.0425 }; // and down to the picture's bottom edge, y = 0
const I0 = -2248.1, SX = 63004.3, J0 = 3550.4, SY = 63005.7;
const DIR = fileURLToPath(new URL("../data/island/", import.meta.url));

/** A 1-bit grayscale PNG (not interlaced) as a mask: 1 where the pixel is black. */
function read1bit(path: string): { W: number; H: number; black: Uint8Array } {
  const d = readFileSync(path), idat: Buffer[] = [];
  let p = 8, W = 0, H = 0;
  while (p < d.length) {
    const n = d.readUInt32BE(p), type = d.toString("latin1", p + 4, p + 8), body = d.subarray(p + 8, p + 8 + n);
    p += 12 + n;
    if (type === "IHDR") { W = body.readUInt32BE(0); H = body.readUInt32BE(4); if (body[8] !== 1 || body[9] !== 0 || body[12] !== 0) throw new Error("not a 1-bit gray PNG"); }
    else if (type === "IDAT") idat.push(body);
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = (W + 7) >> 3, black = new Uint8Array(W * H);
  let prev = new Uint8Array(stride), q = 0;
  for (let y = 0; y < H; y++) {
    const filter = raw[q]!, line = new Uint8Array(raw.subarray(q + 1, q + 1 + stride));
    q += 1 + stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= 1 ? line[i - 1]! : 0, b = prev[i]!, c = i >= 1 ? prev[i - 1]! : 0;
      if (filter === 1) line[i] = (line[i]! + a) & 255;
      else if (filter === 2) line[i] = (line[i]! + b) & 255;
      else if (filter === 3) line[i] = (line[i]! + ((a + b) >> 1)) & 255;
      else if (filter === 4) { const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c); line[i] = (line[i]! + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
    }
    for (let x = 0; x < W; x++) black[y * W + x] = (line[x >> 3]! >> (7 - (x & 7))) & 1 ? 0 : 1;
    prev = line;
  }
  return { W, H, black };
}

/** Write a mask (1 = black) as a 1-bit grayscale PNG. */
function write1bit(path: string, W: number, H: number, black: Uint8Array): void {
  const stride = (W + 7) >> 3, raw = Buffer.alloc(H * (stride + 1), 0);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!black[y * W + x]) raw[y * (stride + 1) + 1 + (x >> 3)]! |= 128 >> (x & 7);
  const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const chunk = (type: string, body: Uint8Array) => {
    const b = Buffer.alloc(12 + body.length);
    b.writeUInt32BE(body.length, 0); b.write(type, 4, "latin1"); b.set(body, 8);
    let c = 0xffffffff;
    for (let i = 4; i < 8 + body.length; i++) c = CRC[(c ^ b[i]!) & 255]! ^ (c >>> 8);
    b.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + body.length);
    return b;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(W, 0); header.writeUInt32BE(H, 4); header[8] = 1; header[9] = 0;
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array())]));
}

const { W, H, black } = read1bit(`${DIR}2-3-4-sweep-15x-anosova-black.png`);

// 1. Connected pieces.
const piece = new Int32Array(W * H), stack = new Int32Array(W * H);
const pieces: { n: number; i0: number; i1: number; j0: number; j1: number }[] = [];
for (let p = 0; p < W * H; p++) {
  if (!black[p] || piece[p]) continue;
  const id = pieces.length + 1, info = { n: 0, i0: W, i1: 0, j0: H, j1: 0 };
  let top = 0;
  stack[top++] = p; piece[p] = id;
  while (top) {
    const q = stack[--top]!, i = q % W, j = (q - i) / W;
    info.n++; info.i0 = Math.min(info.i0, i); info.i1 = Math.max(info.i1, i); info.j0 = Math.min(info.j0, j); info.j1 = Math.max(info.j1, j);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const a = i + di, b = j + dj;
      if (a < 0 || a >= W || b < 0 || b >= H) continue;
      const r = b * W + a;
      if (black[r] && !piece[r]) { piece[r] = id; stack[top++] = r; }
    }
  }
  pieces.push(info);
}

// 2. Keep the large pieces.
const X = (i: number) => (i - I0) / SX, Y = (j: number) => (J0 - j) / SY;
const kept = pieces.map((c, k) => ({ ...c, id: k + 1 })).filter((c) => c.n >= MIN_PIECE).sort((a, b) => b.n - a.n);
const keep = new Uint8Array(pieces.length + 1);
for (const c of kept) keep[c.id] = 1;
let all = 0, left = 0;
for (let p = 0; p < W * H; p++) if (black[p]) { all++; if (keep[piece[p]!]) left++; else black[p] = 0; }
console.log(`black pixels: ${all} in ${pieces.length} pieces; kept ${left} in ${kept.length} pieces of at least ${MIN_PIECE}; removed ${all - left} (${((100 * (all - left)) / all).toFixed(2)} %)`);
for (const c of kept) console.log(`  ${String(c.n).padStart(8)} px   x ${X(c.i0).toFixed(4)} … ${X(c.i1).toFixed(4)}   y ${Math.max(0, Y(c.j1)).toFixed(4)} … ${Y(c.j0).toFixed(4)}`);

// 3. Cut out the window.
const a0 = Math.round(I0 + SX * WINDOW.x0), a1 = Math.round(I0 + SX * WINDOW.x1), b0 = Math.round(J0 - SY * WINDOW.y1), b1 = H - 1; // to the picture's last row (y = 0 is 2.6 rows above it)
const w = a1 - a0 + 1, h = b1 - b0 + 1, out = new Uint8Array(w * h);
let outside = 0;
for (let p = 0; p < W * H; p++) if (black[p]) { const i = p % W, j = (p - i) / W; if (i < a0 || i > a1 || j < b0 || j > b1) outside++; else out[(j - b0) * w + (i - a0)] = 1; }
if (outside) throw new Error(`${outside} kept pixels fall outside the window`);
write1bit(`${DIR}island-234.png`, w, h, out);
console.log(`wrote data/island/island-234.png, ${w} × ${h}: pixel (i, j) = (${(I0 - a0).toFixed(1)} + ${SX} x, ${(J0 - b0).toFixed(1)} − ${SY} y)`);
