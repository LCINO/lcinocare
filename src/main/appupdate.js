'use strict';

// LcinoCare — installs an update for another app, the way that app's own
// Sparkle updater would. Nothing is replaced until the download is proven to
// come from the same developer:
//   1. https only, and the size must match what the feed says;
//   2. if the installed app carries a Sparkle public key, the download's
//      Ed25519 signature must match it;
//   3. the new app must have the same bundle id, a newer version, and a valid
//      Apple-issued code signature from the same developer team.
// The app is asked to quit politely (never killed), and the old copy goes to
// the Trash, so the user can put it back.

const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { cmpVersion } = require('./updates');

const MAX_BYTES = 4 * 1024 ** 3;

class UpdateError extends Error {
  constructor(message, code = 'failed') { super(message); this.code = code; }
}

function run(cmd, args, { timeout = 180000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

async function readInfo(appPath) {
  const r = await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(appPath, 'Contents', 'Info.plist')]);
  if (r.ok) { try { return JSON.parse(r.stdout); } catch { /* fall through */ } }
  // Plists holding dates or data can't become JSON; read just the keys we need.
  const info = {};
  for (const key of ['CFBundleIdentifier', 'CFBundleVersion', 'CFBundleShortVersionString', 'CFBundleExecutable', 'SUPublicEDKey']) {
    const v = await run('/usr/bin/plutil', ['-extract', key, 'raw', path.join(appPath, 'Contents', 'Info.plist')]);
    if (v.ok) info[key] = v.stdout.trim();
  }
  return info;
}

async function teamOf(appPath) {
  const r = await run('/usr/bin/codesign', ['-dv', appPath]);
  const m = r.stderr.match(/^TeamIdentifier=([A-Z0-9]{10})$/m);
  return m ? m[1] : null;
}

// Valid, untampered, and signed with a certificate Apple issued to `team`.
async function signedBy(appPath, team) {
  const req = `=anchor apple generic and certificate leaf[subject.OU] = "${team}"`;
  return (await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', req, appPath])).ok;
}

// Sparkle signs the raw bytes of the download with Ed25519.
function edSignatureOk(file, signature, publicKey) {
  try {
    const raw = Buffer.from(publicKey, 'base64');
    const sig = Buffer.from(signature, 'base64');
    if (raw.length !== 32 || sig.length !== 64) return false;
    const key = crypto.createPublicKey({
      key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki'
    });
    return crypto.verify(null, fs.readFileSync(file), key, sig);
  } catch { return false; }
}

async function download(url, dest, { length, onProgress, fetchImpl = fetch, stallMs = 60000 }) {
  const ctrl = new AbortController();
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), stallMs); };
  alive();
  const out = await fsp.open(dest, 'wx');
  let got = 0;
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, headers: { 'User-Agent': 'LcinoCare' } });
    if (!res.ok || !res.body) throw new UpdateError(`The download failed (error ${res.status}).`);
    if (res.url && !/^https:/i.test(res.url)) throw new UpdateError('The download was sent over an insecure connection.');
    const total = length || Number(res.headers.get('content-length')) || 0;
    for await (const chunk of res.body) {
      alive();
      got += chunk.length;
      if (got > MAX_BYTES || (length && got > length)) throw new UpdateError('The download is not the size its developer listed.', 'unverified');
      await out.write(chunk);
      onProgress(got, total);
    }
  } catch (err) {
    if (err instanceof UpdateError) throw err;
    throw new UpdateError('The download stopped. Check your internet connection and try again.');
  } finally {
    clearTimeout(timer);
    await out.close();
  }
  if (length && got !== length) throw new UpdateError('The download is not the size its developer listed.', 'unverified');
}

async function findApp(dir, bundleId) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || !e.name.endsWith('.app')) continue;
    const p = path.join(dir, e.name);
    if ((await readInfo(p)).CFBundleIdentifier === bundleId) return p;
  }
  return null;
}

// Copies the new app out of the zip or disk image to `dest`.
async function unpack(file, kind, work, bundleId, dest) {
  const box = path.join(work, 'open');
  await fsp.mkdir(box);
  let mounted = false;
  try {
    if (kind === 'zip') {
      if (!(await run('/usr/bin/ditto', ['-x', '-k', file, box])).ok) throw new UpdateError('The download could not be opened.');
    } else {
      mounted = (await run('/usr/bin/hdiutil', ['attach', file, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', box])).ok;
      if (!mounted) throw new UpdateError('The download could not be opened.');
    }
    const found = await findApp(box, bundleId);
    if (!found) throw new UpdateError('The download does not contain this app.', 'unverified');
    if (!(await run('/usr/bin/ditto', [found, dest])).ok) throw new UpdateError('The new version could not be copied. Check your free disk space.');
  } finally {
    if (mounted && !(await run('/usr/bin/hdiutil', ['detach', box])).ok) await run('/usr/bin/hdiutil', ['detach', box, '-force']);
  }
}

async function isRunning(appPath) {
  const r = await run('/bin/ps', ['-axo', 'comm=']);
  const prefix = path.join(appPath, 'Contents', 'MacOS') + '/';
  return r.stdout.split('\n').some((l) => l.startsWith(prefix));
}

// A normal Quit: the app can still ask the user to save their work.
async function askToQuit(appPath, bundleId) {
  const script = `ObjC.import('AppKit');
    function run(argv) {
      const a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]).js;
      a.forEach((x) => { if (x.bundleURL.path.js === argv[1]) x.terminate; });
    }`;
  await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, bundleId, appPath]);
}

const kindOf = (url) => {
  try { return (new URL(url).pathname.match(/\.(zip|dmg)$/i) || [])[1]?.toLowerCase() || null; } catch { return null; }
};

// target: { path, update: { url, length, edSignature } } from the last scan.
async function install(target, {
  trash, onProgress = () => {}, quit = askToQuit, running = isRunning,
  open = (p) => run('/usr/bin/open', [p]), fetchImpl, quitWaitMs = 30000
}) {
  const { path: appPath, update } = target;
  const name = path.basename(appPath, '.app');
  let last = '';
  const step = (detail, pct = null) => {
    if (last === `${detail}${pct}`) return; // one event per percent, not per network chunk
    last = `${detail}${pct}`;
    onProgress({ detail, pct });
  };

  const kind = update && kindOf(update.url);
  if (!kind || !/^https:/i.test(update.url)) throw new UpdateError(`${name} can only be updated from inside the app itself.`, 'manual');
  const current = await readInfo(appPath);
  const team = await teamOf(appPath);
  if (!current.CFBundleIdentifier || !team || !(await signedBy(appPath, team))) {
    throw new UpdateError(`LcinoCare can't confirm who made ${name}, so it won't replace it. Update it from inside the app.`, 'manual');
  }

  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'lcino-update-'));
  let stage = null, keepStage = false;
  try {
    const file = path.join(work, `download.${kind}`);
    step(`Downloading ${name}…`, 0);
    await download(update.url, file, {
      length: update.length, fetchImpl,
      onProgress: (got, total) => step(`Downloading ${name}…`, total ? Math.min(100, Math.floor((got / total) * 100)) : null)
    });

    step(`Checking ${name}…`);
    if (current.SUPublicEDKey && !(update.edSignature && edSignatureOk(file, update.edSignature, current.SUPublicEDKey))) {
      throw new UpdateError(`The download's signature doesn't match ${name}'s developer, so nothing was changed.`, 'unverified');
    }

    // Staged beside the app, so the final swap is two instant renames.
    try { stage = await fsp.mkdtemp(path.join(path.dirname(appPath), '.lcino-update-')); }
    catch { throw new UpdateError(`LcinoCare isn't allowed to change ${path.dirname(appPath)}.`, 'permission'); }
    await fsp.mkdir(path.join(stage, 'old'));
    const fresh = path.join(stage, path.basename(appPath));
    await unpack(file, kind, work, current.CFBundleIdentifier, fresh);
    const next = await readInfo(fresh);
    if (!(await signedBy(fresh, team))) {
      throw new UpdateError(`The new version isn't signed by ${name}'s developer, so nothing was changed.`, 'unverified');
    }
    if (cmpVersion(next.CFBundleVersion, current.CFBundleVersion) <= 0) {
      throw new UpdateError(`The download isn't newer than the ${name} you have.`, 'unverified');
    }

    const wasRunning = await running(appPath);
    if (wasRunning) {
      step(`Closing ${name}…`);
      await quit(appPath, current.CFBundleIdentifier);
      const until = Date.now() + quitWaitMs;
      while (await running(appPath)) {
        if (Date.now() > until) throw new UpdateError(`${name} is still open. Save your work, quit it, then try again.`, 'running');
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    step(`Installing ${name}…`);
    const old = path.join(stage, 'old', path.basename(appPath));
    try { await fsp.rename(appPath, old); }
    catch {
      if (wasRunning) await open(appPath);
      throw new UpdateError(`macOS didn't let LcinoCare replace ${name}. Allow LcinoCare under App Management, then try again.`, 'permission');
    }
    try { await fsp.rename(fresh, appPath); }
    catch {
      keepStage = true; // until the old copy is safely back
      await fsp.rename(old, appPath);
      keepStage = false;
      if (wasRunning) await open(appPath);
      throw new UpdateError(`${name} could not be replaced. Your old version is still in place.`);
    }
    let oldInTrash = true;
    try { await trash(old); } catch { oldInTrash = false; keepStage = true; }
    if (wasRunning) await open(appPath);
    return { ok: true, name, version: next.CFBundleShortVersionString || next.CFBundleVersion, reopened: wasRunning, oldInTrash };
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
    if (stage && !keepStage) await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { install, edSignatureOk, kindOf, askToQuit, isRunning, UpdateError };
