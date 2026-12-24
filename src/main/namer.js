'use strict';

// LcinoCare — finds a readable name for files called "untitled", "IMG_2041" or
// a string of random characters. It looks inside the file: a title, the text in
// a picture, or what a photo shows. Everything runs on this Mac with macOS's
// own frameworks (Vision, PDFKit, AVFoundation), reached through osascript.

const { execFile, spawn } = require('child_process');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const COPY = /( \(\d+\)| copy( \d+)?|[-_]copy)$/i;
const DEFAULT_NAME = new RegExp('^(untitled|unnamed|unknown|no ?name|download(ed)?( file)?|downloads|files?|images?|img|photos?|pictures?|pic|videos?|movie|audio|sound|(new )?recording|(new )?document|doc|(new )?text( document)?|scan(ned)?( document)?|attachment|export|temp|tmp|asset|unsaved|videoplayback|maxresdefault|hqdefault)([ _.-]*\\d+)*$', 'i');
const CAMERA_NAME = new RegExp('^(img|dsc[nf]?|mvi|vid|pxl|gopr|photo|image|video|audio|ptt|aud|fb_img|received|screen ?shot|screen ?recording|cleanshot|whatsapp (image|video|audio|ptt)|telegram|signal|scan|rec|recording|voice)[ _.-]*\\d([\\d\\s_.,:~()-]|at|am|pm|wa|mp|x)*$', 'i');
const RANDOM_NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{18,}|[0-9a-f]{12,}|[\d\s_.()-]+)$/i;

// Does this name (without its extension) tell the user nothing?
function isVague(stem) {
  const s = stem.normalize('NFC').replace(COPY, '').trim();
  if (!s || DEFAULT_NAME.test(s) || CAMERA_NAME.test(s)) return true;
  if (RANDOM_NAME.test(s) && /\d/.test(s)) return true;
  // One long word that keeps switching between letters and digits: x7Gk29sPq41Zt8
  const switches = (s.match(/[a-z](?=\d)|\d(?=[a-z])/gi) || []).length;
  return /^[\w-]{14,}$/.test(s) && switches >= 5;
}

// Make text safe and short enough to be a file name. Returns '' if nothing is left.
function cleanName(text, max = 60) {
  let s = String(text || '').normalize('NFC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ').trim()
    .replace(/^[\s.,;~_-]+|[\s.,;~_-]+$/g, '');
  const letters = [...s];
  if (letters.length > max) {
    const cut = letters.slice(0, max + 1).join('');
    const space = cut.lastIndexOf(' ');
    s = (space > max / 2 ? cut.slice(0, space) : letters.slice(0, max).join('')).replace(/[\s.,;-]+$/, '');
  }
  while (Buffer.byteLength(s) > 200) s = [...s].slice(0, -1).join(''); // a name may hold 255 bytes
  return s.trim();
}

const calm = (s) => (s.length > 4 && s === s.toUpperCase() && /[A-Z]/.test(s) ? s.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()) : s);
const readable = (s) => (s.match(/[\p{L}\p{M}]/gu) || []).length >= Math.max(3, s.replace(/\s/g, '').length / 2);
const JUNK_TITLE = /^(microsoft (word|powerpoint|excel)|powerpoint presentation|presentation|slide \d|untitled|document\d*$|title$|print|layout)/i;

// Vision's labels that say too little to name a file by.
const NO_LABEL = new Set('outdoor indoor structure material textile adult child baby teen person people crowd document printed_page screenshot handwriting illustrations art light liquid conveyance consumer_electronics machine wood_processed container decoration housewares recreation land interior_room raw_glass raw_metal clothing polka_dots diagram'.split(' '));
const WIDE_LABEL = new Set('animal mammal ungulates bird plant food dessert herb seasonings sky vehicle furniture building water grass tree foliage computer celestial_body sport sports_equipment music'.split(' '));

const day = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const NOUN = { images: 'Photo', videos: 'Video', audio: 'Audio', pdfs: 'PDF', text: 'Note', documents: 'Document', archives: 'Archive' };

// Pick the best name from what was read. `why` tells the user where it came from.
function suggest(found, { category, dateMs }) {
  const f = found || {};
  const use = (text, why) => {
    const name = calm(cleanName(text));
    return readable(name) && !isVague(name) ? { name, why } : null;
  };
  if (f.title && !JUNK_TITLE.test(f.title.trim())) {
    const r = use(f.artist ? `${f.artist} - ${f.title}` : f.title, 'title');
    if (r) return r;
  }
  const lines = (f.lines || []).filter((l) => l.good && readable(cleanName(l.text)));
  if (lines.length) {
    if (!f.ocr) {
      const r = use(lines[0].text, 'text');
      if (r) return r;
    } else {
      // The biggest writing is the heading; a similar line right below belongs to it.
      const top = lines.reduce((a, b) => (b.height > a.height ? b : a));
      if (top.height >= 0.035 || lines.length >= 3) {
        const next = f.lines[f.lines.indexOf(top) + 1];
        const joined = next && next.sure && next.height >= top.height * 0.65 && top.text.length + next.text.length < 55 ? `${top.text} ${next.text}` : top.text;
        const r = use(joined, 'picture-text') || use(top.text, 'picture-text');
        if (r) return r;
      }
    }
  }
  const picked = (f.labels || []).filter((l) => !NO_LABEL.has(l) && !WIDE_LABEL.has(l)).slice(0, 2).map((l) => l.replace(/_/g, ' '));
  if (picked.length) {
    const name = picked.join(' and ');
    return { name: `${name[0].toUpperCase()}${name.slice(1)} ${day(dateMs)}`, why: 'photo' };
  }
  return { name: `${NOUN[category] || 'File'} ${day(dateMs)}`, why: 'date' };
}

// Runs inside osascript. Prints one JSON line per file.
/* eslint-disable */
function reader() {
  ObjC.import('Foundation'); ObjC.import('AppKit'); ObjC.import('Vision'); ObjC.import('Quartz'); ObjC.import('CoreMedia');
  $.NSBundle.bundleWithPath('/System/Library/Frameworks/AVFoundation.framework').load; // ObjC.import does not expose its classes
  const cls = (n) => $.NSClassFromString(n);
  const spell = $.NSSpellChecker.sharedSpellChecker;
  const known = (w) => Number(spell.checkSpellingOfStringStartingAt($(w), 0).length) === 0;
  // Old Bangla fonts and unreadable scripts come out as Latin gibberish.
  const good = (s) => {
    if (/[^\u0000-\u024f\u2000-\u20cf]/.test(s)) return true;
    const words = s.match(/[A-Za-z\u00c0-\u024f]{3,}/g) || [];
    return words.length > 0 && words.filter((w) => known(w) || known(w.toLowerCase())).length >= words.length / 2;
  };
  const plain = (s) => String(s || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 5).map((l) => ({ text: l.slice(0, 200), good: good(l) }));
  const look = (handler, out, labels) => {
    const read = $.VNRecognizeTextRequest.alloc.init; read.recognitionLevel = 0;
    const see = $.VNClassifyImageRequest.alloc.init;
    if (!handler.performRequestsError($(labels ? [read, see] : [read]), null)) return;
    out.ocr = true; out.lines = [];
    for (let i = 0; i < Math.min(read.results.count, 30); i++) {
      const r = read.results.objectAtIndex(i), t = r.topCandidates(1).objectAtIndex(0), s = ObjC.unwrap(t.string);
      const sure = t.confidence >= 0.5;
      out.lines.push({ text: s, height: r.boundingBox.size.height, sure: sure, good: sure && good(s) });
    }
    if (!labels) return;
    const found = [];
    for (let i = 0; i < see.results.count; i++) {
      const l = see.results.objectAtIndex(i);
      if (l.confidence > 0.3 && l.hasMinimumRecallForPrecision(0.01, 0.9)) found.push([l.confidence, ObjC.unwrap(l.identifier)]);
    }
    out.labels = found.sort((a, b) => b[0] - a[0]).slice(0, 8).map((x) => x[1]);
  };
  const meta = (asset, out) => {
    const m = asset.commonMetadata;
    for (let i = 0; i < m.count; i++) {
      const k = ObjC.unwrap(m.objectAtIndex(i).commonKey), v = ObjC.unwrap(m.objectAtIndex(i).stringValue);
      if (k === 'title' && v) out.title = v;
      if (k === 'artist' && v) out.artist = v;
    }
  };
  const one = (kind, path, frame, out) => {
    const url = $.NSURL.fileURLWithPath(path);
    if (kind === 'images') {
      look($.VNImageRequestHandler.alloc.initWithURLOptions(url, $({})), out, true);
    } else if (kind === 'pdfs') {
      const doc = $.PDFDocument.alloc.initWithURL(url);
      if (doc.isNil() || doc.isLocked || !doc.pageCount) return;
      const t = ObjC.unwrap(doc.documentAttributes.objectForKey('Title'));
      if (t && good(t)) out.title = t;
      out.lines = plain(ObjC.unwrap(doc.pageAtIndex(0).string));
      if (!out.lines.length) look($.VNImageRequestHandler.alloc.initWithDataOptions(doc.pageAtIndex(0).thumbnailOfSizeForBox($.NSMakeSize(1400, 1400), 0).TIFFRepresentation, $({})), out, false);
    } else if (kind === 'audio' || kind === 'videos') {
      const asset = cls('AVURLAsset').assetWithURL(url);
      meta(asset, out);
      if (kind === 'videos' && !out.title && frame) look($.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(frame), $({})), out, true);
    } else if (kind === 'text' || kind === 'documents') {
      let s = null;
      if (/\.(txt|md|log|srt|vtt)$/i.test(path)) {
        s = $.NSString.stringWithContentsOfFileEncodingError(path, 4, null);
        if (!s.isNil()) s = ObjC.unwrap(s).replace(/^\ufeff/, '').replace(/^#+\s*/, '');
        if (/\.(srt|vtt)$/i.test(path)) s = String(s).split(/\r?\n/).filter((l) => /\p{L}/u.test(l) && !/^WEBVTT/.test(l)).join('\n');
      } else if (/\.(rtf|docx?|odt)$/i.test(path)) {
        s = ObjC.unwrap($.NSAttributedString.alloc.initWithURLOptionsDocumentAttributesError(url, $({}), null, null).string);
      }
      if (typeof s === 'string') out.lines = plain(s);
    }
  };
  this.run = (argv) => {
    const stdout = $.NSFileHandle.fileHandleWithStandardOutput;
    for (let i = 0; i < argv.length; i += 3) {
      const out = {};
      try { one(argv[i], argv[i + 1], argv[i + 2], out); } catch (e) { /* unreadable: the date is used instead */ }
      stdout.writeData($(JSON.stringify(out) + '\n').dataUsingEncoding(4));
    }
  };
}
/* eslint-enable */
const SCRIPT = `(${reader.toString()}).call(this)`;

// A still from a video, made by Quick Look. Returns its path, or '' if none.
function still(file, dir, onChild) {
  return new Promise((resolve) => {
    onChild(execFile('/usr/bin/qlmanage', ['-t', '-s', '1200', '-o', dir, file], { timeout: 20000 }, async () => {
      onChild(null);
      const made = (await fsp.readdir(dir).catch(() => [])).find((n) => n.endsWith('.png'));
      resolve(made ? path.join(dir, made) : '');
    }));
  });
}

// Read files one after another. Calls onResult(index, found) as each finishes.
// A file that crashes or hangs the reader is skipped and the rest carry on.
async function read(files, options = {}) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lcinocare-names-'));
  try {
    return await readAll(files, tmp, options);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

async function readAll(files, tmp, { onResult = () => {}, isStopped = () => false, onChild = () => {}, quietMs = 90000 }) {
  const results = new Array(files.length).fill(null);
  let next = 0;
  while (next < files.length && !isStopped()) {
    const start = next;
    const batch = files.slice(start, start + 50);
    const args = [];
    for (const [i, f] of batch.entries()) {
      let frame = '';
      if (f.category === 'videos' && !isStopped()) {
        const dir = path.join(tmp, String(start + i));
        await fsp.mkdir(dir, { recursive: true });
        frame = await still(f.path, dir, onChild);
      }
      args.push(f.category, f.path, frame);
    }
    if (isStopped()) break;
    await new Promise((resolve) => {
      const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
      onChild(child);
      let timer = null;
      const wait = () => { clearTimeout(timer); timer = setTimeout(() => child.kill('SIGKILL'), quietMs); };
      wait();
      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => {
        wait();
        buf += d;
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const l of lines) {
          if (next >= start + batch.length) break;
          try { results[next] = JSON.parse(l); } catch { /* leave null */ }
          onResult(next, results[next]);
          next += 1;
        }
      });
      const end = () => { clearTimeout(timer); onChild(null); resolve(); };
      child.on('error', end);
      child.on('close', end);
    });
    if (next < start + batch.length && !isStopped()) { onResult(next, null); next += 1; }
  }
  return results;
}

module.exports = { isVague, cleanName, suggest, read };
