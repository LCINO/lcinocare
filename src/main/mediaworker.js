'use strict';

// Heavy byte work for media.js, run in its own process so the app stays smooth
// and Stop can end it at once.
//   mp3 <in.wav> <out.mp3> <kbps>   prints progress from 0 to 1, a line each
//   opaque <in.png>                 prints "yes" when nothing is see-through

const fs = require('fs');
const zlib = require('zlib');

async function mp3(input, output, kbps) {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const fd = fs.openSync(input, 'r');
  const out = fs.openSync(output, 'wx');
  const size = fs.fstatSync(fd).size;
  const head = Buffer.alloc(24);
  let channels = 0;
  let rate = 0;
  let pos = 12; // after "RIFF....WAVE"
  let left = 0;
  while (pos + 8 <= size) {
    fs.readSync(fd, head, 0, 24, pos);
    const id = head.toString('latin1', 0, 4);
    const len = head.readUInt32LE(4);
    if (id === 'fmt ') { channels = head.readUInt16LE(10); rate = head.readUInt32LE(12); }
    pos += 8;
    if (id === 'data') { left = Math.min(len, size - pos); break; }
    pos += len + (len % 2);
  }
  if (!left || !channels || channels > 2) throw new Error('No sound found.');
  const enc = new Mp3Encoder(channels, rate, kbps);
  const frame = 1152;
  const buf = Buffer.alloc(frame * 200 * channels * 2);
  const total = left;
  while (left > 0) {
    const n = fs.readSync(fd, buf, 0, Math.min(buf.length, left), pos);
    if (!n) break;
    pos += n; left -= n;
    const samples = Math.floor(n / 2 / channels);
    const ch = Array.from({ length: channels }, () => new Int16Array(samples));
    for (let i = 0; i < samples; i++) for (let c = 0; c < channels; c++) ch[c][i] = buf.readInt16LE((i * channels + c) * 2);
    for (let i = 0; i < samples; i += frame) {
      const part = ch.map((x) => x.subarray(i, i + frame));
      fs.writeSync(out, enc.encodeBuffer(part[0], part[1]));
    }
    process.stdout.write(`${(1 - left / total).toFixed(4)}\n`);
  }
  fs.writeSync(out, enc.flush());
  fs.fsyncSync(out);
  fs.closeSync(out);
}

// Many PNGs, screenshots above all, carry an alpha channel that is never used.
// Anything unusual is reported as see-through, so it is left alone.
function opaque(file) {
  const b = fs.readFileSync(file);
  let ihdr = null;
  const idat = [];
  for (let p = 8; p + 8 <= b.length;) {
    const len = b.readUInt32BE(p);
    const type = b.toString('latin1', p + 4, p + 8);
    const data = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') ihdr = data;
    if (type === 'tRNS' || type === 'acTL') return false; // see-through colour, or animated
    if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const [w, h, depth, color, interlace] = [ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), ihdr[8], ihdr[9], ihdr[12]];
  if (color === 0 || color === 2 || color === 3) return true;
  if (interlace || depth < 8 || w * h > 80e6) return false;
  const step = depth / 8;
  const bpp = (color === 6 ? 4 : 2) * step;
  const stride = w * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const at = y * (stride + 1);
    const filter = raw[at];
    const row = raw.subarray(at + 1, at + 1 + stride);
    // Only the alpha bytes matter, and each depends only on other alpha bytes.
    for (let k = bpp - step; k < stride; k += bpp) {
      for (let s = k; s < k + step; s++) {
        const l = s >= bpp ? row[s - bpp] : 0;
        const u = prev[s];
        let add = 0;
        if (filter === 1) add = l;
        else if (filter === 2) add = u;
        else if (filter === 3) add = (l + u) >> 1;
        else if (filter === 4) {
          const c = s >= bpp ? prev[s - bpp] : 0;
          const e = l + u - c;
          const [dl, du, dc] = [Math.abs(e - l), Math.abs(e - u), Math.abs(e - c)];
          add = dl <= du && dl <= dc ? l : du <= dc ? u : c;
        }
        row[s] = (row[s] + add) & 255;
        if (row[s] !== 255) return false;
      }
    }
    prev = row;
  }
  return true;
}

const [job, ...args] = process.argv.slice(2);
Promise.resolve()
  .then(() => (job === 'mp3' ? mp3(args[0], args[1], Number(args[2])) : process.stdout.write(opaque(args[0]) ? 'yes' : 'no')))
  .catch((err) => { process.stderr.write(String((err && err.message) || err)); process.exitCode = 1; });
