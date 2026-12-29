'use strict';

/* Mock bridge for UI development/QA in a plain browser.
   Loaded only by mock.html — the real app uses preload.js instead.
   Data mirrors the real LcinoCare scan of October 4, 2026. */

window.__errs = [];
window.addEventListener('error', (e) => {
  window.__errs.push(`${String(e.message)} @ ${String(e.filename)}:${String(e.lineno)}`);
});
window.addEventListener('unhandledrejection', (e) => {
  window.__errs.push(`REJ: ${String(e.reason && e.reason.stack ? e.reason.stack : e.reason)}`);
});

const GB = 1e9;
const GIB = 1024 ** 3; // memory
const MB = 1e6;

const MOCK_SCAN = {
  at: new Date().toISOString(),
  durationMs: 41230,
  disk: { totalBytes: 263.2e9, usedBytes: 242.7e9, freeBytes: 20.5e9, freePct: 0.078 },
  safeBytes: 30.9 * GB,
  reviewBytes: 7.0 * GB,
  fdaBlocked: false,
  largeThresholdMB: 10,
  groups: [
    {
      id: 'browser-caches', label: 'Browser & App Caches', icon: 'globe', color: '#0a84ff',
      items: [
        { id: 'm1', groupId: 'browser-caches', label: 'Google Chrome Cache', path: '/Users/anamdev/Library/Caches/Google/Chrome', sizeBytes: 13.0 * GB, safety: 'safe', requiresAppQuit: true, processNames: ['Google Chrome'], whatItIs: 'Web page cache. 13 GB means it grew unchecked for months.', appImpact: 'Chrome works normally; cache rebuilds in a day.' },
        { id: 'm2', groupId: 'browser-caches', label: 'WhatsApp Cache', path: '/Users/anamdev/Library/Caches/net.whatsapp.WhatsApp', sizeBytes: 935 * MB, safety: 'safe', requiresAppQuit: true, processNames: ['WhatsApp'], whatItIs: 'Temporary media cache.', appImpact: 'Chats untouched.' },
        { id: 'm3', groupId: 'browser-caches', label: 'Buzz Cache', path: '/Users/anamdev/Library/Caches/Buzz', sizeBytes: 888 * MB, safety: 'safe', requiresAppQuit: true, processNames: ['Buzz'], whatItIs: 'Temporary app cache.', appImpact: 'Rebuilt automatically.' }
      ]
    },
    {
      id: 'leftover-installers', label: 'Leftover Installers', icon: 'package', color: '#bf5af2',
      items: [
        { id: 'm4', groupId: 'leftover-installers', label: 'createstudio4-updater', path: '/Users/anamdev/Library/Caches/createstudio4-updater', sizeBytes: 1.4 * GB, safety: 'safe', requiresAppQuit: false, processNames: [], whatItIs: 'Installer archive from a past update.', appImpact: 'None.' },
        { id: 'm5', groupId: 'leftover-installers', label: 'autoclaw-updater', path: '/Users/anamdev/Library/Caches/autoclaw-updater', sizeBytes: 1.2 * GB, safety: 'safe', requiresAppQuit: false, processNames: [], whatItIs: 'Installer archive from a past update.', appImpact: 'None.' },
        { id: 'm6', groupId: 'leftover-installers', label: 'com.electron.wispr-flow.ShipIt', path: '/Users/anamdev/Library/Caches/com.electron.wispr-flow.ShipIt', sizeBytes: 798 * MB, safety: 'safe', requiresAppQuit: false, processNames: [], whatItIs: 'Installer archive from a past update.', appImpact: 'None.' },
        { id: 'm7', groupId: 'leftover-installers', label: '@zcodedesktop-updater', path: '/Users/anamdev/Library/Caches/@zcodedesktop-updater', sizeBytes: 466 * MB, safety: 'safe', requiresAppQuit: false, processNames: [], whatItIs: 'Installer archive from a past update.', appImpact: 'None.' }
      ]
    },
    {
      id: 'app-data-bloat', label: 'App Data Bloat', icon: 'layers', color: '#ff9f0a',
      items: [
        { id: 'm8', groupId: 'app-data-bloat', label: 'Claude Desktop VM Bundles', path: '/Users/anamdev/Library/Application Support/Claude/vm_bundles', sizeBytes: 9.9 * GB, safety: 'safe', requiresAppQuit: true, processNames: ['Claude'], whatItIs: 'Downloaded Linux VM images for agent mode; old versions pile up.', appImpact: 'Re-downloaded if ever needed.' },
        { id: 'm9', groupId: 'app-data-bloat', label: 'VoiceStudio — App Data', path: '/Users/anamdev/Library/Application Support/VoiceStudio', sizeBytes: 3.6 * GB, safety: 'review', requiresAppQuit: false, processNames: ['VoiceStudio'], whatItIs: 'VoiceStudio keeps 3.6 GB of data here — may include projects or profiles.', appImpact: 'Open the folder before deleting.' },
        { id: 'm10', groupId: 'app-data-bloat', label: 'CreateStudio4 — App Data', path: '/Users/anamdev/Library/Application Support/CreateStudio4', sizeBytes: 3.4 * GB, safety: 'review', requiresAppQuit: false, processNames: ['CreateStudio4'], whatItIs: 'CreateStudio4 keeps 3.4 GB of data here.', appImpact: 'Open the folder before deleting.' }
      ]
    },
    {
      id: 'dev-caches', label: 'Developer Caches', icon: 'code', color: '#30d158',
      items: [
        { id: 'm11', groupId: 'dev-caches', label: 'Playwright Browser Binaries', path: '/Users/anamdev/Library/Caches/ms-playwright', sizeBytes: 1.5 * GB, safety: 'review', requiresAppQuit: false, processNames: [], whatItIs: 'Browser binaries for automation testing.', appImpact: 'Re-download with npx playwright install.' },
        { id: 'm12', groupId: 'dev-caches', label: 'Homebrew Download Cache', path: '/Users/anamdev/Library/Caches/Homebrew', sizeBytes: 237 * MB, safety: 'safe', requiresAppQuit: false, processNames: [], whatItIs: 'Downloaded packages from past brew installs.', appImpact: 'None.' },
        { id: 'm13', groupId: 'dev-caches', label: 'pip Cache (Python)', path: '/Users/anamdev/Library/Caches/pip', sizeBytes: 203 * MB, safety: 'safe', requiresAppQuit: false, processNames: [], whatItIs: 'Python wheels cache.', appImpact: 'Downloads again on next install.' }
      ]
    },
    {
      id: 'duplicate-copies', label: 'Duplicate Copies', icon: 'copy', color: '#ff453a',
      items: [
        { id: 'm14', groupId: 'duplicate-copies', label: 'autoclaw — duplicate copy (e772b12f)', path: '/Users/anamdev/Library/Application Support/autoclaw/embedded-gateway-runtime/e772b12f51d7bbf9', sizeBytes: 557 * MB, safety: 'safe', requiresAppQuit: true, processNames: ['autoclaw'], whatItIs: 'One of 11 identical copies (557 MB each) that autoclaw accumulated. The two newest are kept.', appImpact: 'The app works with the newest copy.' },
        { id: 'm15', groupId: 'duplicate-copies', label: 'autoclaw — duplicate copy (88fd8512)', path: '/Users/anamdev/Library/Application Support/autoclaw/embedded-gateway-runtime/88fd85125766043d', sizeBytes: 557 * MB, safety: 'safe', requiresAppQuit: true, processNames: ['autoclaw'], whatItIs: 'One of 11 identical copies (557 MB each). The two newest are kept.', appImpact: 'The app works with the newest copy.' }
      ]
    },
    {
      id: 'logs', label: 'Logs', icon: 'doc', color: '#8e8e93',
      items: [
        { id: 'm16', groupId: 'logs', label: 'Application Logs', path: '/Users/anamdev/Library/Logs', sizeBytes: 17 * MB, safety: 'safe', requiresAppQuit: false, processNames: [], whatItIs: 'Diagnostic text logs.', appImpact: 'None.' }
      ]
    }
  ],
  nodeModules: [
    { path: '/Users/anamdev/LCINO/Lcino Editor/remotion/node_modules', sizeBytes: 734 * MB },
    { path: '/Users/anamdev/LCINO/AnamDev/lcino-vault/node_modules', sizeBytes: 569 * MB },
    { path: '/Users/anamdev/LCINO/Lcino Writer/ContentPilot/node_modules', sizeBytes: 485 * MB },
    { path: '/Users/anamdev/LCINO/LCINO/Lcino Agent/node_modules', sizeBytes: 482 * MB },
    { path: '/Users/anamdev/LCINO/Lcino Outreach/node_modules', sizeBytes: 455 * MB },
    { path: '/Users/anamdev/LCINO/GitHub Projects/LcinoTube/node_modules', sizeBytes: 411 * MB }
  ],
  largeFiles: [
    { path: '/Users/anamdev/Downloads/Notes-1.3.0-arm64.dmg', sizeBytes: 1.1 * GB, mtimeMs: Date.now() - 2 * 86400000, usedMs: Date.now() - 2 * 86400000, kind: 'other' },
    { path: '/Users/anamdev/Downloads/printer-driver.pkg', sizeBytes: 312 * MB, mtimeMs: Date.now() - 9 * 86400000, usedMs: Date.now() - 9 * 86400000, kind: 'other' },
    { path: '/Users/anamdev/Desktop/Screen Recording 2026-09-10 at 4.12.15 PM.mov', sizeBytes: 2.2 * GB, mtimeMs: Date.now() - 20 * 86400000, usedMs: Date.now() - 20 * 86400000, kind: 'video' },
    { path: '/Users/anamdev/Desktop/Screen Recording 2026-08-24 at 5.36.27 PM.mov', sizeBytes: 1.7 * GB, mtimeMs: Date.now() - 41 * 86400000, usedMs: Date.now() - 41 * 86400000, kind: 'video' },
    { path: '/Users/anamdev/createstudio4-app.asar.bak', sizeBytes: 314 * MB, mtimeMs: Date.now() - 60 * 86400000, usedMs: Date.now() - 60 * 86400000, kind: 'other' },
    { path: '/Users/anamdev/Desktop/ui:ux video.mov', sizeBytes: 201 * MB, mtimeMs: Date.now() - 30 * 86400000, usedMs: Date.now() - 30 * 86400000, kind: 'video' },
    { path: '/Users/anamdev/Downloads/AI ভিডিও তৈরি Class- 5.mp4', sizeBytes: 162 * MB, mtimeMs: Date.now() - 9 * 86400000, usedMs: Date.now() - 9 * 86400000, kind: 'video' },
    { path: '/Users/anamdev/Downloads/Leads-gorilla-2.1-1.mp4', sizeBytes: 116 * MB, mtimeMs: Date.now() - 15 * 86400000, usedMs: Date.now() - 15 * 86400000, kind: 'video' }
  ],
  trash: { sizeBytes: 5.2 * GB, homeBytes: 1.2 * GB, unreadable: false, drives: [{ name: 'Backup Drive', sizeBytes: 4 * GB, unreadable: false }] }
};

const MOCK_HEALTH = {
  cpu: 8,
  memory: { usedPct: 71, totalBytes: 16 * GIB, usedBytes: 11.4 * GIB, freeBytes: 4.6 * GIB, cachedBytes: 3.9 * GIB, swapBytes: 3 * GIB },
  disk: { totalBytes: 263.2e9, usedBytes: 242.7e9, freeBytes: 20.5e9, usedPct: 92, freePct: 0.078 },
  battery: { hasBattery: true, percent: 82, charging: true, cycleCount: 87, condition: 'Normal', maxCapacityPct: 100 },
  score: {
    score: 42,
    factors: [
      { label: 'Disk space', earned: 14, max: 40, note: '20.5 GB free (8%). macOS stays healthy above 20%.' },
      { label: 'Memory pressure', earned: 12, max: 30, note: '71% of RAM in use, 3.0 GB swapped to disk.' },
      { label: 'Battery health', earned: 15, max: 15, note: '82% charge, 87 cycles, condition: Normal.' },
      { label: 'Junk load', earned: 0, max: 15, note: '30.9 GB of caches and leftovers found.' }
    ]
  },
  uptimeSeconds: 86400 * 2 + 7300
};

const MOCK_APPS = [
  { name: 'Adobe After Effects 2026', path: '/Applications/Adobe After Effects 2026', location: 'Applications' },
  { name: 'AutoClaw', path: '/Applications/AutoClaw.app', location: 'Applications' },
  { name: 'Google Chrome', path: '/Applications/Google Chrome.app', location: 'Applications' },
  { name: 'Claude', path: '/Applications/Claude.app', location: 'Applications' },
  { name: 'Visual Studio Code', path: '/Applications/Visual Studio Code.app', location: 'Applications' },
  { name: 'CreateStudio4-Test', path: '/Users/anamdev/Applications/CreateStudio4-Test.app', location: 'User Applications' },
  { name: 'ZCode', path: '/Applications/ZCode.app', location: 'Applications' },
  { name: 'Telegram', path: '/Applications/Telegram.app', location: 'Applications' }
];

const MOCK_PROCESSES = {
  byCpu: [
    { name: 'Google Chrome', type: 'app', cpu: 23.4, rssBytes: 1.2 * GIB, pids: [401] },
    { name: 'node', type: 'process', cpu: 12.1, rssBytes: 320 * GIB / 1024, pids: [502] },
    { name: 'Claude', type: 'app', cpu: 6.8, rssBytes: 890 * GIB / 1024, pids: [603] }
  ],
  byMem: [
    { name: 'Google Chrome', type: 'app', cpu: 23.4, rssBytes: 2.1 * GIB, pids: [401] },
    { name: 'Claude', type: 'app', cpu: 6.8, rssBytes: 890 * GIB / 1024, pids: [603] },
    { name: 'ZCode', type: 'app', cpu: 3.1, rssBytes: 720 * GIB / 1024, pids: [704] }
  ]
};

window.lcino = {
  scan: () => new Promise((resolve) => {
    let cancelled = false;
    window.lcinoScanCancelled = () => cancelled;
    window.lcinoScanCancel = () => { cancelled = true; };
    const stages = [
      ['sizes', 'Sizing locations…'], ['caches', '~/Library/Caches/Google/Chrome'],
      ['caches', '~/Library/Caches/com.apple.helpd'], ['appdata', '~/Library/Application Support/Claude/vm_bundles'],
      ['appdata', '~/Library/Application Support/Code'], ['duplicates', 'autoclaw: found 11 duplicate copies'],
      ['nodemodules', '~/LCINO/Lcino Editor/remotion/node_modules'], ['largefiles', '~/Downloads/big-video.mp4'],
      ['trash', 'Measuring Trash…']
    ];
    let i = 0;
    const tick = () => {
      if (cancelled) { resolve({ ok: true, result: { ...MOCK_SCAN, cancelled: true } }); return; }
      if (i >= stages.length) { resolve({ ok: true, result: MOCK_SCAN }); return; }
      const [stage, detail] = stages[i++];
      if (window.__mockScanCb) window.__mockScanCb({ stage, detail });
      setTimeout(tick, 650);
    };
    tick();
  }),
  scanCancel: () => { if (window.lcinoScanCancel) window.lcinoScanCancel(); },
  onScanProgress: (cb) => { window.__mockScanCb = cb; },
  onOverviewProgress: () => () => {},
  clean: (items) => new Promise((r) => setTimeout(() => r({ results: items.map((i) => ({ ...i, ok: true })), freedBytes: items.reduce((s, i) => s + (i.sizeBytes || 0), 0) }), 500)),
  backupsScan: () => Promise.resolve({ ok: true, items: [
    { id: 'b1', app: 'iPhone 15', kind: 'last', label: 'My iPhone', where: 'iOS 27.1 · backed up Dec 1, 2026', note: 'The newest backup of this device on this Mac.', sizeBytes: 38 * GB, reveal: '/b1', files: [{ path: '/b1', sizeBytes: 38 * GB }] },
    { id: 'b2', app: 'iPhone 15', kind: 'old', label: 'My iPhone', where: 'iOS 26.0 · backed up Jan 4, 2026', note: 'A newer backup of this device, from Dec 1, 2026, stays.', sizeBytes: 31 * GB, reveal: '/b2', files: [{ path: '/b2', sizeBytes: 31 * GB }] }] }),
  ignoreList: () => Promise.resolve(window.__mockIgnored || []),
  ignoreAdd: (paths, label) => {
    window.__mockIgnored = [{ id: String(Date.now()), label, paths, at: Date.now() }, ...(window.__mockIgnored || [])];
    for (const g of MOCK_SCAN.groups) g.items = g.items.filter((i) => !paths.includes(i.path));
    MOCK_SCAN.largeFiles = MOCK_SCAN.largeFiles.filter((f) => !paths.includes(f.path));
    return Promise.resolve({ ok: true, scan: { ...MOCK_SCAN } });
  },
  ignoreChoose: () => Promise.resolve({ ok: true, canceled: true }),
  ignoreRemove: (id) => { window.__mockIgnored = (window.__mockIgnored || []).filter((e) => e.id !== id); return Promise.resolve({ ok: true }); },
  trashInfo: () => Promise.resolve(MOCK_SCAN.trash),
  trashOpen: () => Promise.resolve(''),
  trashEmpty: () => Promise.resolve({ ok: true }),
  health: () => new Promise((r) => setTimeout(() => r(MOCK_HEALTH), 120)),
  findDuplicates: () => Promise.resolve({ groups: [], wastedBytes: 0 }),
  timeline: () => {
    const now = Date.now();
    const day = (ago) => { const d = new Date(now - ago * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const n = window.MOCK_NEW_TL ? 1 : 130;
    const wave = (i, k) => (i * k) % 13;
    const days = Array.from({ length: n }, (_, i) => ({ day: day(n - 1 - i), total: 228 * GB, free: (62 - (i % 60) * 0.7 + wave(i, 7) * 0.25) * GB, hot: 48 + wave(i, 5) * 2.4 + (i % 31 === 9 ? 27 : 0), slow: i % 31 === 9, os: i < 100 ? '27.2' : '27.3' }));
    const writes = days.slice(1).map((d, i) => ({ day: d.day, bytes: (18 + wave(i, 11) * 4) * GB }));
    const events = window.MOCK_NEW_TL ? [] : [
      { at: now - 9 * 86400000, kind: 'clean', count: 214, bytes: 24.2 * GB }, { at: now - 9 * 86400000 + 60000, kind: 'trash', count: 0, bytes: 0 }, { at: now - 16 * 86400000, kind: 'uninstall', count: 1, bytes: 3.1 * GB },
      { at: now - 21 * 86400000, kind: 'organize', count: 48, bytes: 0 }, { at: now - 29 * 86400000, kind: 'macos', from: '27.2', to: '27.3', count: 1, bytes: 0 }, { at: now - 69 * 86400000, kind: 'clean', count: 96, bytes: 17.5 * GB }];
    return Promise.resolve({ ok: true, now, days, daysToFull: window.MOCK_NEW_TL ? null : 26, wear: days.map((d, i) => ({ day: d.day, usedPct: i < 80 ? 2 : 3, written: 1e13 + i })), writes: window.MOCK_NEW_TL ? [] : writes, battery: [], events });
  },
  heatStatus: () => {
    const at = Date.now();
    const mode = window.MOCK_HEAT;
    if (mode === 'none') return Promise.resolve({ ok: false });
    const chip = mode === 'hot' ? 101 + Math.random() * 3 : 46 + Math.random() * 3;
    const history = mode === 'new' ? [] : Array.from({ length: 280 }, (_, i) => ({ at: at - (281 - i) * 300000, chip: 42 + 8 * Math.sin(i / 17) + (i > 150 && i < 190 ? 48 : 0) + (i * 7919 % 11) / 3, slowed: i > 170 && i < 186 ? 1 : 0 })).filter((_, i) => i < 60 || i > 118);
    const hot = [
      { id: 'speed', status: 'act', title: 'Speed', value: 'Slowed by heat', detail: 'Your Mac is too hot to run at full speed. Put it on a hard surface with room around it, out of the sun, and quit a heavy app below.' },
      { id: 'chip', status: 'look', title: 'Chip temperature', value: `${Math.round(chip)}°C`, detail: 'Hot. That happens for a while during heavy work, such as exporting a video. If you are doing nothing heavy, look at the apps below.' },
      { id: 'fan', status: 'look', title: 'Fan', value: '4,600 rpm', detail: 'Running at 94% of its top speed to get rid of the heat. Dust or a blocked vent makes it work harder.' }];
    const cool = [
      { id: 'speed', status: 'good', title: 'Speed', value: 'Full speed', detail: 'Heat is not slowing your Mac down.' },
      { id: 'chip', status: 'good', title: 'Chip temperature', value: `${Math.round(chip)}°C`, detail: 'Cool. There is plenty of room for heavy work.' },
      mode === 'new' ? { id: 'fan', status: 'info', title: 'Fan', value: 'No fan', detail: 'This Mac cools itself without a fan, so it stays silent and slows down a little sooner.' } : { id: 'fan', status: 'good', title: 'Fan', value: '1,000 rpm', detail: 'Running at 20% of its top speed.' }];
    return Promise.resolve({ ok: true, at, chip, slowed: mode === 'hot' ? 2 : 0, watts: mode === 'hot' ? 38.2 : 5.6, fans: mode === 'new' ? [] : [{ rpm: mode === 'hot' ? 4600 : 1000, max: 4900 }], history, advice: mode === 'hot' ? hot : cool });
  },
  ssdStatus: () => new Promise((r) => setTimeout(() => r(window.MOCK_NO_SSD ? { ok: false } : {
    ok: true, usedPct: window.MOCK_WORN ? 104 : 2, written: 29.3e12, read: 55.7e12, hours: 1074, spare: 100, errors: 0, tempC: 40, failing: false, since: '2026-11-20',
    days: window.MOCK_NEW_SSD ? [] : [31, 28, 44, 19, 22, 61, 38, 35, 27, 90, 41, 33, 29, 18, 24, 37, 45, 52, 30, 26, 21, 48, 39, 34, 28, 71, 43, 36, 25, 32].map((g, i) => ({ day: new Date(Date.UTC(2026, 10, 26 + i)).toISOString().slice(0, 10), bytes: g * GB })),
    advice: [
      window.MOCK_WORN ? { id: 'life', status: 'act', title: 'Wear', value: '104% used', detail: 'It has reached the wear it was built for. It can keep working, but keep a backup at all times.', fix: { label: 'Open Settings', url: 'x-apple.systempreferences:com.apple.Time-Machine-Settings.extension' } }
        : { id: 'life', status: 'good', title: 'Wear', value: '2% used', detail: 'An SSD wears a little with everything written to it. This one has plenty left. At the pace of the last weeks it lasts well over 10 more years.', fix: null },
      { id: 'errors', status: 'good', title: 'Data errors', value: 'None', detail: 'Everything written could be read back.', fix: null },
      { id: 'spare', status: 'good', title: 'Spare blocks', value: '100% left', detail: 'Reserve parts that replace worn ones.', fix: null },
      { id: 'heat', status: 'good', title: 'Temperature', value: '40°C', detail: 'A normal temperature for an SSD.', fix: null },
      { id: 'space', status: 'look', title: 'Free space', value: '13.7 GB free', detail: 'A nearly full SSD is slower and wears faster, because it keeps rewriting the same few places.', fix: { label: 'See What Fills It', view: 'bubble' } }
    ]
  }), 150)),
  ssdWrites: () => Promise.resolve({ ok: true, apps: [
    { name: 'macOS', isApp: false, system: true, bytes: 8.4 * GB }, { name: 'Google Chrome', isApp: true, system: false, bytes: 3 * GB },
    { name: 'Final Cut Pro', isApp: true, system: false, bytes: 1.2 * GB }, { name: 'node', isApp: false, system: false, bytes: 190 * MB }] }),
  batteryStatus: () => new Promise((r) => setTimeout(() => r(window.MOCK_NO_BATTERY ? { ok: true, hasBattery: false } : {
    ok: true, hasBattery: true, percent: 72, pluggedIn: false, charging: false, capacityPct: 91, condition: 'Normal', cycles: 214, ratedCycles: 1000, tempC: 31.2, minutesLeft: 387, watts: -8.4,
    lowPower: { battery: false, mains: false },
    advice: [
      { id: 'health', status: 'good', title: 'Battery health', value: '91% of new', detail: 'It still holds its charge well.', url: null },
      { id: 'cycles', status: 'good', title: 'Charge cycles', value: '214 of 1000', detail: "One cycle is one full battery's worth of use. This battery is made for 1000.", url: null },
      { id: 'heat', status: 'look', title: 'Temperature', value: '41°C', detail: 'Warm for a battery, and heat wears it out faster. Move the Mac to a hard surface, out of the sun, and close heavy apps.', url: null },
      { id: 'full', status: 'info', title: 'Always plugged in?', value: 'Full at 100%', detail: 'If this Mac stays on its charger most days, a charge limit of 80% slows the wear. You can set it in Battery settings on newer Macs.', url: 'x-apple.systempreferences:com.apple.Battery-Settings.extension' }
    ],
    history: window.MOCK_NEW_BATTERY ? [{ day: '2026-12-25', capacityPct: 91, cycles: 214 }] : [['2026-03-02', 96, 121], ['2026-04-10', 96, 135], ['2026-05-21', 95, 149], ['2026-07-04', 94, 163], ['2026-08-15', 94, 176], ['2026-10-01', 93, 190], ['2026-11-12', 92, 203], ['2026-12-25', 91, 214]].map(([day, capacityPct, cycles]) => ({ day, capacityPct, cycles }))
  }), 150)),
  batteryEnergy: () => new Promise((r) => setTimeout(() => r({
    ok: true, systemShare: 38, awakeKnown: true,
    apps: [
      { name: 'Google Chrome', isApp: true, share: 24, own: false, pids: [401] },
      { name: 'Final Cut Pro', isApp: true, share: 17, own: false, pids: [402] },
      { name: 'LcinoCare', isApp: true, share: 9, own: true, pids: [] },
      { name: 'node', isApp: false, share: 4, own: false, pids: [] },
      { name: 'Slack', isApp: true, share: 2, own: false, pids: [403] }
    ],
    awake: [{ name: 'caffeinate', minutes: 919, screen: false, command: true }, { name: 'Zoom', minutes: 42, screen: true, command: false }]
  }), 300)),
  listProcesses: () => Promise.resolve(MOCK_PROCESSES),
  quitProcesses: () => Promise.resolve([]),
  listApps: () => Promise.resolve(MOCK_APPS),
  screenClean: () => Promise.resolve({ ok: true }),
  appsUsage: () => Promise.resolve(MOCK_APPS.map((a, i) => ({ path: a.path, openedMs: i % 3 ? Date.now() - i * 45 * 86400000 : null, seenMs: Date.now() - i * 45 * 86400000, running: i === 3, unused: i > 4 }))),
  browsersScan: () => Promise.resolve({ ok: true, items: [
    { id: 'b1', app: 'Google Chrome', kind: 'cache', label: 'Google Chrome cache', where: '~/Library/Caches/Google/Chrome', note: 'Pages load a little slower at first. Passwords, history, bookmarks and open tabs stay.', sizeBytes: 2.1 * GB, reveal: '/x', files: [{ path: '/x', sizeBytes: 2.1 * GB, processNames: ['Google Chrome'] }] },
    { id: 'b2', app: 'Google Chrome', kind: 'slow', label: 'Built-in AI model', where: '~/Library/Application Support/Google/Chrome/OptGuideOnDeviceModel', note: 'The browser downloaded it for its own AI features. While those are on, it may download the model again.', sizeBytes: 4 * GB, reveal: '/y', files: [{ path: '/y', sizeBytes: 4 * GB, processNames: ['Google Chrome'] }] },
    { id: 'b3', app: 'Google Chrome', kind: 'wide', label: 'Sample Ad Blocker', where: 'Version 2.1 · added Jan 5, 2026', note: 'It can read and change what you see on every website.', sizeBytes: 9 * MB, reveal: null, files: [] },
    { id: 'b4', app: 'Safari', kind: 'ext', label: 'Sample Notes Clipper', where: 'Version 4.0', note: 'It is part of the app Sample Notes and goes when you uninstall that app.', sizeBytes: 0, reveal: '/z', files: [] },
    { id: 'b5', app: 'Firefox', kind: 'off', label: 'Sample Coupons', where: 'Version 1.0 · added Mar 2, 2025', note: 'It does nothing while it is off, but it still takes space.', sizeBytes: 3 * MB, reveal: null, files: [] }
  ] }),
  emailScan: () => Promise.resolve({ ok: true, items: [
    { id: 'e1', app: 'Mail', kind: 'copy', label: 'Presentation.pdf', where: 'Opened Oct 3, 2026', note: 'The email still has its own attachment, unless you deleted that email.', sizeBytes: 48 * MB, reveal: '/e1', files: [{ path: '/e1', sizeBytes: 48 * MB, processNames: ['Mail'] }] },
    { id: 'e2', app: 'Mail', kind: 'changed', label: 'Budget.xlsx', where: 'Opened Aug 1, 2026 · changed Aug 2, 2026', note: 'Your changes are in this copy, not in the email.', sizeBytes: 3 * MB, reveal: '/e2', files: [{ path: '/e2', sizeBytes: 3 * MB, processNames: ['Mail'] }] },
    { id: 'e3', app: 'Mail', kind: 'info', label: 'Emails in Mail', where: 'Attachments 2.1 GB · deleted and junk email 310 MB', note: 'In Mail, open the Mailbox menu to erase deleted and junk email. To keep fewer attachments on this Mac, open Settings in Mail, then Accounts, and change Download Attachments.', sizeBytes: 3.4 * GB, reveal: null, files: [] }
  ] }),
  pluginsScan: () => Promise.resolve({ ok: true, items: [] }),
  inspectApp: (p) => Promise.resolve({
    name: p.split('/').pop().replace('.app', ''), path: p, bundleId: 'com.example.' + p.split('/').pop().replace('.app', '').toLowerCase().replace(/\s+/g, ''),
    version: '4.2.1', sizeBytes: 2.3 * GB, running: false, pids: [],
    leftovers: [
      { path: `/Users/anamdev/Library/Application Support/${p.split('/').pop()}`, sizeBytes: 640 * MB, caution: false },
      { path: `/Users/anamdev/Library/Caches/${p.split('/').pop()}`, sizeBytes: 128 * MB, caution: false },
      { path: `/Users/anamdev/Library/Containers/com.example.test`, sizeBytes: 42 * MB, caution: true }
    ],
    kept: [{ path: '/Users/anamdev/Library/Group Containers/group.com.example.shared', sizeBytes: 3.7 * GB }]
  }),
  uninstallApp: () => Promise.resolve({ appRemoved: true, results: [{ ok: true }] }),
  search: (q) => {
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    const entries = [];
    for (const g of MOCK_SCAN.groups) {
      for (const item of g.items) {
        const hay = `${item.label} ${item.path}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          entries.push({ type: 'cleaner', title: item.label, subtitle: item.path, sizeBytes: item.sizeBytes, path: item.path, keywords: '' });
        }
      }
    }
    const features = [
      { view: 'dashboard', title: 'Dashboard', keywords: 'health score cpu memory ram disk battery' },
      { view: 'cleanup-manager', title: 'Cleanup', keywords: 'smart clean junk cache trash' },
      { view: 'duplicates', title: 'Duplicates', keywords: 'duplicate same copy clone photo video' },
      { view: 'backups-tool', title: 'Device Backups', keywords: 'iphone ipad ios backup mobilesync phone' },
      { view: 'browsers-tool', title: 'Browser Care', keywords: 'browser chrome safari firefox cache extension' },
      { view: 'email-tool', title: 'Email Cleanup', keywords: 'email mail attachment outlook' },
      { view: 'plugins-tool', title: 'Plug-ins & Extensions', keywords: 'plugin extension add-on vst audio driver screen saver keyboard vscode' },
      { view: 'tools', title: 'Screen Cleaning', keywords: 'clean screen display keyboard wipe black dust smear' },
      { view: 'ignore-list', title: 'Ignore List', keywords: 'ignore exclude skip hide whitelist' },
      { view: 'files', title: 'Large & Old Files', keywords: 'old unused large big huge file video movie' },
      { view: 'apps', title: 'Applications', keywords: 'app uninstall remove leftover' },
      { view: 'speed', title: 'Speed & Memory', keywords: 'speed memory booster slow process cpu' },
      { view: 'protected', title: 'Protected Items', keywords: 'protected never delete safe system' },
      { view: 'history', title: 'History', keywords: 'history log cleaned' }
    ];
    for (const f of features) {
      if (tokens.some((t) => `${f.title} ${f.keywords}`.toLowerCase().includes(t))) {
        entries.push({ type: 'feature', title: f.title, subtitle: 'Go to view', view: f.view, keywords: '' });
      }
    }
    const grouped = {};
    for (const e of entries) {
      grouped[e.type] = grouped[e.type] || [];
      if (grouped[e.type].length < 6) grouped[e.type].push(e);
    }
    return Promise.resolve(grouped);
  },
  history: () => Promise.resolve([
    { at: new Date(Date.now() - 3600000).toISOString(), kind: 'clean', count: 9, freedBytes: 14.2 * GB, paths: [] },
    { at: new Date(Date.now() - 86400000).toISOString(), kind: 'trash', count: 0, freedBytes: null, paths: [] }
  ]),
  reveal: () => {},
  lang: new URLSearchParams(location.search).get('lang') || 'en',
  languageSet: (lang) => { window.LcinoI18n.set(lang); return Promise.resolve(lang); },
  onLanguage: () => {},
  appearanceGet: () => Promise.resolve('system'),
  appearanceSet: (mode) => Promise.resolve(mode),
  onAppearance: () => {},
  appInfo: () => Promise.resolve({ name: 'LcinoCare', slogan: 'Therapy for Your Mac', version: '1.0.0', electron: '44.5.1', node: '22.20.0', platform: 'darwin arm64' }),
  appRunning: () => Promise.resolve([]),
  quitApps: () => Promise.resolve([]),
  protectedList: () => Promise.resolve([
    { label: 'macOS System', detail: 'The operating system itself. Deleting anything here breaks the Mac.' },
    { label: 'System Databases (/private/var/db)', detail: 'Security and system databases (Gatekeeper, accounts, etc.).' },
    { label: 'Keychains', detail: 'Your saved passwords and certificates.' },
    { label: 'Preferences', detail: 'Every app\u2019s settings live here.' },
    { label: 'Mail Data', detail: 'Your email, until synced back from the server — risky to remove.' },
    { label: 'App Containers', detail: 'Sandboxed app data that may hold irreplaceable documents and state.' },
    { label: 'Swap Files', detail: 'Virtual memory in use right now. Restarting the Mac resets them safely.' },
    { label: 'Temp Folders (/private/var/folders)', detail: 'Managed by macOS itself; it cleans these automatically.' }
  ]),
  appMeta: (p) => {
    const name = p.split('/').pop().replace('.app', '');
    const vendor = /Adobe/.test(name) ? 'adobe' : /Chrome/.test(name) ? 'google' : /Visual Studio/.test(name) ? 'microsoft' : name.toLowerCase().replace(/\W+/g, '');
    return Promise.resolve({ icon: null, version: '4.2.1', addedMs: Date.now() - 90 * 86400000, bundleId: `com.${vendor}.${name.replace(/\W+/g, '')}`, appStore: /Telegram/.test(name) });
  },
  appSize: (p) => Promise.resolve(Math.round((0.2 + (p.length % 30) / 10) * 1024 * 1024 * 1024)),
  cloudList: () => Promise.resolve([
    { id: 'icloud:1', service: 'icloud', name: 'iCloud Drive', account: null, path: '/Users/x/Library/Mobile Documents/com~apple~CloudDocs' },
    { id: 'gdrive:1', service: 'gdrive', name: 'Google Drive', account: 'me@example.com', path: '/Users/x/Library/CloudStorage/GoogleDrive-me@example.com' }
  ]),
  listLocations: () => Promise.resolve([
    { id: 'home', name: 'Home Folder', path: '/Users/anamdev' },
    { id: 'mac', name: 'Macintosh HD', path: '/', fullDisk: true },
    { id: 'icloud', name: 'iCloud Drive', path: '/Users/anamdev/Library/Mobile Documents/com~apple~CloudDocs' }
  ]),
  chooseFolder: () => Promise.resolve(null),
  homeOverview: (root) => Promise.resolve(root ? [
    { name: 'Group Containers', path: `${root}/Group Containers`, sizeBytes: 21 * GB, isDir: true },
    { name: 'Application Support', path: `${root}/Application Support`, sizeBytes: 12 * GB, isDir: true },
    { name: 'notes.db', path: `${root}/notes.db`, sizeBytes: 90 * MB, isDir: false }
  ] : [
    { name: 'Library', path: '/Users/anamdev/Library', sizeBytes: 52 * GB, isDir: true },
    { name: 'LCINO', path: '/Users/anamdev/LCINO', sizeBytes: 9.7 * GB, isDir: true },
    { name: 'Desktop', path: '/Users/anamdev/Desktop', sizeBytes: 5.1 * GB, isDir: true },
    { name: 'Applications', path: '/Users/anamdev/Applications', sizeBytes: 2.3 * GB, isDir: true },
    { name: 'Downloads', path: '/Users/anamdev/Downloads', sizeBytes: 702 * MB, isDir: true },
    { name: 'ahbd', path: '/Users/anamdev/ahbd', sizeBytes: 526 * MB, isDir: true },
    { name: 'createstudio4-app.asar.bak', path: '/Users/anamdev/createstudio4-app.asar.bak', sizeBytes: 314 * MB, isDir: false },
    { name: 'node_modules', path: '/Users/anamdev/node_modules', sizeBytes: 278 * MB, isDir: true },
    { name: 'Documents', path: '/Users/anamdev/Documents', sizeBytes: 121 * MB, isDir: true },
    { name: 'ContentPilot', path: '/Users/anamdev/ContentPilot', sizeBytes: 29 * MB, isDir: true }
  ]),
  startupList: () => Promise.resolve({
    loginItems: ['Google Chrome', 'WhatsApp', 'Buzz', 'AutoClaw'],
    agents: [
      { name: 'com.google.keystone.user.agent', file: 'com.google.keystone.user.agent.plist', path: '/Users/anamdev/Library/LaunchAgents/com.google.keystone.user.agent.plist', scope: 'user', disabled: false },
      { name: 'com.whatsapp.WhatsApp.agent', file: 'com.whatsapp.WhatsApp.agent.plist', path: '/Users/anamdev/Library/LaunchAgents/com.whatsapp.WhatsApp.agent.plist', scope: 'user', disabled: false },
      { name: 'com.apple.FolderActions.enabled', file: 'com.apple.FolderActions.enabled.plist', path: '/Library/LaunchAgents/com.apple.FolderActions.enabled.plist', scope: 'system', disabled: false },
      { name: 'com.adobe.ARM.dc522e1e', file: 'com.adobe.ARM.dc522e1e.plist', path: '/Library/LaunchAgents/com.adobe.ARM.dc522e1e.plist', scope: 'system', disabled: false }
    ]
  }),
  dmgStatus: () => Promise.resolve({ ok: true, on: true, dest: '/Volumes/HDD/Backup/DMG', drive: 'HDD', connected: true, wait: 1440, log: [
    { at: Date.now() - 86400000, name: 'Notes-1.2.0-arm64.dmg', project: 'Notes', to: '/Volumes/HDD/Backup/DMG/Notes/Notes-1.2.0-arm64.dmg', bytes: 124 * MB }], found: [
    { path: '/Users/anamdev/Code/Notes/dist/Notes-1.3.0-arm64.dmg', name: 'Notes-1.3.0-arm64.dmg', project: 'Notes', sizeBytes: 126 * MB, madeAt: Date.now() - 3600000, moveAt: Date.now() + 82800000, why: '' }] }),
  dmgSet: () => Promise.resolve({ ok: true }),
  dmgMove: () => Promise.resolve({ ok: true, moved: [], failed: [], bytes: 0 }),
  dmgChoose: () => Promise.resolve({ ok: false, canceled: true }),
  onDmgChanged: () => {},
  networkCheck: () => new Promise((r) => setTimeout(() => {
    const kind = window.MOCK_NET || 'good';
    const s = (id, status, title, value, detail, facts = '') => ({ id, status, title, value, detail, facts });
    const lost = 'Hardly anything got lost on the way.';
    r({ ok: kind !== 'none', wireless: true,
      steps: [s('wifi', kind === 'wifi' ? 'act' : 'good', 'Wi-Fi signal', kind === 'wifi' ? 'Weak' : 'Strong', kind === 'wifi' ? 'Too far from the router, or a wall is in the way.' : 'The router reaches this Mac well.', '5 GHz, 650 Mbps link'),
        s('router', kind === 'wifi' ? 'act' : 'good', 'Router', kind === 'wifi' ? '15% lost' : '3 ms', kind === 'wifi' ? '15% of the test signals got lost.' : lost),
        s('line', kind === 'line' ? 'act' : 'good', 'Internet line', kind === 'line' ? '30% lost' : '42 ms', kind === 'line' ? '30% of the test signals got lost.' : lost),
        s('dns', 'good', 'DNS', '18 ms', 'Finds the address of a website before it opens.')],
      verdict: kind === 'wifi' ? { status: 'act', at: 'wifi', title: 'The Wi-Fi is the problem', detail: 'The signal is too weak where this Mac is. Move closer to the router, or pick its 5 GHz network if it has one.' }
        : kind === 'line' ? { status: 'act', at: 'line', title: 'The internet line is the problem', detail: 'Your Wi-Fi and router are fine. Check again in a few minutes. If it stays like this, call your internet provider.' }
          : { status: 'good', at: null, title: 'No problem found', detail: 'Every step answers in time. If it is slow only now and then, check again at that moment.' },
      tests: [{ at: Date.now() - 86400000, down: 28.4, up: 39.1 }] });
  }, window.MOCK_NET_WAIT || 300)),
  networkSpeed: () => new Promise((r) => setTimeout(() => r({ ok: true, down: 31.2, up: 41.8, busyMs: 272, bytes: 59 * MB, limit: 'line', tests: [{ at: Date.now(), down: 31.2, up: 41.8 }, { at: Date.now() - 86400000, down: 28.4, up: 39.1 }] }), 900)),
  networkStop: () => Promise.resolve({ ok: true }),
  hangStatus: () => Promise.resolve({ ok: true, on: !window.MOCK_HANG_OFF, stuck: window.MOCK_HANG_OFF ? [] : [{ pid: 501, id: 'com.adobe.AfterEffects', name: 'Adobe After Effects 2026', since: Date.now() - 80000, muted: false }],
    muted: [{ id: 'org.blender', name: 'Blender' }], log: [
      { id: 'com.google.Chrome', name: 'Google Chrome', at: Date.now() - 3 * 3600000, ms: 40000, end: 'recovered' }, { id: 'com.figma', name: 'Figma', at: Date.now() - 86400000 * 1.2, ms: 190000, end: 'forced' }] }),
  hangSetOn: (on) => { window.MOCK_HANG_OFF = !on; return Promise.resolve({ ok: true, on }); },
  hangMute: () => Promise.resolve({ ok: true }),
  hangForceQuit: () => Promise.resolve({ ok: true }),
  onHangChanged: () => {},
  guardStatus: () => {
    const H = '/Users/anamdev/Library/LaunchAgents/';
    const it = (name, o) => ({ key: H + name, kind: 'helper', scope: 'user', label: name, name, app: '', runs: '/opt/homebrew/bin/tool', by: '', missing: false, when: 'Always running', off: false, canToggle: true, newAt: null, ...o });
    return Promise.resolve({ ok: true, on: !window.MOCK_GUARD_OFF, since: Date.now() - 12 * 86400000, logins: !window.MOCK_GUARD_OFF, items: [
      it('GoogleUpdater', { app: 'GoogleUpdater', by: 'Google LLC', when: 'Runs every hour', runs: '/Users/anamdev/Library/Application Support/Google/GoogleUpdater/Current/GoogleUpdater.app/Contents/MacOS/GoogleUpdater', newAt: window.MOCK_GUARD_OFF ? null : Date.now() - 7200000 }),
      it('com.lcino.keepawake', { by: 'Apple', runs: '/usr/bin/caffeinate' }),
      it('com.lcino.landing', { script: true, runs: '/Users/anamdev/LCINO/Lcino Outreach/scripts/start-landing.sh' }),
      it('com.old.helper', { missing: true, when: 'Starts when you sign in', runs: '/Applications/Old.app/Contents/MacOS/helper' }),
      it('com.google.keystone.agent', { empty: true, runs: '' }),
      it('com.spotify.webhelper', { scope: 'off', off: true, by: 'Spotify AB', when: 'Starts when you sign in' }),
      it('CCXProcess', { scope: 'system', app: 'CCXProcess', by: 'Adobe Inc.', canToggle: false, when: 'Starts when you sign in', key: '/Library/LaunchAgents/com.adobe.ccxprocess.plist' }),
      ...(window.MOCK_GUARD_OFF ? [] : [it('Discord', { kind: 'login', scope: 'login', key: 'login:Discord', runs: '', canToggle: false, when: 'Opens when you sign in', newAt: Date.now() - 86400000 }), it('LcinoCapture', { kind: 'login', scope: 'login', key: 'login:LcinoCapture', runs: '', canToggle: false, when: 'Opens when you sign in' })])
    ] });
  },
  guardKeep: () => Promise.resolve({ ok: true }),
  guardSetOn: (on) => { window.MOCK_GUARD_OFF = !on; return Promise.resolve({ ok: true, on }); },
  guardSetOff: () => Promise.resolve({ ok: true, live: true }),
  onGuardChanged: () => {},
  onOpenPage: () => {},
  snapshotsList: () => Promise.resolve({
    ok: true,
    snapshots: [
      { name: 'com.apple.TimeMachine.2026-10-05-091412.local', date: Date.now() - 5 * 3600000 },
      { name: 'com.apple.TimeMachine.2026-10-04-211022.local', date: Date.now() - 20 * 3600000 },
      { name: 'com.apple.TimeMachine.2026-10-03-184531.local', date: Date.now() - 44 * 3600000 }
    ]
  }),
  snapshotsPurge: () => Promise.resolve({ ok: true, deleted: 3 }),
  maintenanceList: () => Promise.resolve([
    { id: 'flush-dns', label: 'Flush DNS Cache', needsAdmin: true, description: 'Clears the local DNS lookup cache.' },
    { id: 'free-ram', label: 'Free Up RAM', needsAdmin: true, description: 'Purges inactive memory and purgeable caches.' },
    { id: 'reindex-spotlight', label: 'Reindex Spotlight', needsAdmin: true, description: 'Rebuilds the Spotlight index.' },
    { id: 'speed-up-mail', label: 'Speed Up Mail', needsAdmin: false, description: 'Compacts the local Mail database.', requiresAppQuit: ['Mail'] },
    { id: 'verify-disk', label: 'Verify Startup Disk', needsAdmin: false, description: 'Read-only integrity check of the startup volume.' }
  ]),
  maintenanceRun: (ids) => Promise.resolve({
    results: ids.map((id) => ({ id, ok: true, detail: 'Completed.' }))
  }),
  downloadsScan: () => Promise.resolve({
    ok: true,
    root: '/Users/anamdev/Downloads',
    totalBytes: 1.24 * GB,
    items: [
      { id: 'dl-1', label: 'Leads-gorilla-2.1-1.mp4', path: '/Users/anamdev/Downloads/Leads-gorilla-2.1-1.mp4', sizeBytes: 116 * MB, mtimeMs: Date.now() - 15 * 86400000, usedMs: Date.now() - 15 * 86400000, kind: 'video' },
      { id: 'dl-2', label: 'LcinoCare-1.4.0-arm64.dmg', path: '/Users/anamdev/Downloads/LcinoCare-1.4.0-arm64.dmg', sizeBytes: 124 * MB, mtimeMs: Date.now() - 3 * 86400000, usedMs: Date.now() - 3 * 86400000, kind: 'installer' },
      { id: 'dl-3', label: 'AI Video Making Class- 5.mp4', path: '/Users/anamdev/Downloads/AI Video Making Class- 5.mp4', sizeBytes: 157 * MB, mtimeMs: Date.now() - 30 * 86400000, usedMs: Date.now() - 30 * 86400000, kind: 'video' },
      { id: 'dl-4', label: 'contract-2026.pdf', path: '/Users/anamdev/Downloads/docs/contract-2026.pdf', sizeBytes: 2.2 * MB, mtimeMs: Date.now() - 9 * 86400000, usedMs: Date.now() - 9 * 86400000, kind: 'document' }
    ]
  }),
  leftoversScan: () => Promise.resolve({
    ok: true, totalBytes: 212 * MB,
    items: [{ id: 'lo-1', label: 'OldEditor', bundleId: 'com.example.OldEditor', location: 'Application Support', path: '/Users/anamdev/Library/Application Support/com.example.OldEditor', sizeBytes: 212 * MB, mtimeMs: Date.now() - 200 * 86400000, safety: 'review', processNames: ['OldEditor'] }]
  }),
  updatesScan: () => Promise.resolve({
    ok: true,
    apps: [
      { id: 'u1', name: 'WonderGPU', path: '/Applications/WonderGPU.app', version: '1.2', latest: '1.4', hasFeed: true, hasUpdate: true },
      { id: 'u2', name: 'PixelPerfect', path: '/Applications/PixelPerfect.app', version: '3.0', latest: '3.0', hasFeed: true, hasUpdate: false },
      { id: 'u3', name: 'Telegram', path: '/Applications/Telegram.app', version: '11.4', hasFeed: false, hasUpdate: false }
    ],
    updates: 1, withFeed: 2, noFeed: 1
  }),
  updatesInstall: () => new Promise((r) => setTimeout(() => r({ ok: true, version: '1.4' }), 900)),
  updatesOpenApp: () => Promise.resolve({ ok: true }),
  notifyTest: () => Promise.resolve(window.MOCK_NOTIFY || 'shown'),
  scheduleGet: () => Promise.resolve({ enabled: false, schedule: 'off', hour: 10 }),
  scheduleSet: (cfg) => Promise.resolve({ ok: true, enabled: cfg.schedule !== 'off', schedule: cfg.schedule, hour: cfg.hour }),
  creatorScan: () => Promise.resolve({
    ok: true, complete: true, blocked: false, totalBytes: 9 * GB,
    items: [
      { id: 'a', app: 'Adobe Premiere Pro', kind: 'rebuild', label: 'Video previews', where: 'Wedding Film', note: 'Premiere renders them again.', sizeBytes: 6 * GB, files: [{ path: '/Users/x/Movies/a', sizeBytes: 6 * GB, processNames: [] }] },
      { id: 'b', app: 'CapCut', kind: 'slow', label: 'Cache', where: 'CapCut', note: 'Effects are downloaded again.', sizeBytes: 3 * GB, files: [{ path: '/Users/x/Movies/b', sizeBytes: 3 * GB, processNames: [] }] }
    ]
  }),
  developerScan: () => Promise.resolve({ ok: true, items: [{ id: 'n', app: 'npm', kind: 'rebuild', label: 'npm Cache', where: 'Packages npm downloaded.', note: 'Downloaded again when needed.', sizeBytes: 5 * GB, reveal: '/Users/x/.npm/_cacache', files: [{ path: '/Users/x/.npm/_cacache', sizeBytes: 5 * GB, processNames: [] }] }] }),
  morningReport: () => Promise.resolve({ ok: true, change: { day: '2026-12-28', bytes: 1.1 * GB },
    summary: { junkBytes: MOCK_SCAN.safeBytes, installers: MOCK_SCAN.largeFiles.filter((f) => /\.(dmg|pkg|iso)$/i.test(f.path)).map((f) => f.path),
      installerBytes: 1.4 * GB, trashBytes: 3.2 * GB, freeBytes: MOCK_SCAN.disk.freeBytes,
      attention: [{ id: 'backup', title: 'Backup', status: 'look', value: 'Not set up', detail: 'Time Machine has no backup disk. If the drive fails, files that exist only on this Mac are gone.', fix: { label: 'Open Settings', url: 'x-apple.systempreferences:' } }] },
    fine: [{ title: 'Battery health', value: '92% of new' }, { title: 'Drive health', value: 'Healthy' }, { title: 'FileVault', value: 'On' }] }),
  checkupRun: () => Promise.resolve({
    at: Date.now(), mac: { model: 'MacBook Air', chip: 'Apple M4', os: '27.3' }, status: 'look',
    headline: '1 thing to look at', summary: '2 checks came out fine.', counts: { good: 2, look: 1, act: 0, unknown: 0 },
    sections: [
      { id: 'storage', title: 'Storage', items: [{ id: 'space', title: 'Free space', status: 'good', value: '210 GB free', detail: '42% of 500 GB is free.', fix: null }] },
      { id: 'battery', title: 'Battery', items: [{ id: 'battery', title: 'Battery health', status: 'good', value: '94% of new', detail: 'It holds its charge well.', fix: null }] },
      { id: 'security', title: 'Security', items: [{ id: 'firewall', title: 'Firewall', status: 'look', value: 'Off', detail: 'Worth turning on if you use public Wi-Fi.', fix: { label: 'Open Settings', url: 'x-apple.systempreferences:com.apple.Network-Settings.extension?Firewall' } }] }
    ]
  }),
  checkupSavePdf: () => Promise.resolve({ ok: false, canceled: true }),
  protectionStatus: () => Promise.resolve({
    ok: true,
    xprotect: { available: true, signatures: '5368', remediator: '170', mrt: '1.93', lastUpdate: null, readable: true },
    filevault: { available: true, on: true, note: 'FileVault is On.' },
    firewall: { available: true, on: false, note: 'Firewall is disabled. (State = 0)' },
    gatekeeper: { available: true, on: true, note: 'assessments enabled' }
  }),
  shredderPick: () => Promise.resolve([
    { path: '/Users/anamdev/Documents/tax-returns-2025.pdf', name: 'tax-returns-2025.pdf', sizeBytes: 2.4 * 1024 * 1024 },
    { path: '/Users/anamdev/Documents/contracts/nda-signed.pdf', name: 'nda-signed.pdf', sizeBytes: 880 * 1024 }
  ]),
  shredderRun: (paths) => Promise.resolve({ ok: true, results: paths.map((p) => ({ path: p, ok: true, bytes: 1048576 })), totalBytes: paths.length * 1048576 }),
  privacyScan: () => Promise.resolve({
    ok: true,
    browsers: [
      {
        id: 'chrome', name: 'Google Chrome', totalBytes: 412 * MB,
        categories: [
          { id: 'chrome-history', label: 'Browsing History', sizeBytes: 48 * MB, items: [{ id: 'c-h', path: '~/Library/Application Support/Google/Chrome/Default/History' }] },
          { id: 'chrome-cookies', label: 'Cookies', sizeBytes: 12 * MB, items: [{ id: 'c-c', path: '~/Library/Application Support/Google/Chrome/Default/Cookies' }] },
          { id: 'chrome-localstorage', label: 'Local Storage', sizeBytes: 352 * MB, items: [{ id: 'c-l', path: '~/Library/Application Support/Google/Chrome/Default/Local Storage' }] }
        ]
      },
      {
        id: 'safari', name: 'Safari', totalBytes: 9 * MB, blocked: false,
        categories: [
          { id: 'safari-history', label: 'Browsing History', sizeBytes: 6 * MB, items: [{ id: 's-h', path: '~/Library/Safari/History.db' }] },
          { id: 'safari-cookies', label: 'Cookies', sizeBytes: 3 * MB, items: [{ id: 's-c', path: '~/Library/Safari/Cookies.binarycookies' }] }
        ]
      }
    ],
    grandTotal: 421 * MB
  }),
  privacyClean: (items) => Promise.resolve({ results: items.map((i) => ({ ...i, ok: true })), freedBytes: items.length * 1000 }),
  similarScan: () => Promise.resolve({
    ok: true, scanned: 342, totalFiles: 342, groupCount: 2,
    groups: [
      {
        id: 'sg-0',
        items: [
          { id: 'si-0-0', path: '/Users/anamdev/Pictures/shoot-2026/IMG_2041.jpg', sizeBytes: 3.4 * MB, mtimeMs: Date.now() - 40 * 86400000, thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=AAAAAA==' },
          { id: 'si-0-1', path: '/Users/anamdev/Pictures/shoot-2026/IMG_2042.jpg', sizeBytes: 3.1 * MB, mtimeMs: Date.now() - 40 * 86400000, thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=AAAAAA==' },
          { id: 'si-0-2', path: '/Users/anamdev/Pictures/shoot-2026/IMG_2043.jpg', sizeBytes: 2.8 * MB, mtimeMs: Date.now() - 40 * 86400000, thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=AAAAAA==' }
        ]
      },
      {
        id: 'sg-1',
        items: [
          { id: 'si-1-0', path: '/Users/anamdev/Pictures/moodboard.png', sizeBytes: 820 * 1024, mtimeMs: Date.now() - 90 * 86400000, thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=AAAAAA==' },
          { id: 'si-1-1', path: '/Users/anamdev/Pictures/moodboard (copy).png', sizeBytes: 810 * 1024, mtimeMs: Date.now() - 88 * 86400000, thumb: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=AAAAAA==' }
        ]
      }
    ]
  }),
  ...(() => {
    const cats = [['images', 'Images'], ['pdfs', 'PDFs'], ['videos', 'Videos']].map(([id, folder]) => ({ id, folder }));
    const file = (id, name, source, category, mb) => ({ id, name, source, category, sizeBytes: mb * MB, mtimeMs: Date.now() - 9 * 86400000, path: `/Users/x/${source}/${name}` });
    const over = { sources: [{ id: 'downloads', label: 'Downloads', on: true }, { id: 'desktop', label: 'Desktop', on: true }, { id: 'documents', label: 'Documents', on: true }], destRoot: '/Users/x/Documents/File Therapy', destLabel: 'Documents', destReady: true, locations: [{ id: 'documents', label: 'Documents', path: '/Users/x/Documents', freeBytes: 20 * GB }, { id: 'vol:HDD', label: 'HDD', path: '/Volumes/HDD', freeBytes: 686 * GB, external: true }] };
    return {
      tidyOverview: () => Promise.resolve(over),
      tidySetSources: (s) => { over.sources.forEach((x) => { if (x.id in s) x.on = s[x.id]; }); return Promise.resolve(over); },
      tidySetDest: () => Promise.resolve({ ok: true }),
      tidyChooseDest: () => Promise.resolve({ ok: false, canceled: true }),
      tidyPreview: () => Promise.resolve({ ok: true, categories: cats, blocked: [], skipped: [{ name: 'movie.mp4.crdownload', reason: 'downloading' }], items: [file('a', 'beach.jpg', 'Downloads', 'images', 4), file('b', 'invoice.pdf', 'Documents', 'pdfs', 1), file('c', 'clip.mov', 'Desktop', 'videos', 320)] }),
      tidyOrganize: (ids) => Promise.resolve({ ok: true, moved: ids.length, bytes: 9 * MB, failed: [], batchId: '1-a', destRoot: over.destRoot }),
      tidyFindDuplicates: () => Promise.resolve({ ok: true, checked: 12, blocked: [], groups: [{ id: 'g', sizeBytes: 4 * MB, files: [file('d', 'beach.jpg', 'Downloads', 'images', 4), file('e', 'beach (1).jpg', 'Downloads', 'images', 4)] }] }),
      tidyRemoveDuplicates: (ids) => Promise.resolve({ ok: true, removed: ids.length, bytes: 4 * MB, failed: [], batchId: '1-b' }),
      tidySuggestNames: () => Promise.resolve({ ok: true, checked: 9, blocked: [], items: [{ ...file('n1', 'IMG_2041.jpg', 'Downloads', 'images', 4), ext: '.jpg', suggested: 'Electricity Bill March 2026', why: 'picture-text' }, { ...file('n2', 'untitled.mp4', 'Desktop', 'videos', 90), ext: '.mp4', suggested: 'Video 2026-11-01', why: 'date' }] }),
      tidyRename: (p) => Promise.resolve({ ok: true, renamed: p.length, failed: [], batchId: '1-c' }),
      tidyFindLarge: () => Promise.resolve({ ok: true, checked: 2, blocked: [], items: [{ ...file('s1', 'beach.jpg', 'Downloads', 'images', 18), newSize: 4.3 * MB, toJpg: false }, { ...file('s2', 'poster.png', 'Desktop', 'images', 9), newSize: 1.4 * MB, toJpg: true }] }),
      tidyShrink: (ids) => Promise.resolve({ ok: true, done: ids.length, before: 18 * MB, after: 4.3 * MB, failed: [], batchId: '1-d', destRoot: over.destRoot }),
      tidyTrashOriginals: () => Promise.resolve({ ok: true, removed: 1, bytes: 18 * MB, failed: [] }),
      tidyFindVideos: () => Promise.resolve({ ok: true, blocked: [], skipped: [{ name: 'old.avi', reason: 'format' }], items: [{ ...file('v1', 'lecture.mp4', 'Downloads', 'videos', 320), seconds: 2712, newSize: 62 * MB, exists: false }] }),
      tidyToMp3: (ids) => Promise.resolve({ ok: true, done: ids.length, before: 320 * MB, after: 62 * MB, failed: [], batchId: '1-e', destRoot: over.destRoot }),
      tidyHistory: () => Promise.resolve([{ id: '1-a', kind: 'organize', at: new Date().toISOString(), count: 12, left: 12, bytes: 90 * MB, sample: ['beach.jpg', 'invoice.pdf', 'clip.mov'] }]),
      tidyUndo: () => Promise.resolve({ ok: true, restored: 12, renamed: [], failed: [] }),
      tidyCancel: () => Promise.resolve(false),
      tidyThumb: () => Promise.resolve(null),
      onTidyProgress: () => {}
    };
  })(),
  quitApp: () => { window.__mockQuit = (window.__mockQuit || 0) + 1; },
  getLoginItem: () => Promise.resolve(window.MOCK_LOGIN || 'off'),
  setLoginItem: (open) => { window.MOCK_LOGIN = open ? 'on' : 'off'; return Promise.resolve(window.MOCK_LOGIN); }
};
