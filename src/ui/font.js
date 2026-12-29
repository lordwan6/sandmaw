// "Plaka" harflerinden çalışma anında küçük bir TrueType yazı tipi kurar ve belgeye ekler.
// Ağ isteği yoktur; başarısız olursa CSS'teki sistem yazı tipine düşülür.
import { lang } from '../i18n.js';

import { GLYPHS } from './glyphs.js';

export const DISPLAY_FAMILY = 'Sandmaw Plaka';

const SIDE = 3; // harf yanı boşluk (1/100 em)
const ASCENT = 900;
const DESCENT = 200;

class Writer {
  constructor() {
    this.bytes = [];
  }
  u8(v) {
    this.bytes.push(v & 255);
    return this;
  }
  u16(v) {
    this.bytes.push((v >> 8) & 255, v & 255);
    return this;
  }
  u32(v) {
    this.bytes.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    return this;
  }
  many16(...list) {
    for (const v of list) this.u16(v);
    return this;
  }
  ascii(text) {
    for (const ch of text) this.u8(ch.charCodeAt(0));
    return this;
  }
  pad4() {
    while (this.bytes.length % 4) this.bytes.push(0);
    return this;
  }
}

// Dış kontur saat yönünde (alan < 0), delik tersine.
function orient(flat, hole) {
  const pts = [];
  let area = 0;
  for (let i = 0; i < flat.length; i += 2) {
    const j = (i + 2) % flat.length;
    area += flat[i] * flat[j + 1] - flat[j] * flat[i + 1];
    pts.push([Math.round((flat[i] + SIDE) * 10), Math.round(flat[i + 1] * 10)]);
  }
  if (area > 0 !== !!hole) pts.reverse();
  return pts;
}

function buildTables() {
  const glyphs = [
    { advance: 500, contours: [orient([0, 0, 0, 70, 40, 70, 40, 0]), orient([5, 5, 5, 65, 35, 65, 35, 5], true)] },
    { advance: 210, contours: [] },
  ];
  const codes = new Map([[32, 1], [0xa0, 1]]);

  for (const [char, g] of Object.entries(GLYPHS)) {
    const gid = glyphs.length;
    glyphs.push({
      advance: (g.w + SIDE * 2) * 10,
      contours: [...g.o.map((c) => orient(c)), ...(g.h || []).map((c) => orient(c, true))],
    });
    codes.set(char.codePointAt(0), gid);
    const lower = char.toLocaleLowerCase('tr-TR');
    if (lower.length === 1 && lower !== char) codes.set(lower.codePointAt(0), gid);
  }
  if (lang === 'en') codes.set(105, codes.get(73)); // İngilizcede küçük i noktasız I ile çizilir
  codes.set(0x2019, codes.get(39));

  let maxPoints = 0;
  let maxContours = 0;
  let xMin = 0;
  let yMin = 0;
  let xMax = 0;
  let yMax = 0;
  const glyf = new Writer();
  const loca = new Writer();
  const hmtx = new Writer();

  for (const g of glyphs) {
    loca.u32(glyf.bytes.length);
    const pts = g.contours.flat();
    if (!pts.length) {
      hmtx.many16(g.advance, 0);
      continue;
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    xMin = Math.min(xMin, box[0]);
    yMin = Math.min(yMin, box[1]);
    xMax = Math.max(xMax, box[2]);
    yMax = Math.max(yMax, box[3]);
    maxPoints = Math.max(maxPoints, pts.length);
    maxContours = Math.max(maxContours, g.contours.length);
    hmtx.many16(g.advance, box[0]);

    glyf.u16(g.contours.length).many16(...box);
    let end = -1;
    for (const c of g.contours) glyf.u16((end += c.length));
    glyf.u16(0);
    pts.forEach((_, i) => glyf.u8(i === 0 ? 0x41 : 0x01)); // eğri üstünde, örtüşme serbest
    let prev = 0;
    for (const p of pts) {
      glyf.u16(p[0] - prev);
      prev = p[0];
    }
    prev = 0;
    for (const p of pts) {
      glyf.u16(p[1] - prev);
      prev = p[1];
    }
    glyf.pad4();
  }
  loca.u32(glyf.bytes.length);

  const sorted = [...codes.entries()].sort((a, b) => a[0] - b[0]);
  const segCount = sorted.length + 1;
  const log = Math.floor(Math.log2(segCount));
  const range = 2 * 2 ** log;
  const cmap = new Writer().many16(0, 1, 3, 1).u32(12);
  cmap.many16(4, 16 + segCount * 8, 0, segCount * 2, range, log, segCount * 2 - range);
  for (const [code] of sorted) cmap.u16(code);
  cmap.many16(0xffff, 0);
  for (const [code] of sorted) cmap.u16(code);
  cmap.u16(0xffff);
  for (const [code, gid] of sorted) cmap.u16(gid - code);
  cmap.u16(1);
  for (let i = 0; i < segCount; i++) cmap.u16(0);

  const head = new Writer().u32(0x00010000).u32(0x00010000).u32(0).u32(0x5f0f3cf5).many16(0x000b, 1000);
  head.u32(0).u32(0).u32(0).u32(0).many16(xMin, yMin, xMax, yMax, 0, 8, 2, 1, 0);

  const advanceMax = Math.max(...glyphs.map((g) => g.advance));
  const hhea = new Writer().u32(0x00010000).many16(ASCENT, -DESCENT, 0, advanceMax, xMin, 0, xMax, 1, 0, 0);
  hhea.many16(0, 0, 0, 0, 0, glyphs.length);

  const maxp = new Writer().u32(0x00010000).many16(glyphs.length, maxPoints, maxContours, 0, 0, 2);
  maxp.many16(0, 0, 0, 0, 0, 0, 0, 0);

  const os2 = new Writer().many16(4, 500, 800, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0);
  for (let i = 0; i < 10; i++) os2.u8(0);
  os2.u32(5).u32(0).u32(0).u32(0).ascii('KMKR');
  os2.many16(0x40, sorted[0][0], sorted[sorted.length - 1][0], ASCENT, -DESCENT, 0, ASCENT, DESCENT);
  os2.u32(0x11).u32(0).many16(700, 700, 0, 32, 1);

  const post = new Writer().u32(0x00030000).u32(0).many16(-100, 50).u32(0).u32(0).u32(0).u32(0).u32(0);

  const names = [[1, DISPLAY_FAMILY], [2, 'Regular'], [3, 'Sandmaw Plaka 1'], [4, DISPLAY_FAMILY], [6, 'SandmawPlaka']];
  const name = new Writer().many16(0, names.length, 6 + names.length * 12);
  const strings = new Writer();
  for (const [id, text] of names) {
    name.many16(3, 1, 0x409, id, text.length * 2, strings.bytes.length);
    for (const ch of text) strings.u16(ch.charCodeAt(0));
  }
  name.bytes.push(...strings.bytes);

  return { 'OS/2': os2, cmap, glyf, head, hhea, hmtx, loca, maxp, name, post };
}

export function buildFontBuffer() {
  const tables = Object.entries(buildTables());
  const log = Math.floor(Math.log2(tables.length));
  const range = 16 * 2 ** log;
  const out = new Writer().u32(0x00010000).many16(tables.length, range, log, tables.length * 16 - range);
  let offset = 12 + tables.length * 16;
  const body = [];
  for (const [tag, table] of tables) {
    const length = table.bytes.length;
    table.pad4();
    let sum = 0;
    for (let i = 0; i < table.bytes.length; i += 4) {
      const b = table.bytes;
      sum = (sum + (((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0)) >>> 0;
    }
    out.ascii(tag).u32(sum).u32(offset).u32(length);
    offset += table.bytes.length;
    body.push(table.bytes);
  }
  const bytes = new Uint8Array(offset);
  bytes.set(out.bytes, 0);
  let at = out.bytes.length;
  for (const b of body) {
    bytes.set(b, at);
    at += b.length;
  }
  return bytes.buffer;
}

let installed = false;
export function installDisplayFont() {
  if (installed || typeof FontFace === 'undefined' || !document.fonts) return;
  installed = true;
  try {
    const face = new FontFace(DISPLAY_FAMILY, buildFontBuffer());
    document.fonts.add(face);
    face.load().catch((error) => console.warn('Sandmaw yazı tipi yüklenemedi, sistem yazısı kullanılacak.', error));
  } catch (error) {
    console.warn('Sandmaw yazı tipi kurulamadı, sistem yazısı kullanılacak.', error);
  }
}
