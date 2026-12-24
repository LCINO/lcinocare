'use strict';

// LcinoCare — App Updater (the honest kind).
// Many Mac apps publish their own Sparkle update feed; the URL lives in the
// app's Info.plist (SUFeedURL). For those apps we fetch the feed, read the
// newest advertised version, and compare it with what's installed.
// Apps without a public feed are reported as "manual" — LcinoCare refuses to
// invent version numbers it cannot verify.

const { spawn } = require('child_process');
const path = require('path');
const uninstaller = require('./uninstaller');

function plutilJson(plist) {
  return new Promise((resolve) => {
    const child = spawn('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist]);
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('close', (code) => {
      if (code !== 0) return resolve(null);
      try { resolve(JSON.parse(out)); } catch { resolve(null); }
    });
    child.on('error', () => resolve(null));
  });
}

function fetchText(url, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'LcinoCare/1.9' } })
      .then((r) => (r.ok ? r.text() : null))
      .then((t) => { clearTimeout(timer); resolve(t); })
      .catch(() => { clearTimeout(timer); resolve(null); });
  });
}

// "1.2.3" vs "2.0" — numeric per segment; junk stripped per segment.
function cmpVersion(a, b) {
  if (!a || !b) return 0;
  const norm = (v) => String(v).replace(/^v/i, '').split(/[.\-_+]/).map((s) => {
    const n = parseInt(s, 10);
    return isNaN(n) ? s.toLowerCase() : n;
  });
  const A = norm(a), B = norm(b);
  const len = Math.max(A.length, B.length);
  for (let i = 0; i < len; i++) {
    const x = A[i] ?? 0, y = B[i] ?? 0;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x > y ? 1 : -1;
    return String(x) > String(y) ? 1 : -1;
  }
  return 0;
}

const decodeXml = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

// The newest version the feed offers to this Mac, by Sparkle's own rules.
// Skipped: other channels (betas), versions that need a newer macOS or a newer
// installed build, and versions dated in the future, which the developer has
// listed but not released yet (reported as `upcoming`).
function latestFromAppcast(xml, { osVersion = null, build = null, now = Date.now() } = {}) {
  if (!xml) return null;
  const clean = xml.replace(/<!--[\s\S]*?-->/g, '').replace(/<sparkle:deltas>[\s\S]*?<\/sparkle:deltas>/gi, '');
  let best = null, upcoming = null;
  for (const item of clean.match(/<item[\s>][\s\S]*?<\/item>/gi) || []) {
    const enc = (item.match(/<enclosure\b[^>]*>/i) || [''])[0];
    const attr = (n) => { const m = enc.match(new RegExp(`\\s${n}=(?:"([^"]*)"|'([^']*)')`, 'i')); return m ? decodeXml(m[1] ?? m[2]).trim() : null; };
    const tag = (n) => { const m = item.match(new RegExp(`<${n}[^>]*>\\s*(?:<!\\[CDATA\\[)?([^<\\]]+)`, 'i')); return m ? decodeXml(m[1]).trim() : null; };
    const v = {
      shortVersion: tag('sparkle:shortVersionString') || attr('sparkle:shortVersionString'),
      build: tag('sparkle:version') || attr('sparkle:version'),
      url: attr('url'),
      length: parseInt(attr('length'), 10) || null,
      edSignature: attr('sparkle:edSignature')
    };
    if (!v.shortVersion && !v.build) continue;
    if (tag('sparkle:channel')) continue;
    const os = attr('sparkle:os');
    if (os && !/^macos$/i.test(os)) continue;
    const minOs = tag('sparkle:minimumSystemVersion');
    if (minOs && osVersion && cmpVersion(minOs, osVersion) > 0) continue;
    const minBuild = tag('sparkle:minimumUpdateVersion');
    if (minBuild && build && cmpVersion(minBuild, build) > 0) continue;
    const newer = (o) => !o || cmpVersion(v.build || v.shortVersion, o.build || o.shortVersion) > 0;
    const date = Date.parse(tag('pubDate') || '');
    if (date > now) { if (newer(upcoming)) upcoming = v; continue; }
    if (newer(best)) best = v;
  }
  return best || upcoming ? { ...(best || { shortVersion: null, build: null, url: null }), upcoming } : null;
}

// Sparkle compares build numbers; the visible version is the fallback.
function isNewer(v, installed) {
  if (!v) return false;
  if (v.build && installed.build) return cmpVersion(v.build, installed.build) > 0;
  return cmpVersion(v.shortVersion, installed.version) > 0;
}

// What the last scan found, by app path: the only updates LcinoCare will install.
const found = new Map();

async function scan({ onProgress = () => {} } = {}) {
  const apps = await uninstaller.listApps();
  const results = [];
  const osVersion = process.getSystemVersion ? process.getSystemVersion() : null;

  // pass 1 — read every Info.plist
  const metas = [];
  for (let i = 0; i < apps.length; i++) {
    const app = apps[i];
    onProgress({ stage: 'updates', done: i, total: apps.length, detail: `Reading ${app.name}…` });
    const meta = await plutilJson(path.join(app.path, 'Contents', 'Info.plist'));
    metas.push({
      id: `up-${i}`,
      name: app.name,
      path: app.path,
      version: meta && (meta.CFBundleShortVersionString || meta.CFBundleVersion) || null,
      build: meta && meta.CFBundleVersion || null,
      feedUrl: meta && meta.SUFeedURL || null
    });
  }

  // pass 2 — fetch feeds concurrently
  const withFeed = metas.filter((m) => m.feedUrl && /^https?:\/\//.test(m.feedUrl));
  const jobs = withFeed.map((m) => async () => {
    const latest = latestFromAppcast(await fetchText(m.feedUrl), { osVersion, build: m.build });
    if (!latest) return;
    m.latest = latest.shortVersion || latest.build || null;
    m.hasUpdate = isNewer(latest, m);
    if (m.hasUpdate) m.update = { url: latest.url, length: latest.length, edSignature: latest.edSignature };
    else if (isNewer(latest.upcoming, m)) m.upcoming = latest.upcoming.shortVersion || latest.upcoming.build;
  });
  const workers = Array.from({ length: Math.min(6, jobs.length) }, async () => {
    while (jobs.length) {
      const j = jobs.shift();
      if (j) await j();
    }
  });
  await Promise.all(workers);

  found.clear();
  for (const m of metas) {
    if (m.hasUpdate) found.set(m.path, { path: m.path, update: m.update });
    results.push({
      id: m.id,
      name: m.name,
      path: m.path,
      version: m.version || '—',
      latest: m.latest || null,
      hasFeed: !!m.feedUrl,
      hasUpdate: !!m.hasUpdate,
      upcoming: m.upcoming || null
    });
  }

  results.sort((a, b) => (b.hasUpdate - a.hasUpdate) || a.name.localeCompare(b.name));
  return {
    ok: true,
    apps: results,
    updates: results.filter((r) => r.hasUpdate).length,
    withFeed: results.filter((r) => r.hasFeed).length,
    noFeed: results.filter((r) => !r.hasFeed).length
  };
}

module.exports = { scan, cmpVersion, latestFromAppcast, isNewer, foundUpdate: (p) => found.get(p) || null, forget: (p) => found.delete(p) };
