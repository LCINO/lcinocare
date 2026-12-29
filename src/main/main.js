'use strict';

// LcinoCare — main process: window lifecycle, IPC wiring, single-flight scan.

const { app, BrowserWindow, Menu, ipcMain, shell, nativeTheme, dialog, nativeImage, Notification, powerMonitor } = require('electron');
const path = require('path');

const scanner = require('./scanner');
const cleaner = require('./cleaner');
const duplicates = require('./duplicates');
const health = require('./health');
const processesMod = require('./processes');
const battery = require('./battery');
const ssd = require('./ssd');
const heat = require('./heat');
const timeline = require('./timeline');
const uninstaller = require('./uninstaller');
const leftovers = require('./leftovers');
const startup = require('./startup');
const guard = require('./guard');
const hang = require('./hang');
const network = require('./network');
const dmgmover = require('./dmgmover');
const search = require('./search');
const snapshots = require('./snapshots');
const maintenance = require('./maintenance');
const downloads = require('./downloads');
const ignore = require('./ignore');
const trash = require('./trash');
const iosBackups = require('./iosbackups');
const plugins = require('./plugins');
const browsers = require('./browsers');
const email = require('./email');
const updates = require('./updates');
const cloud = require('./cloud');
const checkup = require('./checkup');
const morning = require('./morning');
const creator = require('./creator');
const developer = require('./developer');
const appUpdate = require('./appupdate');
const privacy = require('./privacy');
const protection = require('./protection');
const shredder = require('./shredder');
const similar = require('./similar');
const fileTherapy = require('./filetherapy');
const menuBar = require('./menu');
const around = require('./around');
const screenClean = require('./screenclean');
const schedule = require('./schedule');
const appearance = require('./appearance');
const language = require('./language');
const { t } = language;
const { cmpVersion } = require('./updates');

app.setName('LcinoCare');
ignore.init(app.getPath('userData'));

// Single instance: a second launch hands off to the running one. The
// --background-scan flag (scheduled scan via launchd) is forwarded along.
const gotLock = app.requestSingleInstanceLock();
const bgScanArgv = process.argv.includes('--background-scan');
if (!gotLock) {
  if (bgScanArgv) { /* the running instance will scan */ }
  app.quit();
}

let win = null;
let scanning = false;
let userScanRunning = false; // the scan a Stop button may cancel (not Quick Clean's or the scheduled one)
const HOME_PATH = require('os').homedir();
let lastScan = null;
let appsCache = null;

// Every path the main process has put in front of the user (scan results,
// finder tools, app inspections), mapped to the processes that own it.
// Delete requests may only name these, so a renderer bug or injected script
// cannot ask us to trash an arbitrary path.
const offeredPaths = new Map();
// Browser trace files found by the Privacy scan (History, Cookies, *.sqlite).
// Kept apart: they are cleanable only through privacy:clean.
const privacyPaths = new Map();
function offer(result, into = offeredPaths, depth = 0) {
  if (!result || typeof result !== 'object' || depth > 8) return result;
  if (Array.isArray(result)) {
    result.forEach((r) => offer(r, into, depth + 1));
    return result;
  }
  if (typeof result.path === 'string') {
    const key = path.resolve(result.path);
    const names = Array.isArray(result.processNames) ? result.processNames : [];
    into.set(key, [...new Set([...(into.get(key) || []), ...names])]);
  }
  for (const v of Object.values(result)) if (v && typeof v === 'object') offer(v, into, depth + 1);
  return result;
}

// iPhone and iPad backups the last search found. Their folder is on the
// blocklist; these exact folders are the only way in.
const backupPaths = new Set();
// Add-ons in /Library the last search found. Finder moves these.
const sharedPlugins = new Set();

// Files the user picked in the Shredder's own file dialog — the only paths
// the Shredder will ever accept.
const pickedForShred = new Set();

const pageColor = () => (nativeTheme.shouldUseDarkColors ? '#130B22' : '#F6F5FA');

// Light, dark or the same as macOS, for all windows at once.
function setAppearance(mode) {
  if (!appearance.MODES.includes(mode)) return nativeTheme.themeSource;
  nativeTheme.themeSource = mode;
  appearance.write(app.getPath('userData'), mode);
  menu(); // moves the tick
  if (win && !win.isDestroyed()) win.webContents.send('lcino:appearance', mode);
  return mode;
}

// English or Bengali, for all windows, menus and notifications at once.
function setLanguage(lang) {
  if (language.set(app.getPath('userData'), lang)) {
    menu();
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('lcino:language', lang);
  }
  return language.get();
}

const openDialog = ({ message, buttonLabel, ...rest }) => dialog.showOpenDialog(win, {
  ...rest, ...(message && { message: t(message) }), ...(buttonLabel && { buttonLabel: t(buttonLabel) })
});

function createWindow() {
  win = new BrowserWindow({
    width: 1220,
    height: 800,
    minWidth: 1000,
    minHeight: 640,
    title: 'LcinoCare',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    // shown until the page paints; the same colors as theme.css
    backgroundColor: pageColor(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.on('closed', () => (win = null));
}

function menu() {
  const template = [
    {
      label: 'LcinoCare',
      submenu: [
        { label: t('About LcinoCare'), role: 'about' },
        { label: t('Check for Updates…'), click: () => {
            const w = BrowserWindow.getAllWindows()[0];
            if (w && !w.isDestroyed()) w.webContents.send('lcino:check-updates');
          } },
        { type: 'separator' },
        { label: t('Hide LcinoCare'), role: 'hide' },
        { label: t('Quit LcinoCare'), role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { label: t('Undo'), role: 'undo' }, { label: t('Redo'), role: 'redo' }, { type: 'separator' },
        { label: t('Cut'), role: 'cut' }, { label: t('Copy'), role: 'copy' }, { label: t('Paste'), role: 'paste' }, { label: t('Select All'), role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: t('Appearance'), submenu: [['light', 'Light'], ['dark', 'Dark'], ['system', 'Same as macOS']].map(([mode, label]) => (
          { label: t(label), type: 'radio', checked: nativeTheme.themeSource === mode, click: () => setAppearance(mode) })) },
        { label: t('Language'), submenu: [['en', 'English'], ['bn', 'বাংলা']].map(([lang, label]) => (
          { label, type: 'radio', checked: language.get() === lang, click: () => setLanguage(lang) })) },
        { type: 'separator' },
        { label: t('Reload'), role: 'reload' }, { label: 'Developer Tools', role: 'toggleDevTools' }, { type: 'separator' },
        { label: t('Actual Size'), role: 'resetZoom' }, { label: t('Zoom In'), role: 'zoomIn' }, { label: t('Zoom Out'), role: 'zoomOut' }
      ]
    },
    { label: 'Window', submenu: [{ label: t('Minimize'), role: 'minimize' }, { role: 'zoom' }] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function emitProgress(event) {
  if (win && !win.isDestroyed()) win.webContents.send('lcino:scan-progress', event);
}

async function runScan() {
  if (scanning) return { ok: false, reason: 'busy' };
  scanning = true;
  userScanRunning = true;
  try {
    const result = offer(await scanner.scan(emitProgress));
    userScanRunning = false;
    if (result.cancelled) return { ok: true, result }; // incomplete: keep the last full scan
    lastScan = result;
    if (!appsCache) {
      appsCache = await uninstaller.listApps();
    }
    search.buildFrom(lastScan, appsCache);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, reason: String(err && err.message ? err.message : err) };
  } finally {
    scanning = false;
    userScanRunning = false;
  }
}


// ── app self-update (Phase C) ─────────────────────────────────────────────
// Two layers, both honest:
//   1. electron-updater (Squirrel.Mac) — download + in-place install + relaunch.
//      Enabled when available; on unsigned builds Squirrel skips signature
//      validation, and any failure falls back to layer 2.
//   2. GitHub Releases check — always works: detect a newer release and point
//      the user at the stable DMG download.

let updaterState = { status: 'idle', version: null, pct: null, error: null };

function sendUpdateEvent(ev) {
  updaterState = { ...updaterState, ...ev };
  if (win && !win.isDestroyed()) win.webContents.send('lcino:update-event', ev);
}

function setupAutoUpdater() {
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = false; // user decides — our promise is no silent changes
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => sendUpdateEvent({ status: 'checking' }));
    autoUpdater.on('update-available', (i) => sendUpdateEvent({ status: 'available', version: i.version }));
    autoUpdater.on('update-not-available', () => sendUpdateEvent({ status: 'none' }));
    autoUpdater.on('download-progress', (p) => sendUpdateEvent({ status: 'downloading', pct: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', (i) => sendUpdateEvent({ status: 'downloaded', version: i.version }));
    autoUpdater.on('error', (e) => sendUpdateEvent({ status: 'error', error: String(e).slice(0, 140) }));
    return autoUpdater;
  } catch (e) {
    console.warn('[updater] electron-updater unavailable — GitHub fallback only:', String(e).slice(0, 100));
    return null;
  }
}

let autoUpdaterRef = null;

async function githubUpdateCheck() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    const r = await fetch('https://api.github.com/repos/LCINO/lcinocare/releases/latest', {
      headers: { 'User-Agent': 'LcinoCare' }, signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!r.ok) return { hasUpdate: false, error: 'GitHub returned ' + r.status };
    const j = await r.json();
    const version = String(j.tag_name || '').replace(/^v/, '');
    return {
      hasUpdate: cmpVersion(version, app.getVersion()) > 0,
      version,
      url: 'https://github.com/LCINO/lcinocare/releases/latest/download/LcinoCare-arm64.dmg',
      notes: j.name || '',
      page: j.html_url
    };
  } catch (e) {
    return { hasUpdate: false, error: String(e).slice(0, 120) };
  }
}


// ── scheduled background scan ─────────────────────────────────────────────

let bgQuitTimer = null;
let scanNote = null; // kept, or the notification and its click handler can be garbage-collected

// Resolves 'shown', 'blocked' (macOS refused), or 'waiting' when macOS has not
// answered yet, as while its own "allow notifications?" question is open.
function notify({ title, body }, onClick) {
  return new Promise((resolve) => {
    try {
      scanNote = new Notification({ title: t(title), body: t(body) });
      scanNote.on('click', onClick);
      scanNote.on('show', () => resolve('shown'));
      scanNote.on('failed', (_e, error) => { console.warn('[scheduled scan] notification failed:', error); resolve('blocked'); });
      scanNote.show();
      setTimeout(() => resolve('waiting'), 4000);
    } catch (e) { console.warn('[scheduled scan] notification failed:', String(e)); resolve('blocked'); }
  });
}

// The checkup's rows, plus anything new that starts with the Mac.
async function morningFacts(junkBytes) {
  const { attention, fine } = morning.fromCheckup(checkup.evaluate(await checkup.collect(junkBytes)));
  const added = guard.recent(app.getPath('userData'));
  if (added.length) {
    attention.push({ id: 'startup', title: 'New startup items', status: 'look', value: added.map((a) => a.name).slice(0, 3).join(', '),
      detail: 'These added themselves to what starts with your Mac.', fix: { label: 'See Startup Guard', view: 'guard' } });
  }
  return { attention, fine };
}

async function morningReport() {
  if (!lastScan) return { ok: false };
  const dir = app.getPath('userData');
  const scan = lastScan;
  const { attention, fine } = await morningFacts(scan.safeBytes);
  const summary = morning.summarize(scan, attention);
  morning.setWaiting(dir, false);
  return { ok: true, summary, fine, change: morning.since(dir, summary.junkBytes + summary.installerBytes) };
}

// The scheduled run: scan quietly, and speak up only when there is something to say.
function runBackgroundScan() {
  if (scanning) return;
  scanning = true;
  const dir = app.getPath('userData');
  const leave = () => { bgQuitTimer = setTimeout(() => { if (!uiStarted) app.quit(); }, 15000); }; // not when it lives in the menu bar
  const tell = (note) => {
    notify(note, () => { clearTimeout(bgQuitTimer); showMain(); openPage('morning'); });
    leave();
  };
  scanner.scan(() => {}).then(async (result) => {
    const { attention } = await morningFacts(result.safeBytes);
    const summary = morning.summarize(result, attention);
    morning.since(dir, summary.junkBytes + summary.installerBytes);
    scanning = false;
    if (!morning.worthTelling(summary)) { leave(); return; }
    // the click may come after this process has quit, so the next start remembers
    morning.setWaiting(dir, true);
    tell(morning.message(summary));
  }).catch((e) => { scanning = false; tell({ title: 'LcinoCare — scan failed', body: String(e).slice(0, 120) }); });
}

// A morning note that was not opened yet: show its page now.
function openWaitingReport() {
  if (morning.isWaiting(app.getPath('userData'))) openPage('morning');
}

// Save the report on screen as a PDF. It is laid out in a hidden window that
// runs no scripts, and written only where the user chooses.
let lastCheckup = null;
async function saveCheckupPdf() {
  if (!lastCheckup) return { ok: false, reason: 'Run a checkup first.' };
  const report = lastCheckup;
  const d = new Date(report.at);
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const picked = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), `LcinoCare Checkup ${day}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });
  if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
  const page = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
  try {
    await page.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(checkup.reportHtml(report, app.getVersion(), language.get() === 'bn' ? t : undefined)));
    const pdf = await page.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.5, bottom: 0.5, left: 0.55, right: 0.55 } });
    await require('fs').promises.writeFile(picked.filePath, pdf);
    return { ok: true, path: picked.filePath };
  } catch (e) {
    console.warn('[checkup] PDF failed:', String(e));
    return { ok: false, reason: 'The PDF could not be saved there. Try another folder.' };
  } finally {
    page.destroy();
  }
}

function wireIpc() {
  ipcMain.handle('scan:run', () => runScan());
  ipcMain.handle('scan:cancel', () => userScanRunning && scanner.cancelScan());

  ipcMain.handle('scan:clean', async (_e, items) => {
    const { results, freedBytes } = await cleaner.clean(items, {
      offered: offeredPaths,
      allowPaths: [...backupPaths, ...sharedPlugins],
      trash: (p) => (sharedPlugins.has(p) ? plugins.trashShared(p) : shell.trashItem(p)),
      onProgress: (done, total, p) => emitProgress({ stage: 'cleaning', done, total, detail: p })
    });
    const moved = results.filter((r) => r.ok);
    cleaner.appendHistory(app.getPath('userData'), {
      at: new Date().toISOString(),
      kind: 'clean',
      count: moved.length,
      freedBytes,
      paths: moved.map((m) => m.path)
    });
    lastScan = null; // stale after deletion — rescan needed
    return { results, freedBytes };
  });

  ipcMain.handle('trash:info', async () => {
    return trash.bins((p) => scanner.duSize(p));
  });

  ipcMain.handle('trash:open', () => shell.openPath(cleaner.TRASH_PATH)); // in Finder
  ipcMain.handle('trash:empty', async () => {
    const result = await cleaner.emptyTrash();
    if (result.ok) {
      cleaner.appendHistory(app.getPath('userData'), {
        at: new Date().toISOString(), kind: 'trash', count: 0, freedBytes: null, paths: []
      });
    }
    return result;
  });

  ipcMain.handle('health:snapshot', async () => health.snapshot(lastScan ? lastScan.safeBytes : 0));

  ipcMain.handle('duplicates:find', async (_e, opts) => {
    emitProgress({ stage: 'duplicates', detail: 'Scanning for duplicate files…' });
    const result = await duplicates.findDuplicates(opts || {}, emitProgress);
    return offer(result);
  });

  ipcMain.handle('battery:status', () => battery.status(app.getPath('userData')));
  ipcMain.handle('battery:energy', () => battery.energy());
  ipcMain.handle('ssd:status', () => ssd.status(app.getPath('userData')));
  ipcMain.handle('ssd:writes', () => ssd.writes());
  ipcMain.handle('heat:status', () => heat.status(app.getPath('userData')));
  ipcMain.handle('timeline:get', () => timeline.get(app.getPath('userData')));
  ipcMain.handle('processes:list', () => processesMod.listTop());
  ipcMain.handle('processes:quit', (_e, pids) => processesMod.quitProcesses(pids));

  ipcMain.handle('apps:list', async () => {
    if (!appsCache) appsCache = await uninstaller.listApps();
    search.buildFrom(lastScan, appsCache);
    return offer(appsCache);
  });

  ipcMain.handle('apps:usage', async () => uninstaller.usage(appsCache || await uninstaller.listApps()));

  ipcMain.handle('apps:inspect', async (_e, appPath) => {
    const info = await uninstaller.inspect(appPath);
    if (!info.error) {
      // merge any leftovers not yet in the cache so search finds them
    }
    return offer(info);
  });

  const appMetaCache = new Map();
  ipcMain.handle('app:meta', async (_e, appPath) => {
    if (appMetaCache.has(appPath)) return appMetaCache.get(appPath);
    const meta = await uninstaller.appMeta(appPath);
    appMetaCache.set(appPath, meta);
    return meta;
  });

  const appSizeCache = new Map();
  ipcMain.handle('app:size', async (_e, appPath) => {
    if (appSizeCache.has(appPath)) return appSizeCache.get(appPath);
    const sizeBytes = await uninstaller.duSize(appPath);
    if (sizeBytes !== null) appSizeCache.set(appPath, sizeBytes);
    return sizeBytes;
  });

  ipcMain.handle('apps:uninstall', async (_e, { appPath, leftovers }) => {
    const { appRemoved, freedBytes, results } = await uninstaller.uninstall({ appPath, leftovers }, {
      offered: offeredPaths,
      trash: (p) => shell.trashItem(p)
    });
    appsCache = await uninstaller.listApps();
    search.buildFrom(lastScan, appsCache);
    if (appRemoved) {
      cleaner.appendHistory(app.getPath('userData'), {
        at: new Date().toISOString(),
        kind: 'uninstall',
        count: 1,
        freedBytes,
        paths: results.filter((r) => r.ok).map((r) => r.path) // only what actually went to the Trash
      });
    }
    return { appRemoved, results };
  });

  ipcMain.handle('leftovers:scan', async () => offer(await leftovers.scan()));

  ipcMain.handle('search:query', (_e, q) => search.query(q));

  ipcMain.handle('util:app-running', (_e, names) => cleaner.findRunningApps(names));
  ipcMain.handle('util:quit-apps', (_e, pids) => processesMod.quitProcesses(pids));

  ipcMain.handle('protected:list', () => require('./rules').PROTECTED);

  ipcMain.handle('home:overview', (_e, root) => {
    // The page can move on to another folder while this one is still being measured.
    const emit = (ev) => emitProgress({ ...ev, root: root || null });
    if (root && root !== HOME_PATH) {
      const oneFs = root === '/';
      const isCloud = cloud.list().some((c) => c.path === root);
      return scanner.overview(isCloud ? cloud.mapRoot(root) : root, emit, { oneFilesystem: oneFs });
    }
    return scanner.homeOverview(emit);
  });
  ipcMain.handle('cloud:list', () => cloud.list());
  ipcMain.handle('volumes:list', () => scanner.listLocations());
  ipcMain.handle('dialog:choose-folder', async () => {
    const r = await openDialog({ properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('morning:report', () => morningReport());
  ipcMain.handle('checkup:run', async () => {
    lastCheckup = checkup.evaluate(await checkup.collect(lastScan ? lastScan.safeBytes : null));
    return lastCheckup;
  });
  ipcMain.handle('checkup:save-pdf', () => saveCheckupPdf());
  ipcMain.handle('protection:status', () => protection.status());
  ipcMain.handle('shredder:run', async (_e, paths) => {
    // Only files the user picked in our own dialog, each picked once.
    const picked = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && pickedForShred.delete(p));
    scanning = true;
    try {
      return await shredder.shred(picked, { onProgress: emitProgress });
    } finally {
      scanning = false;
    }
  });
  ipcMain.handle('dialog:choose-files', async () => {
    const r = await openDialog({
      properties: ['openFile', 'multiSelections'],
      buttonLabel: 'Shred These'
    });
    if (r.canceled) return null;
    r.filePaths.forEach((p) => pickedForShred.add(p));
    return Promise.all(r.filePaths.map(async (p) => ({ path: p, name: path.basename(p), sizeBytes: (await require('fs').promises.stat(p).catch(() => null))?.size || 0 })));
  });
  ipcMain.handle('schedule:get', () => schedule.status());
  ipcMain.handle('schedule:set', async (_e, cfg) => {
    const wasOn = (await schedule.status()).enabled;
    const r = await schedule.set(cfg.schedule, cfg.hour);
    // Ask for the notification permission now, while the user is here, not
    // when the first scheduled scan ends.
    if (r.ok && r.enabled && !wasOn) {
      r.notifications = await notify({
        title: 'Scheduled scans are on',
        body: 'LcinoCare will tell you here when a scan is done.'
      }, () => showMain());
    }
    return r;
  });

  // macOS says 'shown' even when it only files the notification away without a
  // banner, so the page still has to ask the user whether it appeared.
  ipcMain.handle('notify:test', (_e, page) => notify({
    title: 'Notifications work',
    body: 'LcinoCare will tell you here when something needs your eye.'
  }, () => { showMain(); openPage(['guard', 'hang'].includes(page) ? page : 'activity'); }));

  ipcMain.handle('startup:list', () => startup.listStartup());
  // DMG Mover: built disk images go to a folder on another drive.
  const dmgLog = (r) => {
    if (r.moved.length) cleaner.appendHistory(app.getPath('userData'), { at: new Date().toISOString(), kind: 'dmg', count: r.moved.length, freedBytes: r.bytes });
    return r;
  };
  const dmg = dmgmover.create({ dataDir: app.getPath('userData') });
  ipcMain.handle('dmg:status', () => dmg.status());
  ipcMain.handle('dmg:set', (_e, change) => dmg.set(change));
  ipcMain.handle('dmg:move', async (_e, paths) => dmgLog(await dmg.move(Array.isArray(paths) ? paths.map(String) : [])));
  ipcMain.handle('dmg:choose', async () => {
    const r = await openDialog({ message: 'Pick a folder on another drive', defaultPath: '/Volumes', properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Choose' });
    return r.canceled ? { ok: false, canceled: true } : dmg.setDest(r.filePaths[0]);
  });
  dmg.start((r) => {
    dmgLog(r);
    if (win && !win.isDestroyed()) win.webContents.send('lcino:dmg-changed');
    notify(dmgmover.message(r), () => { showMain(); openPage('dmg-tool'); });
  });

  // App Hang Alert: an app that stopped responding.
  const hangs = hang.create({
    dataDir: app.getPath('userData'),
    onAlert: (a) => notify(hang.message(a), () => { showMain(); openPage('hang'); }),
    onChange: () => { if (win && !win.isDestroyed()) win.webContents.send('lcino:hang-changed'); }
  });
  hangs.start(() => powerMonitor.getSystemIdleTime());
  ipcMain.handle('hang:status', () => hangs.status());
  ipcMain.handle('hang:set-on', (_e, on) => hangs.setOn(on));
  ipcMain.handle('hang:mute', (_e, { id, off }) => hangs.mute(String(id), !!off));
  ipcMain.handle('hang:force-quit', (_e, pid) => hangs.forceQuit(Number(pid)));

  // Network Check: where a slow connection gets stuck.
  const net = network.create({ dataDir: app.getPath('userData') });
  ipcMain.handle('network:check', () => net.check());
  ipcMain.handle('network:speed', (_e, wireless) => net.speed(!!wireless));
  ipcMain.handle('network:stop', () => net.stop());
  app.on('will-quit', () => net.stop());

  ipcMain.handle('guard:status', () => guard.status(app.getPath('userData')));
  ipcMain.handle('guard:keep', (_e, key) => guard.keep(app.getPath('userData'), String(key)));
  ipcMain.handle('guard:set-on', (_e, on) => guard.setOn(app.getPath('userData'), on));
  ipcMain.handle('guard:set-off', (_e, { key, off }) => guard.setOff(app.getPath('userData'), key, off));

  ipcMain.handle('history:get', () => cleaner.readHistory(app.getPath('userData')));

  ipcMain.handle('item:reveal', (_e, p) => shell.showItemInFolder(p));

  ipcMain.handle('update:check', async () => {
    if (autoUpdaterRef) {
      try {
        const r = await autoUpdaterRef.checkForUpdates();
        const v = r && r.updateInfo ? r.updateInfo.version : null;
        const has = v ? cmpVersion(v, app.getVersion()) > 0 : false;
        if (has) sendUpdateEvent({ status: 'available', version: v });
        return { hasUpdate: has, version: v, engine: 'electron-updater', url: 'https://github.com/LCINO/lcinocare/releases/latest/download/LcinoCare-arm64.dmg' };
      } catch (e) {
        sendUpdateEvent({ status: 'error', error: String(e).slice(0, 140) });
        // fall through to GitHub check
      }
    }
    const gh = await githubUpdateCheck();
    if (gh.hasUpdate) sendUpdateEvent({ status: 'available', version: gh.version });
    return { hasUpdate: gh.hasUpdate, version: gh.version, engine: 'github', url: gh.url, notes: gh.notes };
  });
  ipcMain.handle('update:download', async () => {
    if (!autoUpdaterRef) return { ok: false, fallback: true };
    try { await autoUpdaterRef.downloadUpdate(); return { ok: true }; }
    catch (e) { return { ok: false, fallback: true, reason: String(e).slice(0, 120) }; }
  });
  ipcMain.handle('update:install', () => {
    if (!autoUpdaterRef) return { ok: false };
    try { autoUpdaterRef.quitAndInstall(); return { ok: true }; }
    catch (e) { return { ok: false, reason: String(e).slice(0, 120) }; }
  });
  ipcMain.handle('update:state', () => updaterState);
  ipcMain.handle('app:quit', () => app.quit());
  ipcMain.handle('app:show', () => showMain());

  ipcMain.handle('menu:fit', (_e, height) => menuBar.fitPopover(Number(height)));
  ipcMain.handle('menu:hide', () => menuBar.hidePopover());
  ipcMain.handle('menu:snapshot', async () => health.snapshot(lastScan ? lastScan.safeBytes : 0));
  ipcMain.handle('menu:around', async () => {
    const [near, temp] = await Promise.all([around.read(), heat.now()]);
    return { wifi: near.wifi, devices: near.devices, heat: temp && { chip: temp.chip, slowed: temp.slowed } };
  });
  ipcMain.handle('menu:open-page', (_e, view) => {
    if (!['battery', 'heat'].includes(view)) return;
    showMain();
    openPage(view);
  });
  ipcMain.handle('screen:clean', () => cleanScreen());
  ipcMain.handle('menu:quick-clean', async () => {
    if (scanning) return { ok: false, reason: 'A scan is already running.' };
    scanning = true;
    try {
      const result = await scanner.scan(() => {}); // silent — no overlay in the main window
      lastScan = null;
      const items = result.groups.flatMap((g) => g.items).filter((i) => i.safety === 'safe');
      // processNames go along so the cleaner skips anything whose app is open —
      // there is no "quit first" dialog in the menu bar.
      const { results, freedBytes } = await cleaner.clean(items.map((i) => ({
        id: i.id, path: i.path, sizeBytes: i.sizeBytes, processNames: i.processNames
      })));
      const moved = results.filter((r) => r.ok);
      cleaner.appendHistory(app.getPath('userData'), {
        at: new Date().toISOString(),
        kind: 'clean',
        count: moved.length,
        freedBytes,
        paths: moved.map((m) => m.path) // only what actually went to the Trash
      });
      return { ok: true, freedBytes, count: moved.length, skipped: results.length - moved.length };
    } finally {
      scanning = false;
    }
  });
  ipcMain.handle('app:set-login-item', (_e, open) => {
    try { app.setLoginItemSettings({ openAtLogin: !!open }); } catch (e) { console.warn('[open at login]', String(e)); }
    return loginState();
  });
  ipcMain.handle('app:get-login-item', () => loginState());

  ipcMain.handle('snapshots:list', () => snapshots.list());
  ipcMain.handle('snapshots:purge', () => snapshots.purge());

  ipcMain.handle('maintenance:list', () => maintenance.available().map(({ run, available, ...meta }) => meta));
  ipcMain.handle('maintenance:run', async (_e, ids) => {
    const results = [];
    for (let i = 0; i < ids.length; i++) {
      const task = maintenance.available().find((t) => t.id === ids[i]);
      if (!task) { results.push({ id: ids[i], ok: false, reason: 'This version of macOS does not offer this task.' }); continue; }
      emitProgress({ stage: 'maintenance', done: i, total: ids.length, detail: task.label });
      try {
        results.push({ id: task.id, label: task.label, ...(await task.run()) });
      } catch (err) {
        results.push({ id: task.id, label: task.label, ok: false, reason: String(err.message || err) });
      }
    }
    return { results };
  });

  ipcMain.handle('plugins:scan', async () => {
    const r = offer(await plugins.scan());
    sharedPlugins.clear();
    for (const f of r.items.flatMap((i) => i.files)) if (f.shared) sharedPlugins.add(f.path);
    return r;
  });

  ipcMain.handle('backups:scan', async () => {
    const r = await iosBackups.scan();
    backupPaths.clear();
    for (const { path: p } of r.items.flatMap((i) => i.files)) {
      backupPaths.add(p);
      offeredPaths.set(path.resolve(p), [cleaner.DEVICE_BACKUP]); // not while a device is being backed up
    }
    return r;
  });

  // Ignore List. The scan on screen comes back without the ignored item.
  const ignoreResult = (r) => {
    if (r.ok && lastScan) {
      lastScan = scanner.withoutIgnored(lastScan);
      search.buildFrom(lastScan, appsCache);
    }
    return { ...r, scan: lastScan, items: ignore.list() };
  };
  ipcMain.handle('ignore:list', () => ignore.list());
  ipcMain.handle('ignore:add', (_e, { paths, label } = {}) => ignoreResult(ignore.add(paths, label)));
  ipcMain.handle('ignore:choose', async () => {
    const r = await openDialog({ buttonLabel: 'Ignore', properties: ['openFile', 'openDirectory', 'multiSelections'] });
    if (r.canceled) return { ok: true, canceled: true, items: ignore.list() };
    let last;
    for (const p of r.filePaths) { last = ignore.add(p); if (!last.ok) break; }
    return ignoreResult(last);
  });
  ipcMain.handle('ignore:remove', (_e, id) => ({ ...ignore.remove(String(id)), items: ignore.list() }));

  ipcMain.handle('creator:scan', async () => offer(await creator.scan()));
  ipcMain.handle('developer:scan', async () => offer(await developer.scan()));
  ipcMain.handle('browsers:scan', async () => offer(await browsers.scan()));
  ipcMain.handle('email:scan', async () => offer(await email.scan()));
  ipcMain.handle('downloads:scan', async () => offer(await downloads.scan()));
  ipcMain.handle('updates:scan', (_e) => {
    scanning = true;
    try {
      return updates.scan({ onProgress: emitProgress });
    } finally {
      scanning = false;
    }
  });
  // Only apps the last scan found an update for; the renderer never sends a URL.
  let updatingApp = false;
  ipcMain.handle('updates:install', async (e, appPath) => {
    const target = updates.foundUpdate(String(appPath));
    if (!target) return { ok: false, reason: 'Rescan first, then try again.' };
    if (updatingApp) return { ok: false, reason: 'Another app is being updated. Wait for it to finish.' };
    updatingApp = true;
    try {
      const r = await appUpdate.install(target, {
        trash: (p) => shell.trashItem(p),
        onProgress: (p) => { if (!e.sender.isDestroyed()) e.sender.send('lcino:app-update-progress', { path: target.path, ...p }); }
      });
      updates.forget(target.path);
      return r;
    } catch (err) {
      const known = err instanceof appUpdate.UpdateError;
      return { ok: false, code: known ? err.code : 'failed', reason: known ? err.message : 'Something went wrong, so the update was not installed.' };
    } finally {
      updatingApp = false;
    }
  });
  ipcMain.handle('updates:open-app', async (_e, appPath) => {
    const target = updates.foundUpdate(String(appPath));
    return { ok: !!target && !(await shell.openPath(target.path)) };
  });
  ipcMain.handle('open:external', (_e, url) => {
    if (!/^(https?:\/\/|x-apple\.systempreferences:)/.test(String(url))) return { ok: false, reason: 'Only http(s) and System Settings links can be opened.' };
    shell.openExternal(String(url));
    return { ok: true };
  });

  ipcMain.handle('privacy:scan', async () => offer(await privacy.scan(), privacyPaths));
  // Browser trace files (Safari History.db, Firefox places.sqlite, …) match the
  // database-name block, so the exact files the Privacy scan reported are
  // allowed through — and nothing else.
  ipcMain.handle('privacy:clean', (_e, items) =>
    cleaner.clean(items, {
      offered: privacyPaths,
      allowPaths: [...privacy.SAFARI_ALLOW, ...privacyPaths.keys()]
    }));

  ipcMain.handle('similar:scan', async () => {
    scanning = true;
    try {
      return offer(await similar.scan({ onProgress: emitProgress }));
    } finally {
      scanning = false;
    }
  });

  // File Therapy. The renderer only ever sends preview ids, batch ids and
  // location ids; paths are chosen here or in the system's own folder dialog.
  const userData = app.getPath('userData');
  const tidy = fileTherapy.create({ dataDir: userData, trash: (p) => shell.trashItem(p) });
  const tidyProgress = (ev) => { if (win && !win.isDestroyed()) win.webContents.send('lcino:tidy-progress', ev); };
  const tidyLog = (kind, r, count) => {
    if (r.ok && count) cleaner.appendHistory(userData, { at: new Date().toISOString(), kind, count, freedBytes: ['duplicates', 'originals'].includes(kind) ? r.bytes : null });
    return r;
  };
  ipcMain.handle('tidy:overview', () => tidy.overview());
  ipcMain.handle('tidy:set-sources', (_e, sources) => { tidy.setSources(sources); return tidy.overview(); });
  ipcMain.handle('tidy:set-dest', async (_e, id) => {
    const loc = (await tidy.locations()).find((l) => l.id === id);
    return loc ? tidy.setDest(loc.path) : { ok: false, reason: 'That drive is not connected.' };
  });
  ipcMain.handle('tidy:choose-dest', async () => {
    const r = await openDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Choose' });
    return r.canceled ? { ok: false, canceled: true } : tidy.setDest(r.filePaths[0]);
  });
  ipcMain.handle('tidy:preview', () => tidy.preview());
  ipcMain.handle('tidy:organize', async (_e, ids) => { const r = await tidy.organize(ids, tidyProgress); return tidyLog('organize', r, r.moved); });
  ipcMain.handle('tidy:find-duplicates', () => tidy.findDuplicates(tidyProgress));
  ipcMain.handle('tidy:remove-duplicates', async (_e, ids) => { const r = await tidy.removeDuplicates(ids, tidyProgress); return tidyLog('duplicates', r, r.removed); });
  ipcMain.handle('tidy:suggest-names', () => tidy.suggestNames(tidyProgress));
  ipcMain.handle('tidy:rename', async (_e, picks) => { const r = await tidy.rename(picks, tidyProgress); return tidyLog('rename', r, r.renamed); });
  ipcMain.handle('tidy:find-large', () => tidy.findLarge(tidyProgress));
  ipcMain.handle('tidy:shrink', async (_e, ids) => { const r = await tidy.shrink(ids, tidyProgress); return tidyLog('shrink', r, r.done); });
  ipcMain.handle('tidy:trash-originals', async (_e, id) => { const r = await tidy.trashOriginals(id); return tidyLog('originals', r, r.removed); });
  ipcMain.handle('tidy:find-videos', () => tidy.findVideos(tidyProgress));
  ipcMain.handle('tidy:to-mp3', async (_e, ids) => { const r = await tidy.toMp3(ids, tidyProgress); return tidyLog('mp3', r, r.done); });
  ipcMain.handle('tidy:history', () => tidy.history());
  ipcMain.handle('tidy:undo', async (_e, id) => { const r = await tidy.undo(id, tidyProgress); return tidyLog('undo', r, r.restored); });
  ipcMain.handle('tidy:cancel', () => tidy.cancel());
  ipcMain.handle('tidy:thumb', async (_e, id) => {
    const p = tidy.pathOf(id);
    if (!p) return null;
    try { return (await nativeImage.createThumbnailFromPath(p, { width: 80, height: 80 })).toDataURL(); } catch { return null; }
  });

  ipcMain.on('language:get', (e) => { e.returnValue = language.get(); }); // asked before the page draws
  ipcMain.handle('language:set', (_e, lang) => setLanguage(lang));
  ipcMain.handle('appearance:get', () => nativeTheme.themeSource);
  ipcMain.handle('appearance:set', (_e, mode) => setAppearance(mode));

  ipcMain.handle('app:info', () => ({
    name: 'LcinoCare',
    slogan: 'Therapy for Your Mac',
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    platform: `${process.platform} ${process.arch}`
  }));
}

// Show the main window. A scheduled run starts without any UI, so the first
// call also sets up the menus, the menu bar companion and the IPC handlers.
let uiStarted = false;
function startUi() {
  if (uiStarted) return;
  uiStarted = true;
  menu();
  wireIpc();
  menuBar.createMenu({ showMain, cleanScreen, quit: () => app.quit() });
}
function cleanScreen() {
  menuBar.hidePopover();
  return screenClean.start();
}
function showMain() {
  startUi();
  app.dock?.show(); // hidden while it only sits in the menu bar after signing in
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// 'on', 'off', or 'ask' when macOS waits for the user to allow it in Settings.
function loginState() {
  const s = app.getLoginItemSettings();
  return s.status === 'requires-approval' ? 'ask' : s.openAtLogin ? 'on' : 'off';
}

// Show one page, also when its window is only just opening.
function openPage(view) {
  const send = () => win.webContents.send('lcino:open-page', view);
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => setTimeout(send, 500));
  else send();
}

app.whenReady().then(() => {
  // `npm start` runs inside the stock Electron.app, so the Dock would show the
  // Electron atom. Packaged builds get the real icon from the .icns; dev runs
  // borrow it here.
  // nativeImage can't decode .icns directly, so ask Quick Look for a render.
  if (!app.isPackaged && app.dock) {
    nativeImage.createThumbnailFromPath(path.join(__dirname, '..', '..', 'build', 'icon.icns'), { width: 512, height: 512 })
      .then((icon) => { if (!icon.isEmpty()) app.dock.setIcon(icon); })
      .catch(() => { /* keep Electron's icon in dev */ });
  }
  nativeTheme.themeSource = appearance.read(app.getPath('userData'));
  language.init(app.getPath('userData'), app.getPreferredSystemLanguages());
  nativeTheme.on('updated', () => { if (win && !win.isDestroyed()) win.setBackgroundColor(pageColor()); });
  autoUpdaterRef = setupAutoUpdater();

  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--background-scan')) runBackgroundScan();
    else showMain();
  });

  // Scheduled run via launchd: no window, no tray — scan, notify, and leave.
  if (bgScanArgv) {
    runBackgroundScan();
    return;
  }

  // Opened by macOS at sign-in: sit in the menu bar, without window or Dock icon.
  if (app.getLoginItemSettings().wasOpenedAtLogin || process.argv.includes('--menu-bar-only')) {
    app.dock?.hide();
    startUi();
  } else { showMain(); openWaitingReport(); }
  // Note the battery's health, the SSD's wear and the free space once a day, so
  // their pages can show how they change. LcinoCare stays in the menu bar, hence the repeat.
  const dailyNotes = async () => {
    await Promise.allSettled([battery, ssd].map((m) => m.status(app.getPath('userData'))));
    await timeline.note(app.getPath('userData')).catch(() => null);
    setTimeout(dailyNotes, 6 * 3600 * 1000);
  };
  setTimeout(dailyNotes, 30 * 1000);
  // A temperature reading every few minutes, for Heat Check's 24-hour line.
  const noteHeat = () => heat.status(app.getPath('userData')).catch(() => null);
  setTimeout(noteHeat, 30 * 1000);
  setInterval(noteHeat, heat.EVERY);
  // Tell the user when an app adds itself to what starts with the Mac.
  guard.start(app.getPath('userData'), (added) => {
    if (win && !win.isDestroyed()) win.webContents.send('lcino:guard-changed');
    notify(guard.message(added), () => { showMain(); openPage('guard'); });
  });
  app.on('activate', () => {
    if (!win || win.isDestroyed()) { showMain(); openWaitingReport(); } // the menu bar window does not count
  });
});

app.on('window-all-closed', () => {
  // the menu bar companion keeps LcinoCare alive on macOS
  if (process.platform !== 'darwin' && !menuBar.isTrayAlive()) app.quit();
});
