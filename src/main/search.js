'use strict';

// LcinoCare — global search.
// One flat index over every module's data; the UI groups results by type.
// The index is rebuilt from the latest scan + app inventory; feature
// shortcuts are always present even before the first scan.

const features = [
  { view: 'dashboard', title: 'Dashboard', keywords: 'health score cpu memory ram disk battery storage overview status monitor' },
  { view: 'cleanup-manager', title: 'Cleanup', keywords: 'smart clean junk system cache leftover installer bloat trash empty cleaner safe delete' },
  { view: 'duplicates', title: 'Duplicates', keywords: 'duplicate same copy clone photo video file double' },
  { view: 'filetherapy', title: 'File Therapy', keywords: 'file therapy organize sort tidy downloads desktop documents folder type scattered duplicate copy undo smart rename name untitled shrink compress image photo smaller video mp3 audio convert' },
  { view: 'backups-tool', title: 'Device Backups', keywords: 'iphone ipad ios backup mobilesync phone' },
  { view: 'browsers-tool', title: 'Browser Care', keywords: 'browser care chrome safari firefox edge brave arc cache extension add-on offline web ai model' },
  { view: 'email-tool', title: 'Email Cleanup', keywords: 'email mail attachment outlook thunderbird download copy junk' },
  { view: 'plugins-tool', title: 'Plug-ins & Extensions', keywords: 'plugin extension add-on vst audio driver screen saver keyboard vscode' },
  { view: 'tools', title: 'Screen Cleaning', keywords: 'clean screen display keyboard wipe black dust smear' },
  { view: 'dmg-tool', title: 'DMG Mover', keywords: 'dmg mover disk image installer build move external drive hdd hard disk backup project' },
  { view: 'ignore-list', title: 'Ignore List', keywords: 'ignore exclude skip hide whitelist' },
  { view: 'files', title: 'Large & Old Files', keywords: 'old unused large big huge file video movie size mb gb finder' },
  { view: 'apps', title: 'Applications', keywords: 'app application uninstall remove leftover residual program software' },
  { view: 'speed', title: 'Speed & Memory', keywords: 'speed memory booster slow process cpu quit heavy monitor' },
  { view: 'battery', title: 'Battery Therapy', keywords: 'battery therapy health charge cycle capacity energy power drain sleep awake low power temperature' },
  { view: 'ssd', title: 'SSD Health', keywords: 'ssd health drive disk wear life written tbw smart temperature lifespan' },
  { view: 'guard', title: 'Startup Guard', keywords: 'startup guard login items background items new login item launch agent daemon background autostart boot sign in open at login alert notify block' },
  { view: 'perf-manager', title: 'Maintenance', keywords: 'maintenance tasks dns flush ram spotlight reindex mail speed up' },
  { view: 'heat', title: 'Heat Check', keywords: 'heat check hot temperature thermal throttle slow fan noise rpm chip cpu cool warm' },
  { view: 'timeline', title: 'Health Timeline', keywords: 'health timeline history trend change over time weeks months free space graph chart' },
  { view: 'protected', title: 'Protected Items', keywords: 'protected never delete safe system keychain macos locked' },
  { view: 'history', title: 'History', keywords: 'history log cleaned deleted record' }
];

let index = [];

function buildFrom(scanData, appsList) {
  index = [];
  for (const f of features) {
    index.push({ type: 'feature', title: f.title, subtitle: 'Go to view', keywords: f.keywords, view: f.view });
  }
  if (scanData) {
    for (const group of scanData.groups || []) {
      for (const item of group.items) {
        index.push({
          type: 'cleaner',
          title: item.label,
          subtitle: item.path,
          keywords: `${item.label} ${item.safety} ${group.label} ${item.whatItIs || ''}`,
          sizeBytes: item.sizeBytes,
          path: item.path,
          payload: item
        });
      }
    }
    for (const nm of scanData.nodeModules || []) {
      index.push({
        type: 'file',
        title: `node_modules — ${nm.path.replace(/^.*\/([^/]+)\/node_modules$/, '$1')}`,
        subtitle: nm.path,
        keywords: 'node_modules npm dependencies project javascript',
        sizeBytes: nm.sizeBytes,
        path: nm.path
      });
    }
    for (const f of scanData.largeFiles || []) {
      index.push({
        type: 'file',
        title: f.path.split('/').pop(),
        subtitle: f.path,
        keywords: `large file ${f.kind} ${f.path.split('.').pop()}`,
        sizeBytes: f.sizeBytes,
        path: f.path
      });
    }
  }
  for (const app of appsList || []) {
    index.push({
      type: 'app',
      title: app.name,
      subtitle: `${app.location} — inspect for uninstall`,
      keywords: `app ${app.name} uninstall remove`,
      path: app.path
    });
  }
}

function query(q, limitPerType = 6) {
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return {};
  const scored = [];
  for (const entry of index) {
    const title = entry.title.toLowerCase();
    const kw = entry.keywords.toLowerCase();
    let score = 0;
    for (const t of tokens) {
      if (title.startsWith(t)) score += 3;
      else if (title.includes(t)) score += 2;
      else if (kw.includes(t)) score += 1;
      else { score = 0; break; }
    }
    if (score > 0) scored.push({ score, entry });
  }
  scored.sort((a, b) => b.score - a.score);
  const grouped = {};
  for (const { entry } of scored) {
    grouped[entry.type] = grouped[entry.type] || [];
    if (grouped[entry.type].length < limitPerType) grouped[entry.type].push(entry);
  }
  return grouped;
}

module.exports = { buildFrom, query };
