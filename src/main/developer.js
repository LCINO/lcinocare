'use strict';

// LcinoCare — Developer Cleanup: what developer tools download and build.
//   • tool caches — the 'dev-caches' rules, shared with the Cleanup scan
//   • AI models — each downloaded model on its own row (Hugging Face, Whisper, PyTorch, LM Studio)
//   • node_modules of projects nobody has touched for a while
//   • Docker and Ollama — size only; their data is not ours to delete
// kinds: 'rebuild' (comes back by itself), 'slow' (comes back, but costs a big
// download or a long build), 'info' (shown, never cleaned here).

const { execFile } = require('child_process');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { RULES } = require('./rules');
const { isProtected } = require('./cleaner');
const ignore = require('./ignore');
const { duSize, expandPath, findNodeModules } = require('./scanner');

const DAY = 86400000;
const MIN_BYTES = 1048576;
const IDLE_DAYS = 60; // a project changed more recently keeps its node_modules

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 10000, maxBuffer: 32 * 1048576 }, (_err, out) => resolve(String(out || '')));
});

// What is running, and from which folders. A server started as "node app.js"
// names no folder in its command, so working folders are read as well.
async function readActivity(home) {
  const [args, lsof] = await Promise.all([
    run('/bin/ps', ['-Axo', 'args=']),
    run('/usr/sbin/lsof', ['-w', '-a', '-d', 'cwd', '-u', String(process.getuid()), '-Fn'])
  ]);
  const agents = path.join(home, 'Library', 'LaunchAgents');
  let plists = '';
  try {
    for (const f of await fsp.readdir(agents)) {
      if (f.endsWith('.plist')) plists += await fsp.readFile(path.join(agents, f), 'utf8').catch(() => '');
    }
  } catch { /* none */ }
  const cwds = [...new Set(lsof.split('\n').filter((l) => l.startsWith('n/')).map((l) => l.slice(1)))]
    .filter((c) => c !== '/' && c !== home);
  return { text: `${args}\n${plists}`, cwds };
}

function inUse(dir, activity) {
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  return activity.text.includes(dir + path.sep) || activity.text.includes(dir + '<') || activity.text.includes(dir + '"')
    || activity.cwds.some((c) => inside(c, dir) || inside(dir, c));
}

// Newest change in a project, not counting node_modules. Stops at the first
// recent one; a project too big to look through counts as recent.
async function lastChange(project, recentAfter) {
  let newest = 0;
  let looked = 0;
  const queue = [{ dir: project, depth: 0 }];
  const see = async (p) => { try { newest = Math.max(newest, (await fsp.stat(p)).mtimeMs); } catch { /* gone */ } };
  await see(path.join(project, '.git', 'index'));
  await see(path.join(project, '.git', 'logs', 'HEAD'));
  while (queue.length && newest <= recentAfter) {
    const { dir, depth } = queue.shift();
    let list;
    try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of list) {
      if (e.name === '.DS_Store' || e.name === '.git' || e.isSymbolicLink()) continue;
      if (++looked > 6000) return Date.now();
      const full = path.join(dir, e.name);
      await see(full); // node_modules itself too: its date is the last install
      if (e.isDirectory() && e.name !== 'node_modules' && depth < 6) queue.push({ dir: full, depth: depth + 1 });
    }
  }
  return newest;
}

const modelName = (folder) => folder.replace(/^(models|datasets|spaces)--/, '').split('--');

async function scan(home = os.homedir(), activity = null) {
  const now = Date.now();
  const act = activity || await readActivity(home);
  const rows = [];
  const add = (row) => rows.push({ processNames: [], ...row });

  // Tool caches
  for (const r of RULES.filter((x) => x.group === 'dev-caches')) {
    const paths = (await Promise.all(r.paths.map((p) => expandPath(p.replace(/^~/, home))))).flat();
    // a build running in the background has these open without any app window
    if (/^(Gradle|Maven)$/.test(r.tool) && (/org\.gradle\.launcher/.test(act.text) || paths.some((p) => inUse(p, act)))) continue;
    add({ kind: r.safety === 'safe' ? 'rebuild' : 'slow', app: r.tool, label: r.label, where: r.whatItIs, note: r.appImpact, paths, processNames: r.processNames, appDisplayName: r.appDisplayName });
  }
  const npx = (await expandPath(path.join(home, '.npm', '_npx', '*'))).filter((p) => !inUse(p, act));
  add({ kind: 'rebuild', app: 'npm', label: 'npx Packages', where: 'Tools you started with npx. Those running now are left out.', note: 'npx downloads a tool again the next time you use it.', paths: npx });

  // AI models. The folder above them also holds the user's sign-in token, so
  // only the model folders themselves are ever listed.
  const hub = path.join(home, '.cache', 'huggingface', 'hub');
  for (const p of (await Promise.all(['models', 'datasets', 'spaces'].map((k) => expandPath(path.join(hub, `${k}--*`))))).flat()) {
    if (inUse(p, act)) continue;
    const parts = modelName(path.basename(p));
    const dataset = path.basename(p).startsWith('datasets--');
    add({ kind: 'slow', app: 'Hugging Face', label: parts.slice(1).join('--') || parts[0], where: `AI ${dataset ? 'dataset' : 'model'} by ${parts[0]}`, note: 'Apps that use it, such as captions or voice tools, must download it again.', paths: [p] });
  }
  for (const [p, app] of [[path.join(home, '.cache', 'whisper', '*.pt'), 'Whisper'], [path.join(home, '.cache', 'torch', 'hub', 'checkpoints', '*'), 'PyTorch']]) {
    for (const f of await expandPath(p)) add({ kind: 'slow', app, label: path.basename(f), where: 'AI model', note: 'Programs that use it must download it again.', paths: [f] });
  }

  // LM Studio keeps models as models/<maker>/<model>; older versions in .cache.
  for (const root of [path.join(home, '.lmstudio', 'models'), path.join(home, '.cache', 'lm-studio', 'models')]) {
    for (const p of await expandPath(path.join(root, '*', '*'))) {
      if (path.basename(p).startsWith('.') || inUse(p, act)) continue;
      add({ kind: 'slow', app: 'LM Studio', label: path.basename(p), where: `AI model by ${path.basename(path.dirname(p))}`, note: 'LM Studio must download it again before you can chat with it.', paths: [p], processNames: ['LM Studio'], appDisplayName: 'LM Studio' });
    }
  }

  // node_modules of idle projects
  const seen = new Set();
  for (const { path: p } of await findNodeModules(() => {}, home)) {
    const project = path.dirname(p);
    if (seen.has(p) || project === home || !fs.existsSync(path.join(project, 'package.json')) || inUse(project, act)) continue;
    seen.add(p);
    const changed = await lastChange(project, now - IDLE_DAYS * DAY);
    if (now - changed <= IDLE_DAYS * DAY) continue;
    const months = Math.floor((now - changed) / (30 * DAY));
    add({ kind: 'slow', app: 'node_modules', label: path.basename(project), where: `${path.dirname(project).replace(home, '~')} · not changed for ${months} months`, note: 'Your code stays. Run the install command in the project before you use it again.', paths: [p] });
  }

  const items = [];
  const measure = async (r) => {
    const files = [];
    for (const p of r.paths) {
      if (isProtected(p) || ignore.touches(p)) continue;
      const sizeBytes = (await duSize(p)) || 0;
      if (sizeBytes) files.push({ path: p, sizeBytes, processNames: r.processNames, appDisplayName: r.appDisplayName });
    }
    const sizeBytes = files.reduce((s, f) => s + f.sizeBytes, 0);
    if (sizeBytes >= MIN_BYTES) items.push({ id: files[0].path, app: r.app, kind: r.kind, label: r.label, where: r.where, note: r.note, sizeBytes, reveal: files[0].path, files });
  };
  const queue = [...rows];
  await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await measure(queue.shift()); }));

  // Size only: no path is handed out as an item, so nothing here can be cleaned.
  for (const [app, dir, label, note] of [
    ['Docker', path.join(home, 'Library', 'Containers', 'com.docker.docker', 'Data'), 'Images, containers and volumes', 'This can hold your databases. Use “docker system prune” or Docker Desktop to remove what you no longer need.'],
    ['Ollama', path.join(home, '.ollama', 'models'), 'AI models', 'Models share files with each other. Use “ollama list” and “ollama rm” to remove one.']
  ]) {
    const sizeBytes = fs.existsSync(dir) ? await duSize(dir) : 0;
    if (sizeBytes >= MIN_BYTES) items.push({ id: `info:${app}`, app, kind: 'info', label, where: 'Managed by its own app', note, sizeBytes, reveal: dir, files: [] });
  }

  items.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return { ok: true, items, totalBytes: items.filter((i) => i.kind !== 'info').reduce((s, i) => s + i.sizeBytes, 0) };
}

module.exports = { scan, inUse, lastChange, readActivity };
