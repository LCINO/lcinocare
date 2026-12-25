'use strict';

/* LcinoCare Menu popover — live metrics + quick actions.
   Falls back to demo data when opened outside Electron (plain-browser QA). */

const $ = (s) => document.querySelector(s);
const fmt = (b) => {
  if (b >= 1e9) return `${(b / 1e9).toFixed(1)} GB`; // 1000 steps, like macOS
  if (b >= 1e6) return `${(b / 1e6).toFixed(0)} MB`;
  return `${(b / 1000).toFixed(0)} KB`;
};
const setStatus = (html) => { $('#status').innerHTML = html; };
// Not named `lcino`: the preload bridge owns that global, and declaring it again
// is a syntax error that stops this whole script.
const bridge = window.lcino || null;

// Files in the Trash still use disk space, so nothing is "freed" yet.
function quickCleanText(r) {
  const skipped = r.skipped ? ` ${r.skipped} skipped (app running or not allowed).` : '';
  if (!r.count) return `Nothing moved to the Trash.${skipped}`;
  return `<b>${fmt(r.freedBytes)} moved to the Trash</b> (${r.count} item${r.count === 1 ? '' : 's'}). Empty the Trash to free the space.${skipped}`;
}

function renderMetrics(s) {
  const mem = s.memory || { usedPct: 0, freeBytes: 0, totalBytes: 0 };
  const disk = s.disk || { freeBytes: 0, totalBytes: 0 };
  $('#m-cpu').textContent = `${s.cpu}%`;
  $('#b-cpu').style.width = `${Math.min(100, s.cpu)}%`;
  $('#m-mem').textContent = `${mem.usedPct}% used`;
  $('#b-mem').style.width = `${mem.usedPct}%`;
  $('#m-disk').textContent = `${fmt(disk.freeBytes)} free`;
  $('#b-disk').style.width = `${100 - Math.round((disk.freeBytes / (disk.totalBytes || 1)) * 100)}%`;
}

async function pollUpdate() {
  if (!bridge || document.visibilityState === 'hidden') return;
  try {
    const r = await bridge.updateCheck();
    const chip = document.getElementById('upd-chip');
    if (!chip) return;
    if (r.hasUpdate) {
      chip.classList.remove('hidden');
      document.getElementById('upd-ver').textContent = 'v' + r.version;
      chip.onclick = () => { bridge.appShow(); bridge.menuHide(); };
    } else {
      chip.classList.add('hidden');
    }
  } catch { /* offline */ }
}

async function poll() {
  if (document.visibilityState === 'hidden') return;
  try {
    if (bridge) renderMetrics(await bridge.menuSnapshot());
    else renderMetrics({ cpu: 7, memory: { usedPct: 62 }, disk: { freeBytes: 20.5e9, totalBytes: 263.2e9 } }); // demo
  } catch { /* transient */ }
}

// quick clean
$('#a-clean').onclick = async () => {
  if (!bridge) { setStatus('Demo mode — run the real app for quick actions.'); return; }
  const btn = $('#a-clean');
  const label = $('#a-clean-t');
  btn.disabled = true;
  label.textContent = 'Scanning…';
  setStatus('Scanning for safe junk, then cleaning…');
  try {
    const r = await bridge.menuQuickClean();
    if (!r.ok) setStatus(`Quick Clean skipped — ${r.reason}`);
    else {
      label.textContent = 'Quick Clean';
      setStatus(quickCleanText(r));
    }
  } catch (e) {
    setStatus(`Quick Clean failed — ${String(e).slice(0, 80)}`);
  } finally {
    btn.disabled = false;
    label.textContent = 'Quick Clean';
  }
};

// flush RAM
$('#a-ram').onclick = async () => {
  if (!bridge) { setStatus('Demo mode — run the real app for quick actions.'); return; }
  const btn = $('#a-ram');
  btn.disabled = true;
  setStatus('Asking macOS to purge inactive memory… confirm the password dialog if it appears.');
  try {
    const { results } = await bridge.maintenanceRun(['free-ram']);
    const r = results[0];
    setStatus(r.ok ? 'Inactive memory purged ✓' : `Could not purge — ${r.reason}`);
    poll();
  } finally {
    btn.disabled = false;
  }
};

// empty trash (double-click safety: first click arms it)
let trashArmed = null;
$('#a-trash').onclick = async () => {
  const label = $('#a-trash-t');
  if (!bridge) { setStatus('Demo mode — run the real app for quick actions.'); return; }
  if (!trashArmed) {
    label.textContent = 'Really empty?';
    setStatus('This empties the Trash of this Mac and of every connected drive, for good.');
    trashArmed = setTimeout(() => { label.textContent = 'Empty Trash'; trashArmed = null; }, 3200);
    return;
  }
  clearTimeout(trashArmed);
  trashArmed = null;
  label.textContent = 'Emptying…';
  try {
    const r = await bridge.trashEmpty();
    setStatus(r.ok ? 'Trash emptied — space freed for real ✓' : `Could not empty Trash — ${r.reason}`);
    label.textContent = 'Empty Trash';
    poll();
  } catch (e) {
    setStatus(`Could not empty Trash — ${String(e).slice(0, 60)}`);
    label.textContent = 'Empty Trash';
  }
};

// open main app
$('#a-open').onclick = () => {
  if (bridge) { bridge.appShow(); bridge.menuHide(); }
  else setStatus('Demo mode — run the real app.');
};

// esc closes
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && bridge) bridge.menuHide();
});

// version footer
(async () => {
  let v = '1.7.0';
  try { if (bridge) v = (await bridge.appInfo()).version; } catch { /* demo */ }
  $('#ver').textContent = `LcinoCare v${v}`;
})();

// macOS selects the first button when the window opens, and then Space or Enter
// would start a clean-up. Only Tab or a click may select one.
let byUser = false;
document.addEventListener('keydown', (e) => { if (e.key === 'Tab') byUser = true; }, true);
document.addEventListener('pointerdown', () => { byUser = true; }, true);
document.addEventListener('focusin', (e) => { if (!byUser) e.target.blur(); });
window.addEventListener('blur', () => { byUser = false; document.activeElement?.blur(); });

if (bridge) new ResizeObserver(() => bridge.menuFit($('.pop').offsetHeight)).observe($('.pop'));

// poll while visible
document.addEventListener('visibilitychange', () => { poll(); pollUpdate(); });
setInterval(poll, 3000);
setInterval(pollUpdate, 15000);
poll();
pollUpdate();
