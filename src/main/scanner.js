'use strict';

// LcinoCare — scan engine.
// Measures every path defined in rules.js, discovers node_modules folders,
// large files, duplicate runtime bundles, and sizes the Trash. All sizes come
// from `du -sk` (fast native code) instead of a JS walk.

const { spawn, execFile } = require('child_process');
const { disk: diskUsage, size: formatGB } = require('./space');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { GROUPS, RULES } = require('./rules');
const cloud = require('./cloud');
const { isProtected } = require('./cleaner');
const { blockedFolders } = require('./permissions');
const ignore = require('./ignore');
const trash = require('./trash');

const HOME = os.homedir();
const DU = '/usr/bin/du';

// Cancellation: a Stop button sets the flag and kills the du children the scan
// started, so it returns quickly. Measurements made for other features (Space
// Lens, Trash size) are not part of the scan and are left alone. The flag only
// means something while a scan is running, so a late Stop can't leak into the
// next measurement.
let scanRunning = false;
let scanAbort = false;
const scanChildren = new Set();
function cancelScan() {
  if (!scanRunning) return false;
  scanAbort = true;
  for (const c of scanChildren) { try { c.kill('SIGKILL'); } catch { /* already gone */ } }
  return true;
}

const expandHome = (p) => (p.startsWith('~') ? path.join(HOME, p.slice(1)) : p);

// ── du sizing ─────────────────────────────────────────────────────────────

function duK(pathArg, { fullListing = false, timeoutMs = 180000, oneFilesystem = false, forScan = false } = {}) {
  return new Promise((resolve) => {
    if (forScan && scanAbort) return resolve(null);
    // -s: one line with the folder's total. Without it du lists every
    // subfolder first and the total comes last.
    const args = fullListing ? ['-k', '-a'] : ['-k', '-s'];
    if (oneFilesystem) args.push('-x');
    args.push(pathArg);
    const child = spawn(DU, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    if (forScan) scanChildren.add(child);
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => { scanChildren.delete(child); clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      scanChildren.delete(child);
      clearTimeout(timer);
      if (code !== 0 && !out) return resolve(null);
      resolve(out);
    });
  });
}

async function duSize(p, { oneFilesystem = false, forScan = false, timeoutMs } = {}) {
  const out = await duK(p, { oneFilesystem, forScan, timeoutMs });
  if (!out) return null;
  const m = out.match(/^(\d+)\t/);
  return m ? parseInt(m[1], 10) * 1024 : null;
}

// Run tasks with limited concurrency, reporting progress.
async function pool(jobs, limit, onEach) {
  let done = 0;
  const total = jobs.length;
  const workers = Array.from({ length: Math.min(limit, jobs.length) }, async () => {
    while (jobs.length) {
      const job = jobs.shift();
      if (!job) break;
      await job();
      done += 1;
      if (onEach) onEach(done, total);
    }
  });
  await Promise.all(workers);
}

// ── glob expansion (* inside any folder name: "After Effects/*/Disk Cache*") ──

async function expandPath(p) {
  let hits = ['/'];
  for (const part of expandHome(p).split('/').filter(Boolean)) {
    if (!part.includes('*')) { hits = hits.map((h) => path.join(h, part)); continue; }
    const re = new RegExp(`^${part.replace(/[.+^${}()[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`, 'i');
    const next = [];
    for (const h of hits) {
      try { for (const e of await fsp.readdir(h)) if (re.test(e)) next.push(path.join(h, e)); } catch { /* not there */ }
    }
    hits = next;
  }
  const found = [];
  for (const h of hits) { try { await fsp.stat(h); found.push(h); } catch { /* missing or blocked */ } }
  return found;
}

// ── directory walking ─────────────────────────────────────────────────────

const SKIP_DIRS = new Set(['node_modules_placeholder']);

async function* walk(root, { maxDepth = 5, skip = [], skipSuffixes = [], onSkipDir = null } = {}) {
  const skipSet = new Set(skip);
  const queue = [{ dir: root, depth: 0 }];
  let visited = 0;
  while (queue.length) {
    const { dir, depth } = queue.shift();
    if (scanAbort || depth > maxDepth || visited > 60000) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      visited += 1;
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (skipSuffixes.some((sfx) => e.name.endsWith(sfx))) continue;
        if (skipSet.has(e.name)) { if (onSkipDir) onSkipDir(full, e.name); continue; }
        yield { type: 'dir', path: full, name: e.name, depth };
        queue.push({ dir: full, depth: depth + 1 });
      }
      // files are yielded by the caller via readdir where needed
      yield { type: 'entry', path: full, name: e.name, depth, isDirectory: e.isDirectory() };
    }
  }
}

// ── finders ───────────────────────────────────────────────────────────────

async function findNodeModules(onFound, home = HOME) {
  const found = [];
  for await (const node of walk(home, {
    maxDepth: 6,
    skip: ['node_modules', '.git', 'Library', '.Trash', '.cache'],
    skipSuffixes: ['.app', '.bundle'],
    onSkipDir: (p, name) => {
      if (name !== 'node_modules') return; // .git/.Trash/.cache are skipped silently
      found.push({ path: p, sizeBytes: 0 });
      onFound(p);
    }
  })) {
    if (node.type === 'entry' && node.isDirectory && node.name === 'node_modules') {
      found.push({ path: node.path, sizeBytes: 0 });
      onFound(node.path);
    }
  }
  return found;
}

const FILE_KINDS = [
  ['video', ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v']],
  ['image', ['jpg', 'jpeg', 'png', 'gif', 'heic', 'webp', 'tiff', 'psd']],
  ['audio', ['mp3', 'wav', 'aac', 'm4a', 'flac']],
  ['archive', ['zip', 'rar', '7z', 'tar', 'gz', 'dmg', 'pkg']],
  ['document', ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'key']]
];

function kindOf(ext) {
  for (const [kind, exts] of FILE_KINDS) if (exts.includes(ext)) return kind;
  return 'other';
}

async function findLargeFiles(minBytes, onCount) {
  const roots = ['Desktop', 'Downloads', 'Documents', 'Movies'].map((d) => path.join(HOME, d));
  const out = [];
  for (const root of roots) {
    for await (const node of walk(root, { maxDepth: 5, skip: ['node_modules', '.git'], skipSuffixes: ['.app'] })) {
      if (node.type !== 'entry' || node.isDirectory) continue;
      try {
        const st = await fsp.stat(node.path);
        if (st.size >= minBytes) {
          const ext = path.extname(node.name).slice(1).toLowerCase();
          out.push({ path: node.path, sizeBytes: st.size, mtimeMs: st.mtimeMs, bornMs: st.birthtimeMs, kind: kindOf(ext) });
          onCount(out.length);
        }
      } catch { /* unreadable */ }
    }
  }
  // files sitting directly in the home folder (e.g. stray .bak archives)
  try {
    const homeEntries = await fsp.readdir(HOME, { withFileTypes: true });
    for (const e of homeEntries) {
      if (e.name.startsWith('.') || e.isDirectory() || e.isSymbolicLink()) continue;
      try {
        const st = await fsp.stat(path.join(HOME, e.name));
        if (st.size >= minBytes) {
          const ext = path.extname(e.name).slice(1).toLowerCase();
          out.push({ path: path.join(HOME, e.name), sizeBytes: st.size, mtimeMs: st.mtimeMs, bornMs: st.birthtimeMs, kind: kindOf(ext) });
        }
      } catch { /* unreadable */ }
    }
  } catch { /* home unreadable */ }
  await addLastUsed(out);
  out.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return out;
}

// When each file was last put to use. Spotlight knows when it was opened and
// when it was added; a download keeps the date its maker gave it, so the date
// it arrived counts too. `opened` is null when macOS never saw it opened.
const MDLS_BATCH = 100;
async function addLastUsed(files) {
  const jobs = [];
  for (let i = 0; i < files.length; i += MDLS_BATCH) {
    const batch = files.slice(i, i + MDLS_BATCH);
    jobs.push(async () => {
      const out = scanAbort ? '' : await new Promise((resolve) => {
        execFile('/usr/bin/mdls', ['-raw', '-name', 'kMDItemLastUsedDate', '-name', 'kMDItemDateAdded', ...batch.map((f) => f.path)],
          { timeout: 20000, maxBuffer: 4 * 1048576 }, (_e, so) => resolve(String(so || '')));
      });
      const values = out.split('\0').map((v) => Date.parse(v.trim().replace(/^(\S+) (\S+) \+0000$/, '$1T$2Z')) || 0);
      const known = values.length === batch.length * 2; // a file that went away shifts the rest
      batch.forEach((f, k) => {
        const [opened, added] = known ? [values[k * 2], values[k * 2 + 1]] : [0, 0];
        f.openedMs = opened || null;
        f.usedMs = Math.max(opened, added, f.mtimeMs, f.bornMs || 0);
      });
    });
  }
  await pool(jobs, 4);
}

// A digest of everything inside a file or folder: relative names, types, link
// targets, executable bits and file contents. Two paths with the same digest
// hold the same data. Returns null if anything can't be read (or the scan was
// stopped) — callers must treat that as "not proven identical".
async function contentDigest(root) {
  const hash = crypto.createHash('sha256');
  const visit = async (p, rel) => {
    if (scanAbort) throw new Error('stopped');
    const st = await fsp.lstat(p);
    if (st.isDirectory()) {
      hash.update(`D\0${rel}\0`);
      for (const name of (await fsp.readdir(p)).sort()) await visit(path.join(p, name), `${rel}/${name}`);
    } else if (st.isSymbolicLink()) {
      hash.update(`L\0${rel}\0${await fsp.readlink(p)}\0`);
    } else if (st.isFile()) {
      hash.update(`F\0${rel}\0${st.size}\0${st.mode & 0o111 ? 'x' : '-'}\0`);
      for await (const chunk of fs.createReadStream(p, { highWaterMark: 1024 * 1024 })) {
        if (scanAbort) throw new Error('stopped');
        hash.update(chunk);
      }
    } else {
      throw new Error('not a regular file');
    }
  };
  try {
    await visit(root, '');
    return hash.digest('hex');
  } catch {
    return null;
  }
}

// Duplicate runtime bundles: sibling folders with identical contents under one
// parent (e.g. 11 copies of the same 557 MB runtime). A full `du -a` listing
// per big parent finds siblings of equal size; equal size is only a hint, so
// those candidates are then compared by content.
async function findDuplicateBundles(bigChildren, emit, { minBytes = 100 * 1024 * 1024 } = {}) {
  const results = [];
  for (const parent of bigChildren) {
    const listing = await duK(parent.path, { fullListing: true, timeoutMs: 300000, forScan: true });
    if (!listing) continue;
    const prefix = parent.path.endsWith('/') ? parent.path : parent.path + '/';
    const childSizes = new Map();
    for (const line of listing.split('\n')) {
      const m = line.match(/^(\d+)\t(.+)$/);
      if (!m) continue;
      childSizes.set(m[2], parseInt(m[1], 10) * 1024); // post-order: last wins = total
    }
    const bySize = new Map();
    for (const [p, size] of childSizes) {
      if (!p.startsWith(prefix)) continue;
      const rel = p.slice(prefix.length);
      if (rel.includes('/')) continue; // direct children only
      if (size < minBytes) continue; // only care about 100 MB+ twins
      if (!bySize.has(size)) bySize.set(size, []);
      bySize.get(size).push(p);
    }
    const groups = [];
    for (const [size, paths] of bySize) {
      if (paths.length < 3) continue;
      const byDigest = new Map();
      for (const p of paths) {
        const digest = await contentDigest(p);
        if (!digest) continue;
        if (!byDigest.has(digest)) byDigest.set(digest, []);
        byDigest.get(digest).push(p);
      }
      for (const same of byDigest.values()) if (same.length >= 3) groups.push([size, same]);
    }
    for (const [size, paths] of groups) {
      const withMtime = [];
      for (const p of paths) {
        try { withMtime.push({ path: p, mtimeMs: (await fsp.stat(p)).mtimeMs }); } catch { /* gone */ }
      }
      withMtime.sort((a, b) => b.mtimeMs - a.mtimeMs);
      const keep = withMtime.slice(0, 2).map((x) => x.path);
      const remove = withMtime.slice(2);
      if (!remove.length) continue;
      const parentName = path.basename(parent.path);
      results.push({
        parent: parent.path,
        parentName,
        keep,
        remove: remove.map((x) => x.path),
        copySizeBytes: size
      });
      emit(parentName, remove.length, size * remove.length);
    }
  }
  return results;
}

// ── main scan ─────────────────────────────────────────────────────────────

// Browser data folders: they hold passwords, bookmarks and logins, not bloat.
// Browser caches have their own rules and Privacy Items covers the rest.
const BROWSER_PROFILES = new Set(['google', 'chromium', 'microsoft edge', 'bravesoftware', 'arc',
  'firefox', 'mozilla', 'vivaldi', 'com.operasoftware.opera', '1browser']);

let idCounter = 0;
const nextId = () => `item_${Date.now().toString(36)}_${(idCounter++).toString(36)}`;

function makeItem(rule, p, sizeBytes) {
  return {
    id: nextId(),
    groupId: rule.group,
    ruleId: rule.id,
    label: rule.label === 'App Updater Leftovers' ? path.basename(p) : rule.perFolder ? `${rule.label}: ${path.basename(p)}` : rule.label,
    path: p,
    sizeBytes,
    safety: rule.safety,
    requiresAppQuit: rule.requiresAppQuit,
    processNames: rule.processNames,
    appDisplayName: rule.appDisplayName || rule.processNames[0] || null,
    whatItIs: rule.whatItIs,
    appImpact: rule.appImpact
  };
}

// One scan at a time: the main process guards every caller with its own flag.
async function scan(emit = () => {}) {
  scanAbort = false;
  scanRunning = true;
  try {
    return await runScan(emit);
  } finally {
    scanRunning = false;
    scanAbort = false;
  }
}

async function runScan(emit) {
  const t0 = Date.now();
  const disk = await diskUsage();

  emit({ stage: 'caches', detail: 'Measuring cache and app-data folders…' });

  // 1) Rule-based items.
  const expanded = []; // {rule, path}
  for (const rule of RULES) {
    if (scanAbort) break;
    for (const p of rule.paths) {
      const hits = await expandPath(p);
      for (const h of hits) expanded.push({ rule, path: h });
    }
  }
  return measureAndAssemble(expanded, disk, emit, t0);
}

async function measureAndAssemble(expanded, disk, emit, t0) {
  const cancelled = () => scanAbort;
  const byGroup = new Map();
  emit({ stage: 'sizes', detail: 'Sizing locations…' });
  const results = [];
  const jobs = expanded.map(({ rule, path: p }) => async () => {
    const sizeBytes = await duSize(p, { forScan: true });
    results.push(sizeBytes === null ? { unreadable: true, rule, path: p } : { item: makeItem(rule, p, sizeBytes) });
  });
  let done = 0;
  const total = jobs.length;
  const workers = Array.from({ length: Math.min(6, jobs.length) || 1 }, async () => {
    while (jobs.length) {
      const job = jobs.shift();
      if (!job) break;
      await job();
      done += 1;
      if (done % 3 === 0 || done === total) emit({ stage: 'sizes', done, total, detail: `Sizing ${done}/${total} locations…` });
    }
  });
  await Promise.all(workers);

  if (cancelled()) { return assembleResult(byGroup, [], [], null, disk, emit, t0, true); }

  for (const r of results) {
    if (r.unreadable || !r.item.sizeBytes) continue; // nothing to free
    if (!byGroup.has(r.item.groupId)) byGroup.set(r.item.groupId, []);
    byGroup.get(r.item.groupId).push(r.item);
  }

  // 2) App Data Bloat: big Application Support folders with no rule coverage.
  emit({ stage: 'appdata', detail: 'Checking app data folders…' });
  const appSupport = path.join(HOME, 'Library', 'Application Support');
  let bigChildren = [];
  const ruledPaths = new Set(expanded.map((e) => e.path));
  try {
    const entries = await fsp.readdir(appSupport, { withFileTypes: true });
    const candidates = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => path.join(appSupport, e.name))
      .filter((p) => !ruledPaths.has(p));
    const sizes = [];
    await pool(candidates.map((p) => async () => {
      const s = await duSize(p, { forScan: true });
      if (s !== null) sizes.push({ path: p, sizeBytes: s });
    }), 6);
    bigChildren = sizes.filter((x) => x.sizeBytes >= 500 * 1024 * 1024);
    for (const big of bigChildren) {
      if (expanded.some((e) => e.path.startsWith(big.path + path.sep))) continue; // specific rules already handle this folder
      if (isProtected(big.path)) continue; // could never be cleaned anyway
      if (BROWSER_PROFILES.has(path.basename(big.path).toLowerCase())) continue;
      const name = path.basename(big.path);
      byGroupDefaultAdd(byGroup, 'app-data-bloat', {
        id: nextId(),
        groupId: 'app-data-bloat',
        ruleId: 'generic-app-data',
        label: `${name} — App Data`,
        path: big.path,
        sizeBytes: big.sizeBytes,
        safety: 'review',
        requiresAppQuit: false,
        processNames: [name],
        whatItIs: `${name} keeps ${formatGB(big.sizeBytes)} of data here. This may include projects, profiles or documents the app owns — not just cache.`,
        appImpact: 'Open the folder before deleting. If you no longer use this app, removing the folder is usually fine; otherwise leave it alone.'
      });
    }
  } catch { /* Application Support unreadable */ }

  if (cancelled()) { return assembleResult(byGroup, [], [], null, disk, emit, t0, true); }

  // 3) Duplicate runtime bundles inside the big folders.
  emit({ stage: 'duplicates', detail: 'Detecting duplicate copies…' });
  const dupBundles = await findDuplicateBundles(bigChildren, (parentName, count, bytes) => {
    emit({ stage: 'duplicates', detail: `${parentName}: found ${count} duplicate copies` });
  });
  for (const dup of dupBundles) {
    const pretty = dup.parentName === 'autoclaw' ? 'AutoClaw'
      : dup.parentName.charAt(0).toUpperCase() + dup.parentName.slice(1);
    for (const p of dup.remove) {
      byGroupDefaultAdd(byGroup, 'duplicate-copies', {
        id: nextId(),
        groupId: 'duplicate-copies',
        ruleId: 'duplicate-bundle',
        label: `${dup.parentName} — duplicate copy (${shortHash(p)})`,
        path: p,
        sizeBytes: dup.copySizeBytes,
        // 'review': the contents are proven identical, but the app may still
        // look for a copy by its exact folder name.
        safety: 'review',
        requiresAppQuit: true,
        processNames: [dup.parentName],
        appDisplayName: pretty,
        whatItIs: `One of ${dup.keep.length + dup.remove.length} identical copies (${formatGB(dup.copySizeBytes)} each) that ${dup.parentName} accumulated. The two newest copies are kept.`,
        appImpact: 'Most apps carry on with the newest copy. If this one looks for the older folder by name, it may need to download it again.'
      });
    }
  }

  if (cancelled()) { return assembleResult(byGroup, [], [], null, disk, emit, t0, true); }

  // 4) node_modules discovery (never list our own project's dependencies).
  emit({ stage: 'nodemodules', detail: 'Finding node_modules folders…' });
  const ownDir = path.resolve(__dirname, '..', '..');
  const nodeModules = (await findNodeModules((p) => emit({ stage: 'nodemodules', detail: shorten(p) })))
    .filter((n) => !n.path.startsWith(ownDir));
  const nmJobs = nodeModules.map((n) => async () => { n.sizeBytes = (await duSize(n.path, { forScan: true })) || 0; });
  await pool(nmJobs, 6);
  nodeModules.sort((a, b) => b.sizeBytes - a.sizeBytes);

  if (cancelled()) { return assembleResult(byGroup, nodeModules, [], null, disk, emit, t0, true); }

  // 5) Large files.
  emit({ stage: 'largefiles', detail: 'Finding large files…' });
  const largeThresholdMB = 10;
  const largeFiles = await findLargeFiles(largeThresholdMB * 1e6, () => {});

  if (cancelled()) { return assembleResult(byGroup, nodeModules, largeFiles, null, disk, emit, t0, true); }

  // 6) Trash.
  emit({ stage: 'trash', detail: 'Measuring Trash…' });
  const inTrash = await trash.bins((p) => duSize(p, { forScan: true }), { home: HOME });

  const blocked = await blockedFolders();
  return assembleResult(byGroup, nodeModules, largeFiles, inTrash, disk, emit, t0, cancelled(), dupBundles, blocked);
}

function assembleResult(byGroup, nodeModules, largeFiles, inTrash, disk, emit, t0, cancelledOut, dupBundles = [], blocked = []) {
  const groups = GROUPS.map((g) => ({
    ...g,
    items: byGroup.get(g.id) || []
  })).filter((g) => g.items.length);

  const dupGroup = byGroup.get('duplicate-copies') || [];
  if (dupGroup.length) {
    groups.push({ id: 'duplicate-copies', label: 'Duplicate Copies', icon: 'copy', color: '#ff453a', items: dupGroup });
  }

  return withoutIgnored({
    at: new Date().toISOString(),
    durationMs: Date.now() - t0,
    disk,
    groups,
    nodeModules: nodeModules || [],
    largeFiles: largeFiles || [],
    largeThresholdMB: 10,
    duplicateBundles: dupBundles || [],
    trash: inTrash
      ? { ...inTrash, unreadable: inTrash.unreadable || blocked.includes(path.join(HOME, '.Trash')) }
      : { sizeBytes: 0, homeBytes: 0, unreadable: true, drives: [] },
    fdaBlocked: blocked.length > 0,
    cancelled: cancelledOut
  });
}

// Leaves out what is on the Ignore List and adds up the rest. Also used on a
// finished scan, right after the user ignores something.
function withoutIgnored(scan) {
  const keep = (x) => !ignore.touches(x.path);
  const groups = scan.groups.map((g) => ({ ...g, items: g.items.filter(keep) })).filter((g) => g.items.length);
  const items = groups.flatMap((g) => g.items);
  const sum = (list) => list.reduce((s, i) => s + i.sizeBytes, 0);
  // A duplicate copy can sit inside an app-data folder that is listed too;
  // count those bytes once.
  const review = items.filter((i) => i.safety === 'review');
  return {
    ...scan,
    groups,
    safeBytes: sum(items.filter((i) => i.safety === 'safe')),
    reviewBytes: sum(review.filter((i) => !review.some((o) => i.path.startsWith(o.path + path.sep)))),
    nodeModules: scan.nodeModules.filter(keep),
    largeFiles: scan.largeFiles.filter(keep)
  };
}

function byGroupDefaultAdd(map, groupId, item) {
  if (!map.has(groupId)) map.set(groupId, []);
  map.get(groupId).push(item);
}

// ── formatting helpers (shared with CLI output) ───────────────────────────

function shortHash(p) {
  return path.basename(p).slice(0, 8);
}
function shorten(p) {
  return p.replace(HOME, '~');
}

// ── My Clutter: one-level size map of the home folder ────────────────────
// Emits a 'home-overview' progress event per completed entry so the renderer
// can draw the bubble map progressively while measuring continues.

async function overview(root, emit = () => {}) {
  const entries = [];
  let names;
  try {
    names = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const jobs = [];
  for (const e of names) {
    if (e.name.startsWith('.')) continue;
    if (root === '/' && ['System', 'Volumes', 'dev', 'home'].includes(e.name)) continue; // sealed system / mounts
    const full = path.join(root, e.name);
    if (e.isDirectory() && !e.isSymbolicLink()) {
      jobs.push(async () => {
        emit({ stage: 'home-overview', detail: `Measuring ${shorten(full)}…` });
        const sizeBytes = await duSize(full);
        if (sizeBytes !== null) {
          const entry = { name: e.name, path: full, sizeBytes, isDir: true };
          entries.push(entry);
          emit({ stage: 'home-overview', detail: `${e.name}: ${formatGB(sizeBytes)} measured`, entry });
        }
      });
    } else if (e.isFile()) {
      jobs.push(async () => {
        try {
          const st = await fsp.stat(full);
          // Space used on this Mac, as du counts it: an online-only cloud file
          // reports its full size but takes up none.
          const sizeBytes = st.blocks * 512;
          const entry = { name: e.name, path: full, sizeBytes, isDir: false };
          entries.push(entry);
          emit({ stage: 'home-overview', detail: `${e.name}: ${formatGB(sizeBytes)} measured`, entry });
        } catch { /* unreadable */ }
      });
    }
  }
  await pool(jobs, 6);
  entries.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return entries;
}

async function homeOverview(emit = () => {}) {
  return overview(HOME, emit);
}

// Locations offered in the Space Lens selector.
function listLocations() {
  const locs = [
    { id: 'home', name: 'Home Folder', path: HOME },
    { id: 'mac', name: 'Macintosh HD', path: '/', fullDisk: true }
  ];
  for (const c of cloud.list(HOME)) {
    locs.push({ id: c.id, name: c.account ? `${c.name} (${c.account})` : c.name, path: c.path, cloud: true });
  }
  try {
    for (const v of fs.readdirSync('/Volumes')) {
      if (/Macintosh HD/i.test(v)) continue;
      const p = path.join('/Volumes', v);
      try { if (fs.statSync(p).isDirectory()) locs.push({ id: 'vol-' + v, name: v, path: p }); } catch { /* unreadable */ }
    }
  } catch { /* no /Volumes */ }
  return locs;
}
module.exports = { scan, withoutIgnored, cancelScan, duSize, expandPath, findNodeModules, contentDigest, diskUsage, findDuplicateBundles, homeOverview, overview, listLocations, formatGB, shorten };

// ── CLI mode: npm run scan ────────────────────────────────────────────────

if (require.main === module) {
  (async () => {
    console.log('LcinoCare scan — this matches what the app will show.\n');
    const emit = (e) => {
      if (e.detail) process.stdout.write(`\r\x1b[2K${e.detail}`);
    };
    const result = await scan(emit);
    process.stdout.write('\r\x1b[2K');
    console.log(`Disk: ${formatGB(result.disk.usedBytes)} used, ${formatGB(result.disk.freeBytes)} free of ${formatGB(result.disk.totalBytes)}\n`);
    for (const g of result.groups) {
      const total = g.items.reduce((s, i) => s + i.sizeBytes, 0);
      console.log(`\n${g.label} — ${formatGB(total)}`);
      for (const item of g.items.sort((a, b) => b.sizeBytes - a.sizeBytes)) {
        console.log(`  ${formatGB(item.sizeBytes).padStart(8)}  [${item.safety}] ${shorten(item.path)}`);
      }
    }
    if (result.nodeModules.length) {
      console.log(`\nnode_modules — ${formatGB(result.nodeModules.reduce((s, n) => s + n.sizeBytes, 0))}`);
      for (const n of result.nodeModules.slice(0, 15)) console.log(`  ${formatGB(n.sizeBytes).padStart(8)}  ${shorten(n.path)}`);
      if (result.nodeModules.length > 15) console.log(`  … and ${result.nodeModules.length - 15} more`);
    }
    console.log(`\nLarge files (>10 MB): ${result.largeFiles.length}`);
    for (const f of result.largeFiles.slice(0, 10)) console.log(`  ${formatGB(f.sizeBytes).padStart(8)}  ${shorten(f.path)}`);
    console.log(`\nTrash: ${formatGB(result.trash.sizeBytes)}${result.trash.unreadable ? ' (unreadable — grant Full Disk Access)' : ''}`);
    console.log(`\nSAFE to clean total:   ${formatGB(result.safeBytes)}`);
    console.log(`REVIEW before delete:  ${formatGB(result.reviewBytes)}`);
    console.log(`Scan took ${(result.durationMs / 1000).toFixed(1)}s`);
  })();
}
