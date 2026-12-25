'use strict';

// LcinoCare — Browser Care: what each browser keeps on this Mac, and the
// extensions inside it.
//   cache  made again by the browser
//   slow   comes back with a download
//   off / wide / ext   extensions, only shown
// Extensions are never removed here: the browser keeps its own list of them,
// and deleting the folder leaves a broken entry behind.
// History, cookies and logins belong to Privacy Items and are not looked at.

const { execFile } = require('child_process');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const ignore = require('./ignore');
const { isProtected } = require('./cleaner');
const { duSize } = require('./scanner');

const MIN_BYTES = 1048576;

// data and cache: inside Application Support and Caches.
const CHROMIUM = [
  ['Google Chrome', 'Google/Chrome'], ['Google Chrome Beta', 'Google/Chrome Beta'], ['Google Chrome Canary', 'Google/Chrome Canary'],
  ['Microsoft Edge', 'Microsoft Edge'], ['Brave Browser', 'BraveSoftware/Brave-Browser'], ['Arc', 'Arc/User Data', 'Arc'],
  ['Vivaldi', 'Vivaldi'], ['Opera', 'com.operasoftware.Opera'], ['Chromium', 'Chromium'], ['1browser', '1browser']
].map(([name, data, cache = data]) => ({ name, data, cache }));

const PROFILE_CACHES = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Service Worker/ScriptCache'];
const SHARED_CACHES = ['ShaderCache', 'GrShaderCache', 'GraphiteDawnCache', 'GPUPersistentCache', 'component_crx_cache', 'extensions_crx_cache'];
const SAFARI_CACHES = [
  'Containers/com.apple.Safari/Data/Library/Caches/com.apple.Safari',
  'Containers/com.apple.Safari/Data/Library/Caches/WebKit',
  'Caches/com.apple.Safari'
];
const SAFARI_POINTS = ['com.apple.Safari.web-extension', 'com.apple.Safari.extension', 'com.apple.Safari.content-blocker'];

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 15000, maxBuffer: 8 * 1048576 }, (err, out) => resolve(err ? '' : String(out)));
});
const json = async (p) => { try { return JSON.parse(await fsp.readFile(p, 'utf8')); } catch { return null; } };
const isRefused = (err) => !!err && (err.code === 'EPERM' || err.code === 'EACCES');
const day = (ms) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

// A pattern that covers every website, not a list of named ones.
const everySite = (patterns) => patterns.some((p) => p === '<all_urls>' || /^(\*|https?):\/\/\*\/\*?$/.test(p));

// Chrome counts microseconds from 1601.
const chromeDate = (v) => { const ms = Number(v) / 1000 - 11644473600000; return ms > 0 ? ms : 0; };

function extension({ browser, name, version, profile, on, wide, added, how, key, same = key, dir, reveal }) {
  const access = wide === null ? '' : wide ? 'It can read and change what you see on every website.' : 'It cannot open every website.';
  return {
    key, same, version, profile, app: browser, kind: !on ? 'off' : wide ? 'wide' : 'ext', label: name, dir, reveal: reveal || null, files: [],
    where: [version && `Version ${version}`, profile, added && `added ${day(added)}`].filter(Boolean).join(' · '),
    note: [on ? access : 'It does nothing while it is off, but it still takes space.', how].filter(Boolean).join(' ')
  };
}

// Names such as __MSG_appName__ are kept in a language file next to the manifest.
async function realName(name, dir, locale) {
  const m = /^__MSG_(.+)__$/.exec(name || '');
  if (!m) return name;
  for (const l of [locale, 'en', 'en_US'].filter(Boolean)) {
    const words = await json(path.join(dir, '_locales', path.basename(l), 'messages.json'));
    const hit = words && Object.keys(words).find((k) => k.toLowerCase() === m[1].toLowerCase());
    if (hit && words[hit].message) return words[hit].message;
  }
  return null;
}

// The same extension in several profiles is one line. It stays apart when it is
// on in one profile and off in another.
function together(list) {
  const groups = new Map();
  for (const e of list) groups.set(`${e.same}#${e.kind}#${e.note}`, [...(groups.get(`${e.same}#${e.kind}#${e.note}`) || []), e]);
  return [...groups.values()].map((g) => {
    if (g.length === 1) return { ...g[0], dirs: [g[0].dir] };
    const versions = [...new Set(g.map((e) => e.version))];
    const names = g.map((e) => e.profile);
    const where = [versions.length === 1 && versions[0] && `Version ${versions[0]}`, `in ${g.length} profiles: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`];
    return { ...g[0], where: where.filter(Boolean).join(' · '), dirs: g.map((e) => e.dir) };
  });
}

async function chromiumExtensions(browser, root, profiles) {
  const out = [];
  for (const { dir, label } of profiles) {
    const found = new Map();
    for (const file of ['Preferences', 'Secure Preferences']) {
      const settings = ((await json(path.join(dir, file))) || {}).extensions;
      for (const [id, s] of Object.entries((settings && settings.settings) || {})) if (s && typeof s === 'object') found.set(id, { ...found.get(id), ...s });
    }
    for (const [id, s] of found) {
      if ([5, 10].includes(s.location) || typeof s.path !== 'string') continue; // built into the browser
      const at = path.isAbsolute(s.path) ? s.path : path.join(dir, 'Extensions', s.path);
      const manifest = (await json(path.join(at, 'manifest.json'))) || s.manifest;
      if (!manifest || manifest.theme) continue; // removed long ago, or only colours
      const active = s.active_permissions;
      const hosts = active
        ? [...(active.explicit_host || []), ...(active.scriptable_host || [])]
        : [...(manifest.permissions || []), ...(manifest.host_permissions || []), ...(manifest.content_scripts || []).flatMap((c) => c.matches || [])];
      const reasons = s.disable_reasons;
      const on = s.state !== 0 && !(Array.isArray(reasons) ? reasons.length : reasons);
      out.push(extension({
        browser: browser.name, key: `${dir}#${id}`, same: `${browser.name}#${id}`, dir: at, version: manifest.version, profile: profiles.length > 1 ? label : '',
        name: (await realName(manifest.name, at, manifest.default_locale)) || (await realName((s.manifest || {}).name, at)) || id,
        on, wide: everySite(hosts.filter((h) => typeof h === 'string')), added: chromeDate(s.first_install_time || s.install_time),
        how: [7, 9].includes(s.location) ? 'It was installed by a rule on this Mac, not by you. If this is not a work Mac, find out why.'
          : s.location === 4 ? 'It was loaded from a folder on this Mac, not from the store.' : ''
      }));
    }
  }
  return out;
}

async function chromium(browser, lib) {
  const root = path.join(lib, 'Application Support', browser.data);
  const processNames = [browser.name];
  let names = [];
  let blocked = false;
  try { names = (await fsp.readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name); } catch (err) { blocked = isRefused(err); }
  const people = ((((await json(path.join(root, 'Local State'))) || {}).profile || {}).info_cache) || {};
  const profiles = names.filter((n) => n === 'Default' || /^Profile \d+$/.test(n)).map((n) => ({ dir: path.join(root, n), label: (people[n] && people[n].name) || n }));
  // Opera keeps a single profile in the folder itself.
  if (!profiles.length && names.includes('Extensions')) profiles.push({ dir: root, label: '' });
  return {
    blocked,
    rows: [
      {
        key: `${browser.data}#cache`, app: browser.name, kind: 'cache', label: `${browser.name} cache`, processNames,
        paths: [path.join(lib, 'Caches', browser.cache), ...SHARED_CACHES.map((c) => path.join(root, c)), ...profiles.flatMap((p) => PROFILE_CACHES.map((c) => path.join(p.dir, c)))],
        note: 'Pages load a little slower at first. Passwords, history, bookmarks and open tabs stay.'
      },
      {
        key: `${browser.data}#offline`, app: browser.name, kind: 'slow', label: 'Offline copies of websites', processNames,
        paths: profiles.map((p) => path.join(p.dir, 'Service Worker', 'CacheStorage')),
        note: 'Sites saved these so they open faster or without internet. Each site downloads its files again on your next visit.'
      },
      {
        key: `${browser.data}#model`, app: browser.name, kind: 'slow', label: 'Built-in AI model', processNames,
        paths: [path.join(root, 'OptGuideOnDeviceModel')],
        note: 'The browser downloaded it for its own AI features. While those are on, it may download the model again.'
      }
    ],
    extensions: await chromiumExtensions(browser, root, profiles)
  };
}

async function firefox(lib) {
  const root = path.join(lib, 'Application Support', 'Firefox', 'Profiles');
  let names = [];
  let blocked = false;
  try { names = (await fsp.readdir(root)).filter((n) => !n.startsWith('.')); } catch (err) { blocked = isRefused(err); }
  const extensions = [];
  const lists = (await Promise.all(names.map(async (n) => ({ n, list: ((await json(path.join(root, n, 'extensions.json'))) || {}).addons })))).filter((x) => Array.isArray(x.list));
  for (const { n, list } of lists) {
    for (const a of list) {
      if (!a || a.type !== 'extension' || a.location !== 'app-profile') continue; // the rest is part of Firefox
      extensions.push(extension({
        browser: 'Firefox', key: `firefox#${n}#${a.id}`, same: `Firefox#${a.id}`, name: (a.defaultLocale && a.defaultLocale.name) || a.id, version: a.version, dir: a.path || null,
        profile: lists.length > 1 ? n.replace(/^[^.]*\./, '') : '', on: !!a.active, wide: everySite((a.userPermissions && a.userPermissions.origins) || []), added: a.installDate || 0
      }));
    }
  }
  return {
    blocked, extensions,
    rows: [{
      key: 'firefox#cache', app: 'Firefox', kind: 'cache', label: 'Firefox cache', processNames: ['Firefox'], paths: [path.join(lib, 'Caches', 'Firefox')],
      note: 'Pages load a little slower at first. Passwords, history, bookmarks and open tabs stay.'
    }]
  };
}

// macOS lists Safari extensions as blocks of "Key = value" lines.
function parseSafari(text) {
  const out = [];
  for (const block of String(text).split(/^(?=[ +\-!=?]\s+\S+\([^)]*\)\s*(?:\t|$))/m)) {
    const id = (/^[ +\-!=?]\s+(\S+)\(([^)]*)\)/.exec(block) || []);
    const get = (k) => (new RegExp(`^\\s*${k} = (.+)$`, 'm').exec(block) || [])[1];
    if (id[1]) out.push({ id: id[1], version: id[2] === 'null' ? '' : id[2], name: get('Display Name') || get('Short Name') || id[1], app: get('Parent Name') || '', appPath: get('Parent Bundle') || null, dir: get('Path') || null });
  }
  return out;
}

async function safari(lib, pluginkit) {
  const texts = await Promise.all(SAFARI_POINTS.map((p) => pluginkit('/usr/bin/pluginkit', ['-mvvv', '-p', p])));
  const seen = new Map(texts.flatMap(parseSafari).map((x) => [x.id, x]));
  const blocked = await fsp.readdir(path.join(lib, 'Containers/com.apple.Safari/Data/Library/Caches')).then(() => false, isRefused);
  return {
    blocked,
    rows: [{
      key: 'safari#cache', app: 'Safari', kind: 'cache', label: 'Safari cache', processNames: ['Safari'], paths: SAFARI_CACHES.map((p) => path.join(lib, p)),
      note: 'Pages load a little slower at first. Passwords, history, bookmarks and open tabs stay.'
    }],
    // Whether one is switched on is known only to Safari.
    extensions: [...seen.values()].map((x) => extension({
      browser: 'Safari', key: `safari#${x.id}`, name: x.name, version: x.version, on: true, wide: null, dir: x.dir, reveal: x.appPath,
      how: x.app ? `It is part of the app ${x.app} and goes when you uninstall that app.` : 'It is part of an app and goes when you uninstall that app.'
    }))
  };
}

async function scan({ home = os.homedir(), pluginkit = run } = {}) {
  const lib = path.join(home, 'Library');
  const found = await Promise.all([...CHROMIUM.map((b) => chromium(b, lib)), firefox(lib), safari(lib, pluginkit)]);
  const items = [];
  for (const b of found) {
    for (const r of b.rows) {
      const files = [];
      for (const p of r.paths) {
        if (ignore.touches(p) || isProtected(p)) continue;
        const st = await fsp.lstat(p).catch(() => null);
        if (!st || !st.isDirectory()) continue;
        const sizeBytes = (await duSize(p)) || 0;
        if (sizeBytes) files.push({ path: p, sizeBytes, processNames: r.processNames, appDisplayName: r.app });
      }
      const sizeBytes = files.reduce((s, f) => s + f.sizeBytes, 0);
      if (sizeBytes < MIN_BYTES) continue;
      files.sort((x, y) => y.sizeBytes - x.sizeBytes);
      items.push({ id: r.key, app: r.app, kind: r.kind, label: r.label, where: files[0].path.replace(home, '~'), note: r.note, sizeBytes, reveal: files[0].path, files });
    }
    for (const { key, same, version, profile, dir, dirs, ...e } of together(b.extensions)) {
      let sizeBytes = 0;
      for (const d of new Set(dirs)) if (d) sizeBytes += (await duSize(d)) || 0;
      items.push({ id: key, ...e, sizeBytes });
    }
  }
  items.sort((a, b) => b.sizeBytes - a.sizeBytes || a.label.localeCompare(b.label));
  return { ok: true, items, blocked: found.some((b) => b.blocked), totalBytes: items.filter((i) => i.files.length).reduce((s, i) => s + i.sizeBytes, 0) };
}

module.exports = { scan, parseSafari, everySite };
