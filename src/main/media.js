'use strict';

// LcinoCare — makes smaller copies of pictures and MP3s from videos, using
// macOS's own sips and afconvert plus an MP3 encoder. Every function writes a
// new file and never touches the original.

const { execFile, spawn } = require('child_process');
const fsp = require('fs/promises');
const path = require('path');

const WORKER = path.join(__dirname, 'mediaworker.js');
const KBPS = 192;
const VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v']); // what macOS can take sound from

function run(cmd, args, onChild = () => {}) {
  return new Promise((resolve, reject) => {
    onChild(execFile(cmd, args, { maxBuffer: 4e6 }, (err, out, stderr) => {
      onChild(null);
      if (err) reject(new Error(String(stderr || err.message).trim())); else resolve(out);
    }));
  });
}

function worker(args, { onChild = () => {}, onLine = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WORKER, ...args], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    onChild(child);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; const l = String(d).trim().split('\n').pop(); if (l) onLine(l); });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => { onChild(null); if (code === 0) resolve(out.trim()); else reject(new Error(err.trim() || 'Could not convert this file.')); });
  });
}

async function imageInfo(file, onChild) {
  const out = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', '-g', 'format', file], onChild);
  const get = (k) => (out.match(new RegExp(`${k}: (.+)`)) || [])[1];
  return { width: Number(get('pixelWidth')), height: Number(get('pixelHeight')), alpha: get('hasAlpha') === 'yes', format: get('format') };
}

// Can this picture be shrunk without losing something besides fine detail?
async function canShrink(file, onChild) {
  const info = await imageInfo(file, onChild);
  if (!info.width || !info.height) return false;
  const h = await fsp.open(file, 'r');
  let head;
  try { head = (await h.read(Buffer.alloc(262144), 0, 262144, 0)).buffer.toString('latin1'); } finally { await h.close(); }
  if (info.format === 'jpeg') return !head.includes('hdrgm'); // HDR photos would lose their HDR layer
  if (info.format === 'png') return !head.includes('acTL') && (!info.alpha || await worker(['opaque', file], { onChild }) === 'yes');
  return false;
}

// Write a smaller JPEG with the same number of pixels.
async function shrink(from, to, onChild) {
  const a = await imageInfo(from, onChild);
  await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', a.format === 'png' ? '88' : '80', from, '--out', to], onChild);
  const b = await imageInfo(to, onChild);
  if (b.format !== 'jpeg' || a.width !== b.width || a.height !== b.height) throw new Error('The smaller copy did not come out right.');
  return (await fsp.stat(to)).size;
}

// Length and channels of a file's sound, or null if macOS finds none.
async function soundInfo(file, onChild) {
  let out;
  try { out = await run('/usr/bin/afinfo', [file], onChild); } catch { return null; }
  const seconds = Number((out.match(/estimated duration: ([\d.]+)/) || [])[1]);
  const channels = Number((out.match(/Data format:\s+(\d+) ch/) || [])[1]);
  return seconds > 0 && channels > 0 ? { seconds, channels } : null;
}

const mp3Size = (seconds) => Math.round(seconds * KBPS * 125);
const wavSize = (seconds) => Math.round(seconds * 44100 * 4);

async function toMp3(from, to, tmpWav, { onChild, onProgress = () => {} } = {}) {
  const src = await soundInfo(from, onChild);
  if (!src) throw new Error('This video has no sound.');
  const channels = Math.min(2, src.channels);
  await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@44100', '-c', String(channels), ...(src.channels > 2 ? ['--mix'] : []), from, tmpWav], onChild);
  onProgress(0.15);
  await worker(['mp3', tmpWav, to, String(KBPS)], { onChild, onLine: (l) => onProgress(0.15 + 0.85 * Number(l)) });
  const made = await soundInfo(to, onChild);
  if (!made || Math.abs(made.seconds - src.seconds) > Math.max(1, src.seconds * 0.01)) throw new Error('The MP3 did not come out right.');
  return (await fsp.stat(to)).size;
}

module.exports = { VIDEO_EXTS, canShrink, shrink, soundInfo, toMp3, mp3Size, wavSize };
