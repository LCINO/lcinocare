'use strict';

// File Therapy moves people's own files, so these tests are about what it must
// never do. Everything happens in a throwaway home folder. The between-drives
// tests mount a small scratch disk image.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcinocare-ft-')));
const HOME = path.join(BASE, 'home');
fs.mkdirSync(HOME);
process.env.HOME = HOME; // set before requiring the module
const { create } = require('../src/main/filetherapy');

const OLD = new Date(Date.now() - 86400000);
let n = 0;
// A fresh home folder and engine for each test.
function setup() {
  const home = path.join(HOME, `h${++n}`);
  for (const d of ['Downloads', 'Desktop', 'Documents']) fs.mkdirSync(path.join(home, d), { recursive: true });
  const binned = path.join(home, 'bin');
  fs.mkdirSync(binned);
  const opts = {
    home,
    dataDir: path.join(home, 'data'),
    volumesDir: path.join(BASE, 'Volumes'),
    trash: async (p) => fs.renameSync(p, path.join(binned, `${fs.readdirSync(binned).length}-${path.basename(p)}`))
  };
  const H = (...p) => path.join(home, ...p);
  const put = (rel, content = rel, when = OLD) => {
    fs.mkdirSync(path.dirname(H(rel)), { recursive: true });
    fs.writeFileSync(H(rel), content);
    fs.utimesSync(H(rel), when, when);
    return H(rel);
  };
  const read = (rel) => fs.readFileSync(H(rel), 'utf8');
  return { ft: create(opts), opts, H, put, read, binned };
}
// Every file under a folder with its contents, ignoring our own data.
function snapshot(dir, base = dir, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (dir === base && ['data', 'bin'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) snapshot(p, base, out);
    else out[path.relative(base, p)] = fs.readFileSync(p, 'utf8');
  }
  return out;
}
const all = async (ft) => (await ft.preview()).items.map((i) => i.id);

// ── organize ──────────────────────────────────────────────────────────────

test('sorts loose files by type and undo puts every one back', async () => {
  const { ft, put, H } = setup();
  put('Downloads/pic.JPG'); put('Downloads/clip.mp4'); put('Desktop/song.mp3');
  put('Documents/bill.pdf'); put('Desktop/note.txt'); put('Downloads/sheet.xlsx'); put('Downloads/app.dmg');
  const before = snapshot(H());
  const r = await ft.organize(await all(ft));
  assert.equal(r.moved, 7);
  assert.deepEqual(Object.keys(snapshot(H())).sort(), [
    'Documents/File Therapy/Archives & Installers/app.dmg', 'Documents/File Therapy/Audio/song.mp3',
    'Documents/File Therapy/Documents/sheet.xlsx', 'Documents/File Therapy/Images/pic.JPG',
    'Documents/File Therapy/PDFs/bill.pdf', 'Documents/File Therapy/Text/note.txt',
    'Documents/File Therapy/Videos/clip.mp4']);
  const u = await ft.undo(r.batchId);
  assert.equal(u.restored, 7);
  assert.deepEqual(snapshot(H()), before);
  assert.equal(fs.existsSync(H('Documents/File Therapy')), false, 'empty folders are cleared away');
  assert.equal((await ft.undo(r.batchId)).ok, false, 'cannot undo twice');
});

test('a preview changes nothing', async () => {
  const { ft, put, H } = setup();
  put('Downloads/a.pdf');
  const before = snapshot(H());
  await ft.preview(); await ft.findDuplicates(); await ft.overview();
  assert.deepEqual(snapshot(H()), before);
});

test('folders, projects, hidden, unfinished, secret and unknown files stay put', async () => {
  const { ft, put, H } = setup();
  put('Downloads/project/logo.png'); put('Downloads/.hidden.png');
  put('Downloads/movie.mp4.crdownload'); put('Downloads/film.mkv'); put('Downloads/film.mkv.part');
  put('Downloads/empty.pdf', ''); put('Downloads/saving.pdf', 'x', new Date());
  put('Downloads/secrets.txt'); put('Downloads/mystery.xyz');
  put('Desktop/package.json', '{}'); put('Desktop/readme.md');
  fs.symlinkSync(H('Downloads/project/logo.png'), H('Downloads/link.png'));
  const r = await ft.preview();
  assert.deepEqual(r.items, []);
  const why = Object.fromEntries(r.skipped.map((s) => [s.name, s.reason]));
  assert.equal(why['film.mkv'], 'downloading');
  assert.equal(why['saving.pdf'], 'downloading');
  assert.equal(why['secrets.txt'], 'protected');
  assert.equal(why['mystery.xyz'], 'unknown');
});

test('never overwrites: a taken name gets a number, and undo respects new files', async () => {
  const { ft, put, read } = setup();
  put('Downloads/a.pdf', 'from downloads'); put('Desktop/a.pdf', 'from desktop');
  put('Documents/File Therapy/PDFs/A.pdf', 'already here'); // same name on a case-insensitive disk
  const r = await ft.organize(await all(ft));
  assert.equal(r.moved, 2);
  assert.equal(read('Documents/File Therapy/PDFs/A.pdf'), 'already here');
  assert.deepEqual([read('Documents/File Therapy/PDFs/a 2.pdf'), read('Documents/File Therapy/PDFs/a 3.pdf')].sort(), ['from desktop', 'from downloads']);
  put('Downloads/a.pdf', 'newer download');
  const u = await ft.undo(r.batchId);
  assert.equal(u.restored, 2);
  assert.equal(read('Downloads/a.pdf'), 'newer download');
  assert.equal(read('Downloads/a 2.pdf'), 'from downloads');
  assert.equal(u.renamed.length, 1);
});

test('files that changed or vanished after the preview are left alone', async () => {
  const { ft, put, H, read } = setup();
  put('Downloads/a.pdf'); put('Downloads/b.pdf'); put('Downloads/c.pdf');
  const ids = await all(ft);
  fs.writeFileSync(H('Downloads/a.pdf'), 'edited');
  fs.unlinkSync(H('Downloads/b.pdf'));
  const r = await ft.organize(ids);
  assert.equal(r.moved, 1);
  assert.equal(r.failed.length, 2);
  assert.equal(read('Downloads/a.pdf'), 'edited');
});

test('only ids from the latest preview are accepted', async () => {
  const { ft, put, H } = setup();
  const p = put('Downloads/a.pdf');
  assert.equal((await ft.organize([p, '../../etc/passwd', 'nope'])).ok, false);
  const ids = await all(ft);
  ft.setSources({ downloads: false });
  assert.equal((await ft.organize(ids)).ok, false, 'changing settings voids the preview');
  assert.deepEqual((await ft.preview()).items, []);
  for (const bad of ['../../x', '', null, '1-zz']) assert.equal((await ft.undo(bad)).ok, false);
  assert.ok(fs.existsSync(H('Downloads/a.pdf')));
});

test('undo still works after an app restart, and moves back an edited file', async () => {
  const { ft, opts, put, H, read } = setup();
  put('Downloads/a.txt');
  await ft.organize(await all(ft));
  fs.writeFileSync(H('Documents/File Therapy/Text/a.txt'), 'edited later');
  const again = create(opts);
  assert.equal((await again.undo(again.history()[0].id)).restored, 1);
  assert.equal(read('Downloads/a.txt'), 'edited later');
});

test('Stop keeps what is done, and undo covers it', async () => {
  const { ft, put, H } = setup();
  for (let i = 0; i < 6; i++) put(`Downloads/f${i}.pdf`);
  const before = snapshot(H());
  const r = await ft.organize(await all(ft), (e) => { if (e.done === 2) ft.cancel(); });
  assert.equal(r.stopped, true);
  assert.ok(r.moved > 0 && r.moved < 6);
  await ft.undo(r.batchId);
  assert.deepEqual(snapshot(H()), before);
});

test('two jobs cannot run at once', async () => {
  const { ft, put } = setup();
  put('Downloads/a.pdf');
  const [a, b] = await Promise.all([ft.preview(), ft.preview()]);
  assert.deepEqual([a.ok, b.ok], [true, false]);
});

// ── duplicates ────────────────────────────────────────────────────────────

test('finds copies by content, keeps the best one, and undo rebuilds the rest', async () => {
  const { ft, put, H, binned } = setup();
  put('Downloads/report (1).pdf', 'same'); put('Downloads/report.pdf', 'same'); put('Desktop/other name.pdf', 'same');
  put('Downloads/lookalike.pdf', 'sama'); // same size, different content
  put('Downloads/folder/report.pdf', 'same'); // inside a folder: not ours
  const before = snapshot(H());
  const r = await ft.findDuplicates();
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].files.length, 3);
  assert.notEqual(r.groups[0].files[0].name, 'report (1).pdf');
  const res = await ft.removeDuplicates(r.groups[0].files.slice(1).map((f) => f.id));
  assert.equal(res.removed, 2);
  assert.equal(fs.readdirSync(binned).length, 2, 'extras went to the Trash');
  assert.ok(fs.existsSync(H('Downloads/lookalike.pdf')) && fs.existsSync(H('Downloads/folder/report.pdf')));
  assert.equal((await ft.undo(res.batchId)).restored, 2);
  assert.deepEqual(snapshot(H()), before);
});

test('never removes every copy, or a copy whose twin changed', async () => {
  const { ft, put, H, binned } = setup();
  put('Downloads/a.pdf', 'same'); put('Desktop/a.pdf', 'same');
  let g = (await ft.findDuplicates()).groups[0];
  assert.equal((await ft.removeDuplicates(g.files.map((f) => f.id))).ok, false);
  // the kept file is edited but keeps its size and date
  fs.writeFileSync(g.files[0].path, 'diff'); fs.utimesSync(g.files[0].path, OLD, OLD);
  const r = await ft.removeDuplicates([g.files[1].id]);
  assert.equal(r.removed, 0);
  assert.equal(fs.readdirSync(binned).length, 0);
  assert.ok(fs.existsSync(H('Downloads/a.pdf')) && fs.existsSync(H('Desktop/a.pdf')));
});

test('hard links are one file, not duplicates', async () => {
  const { ft, put, H } = setup();
  fs.linkSync(put('Downloads/a.pdf'), H('Downloads/b.pdf'));
  assert.deepEqual((await ft.findDuplicates()).groups, []);
});

test('undoing a removal finds the kept copy even after it was organized', async () => {
  const { ft, put, read } = setup();
  put('Downloads/a.pdf', 'same'); put('Desktop/a (1).pdf', 'same');
  const g = (await ft.findDuplicates()).groups[0];
  const res = await ft.removeDuplicates([g.files[1].id]);
  await ft.organize(await all(ft));
  assert.equal((await ft.undo(res.batchId)).restored, 1);
  assert.equal(read('Desktop/a (1).pdf'), 'same');
});

// ── rename ────────────────────────────────────────────────────────────────

const namer = require('../src/main/namer');

test('knows which names say nothing', () => {
  for (const n of ['untitled', 'Untitled 3', 'download (2)', 'IMG_2041', 'DSC00123', 'PXL_20260101_120000', 'Screenshot 2026-11-01 at 9.00.00\u202fAM',
    'WhatsApp Image 2026-03-02 at 10.11.12', '1699999999999', '3f2504e0-4f89-41d3-9a0c-0305e82c3301', 'd41d8cd98f00b204', 'x7Gk29sPq41Zt8b3', 'image copy', 'New Recording 4', 'videoplayback']) {
    assert.equal(namer.isVague(n), true, n);
  }
  for (const n of ['invoice March', 'Budget 2026', 'আমার নোট', 'photo of mum', 'CV_Anamul', 'Document for bank', 'video editing plan', 'Q3-report-final', 'imagine', 'decade']) {
    assert.equal(namer.isVague(n), false, n);
  }
});

test('names are always safe file names', () => {
  assert.equal(namer.cleanName('../../etc/passwd'), 'etc passwd');
  assert.equal(namer.cleanName('.hidden: a/b?'), 'hidden a b');
  assert.equal(namer.cleanName('  \u0000\n '), '');
  assert.equal(namer.cleanName('txt\u202egpj'), 'txt gpj');
  assert.ok(Buffer.byteLength(namer.cleanName('ক'.repeat(400), 400)) <= 200);
  const o = { category: 'pdfs', dateMs: OLD.getTime() };
  assert.equal(namer.suggest({ title: 'Microsoft Word - x.doc', lines: [{ text: 'INVOICE FOR MARCH', good: true }] }, o).name, 'Invoice For March');
  assert.equal(namer.suggest({ lines: [{ text: 'Avgvi †mvbvi', good: false }] }, o).why, 'date', 'gibberish is not used');
  assert.equal(namer.suggest(null, o).why, 'date');
  assert.equal(namer.suggest({ labels: ['liquid', 'water', 'animal'] }, o).why, 'date', 'vague guesses are not used');
});

// A stand-in reader, so these tests check the renaming and not Apple's models.
const named = (map) => async (files) => files.map((f) => ({ title: map[path.basename(f.path)] }));

test('renames in place, keeps the extension, never overwrites, and undo restores names', async () => {
  const { opts, put, H, read } = setup();
  const ft = create({ ...opts, readNames: named({ 'IMG_1.jpg': 'Beach day', 'IMG_2.jpg': 'Beach day', 'untitled.pdf': 'Report' }) });
  put('Downloads/IMG_1.jpg'); put('Downloads/IMG_2.jpg'); put('Desktop/untitled.pdf'); put('Downloads/Beach day.jpg', 'mine'); put('Downloads/good name.pdf');
  put('Downloads/project/IMG_3.jpg');
  const before = snapshot(H());
  const p = await ft.suggestNames();
  assert.deepEqual(snapshot(H()), before, 'suggesting changes nothing');
  assert.deepEqual(p.items.map((i) => i.suggested).sort(), ['Beach day 2', 'Beach day 3', 'Report']);
  const picks = p.items.map((i) => ({ id: i.id, name: i.name === 'untitled.pdf' ? '../../My: report.exe' : i.suggested }));
  const r = await ft.rename(picks);
  assert.equal(r.renamed, 3);
  assert.equal(read('Downloads/Beach day.jpg'), 'mine');
  assert.equal(read('Desktop/My report.exe.pdf'), 'Desktop/untitled.pdf', 'stays in its folder with its extension');
  assert.equal((await ft.undo(r.batchId)).restored, 3);
  assert.deepEqual(snapshot(H()), before);
});

test('rename leaves changed files alone and refuses empty names and unknown ids', async () => {
  const { opts, put, H, read } = setup();
  const ft = create({ ...opts, readNames: named({}) });
  put('Downloads/untitled.txt'); put('Downloads/IMG_1.jpg');
  const { items } = await ft.suggestNames();
  assert.equal((await ft.rename([{ id: 'x', name: 'a' }, null])).ok, false);
  fs.writeFileSync(H('Downloads/untitled.txt'), 'edited');
  const r = await ft.rename([{ id: items.find((i) => i.name === 'untitled.txt').id, name: 'New' }, { id: items.find((i) => i.name === 'IMG_1.jpg').id, name: ' / ' }]);
  assert.equal(r.renamed, 0);
  assert.equal(r.failed.length, 2);
  assert.equal(read('Downloads/untitled.txt'), 'edited');
  assert.deepEqual(ft.history(), []);
});

test('changing only the case of a name works', async () => {
  const { opts, put, H } = setup();
  const ft = create({ ...opts, readNames: named({}) });
  put('Downloads/untitled.txt');
  const { items } = await ft.suggestNames();
  const r = await ft.rename([{ id: items[0].id, name: 'Untitled' }]);
  assert.deepEqual(fs.readdirSync(H('Downloads')), ['Untitled.txt']);
  await ft.undo(r.batchId);
  assert.deepEqual(fs.readdirSync(H('Downloads')), ['untitled.txt']);
});

test('undo works whichever of Organize and Rename came first', async () => {
  for (const order of ['organize first', 'rename first']) {
    for (const undoFirst of [0, 1]) {
      const { opts, put, H } = setup();
      const ft = create({ ...opts, readNames: named({ 'IMG_1.jpg': 'Beach' }) });
      put('Downloads/IMG_1.jpg');
      const before = snapshot(H());
      const org = async () => (await ft.organize(await all(ft))).batchId;
      const ren = async () => (await ft.rename((await ft.suggestNames()).items.map((i) => ({ id: i.id, name: i.suggested })))).batchId;
      const steps = order === 'organize first' ? [org, ren] : [ren, org];
      const ids = [await steps[0](), await steps[1]()];
      assert.deepEqual(Object.keys(snapshot(H())), ['Documents/File Therapy/Images/Beach.jpg']);
      await ft.undo(ids[undoFirst]);
      if (undoFirst === 1) await ft.undo(ids[0]);
      assert.deepEqual(snapshot(H()), before, `${order}, undo #${undoFirst}`);
      assert.ok(ft.history().every((b) => b.left === 0), 'nothing is left to undo');
    }
  }
});

test('reads real names out of real files on this Mac', { timeout: 100000 }, async () => {
  const { ft, put, H } = setup();
  put('Downloads/untitled.txt', 'মিটিং নোট ডিসেম্বর\nকথা');
  put('Downloads/download.md', '# Quarterly sales report\n\nBody');
  put('Downloads/untitled.pdf', 'broken file');
  execFileSync('textutil', ['-convert', 'docx', H('Downloads/download.md'), '-output', H('Desktop/document.docx')]);
  fs.utimesSync(H('Desktop/document.docx'), OLD, OLD);
  const r = await ft.suggestNames();
  const got = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.equal(got['untitled.txt'].suggested, 'মিটিং নোট ডিসেম্বর');
  assert.equal(got['download.md'].suggested, 'Quarterly sales report');
  assert.match(got['document.docx'].suggested, /Quarterly sales report/);
  assert.equal(got['untitled.pdf'].why, 'date', 'an unreadable file does not stop the rest');
});

// ── shrink images and video to MP3 ────────────────────────────────────────

const MEDIA = path.join(BASE, 'media');
// A detailed 1200×900 photo and PNGs, drawn here so no sample files are needed.
function makeMedia() {
  if (fs.existsSync(MEDIA)) return;
  fs.mkdirSync(MEDIA);
  const zlib = require('zlib');
  const png = (alpha) => {
    const [w, h, bpp] = [1200, 900, alpha === null ? 3 : 4];
    const raw = Buffer.alloc((w * bpp + 1) * h);
    let seed = 7;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const at = y * (w * bpp + 1) + 1 + x * bpp;
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const noise = (seed >> 16) % 24;
      raw[at] = (x / 5 + noise) & 255; raw[at + 1] = (y / 4 + noise) & 255; raw[at + 2] = 120 + noise;
      if (bpp === 4) raw[at + 3] = x === 5 && y === 5 ? alpha : 255;
    }
    const chunk = (type, data) => {
      const b = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]);
      b.writeUInt32BE(data.length, 0); b.writeUInt32BE(zlib.crc32(b.subarray(4, -4)), b.length - 4);
      return b;
    };
    const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = bpp === 4 ? 6 : 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  };
  fs.writeFileSync(path.join(MEDIA, 'plain.png'), png(null));
  fs.writeFileSync(path.join(MEDIA, 'solid.png'), png(255));
  fs.writeFileSync(path.join(MEDIA, 'glass.png'), png(90));
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '100', path.join(MEDIA, 'plain.png'), '--out', path.join(MEDIA, 'photo.jpg')], { stdio: 'pipe' });
  // An .m4v holding 3 seconds of stereo sound.
  const wav = Buffer.alloc(44 + 44100 * 4 * 3);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(176400, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < 44100 * 3; i++) { const v = Math.round(Math.sin(i / 16) * 9000); wav.writeInt16LE(v, 44 + i * 4); wav.writeInt16LE(v, 46 + i * 4); }
  fs.writeFileSync(path.join(MEDIA, 's.wav'), wav);
  execFileSync('afconvert', ['-f', 'mp4f', '-d', 'aac', path.join(MEDIA, 's.wav'), path.join(MEDIA, 'clip.mp4')], { stdio: 'pipe' });
}
const sample = (n) => { makeMedia(); return fs.readFileSync(path.join(MEDIA, n)); };
const pixels = (p) => execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'format', p], { encoding: 'utf8' }).split('\n').slice(1).map((l) => l.trim().split(': ')[1]).filter(Boolean).join(' ');

test('shrinks pictures without changing their pixel size, and undo restores the exact originals', async () => {
  const { ft, put, H, binned } = setup();
  const p = put('Downloads/photo.jpg', sample('photo.jpg'));
  execFileSync('xattr', ['-w', 'com.apple.metadata:kMDItemFinderComment', 'mine', p]);
  put('Desktop/solid.png', sample('solid.png')); put('Desktop/solid.jpg', 'another file');
  put('Downloads/glass.png', sample('glass.png')); put('Downloads/tiny.jpg', 'x'); put('Downloads/fake.jpg', Buffer.alloc(400000, 1));
  put('Downloads/project/photo.jpg', sample('photo.jpg'));
  const before = snapshot(H());
  const f = await ft.findLarge();
  assert.deepEqual(snapshot(H()), before, 'looking changes nothing');
  assert.deepEqual(f.items.map((i) => [i.name, i.toJpg]).sort(), [['photo.jpg', false], ['solid.png', true]]);
  const r = await ft.shrink(f.items.map((i) => i.id));
  assert.deepEqual([r.done, r.failed], [2, []]);
  assert.ok(r.after < r.before * 0.85);
  assert.equal(r.after, f.items.reduce((s, i) => s + i.newSize, 0), 'the promised size is the real size');
  assert.equal(pixels(p), '1200 900 jpeg');
  assert.equal(fs.statSync(p).mtimeMs, OLD.getTime() - (OLD.getTime() % 1), 'date kept');
  assert.equal(execFileSync('xattr', ['-p', 'com.apple.metadata:kMDItemFinderComment', p], { encoding: 'utf8' }).trim(), 'mine');
  assert.equal(fs.readFileSync(H('Desktop/solid.jpg'), 'utf8'), 'another file');
  assert.equal(pixels(H('Desktop/solid 2.jpg')), '1200 900 jpeg');
  assert.deepEqual(fs.readdirSync(H('Documents/File Therapy/Originals')).sort(), ['photo.jpg', 'solid.png']);
  assert.deepEqual((await ft.findLarge()).items, [], 'a shrunk picture is not shrunk again');
  assert.equal((await ft.undo(r.batchId)).restored, 2);
  assert.deepEqual(snapshot(H()), before);
  assert.equal(fs.readdirSync(binned).length, 2, 'the smaller copies went to the Trash');
});

test('originals go to the Trash only when asked, and only while the smaller picture exists', async () => {
  const { ft, put, H, binned } = setup();
  put('Downloads/a.jpg', sample('photo.jpg')); put('Desktop/b.jpg', sample('photo.jpg'));
  const r = await ft.shrink((await ft.findLarge()).items.map((i) => i.id));
  assert.equal(r.done, 2);
  assert.equal(fs.readdirSync(binned).length, 0);
  fs.unlinkSync(H('Desktop/b.jpg'));
  const t = await ft.trashOriginals(r.batchId);
  assert.deepEqual([t.removed, t.failed.length], [1, 1]);
  assert.deepEqual(fs.readdirSync(H('Documents/File Therapy/Originals')), ['b.jpg']);
  assert.equal((await ft.undo(r.batchId)).restored, 1, 'the kept original still comes back');
  assert.match((await ft.undo(r.batchId)).reason, /in the Trash/);
});

test('undo keeps a smaller picture the user has edited since', async () => {
  const { ft, put, H, read } = setup();
  put('Downloads/a.jpg', sample('photo.jpg'));
  const r = await ft.shrink((await ft.findLarge()).items.map((i) => i.id));
  fs.writeFileSync(H('Downloads/a.jpg'), 'edited');
  await ft.undo(r.batchId);
  assert.equal(read('Downloads/a.jpg'), 'edited');
  assert.ok(fs.readFileSync(H('Downloads/a 2.jpg')).equals(sample('photo.jpg')));
});

test('undo works through organize, shrink and rename in a row', async () => {
  for (const which of [0, 1, 2]) {
    const { opts, put, H } = setup();
    const ft = create({ ...opts, readNames: named({ 'IMG_1.jpg': 'Beach' }) });
    put('Downloads/IMG_1.jpg', sample('photo.jpg'));
    const states = [snapshot(H())];
    const ids = [];
    ids.push((await ft.organize(await all(ft))).batchId); states.push(snapshot(H()));
    ids.push((await ft.shrink((await ft.findLarge()).items.map((i) => i.id))).batchId); states.push(snapshot(H()));
    ids.push((await ft.rename((await ft.suggestNames()).items.map((i) => ({ id: i.id, name: i.suggested })))).batchId);
    const u = await ft.undo(ids[which]);
    assert.deepEqual([u.restored, u.failed], [1, []]);
    assert.deepEqual(snapshot(H()), states[which], `undo step ${which + 1}`);
  }
});

test('makes an MP3 next to nothing else: the video is untouched and undo removes it', async () => {
  const { ft, put, H, binned } = setup();
  put('Downloads/clip.mp4', sample('clip.mp4')); put('Downloads/old.avi', 'x'); put('Downloads/broken.mov', 'not a video');
  const before = snapshot(H());
  const f = await ft.findVideos();
  assert.deepEqual(f.items.map((i) => i.name), ['clip.mp4']);
  assert.deepEqual(f.skipped.map((s) => [s.name, s.reason]).sort(), [['broken.mov', 'silent'], ['old.avi', 'format']]);
  const r = await ft.toMp3(f.items.map((i) => i.id));
  assert.deepEqual([r.done, r.failed], [1, []]);
  const mp3 = H('Documents/File Therapy/Audio/clip.mp3');
  assert.match(execFileSync('afinfo', [mp3], { encoding: 'utf8' }), /2 ch, +44100 Hz, .?mp3/);
  assert.deepEqual(fs.readdirSync(path.dirname(mp3)), ['clip.mp3']);
  assert.equal((await ft.findVideos()).items[0].exists, true);
  assert.equal((await ft.undo(r.batchId)).restored, 1);
  assert.deepEqual(snapshot(H()), before);
  assert.equal(fs.readdirSync(binned).length, 1);
});

test('Stop during a conversion leaves no half-made file', async () => {
  const { ft, put, H } = setup();
  put('Downloads/clip.mp4', sample('clip.mp4')); put('Downloads/a.jpg', sample('photo.jpg'));
  const before = snapshot(H());
  const v = await ft.findVideos();
  const r = await ft.toMp3(v.items.map((i) => i.id), (e) => { if (e.done > 0 && e.done < 1) ft.cancel(); });
  assert.deepEqual([r.stopped, r.done], [true, 0]);
  const p = await ft.findLarge();
  const s = await ft.shrink(p.items.map((i) => i.id), (e) => { if (!e.done) setTimeout(() => ft.cancel(), 25); });
  assert.deepEqual([s.stopped, s.done], [true, 0]);
  assert.deepEqual(snapshot(H()), before);
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((n) => /^lcinocare-(?!ft-|names-)/.test(n) && fs.statSync(path.join(os.tmpdir(), n)).mtimeMs > OLD.getTime() + 86390000), []);
});

// ── destination ───────────────────────────────────────────────────────────

test('refuses unsafe or missing destinations', async () => {
  const { ft, H } = setup();
  for (const p of ['/', '/System', '/Applications', '/Library', path.join(HOME, 'Library'), H('missing')]) {
    assert.equal(ft.setDest(p).ok, false, p);
  }
  fs.mkdirSync(H('Pictures'));
  assert.equal(ft.setDest(H('Pictures')).destRoot, H('Pictures', 'File Therapy'));
  fs.mkdirSync(H('Pictures', 'File Therapy'));
  assert.equal(ft.setDest(H('Pictures', 'File Therapy')).destRoot, H('Pictures', 'File Therapy'), 'no nested folder');
});

// HFS+ like most hard disks, and exFAT like most USB drives.
for (const fsType of ['HFS+', 'ExFAT']) {
  test(`moves to a ${fsType} drive and back, and copes with it being unplugged`, async (t) => {
    const { ft, put, H, read } = setup();
    const vol = path.join(BASE, 'Volumes', `Disk${fsType.length}`);
    fs.mkdirSync(vol, { recursive: true });
    const img = path.join(BASE, `d${fsType.length}.dmg`);
    try {
      execFileSync('hdiutil', ['create', '-size', '80m', '-fs', fsType, '-volname', 'FT', img], { stdio: 'pipe' });
      execFileSync('hdiutil', ['attach', img, '-nobrowse', '-mountpoint', vol], { stdio: 'pipe' });
    } catch (e) { t.skip(`no disk image: ${e.message.slice(0, 80)}`); return; }
    const detach = () => execFileSync('hdiutil', ['detach', '-force', vol], { stdio: 'pipe' });
    let attached = true;
    try {
      const p = put('Downloads/ছবি.jpg', 'picture');
      execFileSync('xattr', ['-w', 'com.example.tag', 'kept', p]);
      put('Downloads/huge.mp4', Buffer.alloc(60 * 1024 * 1024, 5)); // won't fit with headroom
      const before = snapshot(H());
      assert.equal(ft.setDest(vol).ok, true);
      const o = await ft.overview();
      assert.ok(o.locations.some((l) => l.external && l.path === vol));
      const r = await ft.organize(await all(ft));
      assert.equal(r.moved, 1);
      assert.match(r.failed[0].reason, /free space/);
      assert.ok(fs.existsSync(H('Downloads/huge.mp4')), 'the one that did not fit stays');
      const there = path.join(vol, 'File Therapy', 'Images', 'ছবি.jpg');
      assert.equal(fs.readFileSync(there, 'utf8'), 'picture');
      assert.ok(Math.abs(fs.statSync(there).mtimeMs - OLD.getTime()) < 2001, 'date kept');
      assert.equal(execFileSync('xattr', ['-p', 'com.example.tag', there], { encoding: 'utf8' }).trim(), 'kept');
      assert.equal(fs.readdirSync(path.join(vol, 'File Therapy', 'Images')).filter((x) => x.includes('.partial')).length, 0);

      // Stop in the middle of a copy: the original stays, no half file is left
      put('Downloads/big.mov', Buffer.alloc(15 * 1024 * 1024, 7));
      const ids = (await ft.preview()).items.filter((i) => i.name === 'big.mov').map((i) => i.id);
      const cut = await ft.organize(ids, (e) => { if (!e.done) setTimeout(() => ft.cancel(), 4); });
      assert.deepEqual([cut.stopped, cut.moved], [true, 0]);
      assert.equal(fs.statSync(H('Downloads/big.mov')).size, 15 * 1024 * 1024);
      assert.deepEqual(fs.readdirSync(path.join(vol, 'File Therapy', 'Videos')), []);
      fs.unlinkSync(H('Downloads/big.mov'));

      detach(); attached = false;
      put('Downloads/late.pdf');
      const gone = await ft.organize(await all(ft));
      assert.equal(gone.ok, false);
      assert.match(gone.reason, /not connected/);
      assert.match((await ft.undo(r.batchId)).reason, /not connected/);
      assert.equal((await ft.overview()).destReady, false);
      assert.deepEqual(fs.existsSync(vol) ? fs.readdirSync(vol) : [], [], 'nothing written to the empty mount folder');
      fs.unlinkSync(H('Downloads/late.pdf'));

      fs.mkdirSync(vol, { recursive: true });
      execFileSync('hdiutil', ['attach', img, '-nobrowse', '-mountpoint', vol], { stdio: 'pipe' }); attached = true;
      assert.equal((await ft.undo(r.batchId)).restored, 1);
      assert.deepEqual(snapshot(H()), before);
      assert.equal(read('Downloads/ছবি.jpg'), 'picture');
    } finally {
      if (attached) detach();
    }
  });
}

test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));
