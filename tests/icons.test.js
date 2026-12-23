import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import zlib from "node:zlib";
import { ICO_SIZES, decodePng, encodePng, makeIco, resizeSquare } from "../scripts/icons.js";

// A width x height RGBA image from fn(x, y) -> [r, g, b, a].
function image(width, height, fn) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(fn(x, y), (y * width + x) * 4);
  return { width, height, data };
}

test("a PNG survives encoding and decoding", () => {
  const img = image(7, 5, (x, y) => [x * 30, y * 50, 200, x === 0 ? 0 : 255]);
  assert.deepEqual(decodePng(encodePng(img)), img);
});

// A PNG of another color type, written by hand: palette with transparency, 4 bits per pixel.
function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  return out; // decodePng does not check CRCs
}
test("palette, gray and 16-bit PNGs are read as RGBA", () => {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = (w, h, depth, type) => { const b = Buffer.alloc(13); b.writeUInt32BE(w, 0); b.writeUInt32BE(h, 4); b[8] = depth; b[9] = type; return b; };
  // 3x1, palette, 4 bits: indexes 0, 1, 2; index 1 half transparent.
  const palette = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255]);
  const indexed = Buffer.concat([sig, chunk("IHDR", ihdr(3, 1, 4, 3)), chunk("PLTE", palette), chunk("tRNS", Buffer.from([255, 128])),
    chunk("IDAT", zlib.deflateSync(Buffer.from([0, 0x01, 0x20]))), chunk("IEND", Buffer.alloc(0))]);
  assert.deepEqual([...decodePng(indexed).data], [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255]);
  // 2x1, gray 16 bits with the Sub filter: 0x8000 then 0xffff (0x8000 + 0x7fff).
  const gray = Buffer.concat([sig, chunk("IHDR", ihdr(2, 1, 16, 0)),
    chunk("IDAT", zlib.deflateSync(Buffer.from([1, 0x80, 0x00, 0x7f, 0xff]))), chunk("IEND", Buffer.alloc(0))]);
  assert.deepEqual([...decodePng(gray).data], [128, 128, 128, 255, 255, 255, 255, 255]);
  assert.throws(() => decodePng(Buffer.from("not a png")), /Not a PNG/);
});

test("scaling keeps solid colors, averages areas and centers a non-square logo", () => {
  const red = image(64, 64, () => [200, 10, 10, 255]);
  const small = resizeSquare(red, 16);
  assert.equal(small.width, 16);
  for (let i = 0; i < small.data.length; i += 4) assert.deepEqual([...small.data.subarray(i, i + 4)], [200, 10, 10, 255]);
  // Half black, half white columns average to gray.
  const stripes = image(4, 4, (x) => (x % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  assert.deepEqual([...resizeSquare(stripes, 2).data.subarray(0, 4)], [128, 128, 128, 255]);
  // A transparent pixel does not darken its neighbour.
  const edge = image(2, 2, (x) => (x === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  assert.deepEqual([...resizeSquare(edge, 1).data], [255, 255, 255, 128]);
  // 4x2 into 4x4: the logo in the middle rows, transparent above and below.
  const wide = resizeSquare(image(4, 2, () => [1, 2, 3, 255]), 4);
  assert.equal(wide.data[3], 0);
  assert.equal(wide.data[(1 * 4) * 4 + 3], 255);
  // Enlarging works too.
  assert.deepEqual([...resizeSquare(image(1, 1, () => [9, 9, 9, 255]), 3).data.subarray(16, 20)], [9, 9, 9, 255]);
  // Padding leaves the border empty.
  const padded = resizeSquare(red, 10, 0.2);
  assert.equal(padded.data[3], 0);
  assert.equal(padded.data[(5 * 10 + 5) * 4 + 3], 255);
});

test("the .ico lists every size with its PNG", () => {
  const logo = image(300, 300, (x, y) => [x % 256, y % 256, 99, 255]);
  const pngs = ICO_SIZES.map((size) => ({ size, png: encodePng(resizeSquare(logo, size)) }));
  const ico = makeIco(pngs);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), ICO_SIZES.length);
  ICO_SIZES.forEach((size, i) => {
    const e = 6 + 16 * i;
    assert.equal(ico[e], size === 256 ? 0 : size);
    const png = ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8));
    const decoded = decodePng(png);
    assert.equal(decoded.width, size);
    assert.equal(decoded.height, size);
  });
});
