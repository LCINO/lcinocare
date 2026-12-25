'use strict';

// LcinoCare — preload bridge.
// The renderer never touches Node or Electron directly; it only calls the
// small, explicit API below via contextBridge.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lcino', {
  scan: () => ipcRenderer.invoke('scan:run'),
  scanCancel: () => ipcRenderer.invoke('scan:cancel'),
  onScanProgress: (cb) => ipcRenderer.on('lcino:scan-progress', (_e, event) => cb(event)),
  // My Clutter progress — returns an unsubscribe function.
  onOverviewProgress: (cb) => {
    const handler = (_e, ev) => { if (ev && ev.stage === 'home-overview') cb(ev); };
    ipcRenderer.on('lcino:scan-progress', handler);
    return () => ipcRenderer.removeListener('lcino:scan-progress', handler);
  },

  clean: (items) => ipcRenderer.invoke('scan:clean', items),
  trashInfo: () => ipcRenderer.invoke('trash:info'),
  trashEmpty: () => ipcRenderer.invoke('trash:empty'),

  health: () => ipcRenderer.invoke('health:snapshot'),
  findDuplicates: (opts) => ipcRenderer.invoke('duplicates:find', opts),

  batteryStatus: () => ipcRenderer.invoke('battery:status'),
  batteryEnergy: () => ipcRenderer.invoke('battery:energy'),
  ssdStatus: () => ipcRenderer.invoke('ssd:status'),
  ssdWrites: () => ipcRenderer.invoke('ssd:writes'),
  heatStatus: () => ipcRenderer.invoke('heat:status'),
  timeline: () => ipcRenderer.invoke('timeline:get'),
  listProcesses: () => ipcRenderer.invoke('processes:list'),
  quitProcesses: (pids) => ipcRenderer.invoke('processes:quit', pids),

  listApps: () => ipcRenderer.invoke('apps:list'),
  inspectApp: (appPath) => ipcRenderer.invoke('apps:inspect', appPath),
  uninstallApp: (payload) => ipcRenderer.invoke('apps:uninstall', payload),
  leftoversScan: () => ipcRenderer.invoke('leftovers:scan'),
  appMeta: (appPath) => ipcRenderer.invoke('app:meta', appPath),
  appSize: (appPath) => ipcRenderer.invoke('app:size', appPath),

  search: (q) => ipcRenderer.invoke('search:query', q),
  history: () => ipcRenderer.invoke('history:get'),
  reveal: (p) => ipcRenderer.invoke('item:reveal', p),
  appInfo: () => ipcRenderer.invoke('app:info'),
  appRunning: (names) => ipcRenderer.invoke('util:app-running', names),
  quitApps: (pids) => ipcRenderer.invoke('util:quit-apps', pids),
  protectedList: () => ipcRenderer.invoke('protected:list'),
  homeOverview: (root) => ipcRenderer.invoke('home:overview', root),
  cloudList: () => ipcRenderer.invoke('cloud:list'),
  listLocations: () => ipcRenderer.invoke('volumes:list'),
  chooseFolder: () => ipcRenderer.invoke('dialog:choose-folder'),
  startupList: () => ipcRenderer.invoke('startup:list'),
  startupSetDisabled: (payload) => ipcRenderer.invoke('startup:disable', payload),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  setLoginItem: (open) => ipcRenderer.invoke('app:set-login-item', open),
  snapshotsList: () => ipcRenderer.invoke('snapshots:list'),
  snapshotsPurge: () => ipcRenderer.invoke('snapshots:purge'),
  maintenanceList: () => ipcRenderer.invoke('maintenance:list'),
  maintenanceRun: (ids) => ipcRenderer.invoke('maintenance:run', ids),
  creatorScan: () => ipcRenderer.invoke('creator:scan'),
  developerScan: () => ipcRenderer.invoke('developer:scan'),
  downloadsScan: () => ipcRenderer.invoke('downloads:scan'),
  updatesScan: () => ipcRenderer.invoke('updates:scan'),
  updatesInstall: (appPath) => ipcRenderer.invoke('updates:install', appPath),
  updatesOpenApp: (appPath) => ipcRenderer.invoke('updates:open-app', appPath),
  onAppUpdateProgress: (cb) => ipcRenderer.on('lcino:app-update-progress', (_e, ev) => cb(ev)),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  onUpdateEvent: (cb) => ipcRenderer.on('lcino:update-event', (_e, ev) => cb(ev)),
  onCheckUpdates: (cb) => ipcRenderer.on('lcino:check-updates', () => cb()),
  scheduleGet: () => ipcRenderer.invoke('schedule:get'),
  scheduleSet: (cfg) => ipcRenderer.invoke('schedule:set', cfg),
  menuSnapshot: () => ipcRenderer.invoke('menu:snapshot'),
  menuQuickClean: () => ipcRenderer.invoke('menu:quick-clean'),
  appShow: () => ipcRenderer.invoke('app:show'),
  menuHide: () => ipcRenderer.invoke('menu:hide'),
  checkupRun: () => ipcRenderer.invoke('checkup:run'),
  checkupSavePdf: () => ipcRenderer.invoke('checkup:save-pdf'),
  protectionStatus: () => ipcRenderer.invoke('protection:status'),
  shredderPick: () => ipcRenderer.invoke('dialog:choose-files'),
  shredderRun: (paths) => ipcRenderer.invoke('shredder:run', paths),
  privacyScan: () => ipcRenderer.invoke('privacy:scan'),
  privacyClean: (items) => ipcRenderer.invoke('privacy:clean', items),
  similarScan: () => ipcRenderer.invoke('similar:scan'),

  tidyOverview: () => ipcRenderer.invoke('tidy:overview'),
  tidySetSources: (sources) => ipcRenderer.invoke('tidy:set-sources', sources),
  tidySetDest: (id) => ipcRenderer.invoke('tidy:set-dest', id),
  tidyChooseDest: () => ipcRenderer.invoke('tidy:choose-dest'),
  tidyPreview: () => ipcRenderer.invoke('tidy:preview'),
  tidyOrganize: (ids) => ipcRenderer.invoke('tidy:organize', ids),
  tidyFindDuplicates: () => ipcRenderer.invoke('tidy:find-duplicates'),
  tidyRemoveDuplicates: (ids) => ipcRenderer.invoke('tidy:remove-duplicates', ids),
  tidySuggestNames: () => ipcRenderer.invoke('tidy:suggest-names'),
  tidyRename: (picks) => ipcRenderer.invoke('tidy:rename', picks),
  tidyFindLarge: () => ipcRenderer.invoke('tidy:find-large'),
  tidyShrink: (ids) => ipcRenderer.invoke('tidy:shrink', ids),
  tidyTrashOriginals: (id) => ipcRenderer.invoke('tidy:trash-originals', id),
  tidyFindVideos: () => ipcRenderer.invoke('tidy:find-videos'),
  tidyToMp3: (ids) => ipcRenderer.invoke('tidy:to-mp3', ids),
  tidyHistory: () => ipcRenderer.invoke('tidy:history'),
  tidyUndo: (id) => ipcRenderer.invoke('tidy:undo', id),
  tidyCancel: () => ipcRenderer.invoke('tidy:cancel'),
  tidyThumb: (id) => ipcRenderer.invoke('tidy:thumb', id),
  onTidyProgress: (cb) => ipcRenderer.on('lcino:tidy-progress', (_e, ev) => cb(ev))
});
