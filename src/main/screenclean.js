'use strict';

// LcinoCare — Screen Cleaning Mode: every screen goes black and keys do nothing,
// so the screen and the keyboard can be wiped. Holding Esc ends it. It also ends
// by itself, so nobody gets stuck behind a black screen.

const path = require('path');

const HOLD = 2000;
const LIMIT = 3 * 60000;

// Esc has to be held alone: a cloth pressing it among other keys is no wish to stop.
function holdToEnd(end, hold = HOLD) {
  let timer = null;
  const stop = () => { clearTimeout(timer); timer = null; };
  return {
    key(input) {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        if (!timer && !input.isAutoRepeat) timer = setTimeout(end, hold);
      } else if (input.type === 'keyDown' || (input.type === 'keyUp' && input.key === 'Escape')) stop();
    },
    stop
  };
}

let session = null;

function start({ limit = LIMIT, onEnd = () => {} } = {}) {
  if (session) return { ok: true };
  const { app, BrowserWindow, screen, powerSaveBlocker } = require('electron');
  const main = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const displays = [main, ...screen.getAllDisplays().filter((d) => d.id !== main.id)];
  const awake = powerSaveBlocker.start('prevent-display-sleep');
  const windows = [];
  let over = false;

  const end = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    hold.stop();
    powerSaveBlocker.stop(awake);
    for (const ev of ['display-added', 'display-removed']) screen.off(ev, end);
    app.off('before-quit', end);
    // Kiosk first: it holds the Dock, the menu bar and app switching.
    for (const w of windows) {
      if (w.isDestroyed()) continue;
      const close = () => { if (!w.isDestroyed()) w.destroy(); };
      if (w === windows[0] && w.isFullScreen()) {
        w.once('leave-full-screen', close);
        setTimeout(close, 2000);
        w.setKiosk(false);
      } else { w.setKiosk(false); close(); }
    }
    session = null;
    onEnd();
  };
  const hold = holdToEnd(end);
  const timer = setTimeout(end, limit);
  session = { end };

  displays.forEach((d, i) => {
    const w = new BrowserWindow({
      ...d.bounds, show: false, frame: false, backgroundColor: '#000000', hasShadow: false, enableLargerThanScreen: true,
      movable: false, minimizable: false, skipTaskbar: true, fullscreenable: i === 0,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    windows.push(w);
    w.webContents.setIgnoreMenuShortcuts(true); // ⌘Q or ⌘W under the cloth
    w.webContents.on('before-input-event', (_e, input) => hold.key(input));
    w.webContents.on('render-process-gone', end);
    w.on('closed', end);
    w.loadFile(path.join(__dirname, '..', 'renderer', 'screenclean.html'), { query: { lang: require('./language').get() } });
    w.once('ready-to-show', () => {
      if (over) return;
      if (i) {
        w.setAlwaysOnTop(true, 'screen-saver');
        w.showInactive();
      } else {
        w.show();
        w.setKiosk(true);
        app.focus({ steal: true });
        w.focus();
      }
    });
  });
  // Keys must never reach another app behind the black screen.
  windows[0].on('blur', () => {
    hold.stop();
    if (!over) setTimeout(() => { if (!over && !windows.some((w) => !w.isDestroyed() && w.isFocused())) { app.focus({ steal: true }); windows[0].focus(); } }, 50);
  });
  for (const ev of ['display-added', 'display-removed']) screen.on(ev, end);
  app.once('before-quit', end);
  return { ok: true };
}

module.exports = { start, stop: () => session?.end(), active: () => !!session, holdToEnd, HOLD, LIMIT };
