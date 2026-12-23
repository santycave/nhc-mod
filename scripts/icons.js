#!/usr/bin/env node
// The app's icons, all made from one picture: public/applogo.png (NHCmod's logo).
//
//   node scripts/icons.js [--android]
//     build/nhcmod.ico: the Windows executable's icon (taskbar, Explorer, shortcuts), with
//       every size Windows asks for, from 16 to 256 px (made by the dist scripts).
//     --android: also android/app/src/main/res/mipmap-*/ic_launcher*.png, the Android launcher
//       icons (made by android:sync; they are kept in the repository).
// The window icon (Windows and Linux) and the favicon use applogo.png itself (package.json
// "window.icon", index.html).
//
// The logo is only scaled (and centered on a transparent square when it is not square): never
// redrawn. Plain Node (zlib), so it runs the same on Windows, Linux and in CI.
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
// Launcher icon (48 dp) and adaptive icon foreground (108 dp, the logo inside its 66 dp safe zone).
const ANDROID_DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// { width, height, data: RGBA bytes } from a PNG file (any color type, 1-16 bits, not interlaced).
export function decodePng(file) {
  if (!file.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("Not a PNG file");
  let offset = 8, header = null, palette = null, transparency = null;
  const idat = [];
  while (offset < file.length) {
    const length = file.readUInt32BE(offset);
    const type = file.toString("latin1", offset + 4, offset + 8);
    const body = file.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colorType: body[9], interlace: body[12] };
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") transparency = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
  }
  if (!header) throw new Error("The PNG has no header");
  const { width, height, depth, colorType, interlace } = header;
  if (interlace) throw new Error("Interlaced PNGs are not supported: save the logo again without interlacing");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`Unknown PNG color type ${colorType}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const lines = Buffer.alloc(stride * height);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = previous[x], c = x >= bpp ? previous[x - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`Bad PNG filter ${filter}`);
      line[x] = (line[x] + add) & 0xff;
    }
    line.copy(lines, y * stride);
    previous = line;
  }
  // The stored value of pixel x, channel ch, line y (0 .. 2^depth - 1), and that value as 0-255.
  const max = (1 << depth) - 1;
  const value = (y, x, ch) => {
    const index = x * channels + ch;
    if (depth === 8) return lines[y * stride + index];
    if (depth === 16) return lines.readUInt16BE(y * stride + index * 2);
    const bit = index * depth;
    return (lines[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
  };
  const to8 = (v) => Math.round((v * 255) / max);
  // tRNS of gray and RGB images: the one color that is transparent.
  const key = transparency && (colorType === 0 || colorType === 2)
    ? Array.from({ length: colorType === 0 ? 1 : 3 }, (_, i) => transparency.readUInt16BE(i * 2))
    : null;
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let rgb, alpha = 255;
      if (colorType === 3) {
        const i = value(y, x, 0);
        rgb = [palette[i * 3], palette[i * 3 + 1], palette[i * 3 + 2]];
        if (transparency && i < transparency.length) alpha = transparency[i];
      } else {
        const color = colorType === 0 || colorType === 4 ? [value(y, x, 0)] : [value(y, x, 0), value(y, x, 1), value(y, x, 2)];
        rgb = color.length === 1 ? [to8(color[0]), to8(color[0]), to8(color[0])] : color.map(to8);
        if (colorType === 4 || colorType === 6) alpha = to8(value(y, x, color.length));
        else if (key && key.every((k, i) => k === color[i])) alpha = 0;
      }
      data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = alpha;
    }
  }
  return { width, height, data };
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

export function encodePng({ width, height, data }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per sample
  header[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// Weights of the source pixels covering each target pixel (area average when shrinking, linear
// when enlarging).
function weights(from, to) {
  const scale = from / to;
  return Array.from({ length: to }, (_, i) => {
    const list = [];
    if (scale >= 1) {
      const start = i * scale, end = start + scale;
      for (let s = Math.floor(start); s < Math.min(from, Math.ceil(end)); s++) {
        const w = Math.min(end, s + 1) - Math.max(start, s);
        if (w > 0) list.push([s, w / scale]);
      }
    } else {
      const center = (i + 0.5) * scale - 0.5;
      const s = Math.max(0, Math.min(from - 1, Math.floor(center)));
      const t = Math.max(0, Math.min(1, center - s));
      list.push([s, 1 - t]);
      if (s + 1 < from) list.push([s + 1, t]);
      else list[0][1] = 1;
    }
    return list;
  });
}

// The image scaled to size x size, centered on a transparent square (with `padding` of the size
// left empty around it). Premultiplied alpha, so transparent edges don't turn dark.
export function resizeSquare(image, size, padding = 0) {
  const inner = size - 2 * Math.round(padding * size);
  const scale = inner / Math.max(image.width, image.height);
  const w = Math.max(1, Math.round(image.width * scale)), h = Math.max(1, Math.round(image.height * scale));
  const wx = weights(image.width, w), wy = weights(image.height, h);
  // Horizontal pass, premultiplied, as floats.
  const tmp = new Float64Array(w * image.height * 4);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [sx, k] of wx[x]) {
        const o = (y * image.width + sx) * 4, alpha = image.data[o + 3] / 255;
        r += image.data[o] * alpha * k; g += image.data[o + 1] * alpha * k; b += image.data[o + 2] * alpha * k; a += alpha * k;
      }
      const t = (y * w + x) * 4;
      tmp[t] = r; tmp[t + 1] = g; tmp[t + 2] = b; tmp[t + 3] = a;
    }
  }
  const out = Buffer.alloc(size * size * 4);
  const ox = Math.floor((size - w) / 2), oy = Math.floor((size - h) / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [sy, k] of wy[y]) {
        const t = (sy * w + x) * 4;
        r += tmp[t] * k; g += tmp[t + 1] * k; b += tmp[t + 2] * k; a += tmp[t + 3] * k;
      }
      const o = ((oy + y) * size + ox + x) * 4;
      if (a > 0) {
        out[o] = Math.round(Math.min(255, r / a)); out[o + 1] = Math.round(Math.min(255, g / a)); out[o + 2] = Math.round(Math.min(255, b / a));
      }
      out[o + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  return { width: size, height: size, data: out };
}

// An .ico holding one PNG per size (read by Windows Vista and later).
export function makeIco(pngs) {
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, png }, i) => {
    const e = 6 + i * 16;
    header[e] = size >= 256 ? 0 : size;
    header[e + 1] = size >= 256 ? 0 : size;
    header.writeUInt16LE(1, e + 4); // planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(png.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...pngs.map((p) => p.png)]);
}

function main(args) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const source = path.join(root, "public", "applogo.png");
  if (!fs.existsSync(source)) throw new Error(`Missing ${path.relative(root, source)}: put NHCmod's logo there (a PNG, ideally square and at least 256x256)`);
  const logo = decodePng(fs.readFileSync(source));
  if (logo.width < 256 || logo.height < 256) console.warn(`applogo.png is ${logo.width}x${logo.height}: the 256 px icon will be enlarged and look soft`);

  const ico = makeIco(ICO_SIZES.map((size) => ({ size, png: encodePng(resizeSquare(logo, size)) })));
  fs.mkdirSync(path.join(root, "build"), { recursive: true });
  fs.writeFileSync(path.join(root, "build", "nhcmod.ico"), ico);
  console.log(`build/nhcmod.ico: ${ICO_SIZES.join(", ")} px`);

  const res = path.join(root, "android", "app", "src", "main", "res");
  if (args.includes("--android") && fs.existsSync(res)) {
    for (const [density, factor] of Object.entries(ANDROID_DENSITIES)) {
      const dir = path.join(res, `mipmap-${density}`);
      fs.mkdirSync(dir, { recursive: true });
      const launcher = encodePng(resizeSquare(logo, Math.round(48 * factor)));
      fs.writeFileSync(path.join(dir, "ic_launcher.png"), launcher);
      fs.writeFileSync(path.join(dir, "ic_launcher_round.png"), launcher);
      fs.writeFileSync(path.join(dir, "ic_launcher_foreground.png"), encodePng(resizeSquare(logo, Math.round(108 * factor), 21 / 108)));
    }
    console.log("Android launcher icons: mipmap-mdpi ... mipmap-xxxhdpi");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
