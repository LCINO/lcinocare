'use strict';

/* LcinoCare renderer — views, search, and interactions.
   All privileged work happens in the main process; this file only renders
   and calls the window.lcino bridge. */

// ── utilities ─────────────────────────────────────────────────────────────

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const Icons = window.LcinoIcons;

// Animate a number counting up (for scores, GB figures).
// Falls back to the final value instantly when the tab is hidden (rAF pauses).
function countUp(el, target, fmt = (v) => String(v), duration = 900) {
  if (!el) return;
  if (document.hidden || typeof requestAnimationFrame !== 'function') {
    el.textContent = fmt(target);
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = fmt(target * eased);
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  setTimeout(() => { el.textContent = fmt(target); }, duration + 100);
}

// Run a one-shot visual update on the next frame, with a hidden-tab fallback.
function onNextFrame(fn) {
  let done = false;
  const run = () => { if (!done) { done = true; fn(); } };
  requestAnimationFrame(run);
  setTimeout(run, 150);
}

// Unique id generator for SVG gradient defs.
let gradSeq = 0;
const nextGradId = () => `grad${++gradSeq}`;

// Files and disks count in steps of 1000, as Finder and System Settings do.
// Memory counts in steps of 1024, as Activity Monitor does (fmtMem).
function fmtBytes(b, k = 1000) {
  if (b == null || isNaN(b)) return '—';
  if (b >= k ** 4) return `${(b / k ** 4).toFixed(1)} TB`;
  if (b >= k ** 3) return `${(b / k ** 3).toFixed(1)} GB`;
  if (b >= k ** 2) return `${(b / k ** 2).toFixed(0)} MB`;
  if (b >= k) return `${(b / k).toFixed(0)} KB`;
  return `${b} B`;
}
const fmtMem = (b) => fmtBytes(b, 1024);
function fmtDate(ms) {
  return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function baseName(p) { return p.split('/').pop(); }
function tilt(p) { return p.replace(/^\/Users\/[^/]+/, '~'); }
// Left-truncate long paths for display so the tail (the identifying part) stays visible.
function shortPath(p, max = 58) {
  const t = tilt(p);
  return t.length > max ? '…' + t.slice(-max) : t;
}

function toast(msg, type = 'ok') {
  const t = document.createElement('div');
  t.className = `toast${type === 'err' ? ' err' : ''}`;
  t.textContent = msg;
  $('#toast-holder').appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; }, 3400);
  setTimeout(() => t.remove(), 3800);
}

function showModal({ title, bodyHtml, confirmText = 'Confirm', danger = false, onConfirm }) {
  const backdrop = $('#modal-backdrop');
  const modal = $('#modal');
  modal.innerHTML = `
    <h3>${esc(title)}</h3>
    <div class="m-body">${bodyHtml}</div>
    <div class="m-actions">
      <button class="btn" id="modal-cancel">Cancel</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" id="modal-ok">${esc(confirmText)}</button>
    </div>`;
  modal.className = 'modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title);
  backdrop.classList.remove('hidden');
  $('#modal-cancel').onclick = () => backdrop.classList.add('hidden');
  $('#modal-ok').onclick = async () => {
    backdrop.classList.add('hidden');
    await onConfirm();
  };
  backdrop.onclick = (e) => { if (e.target === backdrop) backdrop.classList.add('hidden'); };
}

// ── state ─────────────────────────────────────────────────────────────────

const state = {
  scan: null,
  scanning: false,
  apps: null,
  inspected: null,        // inspected app for the Apps view
  healthTimer: null,
  speedTimer: null,
  heatTimer: null,
  dupes: null,
  selectedClean: new Set(),   // paths
  selectedDupes: new Set(),
  selectedFiles: new Set(),
  filesThresholdMB: 10,
  filesAge: 0
};

// Module ownership: every view highlights its parent module in the sidebar
// and inherits its theme. Module ids land on their landing page; the older
// inner pages hang off them (reachable via feature rows, Review chips, My Tools).
const MODS = window.LcinoModules;
const MODULE_PARENT = {
  smart: 'smart',
  cleanup: 'cleanup', 'cleanup-manager': 'cleanup', 'email-tool': 'cleanup',
  protection: 'protection', protected: 'protection', 'ignore-list': 'protection', 'privacy-tool': 'protection', 'browsers-tool': 'protection', 'security-status': 'protection',
  tools: 'tools', 'shredder-tool': 'tools',
  performance: 'performance', speed: 'performance', battery: 'performance', ssd: 'performance', heat: 'performance', guard: 'performance', hang: 'performance', network: 'performance', 'perf-manager': 'performance',
  applications: 'applications', apps: 'applications', 'plugins-tool': 'applications', 'leftovers-tool': 'applications', 'updates-tool': 'applications',
  clutter: 'clutter', files: 'clutter', duplicates: 'clutter', 'similar-images': 'clutter', 'creator-tool': 'clutter', 'developer-tool': 'clutter', 'backups-tool': 'clutter', 'dmg-tool': 'clutter',
  filetherapy: 'filetherapy', 'filetherapy-tool': 'filetherapy',
  spacelens: 'spacelens', bubble: 'spacelens',
  cloud: 'cloud',
  tools: 'tools', 'downloads-tool': 'tools',
  activity: 'activity', morning: 'activity', timeline: 'activity', checkup: 'activity', dashboard: 'activity', history: 'activity'
};

// Pages that belong together share one row of tabs.
const APP_TABS = [['apps', 'Uninstaller'], ['updates-tool', 'App Updater'], ['leftovers-tool', 'File Leftovers'], ['plugins-tool', 'Plug-ins & Extensions']];
const PROTECT_TABS = [['security-status', 'Security Status'], ['browsers-tool', 'Browser Care'], ['privacy-tool', 'Privacy Items'], ['protected', 'Safety Blocklist'], ['ignore-list', 'Ignore List']];

const VIEWS = {
  smart: { title: 'Smart Care', render: renderSmart, section: 'view-smart', landing: true },
  cleanup: { title: 'Junk Cleanup', render: () => renderLanding('cleanup'), section: 'view-land-cleanup', landing: true },
  protection: { title: 'Protection', render: () => renderLanding('protection'), section: 'view-land-protection', landing: true },
  performance: { title: 'Performance', render: () => renderLanding('performance'), section: 'view-land-performance', landing: true },
  applications: { title: 'Applications', render: () => renderLanding('applications'), section: 'view-land-applications', landing: true },
  clutter: { title: 'My Clutter', render: () => renderLanding('clutter'), section: 'view-land-clutter', landing: true },
  filetherapy: { title: 'File Therapy', render: () => renderFileTherapyLanding(), section: 'view-land-filetherapy', landing: true },
  'filetherapy-tool': { title: 'File Therapy Manager', render: () => renderFileTherapy(), paged: true },
  spacelens: { title: 'Space Lens', render: () => renderLanding('spacelens'), section: 'view-land-spacelens', landing: true },
  cloud: { title: 'Cloud Cleanup', render: () => renderCloudLanding(), section: 'view-land-cloud', landing: true },
  tools: { title: 'My Tools', render: renderTools, section: 'view-land-tools', landing: true },
  activity: { title: 'My Activity', render: renderActivity, section: 'view-land-activity', landing: true },
  morning: { title: 'Morning Report', render: renderMorning, head: { icon: 'activity', desc: 'What piled up on your Mac, and what needs a look.' } },
  checkup: { title: 'Checkup Report', render: renderCheckup, head: { icon: 'activity', desc: 'Storage, battery, memory, security and backup on one page.' } },
  timeline: { title: 'Health Timeline', render: renderTimeline, paged: true },
  dashboard: { title: 'Dashboard', render: renderDashboard, head: { icon: 'speed', desc: 'How your Mac is doing right now.' } },
  'cleanup-manager': { title: 'Cleanup', render: renderCleanupManager, paged: true },
  'perf-manager': { title: 'Maintenance', render: renderMaintenance, paged: true },
  'downloads-tool': { title: 'Downloads', render: renderDownloads, section: 'view-land-downloads', paged: true },
  'privacy-tool': { title: 'Privacy Items', render: renderPrivacyTool, section: 'view-land-privacy', paged: true },
  'security-status': { title: 'Security Status', render: renderSecurityStatus, section: 'view-land-secstatus', paged: true },
  'shredder-tool': { title: 'Shredder', render: renderShredder, section: 'view-land-shredder', paged: true },
  'similar-images': { title: 'Similar Images', render: renderSimilarImages, section: 'view-land-similar', paged: true },
  'updates-tool': { title: 'App Updater', render: renderUpdates, section: 'view-land-updates', paged: true },
  'leftovers-tool': { title: 'File Leftovers', render: renderLeftovers, section: 'view-land-leftovers', paged: true },
  'creator-tool': { title: 'Creator Cleanup', render: () => renderFinder(FINDERS.creator), paged: true },
  'developer-tool': { title: 'Developer Cleanup', render: () => renderFinder(FINDERS.developer), paged: true },
  'backups-tool': { title: 'Device Backups', render: () => renderFinder(FINDERS.backups), paged: true },
  'plugins-tool': { title: 'Plug-ins & Extensions', render: () => renderFinder(FINDERS.plugins), paged: true },
  'browsers-tool': { title: 'Browser Care', render: () => renderFinder(FINDERS.browsers), paged: true },
  'email-tool': { title: 'Email Cleanup', render: () => renderFinder(FINDERS.email), paged: true },
  'ignore-list': { title: 'Ignore List', render: renderIgnoreList, paged: true },
  'dmg-tool': { title: 'DMG Mover', render: renderDmg, paged: true },
  bubble: { title: 'Space Lens Map', render: renderClutter, section: 'view-clutter', head: { icon: 'spacelens', desc: 'Each bubble is a folder. The bigger it is, the more space it takes.' } },
  duplicates: { title: 'Duplicates', render: renderDuplicates, paged: true },
  files: { title: 'Large & Old Files', render: renderFiles, paged: true },
  apps: { title: 'Uninstaller', render: renderApps, head: { icon: 'applications', desc: 'Remove apps you no longer use, together with the files they left behind.' }, tabs: APP_TABS },
  speed: { title: 'Speed & Memory', render: renderSpeed, head: { icon: 'speed', desc: 'See which apps use the most of your Mac right now.' } },
  battery: { title: 'Battery Therapy', render: renderBattery, paged: true },
  ssd: { title: 'SSD Health', render: renderSsd, paged: true },
  guard: { title: 'Startup Guard', render: renderGuard, paged: true },
  hang: { title: 'App Hang Alert', render: renderHang, paged: true },
  network: { title: 'Network Check', render: renderNetwork, paged: true },
  heat: { title: 'Heat Check', render: renderHeat, paged: true },
  protected: { title: 'Safety Blocklist', render: renderProtected, head: { icon: 'protected', desc: 'Places LcinoCare will never touch.' }, tabs: PROTECT_TABS },
  history: { title: 'History', render: renderHistory, head: { icon: 'tm', desc: 'Everything LcinoCare has done on this Mac.' } }
};

// Open a view, optionally deep-linking into a manager pane.
function openView(name, pane) {
  if (name === 'cleanup-manager' && pane) cm.pane = pane;
  if (name === 'apps' && pane) state.appFilter = pane;
  if (name === 'filetherapy-tool' && pane) ft.pane = pane;
  showView(name);
}

function showView(name) {
  currentView = name;
  const meta = VIEWS[name];
  const parent = MODULE_PARENT[name] || name;
  document.body.dataset.view = parent;
  $('#content').dataset.theme = parent;
  document.body.classList.toggle('landing-mode', !!meta.landing);
  // pages that fill the window: their title sits in the top panel and their
  // main button stays at the bottom while the list scrolls
  document.body.classList.toggle('paged', !!meta.paged);
  $('#topbar').classList.toggle('hidden', !!meta.landing);
  // older pages scroll as a whole; their top panel sits above them
  $('#page-head').innerHTML = meta.head ? (meta.tabs ? pageTabs(meta.tabs, name, 'data-open-view') : '') + pageHead({ title: meta.title, ...meta.head }) : '';
  $$('#nav .nav-item').forEach((b) => {
    const on = b.dataset.view === parent;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    if (on) $('#nav-pill').style.transform = `translateY(${b.offsetTop}px)`;
  });
  $$('.view').forEach((v) => v.classList.add('hidden'));
  const view = $(`#${meta.section || 'view-' + name}`);
  view.classList.remove('hidden');
  // the entrance plays once per visit, never when a tick re-renders the page
  $('#content').classList.remove('enter');
  void view.offsetWidth;
  $('#content').classList.add('enter');
  clearTimeout(showView.enter);
  showView.enter = setTimeout(() => $('#content').classList.remove('enter'), 1000);
  // back chip on every non-landing page
  const back = $('#back-chip');
  const backMod = parent !== name ? MODS.byId(parent) : null;
  if (backMod) {
    back.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M14.5 5.5L8 12l6.5 6.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>${esc(backMod.nav || backMod.title)}`;
    back.classList.remove('hidden');
    back.onclick = () => showView(parent);
  } else {
    back.classList.add('hidden');
  }
  $('#search-results').classList.add('hidden');
  hideWorkingPill();
  stopTimers();
  meta.render();
}

function stopTimers() {
  if (state.healthTimer) { clearInterval(state.healthTimer); state.healthTimer = null; }
  if (state.speedTimer) { clearInterval(state.speedTimer); state.speedTimer = null; }
  if (state.heatTimer) { clearInterval(state.heatTimer); state.heatTimer = null; }
  if (ncTesting) { ncTesting = false; window.lcino.networkStop(); } // it uses data, so not behind the user's back
}

// ── scan flow ─────────────────────────────────────────────────────────────

// In-page working pill — replaces the old blocking white overlay everywhere.
function showWorkingPill(text) {
  let el = document.getElementById('working-pill');
  if (!el) {
    el = document.createElement('div');
    el.id = 'working-pill';
    el.innerHTML = '<span class="mini-spinner"></span><span id="working-pill-text"></span>';
    document.body.appendChild(el);
  }
  el.querySelector('#working-pill-text').textContent = text;
  el.classList.add('visible');
}
function hideWorkingPill() {
  document.getElementById('working-pill')?.classList.remove('visible');
}

// Scan progress sink: whichever page is scanning registers itself here to
// receive live progress events (file paths, stage counts).
let scanProgressSink = null;
function setScanProgressSink(fn) { scanProgressSink = fn; }

window.lcino.onScanProgress((e) => {
  // Stale events can arrive after a scan page has already rendered its
  // results (IPC in-flight vs invoke-reply ordering) — showing those as a
  // pill left a stuck "Reading…" pill over finished pages. Only surface
  // progress while a scan is actually running.
  if (!state.scanning && !smartScan.active) { hideWorkingPill(); return; }
  if (scanProgressSink) { scanProgressSink(e); return; }
  if (smartScan.active) { // the list on the page already says what is running
    const t = document.querySelector('#view-smart .sc-ticker');
    if (t && e.detail) t.textContent = e.detail;
    return;
  }
  if (e.detail) showWorkingPill(e.detail);
  if (e.stage === 'trash' || (e.stage === 'sizes' && e.total && e.done === e.total)) hideWorkingPill();
});

let latestScanResult = null;

async function runScan2() {
  if (state.scanning) return { ok: false, cancelled: false, reason: 'busy' };
  state.scanning = true;
  state.selectedClean.clear();
  tickedFor = null; // also when the scan is stopped and the old one stays
  dl.selected.clear();
  showWorkingPill('Scanning…');
  const { ok, reason } = await window.lcino.scan().then((r) => {
    if (r.ok) latestScanResult = r.result;
    return r;
  });
  state.scanning = false;
  hideWorkingPill();
  if (!ok) { toast(`Scan failed: ${reason}`, 'err'); return { ok: false, cancelled: false }; }
  const cancelled = !!(latestScanResult && latestScanResult.cancelled);
  if (cancelled) return { ok: true, cancelled }; // incomplete: keep the last full scan
  state.scan = latestScanResult;
  state.dupes = null;
  lo.items = null; // cleaning may have moved some
  for (const f of Object.values(FINDERS)) f.data = null;
  if (Object.values(FINDERS).some((f) => f.view === currentView) || ['leftovers-tool', 'dashboard', 'duplicates', 'files', 'smart', 'cleanup-manager', 'perf-manager', 'downloads-tool', 'morning'].includes(currentView)) showView(currentView);
  toast(`Scan complete in ${(state.scan.durationMs / 1000).toFixed(0)}s — ${fmtBytes(state.scan.safeBytes)} safely cleanable`);
  return { ok: true, cancelled };
}

// Shown wherever scan results are, when macOS refused to open some folders.
function fdaBanner() {
  if (!state.scan || !state.scan.fdaBlocked) return '';
  return `<div class="banner fda-banner"><span><b>Limited access.</b> macOS did not let LcinoCare read some folders (such as Trash, Mail or Safari), so this scan is incomplete. Allow LcinoCare under Full Disk Access, then quit and reopen it.</span>
    <button class="btn small" data-open-fda>Open Settings</button></div>`;
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-open-fda]')) window.lcino.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles');
});

// ── dashboard ─────────────────────────────────────────────────────────────

let currentView = 'dashboard';

async function renderDashboard() {
  const view = $('#view-dashboard');
  view.innerHTML = '<div class="empty"><div class="spinner"></div></div>';

  const health = await window.lcino.health();

  const score = health.score.score;
  const ringColor = score >= 75 ? 'var(--good)' : score >= 45 ? 'var(--warn)' : 'var(--bad)';
  const ringPair = score >= 75 ? ['#34c759', '#1e9e46'] : score >= 45 ? ['#ffb340', '#e0821a'] : ['#ff6b5e', '#c0261d'];
  const C = 2 * Math.PI * 56;
  const offset = C * (1 - score / 100);

  const factorsHtml = health.score.factors.map((f) => `
    <div class="factor">
      <div class="f-label">${esc(f.label)}</div>
      <div class="f-bar"><div style="width:${(f.earned / f.max) * 100}%"></div></div>
      <div class="f-note">${esc(f.note)}</div>
    </div>`).join('');

  const m = health.memory;
  const d = health.disk;
  const b = health.battery;

  const storage = storageSegments();
  const segHtml = storage.segments.map((s) =>
    `<div style="width:${s.pct}%;background:${s.color}" title="${esc(s.label)}"></div>`).join('');
  const legendHtml = storage.segments.map((s) =>
    `<span><span class="dot" style="background:${s.color}"></span>${esc(s.label)} · ${fmtBytes(s.bytes)}</span>`).join('');

  view.innerHTML = `
    ${fdaBanner()}
    <div class="card">
      <div class="ring-wrap">
        <div class="ring">
          <svg width="132" height="132">
            <defs>
              <linearGradient id="ringGrad${gradSeq}" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" style="stop-color:${ringPair[0]}"/>
                <stop offset="1" style="stop-color:${ringPair[1]}"/>
              </linearGradient>
            </defs>
            <circle class="ring-bg" cx="66" cy="66" r="56"></circle>
            <circle class="ring-fill" cx="66" cy="66" r="56" stroke="url(#ringGrad${gradSeq})"
              style="stroke-dasharray:${C};stroke-dashoffset:${C}"></circle>
          </svg>
          <div class="ring-label">
            <div class="ring-num" id="ring-num">0</div>
            <div class="ring-cap">Health Score</div>
          </div>
        </div>
        <div class="factors">${factorsHtml}</div>
      </div>
    </div>

    <div class="grid-3">
      <div class="card metric">
        <div class="m-label">CPU</div>
        <div class="m-value">${health.cpu}<small>%</small></div>
        <div class="m-bar"><div style="width:${health.cpu}%"></div></div>
        <div class="m-note">All cores combined, updated live.</div>
      </div>
      <div class="card metric">
        <div class="m-label">Memory</div>
        <div class="m-value">${m.usedPct}<small>% used</small></div>
        <div class="m-bar"><div style="width:${m.usedPct}%"></div></div>
        <div class="m-note">${fmtMem(m.usedBytes)} of ${fmtMem(m.totalBytes)} in use${m.cachedBytes > 0 ? ` · ${fmtMem(m.cachedBytes)} cached files, freed when apps need it` : ''}${m.swapBytes > 0 ? ` · ${fmtMem(m.swapBytes)} swap` : ''}.</div>
      </div>
      <div class="card metric">
        <div class="m-label">Disk</div>
        <div class="m-value">${fmtBytes(d.freeBytes)}<small> free</small></div>
        <div class="m-bar"><div style="width:${d.usedPct}%"></div></div>
        <div class="m-note">${fmtBytes(d.usedBytes)} used of ${fmtBytes(d.totalBytes)} · ${Math.round((d.freeBytes / (d.totalBytes || 1)) * 100)}% free.</div>
      </div>
    </div>

    <div class="card">
      <h3>Battery Health</h3>
      <div class="sub">From the power system — updated on demand.</div>
      ${b.hasBattery ? `
        <div class="grid-3" style="gap:8px">
          <div><b style="font-size:19px">${b.percent != null ? b.percent + '%' : '—'}</b><div class="m-note">${b.charging ? 'Charging' : 'On battery'}</div></div>
          <div><b style="font-size:19px">${b.cycleCount != null ? b.cycleCount : '—'}</b><div class="m-note">Cycles used</div></div>
          <div><b style="font-size:19px">${b.condition || '—'}</b><div class="m-note">${b.maxCapacityPct != null ? b.maxCapacityPct + '% capacity' : 'Condition'}</div></div>
        </div>` : '<div class="m-note" style="margin:0">No battery detected — this Mac runs on AC power.</div>'}
    </div>

    <div class="card">
      <h3>Storage</h3>
      <div class="sub">Where the used space goes — measured, not guessed.</div>
      <div class="storage-wrap">
        <div class="storage-donut">
          <svg width="150" height="150">
            <defs>
              <linearGradient id="donutGrad${gradSeq}" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" style="stop-color:var(--acc)"/>
                <stop offset="1" style="stop-color:var(--acc-deep)"/>
              </linearGradient>
            </defs>
            <circle cx="75" cy="75" r="62" fill="none" stroke="var(--chip)" stroke-width="13"></circle>
            <circle cx="75" cy="75" r="62" fill="none" stroke="url(#donutGrad${gradSeq})" stroke-width="13" stroke-linecap="round"
              transform="rotate(-90 75 75)" stroke-dasharray="${2 * Math.PI * 62}"
              stroke-dashoffset="${2 * Math.PI * 62}" style="transition:stroke-dashoffset 1s cubic-bezier(.3,.9,.4,1)"></circle>
          </svg>
          <div class="d-label"><div class="d-free">${fmtBytes(d.freeBytes)}</div><div class="d-cap">Free</div></div>
        </div>
        <div class="storage-info">
          <div class="seg-strip">${segHtml}</div>
          <div class="seg-legend">${legendHtml}</div>
          ${state.scan ? `
          <div class="free-hero">
            <div class="fh-text">You can safely free <span class="fh-num" id="fh-safe">${fmtBytes(0)}</span>
              <small>Plus ${fmtBytes(state.scan.reviewBytes)} more after a quick review.</small>
            </div>
            <button class="btn primary" id="hero-smart-clean">Review and Clean</button>
          </div>` : `
          <div class="free-hero">
            <div class="fh-text">Run a scan to see what can be freed.</div>
            <button class="btn primary" id="hero-scan">Scan Now</button>
          </div>`}
        </div>
      </div>
    </div>

    <div class="section-head"><h2></h2><div class="actions"><button class="btn small" id="dash-rescan">Rescan</button></div></div>
  `;

  $('#dash-rescan').onclick = () => runScan2();
  const smartBtn = $('#hero-smart-clean');
  if (smartBtn) smartBtn.onclick = smartClean;
  const scanBtn = $('#hero-scan');
  if (scanBtn) scanBtn.onclick = () => runScan2();

  // animate ring + donut + counters in
  const ringFill = view.querySelector('.ring-fill');
  if (ringFill) onNextFrame(() => { ringFill.style.strokeDashoffset = offset; });
  countUp($('#ring-num'), score, (v) => String(Math.round(v)), 1000);
  const donutFill = view.querySelector('.storage-donut circle[stroke-dashoffset]');
  if (donutFill) {
    const dC = 2 * Math.PI * 62;
    donutFill.setAttribute('stroke-dashoffset', dC);
    onNextFrame(() => donutFill.setAttribute('stroke-dashoffset', `${2 * Math.PI * 62 * (1 - (d.usedBytes / (d.totalBytes || 1)))}`));
  }
  const fhSafe = $('#fh-safe');
  if (fhSafe) countUp(fhSafe, state.scan.safeBytes / 1e9, (v) => fmtBytes(v * 1e9), 1100);

  state.healthTimer = setInterval(async () => {
    if (currentView !== 'dashboard') return;
    const h = await window.lcino.health();
    const cpuCard = view.querySelectorAll('.metric .m-value')[0];
    if (cpuCard) cpuCard.innerHTML = `${h.cpu}<small>%</small>`;
    const memVal = view.querySelectorAll('.metric .m-value')[1];
    if (memVal) memVal.innerHTML = `${h.memory.usedPct}<small>% used</small>`;
  }, 3000);
}

function storageSegments() {
  const scan = state.scan;
  const used = scan ? scan.disk.usedBytes : 0;
  const safe = scan ? scan.safeBytes : 0;
  const review = scan ? scan.reviewBytes : 0;
  const nm = scan ? (scan.nodeModules || []).reduce((s, n) => s + n.sizeBytes, 0) : 0;
  const trash = scan ? (scan.trash ? scan.trash.homeBytes : 0) : 0;
  const rest = Math.max(0, used - safe - review - nm - trash);
  const pctOf = (bytes) => (used ? (bytes / used) * 100 : 0);
  const segments = [
    { label: 'Cleanable junk', bytes: safe, color: '#d42aa4' },
    { label: 'Needs review', bytes: review, color: '#e79bd3' },
    { label: 'node_modules', bytes: nm, color: '#a78bfa' },
    { label: 'Trash', bytes: trash, color: '#c4b8dc' },
    { label: 'Apps, macOS & data', bytes: rest, color: '#5b2bb8' }
  ].filter((s) => s.bytes > 0).map((s) => ({ ...s, pct: pctOf(s.bytes) }));
  return { segments };
}

// ── what is ticked in Cleanup ───────────────────────────────────────────────────────────

function allSafeItems() {
  if (!state.scan) return [];
  return state.scan.groups.flatMap((g) => g.items).filter((i) => i.safety === 'safe');
}

function smartClean() {
  state.selectedClean = new Set(allSafeItems().map((i) => i.path));
  tickedFor = state.scan;
  openView('cleanup-manager', 'system');
}

// Safe items are ticked once after each scan. Unticking everything stays that way.
let tickedFor = null;
function tickSafeOnce() {
  if (tickedFor === state.scan) return;
  tickedFor = state.scan;
  allSafeItems().forEach((i) => state.selectedClean.add(i.path));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function showTrashConfirm(items) {
  const total = items.reduce((s, i) => s + (i.sizeBytes || 0), 0);
  showModal({
    title: 'Move to Trash?',
    bodyHtml: `<b>${items.length} item${items.length > 1 ? 's' : ''} · ${fmtBytes(total)}</b> will be moved to the Trash.<br><br>
      <b>Note:</b> the space is only freed when the Trash is emptied. Right after this, LcinoCare will offer to empty it for you.
      Until then everything stays recoverable — LcinoCare never deletes permanently without asking.`,
    confirmText: `Move ${fmtBytes(total)} to Trash`,
    danger: true,
    onConfirm: async () => {
      showWorkingPill(`Moving ${items.length} items to Trash…`);
      const { results, freedBytes } = await window.lcino.clean(items);
      hideWorkingPill();
      const failed = results.filter((r) => !r.ok);
      const okCount = results.length - failed.length;
      if (freedBytes > 0) await LcinoDisc.fly();
      await runScan2({ silent: true });
      if (freedBytes > 0) {
        showCelebration(freedBytes, okCount, () => showEmptyTrash(freedBytes));
        if (failed.length) toast(`${failed.length} not moved. ${failed[0].reason}`, 'err');
      } else {
        toast(failed.length ? `Nothing moved — ${failed[0].reason}` : 'Items were already gone.', failed.length ? 'err' : 'ok');
      }
    }
  });
}

const TRASH_ART = `
  <svg class="tr-art" viewBox="0 0 120 128" aria-hidden="true">
    <defs>
      <linearGradient id="tr-b" x1="0" x2="1"><stop offset="0" stop-color="#5B34B4"/><stop offset=".3" stop-color="#B79BFF"/><stop offset=".62" stop-color="#7A4FE0"/><stop offset="1" stop-color="#351673"/></linearGradient>
      <linearGradient id="tr-l" x1="0" x2="1"><stop offset="0" stop-color="#A3127F"/><stop offset=".32" stop-color="#FF9ADB"/><stop offset=".65" stop-color="#E23CB0"/><stop offset="1" stop-color="#7C0B66"/></linearGradient>
    </defs>
    <ellipse cx="60" cy="118" rx="38" ry="7" fill="#08001A" opacity=".5"/>
    <path d="M26 42h68l-6 66c-.6 6-12 10-28 10s-27.400-4-28-10z" fill="url(#tr-b)"/>
    <ellipse cx="60" cy="42" rx="34" ry="8" fill="#1C0A3E"/>
    <path d="M44 60l3 44M60 62v45M76 60l-3 44" stroke="#2A1060" stroke-opacity=".5" stroke-width="4" stroke-linecap="round" fill="none"/>
    <g class="tr-lid"><path d="M22 32c0-6 17-11 38-11s38 5 38 11v4c0 6-17 11-38 11s-38-5-38-11z" fill="url(#tr-l)"/><ellipse cx="60" cy="31" rx="35" ry="8.500" fill="#FFC4EA" opacity=".3"/><path d="M49 24c0-9 22-9 22 0" stroke="url(#tr-l)" stroke-width="5" stroke-linecap="round" fill="none"/></g>
  </svg>`;

// The size of the Trash in words: some of it can be closed to us.
function trashText(bin) {
  const hidden = bin.unreadable || bin.drives.some((d) => d.unreadable);
  if (hidden && !bin.sizeBytes) return ['Unknown', 'size of the Trash'];
  return [fmtBytes(bin.sizeBytes), hidden ? 'in the Trash, or more' : 'in the Trash'];
}

// Asks before the Trash is emptied for good. `bytes`: what was just moved there,
// or with `whole` everything in it.
function showEmptyTrash(bytes, whole = false) {
  const disk = state.scan?.disk;
  const bin = state.scan?.trash;
  const drives = bin?.drives || [];
  // Only the Trash of the Mac itself makes room on the Mac.
  const after = disk ? Math.min(disk.totalBytes, disk.freeBytes + (whole && bin ? bin.homeBytes : bytes)) : 0;
  const pct = (b) => (disk ? (b / disk.totalBytes) * 100 : 0).toFixed(1);
  showModal({
    title: 'Empty the Trash?',
    bodyHtml: `
      <div class="tr-hero">${TRASH_ART}
        <div><b>${whole && bin ? trashText(bin)[0] : fmtBytes(bytes)}</b><span>${whole && bin ? trashText(bin)[1] : 'moved to the Trash'}, still using space</span></div>
      </div>
      ${disk && !(whole && bin?.unreadable) ? `
      <div class="tr-space">
        <div class="tr-row"><span>Free now <b>${fmtBytes(disk.freeBytes)}</b></span><span>After emptying <b class="up">${fmtBytes(after)}</b></span></div>
        <div class="tr-bar"><i style="width:${pct(disk.freeBytes)}%"></i><i class="gain" style="width:${pct(after - disk.freeBytes)}%"></i></div>
      </div>` : ''}
      <p class="tr-note"><b>This cannot be undone.</b> Everything in the Trash is deleted, also what you put there yourself.</p>
      ${drives.length ? `<p class="tr-note">Finder empties the Trash of every connected drive at the same time, so ${drives.map((d) => `<b>${esc(d.name)}</b>${d.unreadable ? '' : ` (${fmtBytes(d.sizeBytes)})`}`).join(', ')} is emptied too. Disconnect a drive first to keep its Trash.</p>` : ''}
      <button class="tr-look" id="tr-look">Look in the Trash first</button>`,
    confirmText: 'Empty Trash',
    danger: true,
    onConfirm: async () => {
      showWorkingPill('Emptying the Trash…');
      const r = await window.lcino.trashEmpty().catch((e) => ({ ok: false, reason: String(e) }));
      hideWorkingPill();
      if (!r.ok) { toast(`Could not empty the Trash: ${r.reason}`, 'err'); return; }
      await runScan2({ silent: true });
      toast('The Trash is empty.');
    }
  });
  const modal = $('#modal');
  modal.classList.add('trash-ask');
  const later = $('#modal-cancel');
  later.textContent = 'Later';
  later.focus();
  $('#tr-look').onclick = () => window.lcino.trashOpen();
}

// Post-clean celebration — the reward moment after a successful cleanup.
function showCelebration(freedBytes, count, onDone) {
  showModal({
    title: 'All clean',
    bodyHtml: `
      <div class="celebrate">
        <div class="celebrate-gem">${MODS.gem('shield', 92)}</div>
        <div class="celebrate-num" id="cele-num"></div>
        <div class="celebrate-sub">${count} item${count === 1 ? '' : 's'} moved to the Trash — recoverable, as always.</div>
      </div>`,
    confirmText: 'Nice!',
    onConfirm: onDone
  });
  document.getElementById('modal-cancel')?.classList.add('hidden'); // no "Cancel" on a celebration
  const numEl = document.getElementById('cele-num');
  if (numEl) countUp(numEl, freedBytes, fmtBytes, 1100);
}

async function confirmClean(items) {
  if (!items.length) return;
  // Collect the owning apps (processName -> friendly display name).
  const pairs = new Map();
  for (const it of items) {
    (it.processNames || []).forEach((n) => pairs.set(n, it.appDisplayName || n));
  }
  if (pairs.size) {
    const names = [...pairs.keys()];
    const running = await window.lcino.appRunning(names);
    if (running.length) {
      const listHtml = running.map((r) => `<b>${esc(r.display || r.name)}</b>`).join(', ');
      const it = running.length > 1 ? 'them' : 'it';
      showModal({
        title: running.length > 1 ? 'Apps need to quit first' : 'An app needs to quit first',
        bodyHtml: `${listHtml} ${running.length > 1 ? 'are' : 'is'} still running and holding the folders you selected.
          LcinoCare can quit ${it} gracefully — the same as pressing ⌘Q. Unsaved documents may ask the app to confirm first.`,
        confirmText: 'Quit & Continue',
        onConfirm: async () => {
          showWorkingPill('Asking the app to quit…');
          await window.lcino.quitApps(running.flatMap((r) => r.pids));
          let still = running;
          for (let i = 0; i < 6; i++) {
            await sleep(1200);
            still = await window.lcino.appRunning(names);
            if (!still.length) break;
          }
          hideWorkingPill();
          if (still.length) {
            toast(`Still running: ${still.map((s) => s.display || s.name).join(', ')} — please quit manually, then try again`, 'err');
            return;
          }
          showTrashConfirm(items);
        }
      });
      return;
    }
  }
  showTrashConfirm(items);
}

function bindScanButton(view) {
  const b = $('#empty-scan-btn');
  if (b) b.onclick = () => runScan2();
}

// ── smart care + managers ─────────────────────────────────────────────────

// Names keep a letter so long lists are easy to scan; the tile itself always has
// the same color, so a page never turns into a patchwork.
function mgrTile(label, size = 34) {
  const letter = (String(label).trim()[0] || '?').toUpperCase();
  return `<span class="mgr-letter" style="width:${size}px;height:${size}px">${esc(letter)}</span>`;
}

// The panel at the top of a page. `disc` (bytes) shows the 3D storage disc with
// that much marked as removable; other pages show their icon in 3D.
function pageHead({ icon, title, desc, big = '', sub = '', disc = null, art = '' }) {
  return `
    <section class="hero slim">
      <div class="hero-text"><h1>${esc(title)}</h1><p>${esc(desc)}</p></div>
      ${big ? `<div class="hero-num"><b>${esc(big)}</b><span>${esc(sub)}</span></div>` : ''}
      ${art || (disc === null ? MODS.gem(icon, 84) : LcinoDisc.html(disc))}
    </section>`;
}
function pageTabs(tabs, active, attr) {
  return `<div class="tabs">${tabs.map(([id, label]) => `<button class="tab" ${attr}="${id}" aria-pressed="${id === active}">${label}</button>`).join('')}</div>`;
}
// The pill under the chosen tab slides over from where it was, even though the
// page around it has been drawn again.
const tabPill = { x: 0, w: 0, set: '' };
function placeTabPills() {
  for (const tabs of document.querySelectorAll('.view:not(.hidden) .tabs, #page-head .tabs')) {
    const on = tabs.querySelector('[aria-pressed="true"]');
    if (!on || !on.offsetWidth) continue;
    let pill = tabs.querySelector('.tab-pill');
    const to = () => { pill.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`; pill.style.width = `${on.offsetWidth}px`; pill.style.height = `${on.offsetHeight}px`; };
    const set = tabs.querySelector('.tab').textContent;
    if (!pill) {
      pill = document.createElement('i');
      pill.className = 'tab-pill';
      tabs.prepend(pill);
      to();
      if (tabPill.set === set && tabPill.x !== on.offsetLeft) {
        pill.animate([{ transform: `translate(${tabPill.x}px, ${on.offsetTop}px)`, width: `${tabPill.w}px` }, { transform: pill.style.transform, width: pill.style.width }], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    } else to();
    Object.assign(tabPill, { x: on.offsetLeft, w: on.offsetWidth, set });
  }
}
document.addEventListener('DOMContentLoaded', () => new MutationObserver(placeTabPills).observe($('#content'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }));
window.addEventListener('resize', placeTabPills);

const CLUTTER_TABS = [['files', 'Large & Old Files'], ['duplicates', 'Duplicates'], ['creator-tool', 'Creator Cleanup'], ['developer-tool', 'Developer Cleanup'], ['similar-images', 'Similar Images'], ['backups-tool', 'Device Backups']];
// These tabs lead to two different pages.
const cleanTabs = (active) => pageTabs([['system', 'System Junk'], ['email', 'Email Cleanup'], ['trash', 'Trash']], active, 'data-clean-tab');
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-clean-tab]');
  if (b) b.dataset.cleanTab === 'email' ? openView('email-tool') : openView('cleanup-manager', b.dataset.cleanTab);
});
const clutterTabs = (active) => pageTabs(CLUTTER_TABS, active, 'data-open-view');
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-open-view]');
  if (b) showView(b.dataset.openView);
});
// The strip at the bottom of a page, with its main button.
function pageFoot(title, sub, buttons, attrs = '') {
  return `<footer class="foot" ${attrs}><div class="foot-text"><b>${title}</b><span>${sub}</span></div>${buttons}</footer>`;
}
// A tool page: tabs, top panel, list, and the strip with the main button. The
// text in the strip has the class mb-info, so a tick can update it in place.
function toolPage({ tabs = '', head, body, info = '', note = '', button = '' }) {
  return `
    <div class="page">
      <div class="page-body">${tabs}${pageHead(head)}${body}</div>
      ${button ? `<footer class="foot"><div class="foot-text"><b class="mb-info">${info}</b><span>${note}</span></div>${button}</footer>` : ''}
    </div>`;
}
const listCard = (rows) => `<div class="list-card">${rows}</div>`;
const toolWait = (tabs, head, text = '') => toolPage({ tabs, head, body: `<div class="blank"><div class="spinner"></div><span>${esc(text)}</span></div>` });
const toolBlank = (title, text) => `<div class="blank">${MODS.tile('shield', 52)}<b>${esc(title)}</b><span>${esc(text)}</span></div>`;
const sumBytes = (list) => list.reduce((s, i) => s + (i.sizeBytes || 0), 0);

const TRASH_NOTE = 'You can put everything back until you empty the Trash.';
// Re-rendering a page keeps the list where the user had scrolled it.
function keepScroll(view, render) {
  const top = view.querySelector('.page-body')?.scrollTop || 0;
  render();
  const body = view.querySelector('.page-body');
  if (body) body.scrollTop = top;
}

function selectedCleanItems() {
  if (!state.scan) return [];
  return state.scan.groups.flatMap((g) => g.items).filter((i) => state.selectedClean.has(i.path));
}

const STAGE_CARD = {
  sizes: 'cleanup', caches: 'cleanup', appdata: 'cleanup', logs: 'cleanup', trash: 'cleanup',
  duplicates: 'clutter', nodemodules: 'clutter', largefiles: 'clutter',
  updates: 'applications', privacy: 'protection'
};
const smartScan = { active: false, phase: null, detail: '', completed: [], pct: 0, cancelled: false };

// The order Smart Care works through its checks. Phases only ever move
// forward, so a late scan stage (e.g. measuring the Trash) never sends the
// focus back to a card that already finished.
const SMART_ORDER = ['cleanup', 'clutter', 'protection', 'performance', 'applications'];
const SMART_LOOKING = {
  cleanup: 'Looking for junk…',
  clutter: 'Looking for clutter…',
  protection: 'Checking safety zones…',
  performance: 'Checking what runs at login…',
  applications: 'Looking for updates…'
};

const SMART_CARDS = {
  cleanup: ['cleanup', 'Cleanup'], clutter: ['clutter', 'My Clutter'], protection: ['protection', 'Protection'],
  performance: ['performance', 'Performance'], applications: ['applications', 'Applications']
};

// Live Smart Care scan: the five checks in one list. Finished ones show what
// they found, the one running now has a spinner, the rest wait, dimmed.
function renderSmartScanState() {
  const view = $('#view-smart');
  const row = (id) => {
    const [icon, name] = SMART_CARDS[id];
    const done = smartScan.completed.includes(id);
    const now = id === smartScan.phase && !done;
    return `
      <div class="list-row ${done ? 'done' : now ? 'now' : 'wait'}">
        ${MODS.tile(icon)}
        <div class="lr-text"><b>${name}</b><span class="${now ? 'sc-ticker' : ''}">${done ? esc(smartScan.results[id] || 'Checked') : now ? esc(smartScan.detail || 'Getting ready') : 'Waiting'}</span></div>
        ${done ? '<svg class="lr-tick" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-label="Done"><path d="M5 12.5l4.5 4.5L19 7.500" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' : now ? '<span class="spinner small"></span>' : ''}
      </div>`;
  };
  view.innerHTML = `
    <div class="page">
      <div class="page-body">
        <section class="hero scanning" id="sc-hero" style="--p:${Math.max(1, smartScan.pct || 0)}">
          <div class="hero-row">
            <div class="hero-text"><h1>${SMART_LOOKING[smartScan.phase] || 'Scanning your Mac…'}</h1><p>Nothing is changed or removed while scanning.</p></div>
            ${LcinoDisc.html(0).replace('data-bytes', 'data-scan data-bytes')}
          </div>
          <div class="hero-progress"><i></i></div>
        </section>
        <div class="list-card">${SMART_ORDER.map(row).join('')}</div>
      </div>
      ${pageFoot('Scanning', 'You can stop at any time.', '<button class="btn2 big" id="sc-stop">Stop</button>')}
    </div>`;

  $('#sc-stop').onclick = () => {
    if (smartScan.cancelled) return;
    smartScan.cancelled = true;
    sfx('stop');
    smartScan.stopWaiting?.();
    window.lcino.scanCancel();
  };
}

// Move the Smart Care focus forward to `id` (never backwards). The card that
// was in focus joins the finished row.
function advanceSmartPhase(id) {
  const cur = SMART_ORDER.indexOf(smartScan.phase);
  const next = SMART_ORDER.indexOf(id);
  if (next <= cur) return false;
  if (smartScan.phase && !smartScan.completed.includes(smartScan.phase)) smartScan.completed.push(smartScan.phase);
  smartScan.phase = id;
  return true;
}

function setSmartProgress(pct) {
  smartScan.pct = Math.max(smartScan.pct || 0, pct); // the bar only moves forward
  const hero = $('#sc-hero');
  if (hero) hero.style.setProperty('--p', smartScan.pct);
}

function smartScanDone(id) {
  const s = smartScan.results || {};
  return Object.prototype.hasOwnProperty.call(s, id);
}

async function runSmartScanFlow() {
  smartScan.active = true;
  smartScan.results = {};
  smartScan.completed = [];
  smartScan.cancelled = false;
  smartScan.pct = 0;
  smartScan.phase = 'cleanup';
  smartScan.detail = 'Getting ready';
  smartScan.headline = 'Scanning your Mac…';
  state.scanning = true;
  state.selectedClean.clear();
  tickedFor = null; // also when the scan is stopped and the old one stays
  dl.selected.clear();
  sfx('start');

  // Resolves when Stop is pressed, so a slow check doesn't hold the page.
  const stopped = new Promise((resolve) => { smartScan.stopWaiting = () => resolve(null); });

  // A quick check still gets a moment in focus, so each card is seen working.
  const atLeast = (ms, work) => Promise.all([work, sleep(ms)]).then(([v]) => v);
  const runPhase = async (id, detail, pct, work) => {
    if (smartScan.cancelled) return null;
    advanceSmartPhase(id);
    smartScan.detail = detail;
    renderSmartScanState();
    setSmartProgress(pct - 8);
    const v = await Promise.race([atLeast(900, work().catch(() => null)), stopped]);
    if (smartScan.cancelled) return null;
    setSmartProgress(pct);
    return v;
  };

  // Smart Care results view in scan mode
  showView('smart');
  renderSmartScanState(); // overrides the landing render with the live cards

  // 1–2) the disk scan feeds Cleanup, then My Clutter (0–60% of the bar)
  setScanProgressSink((ev) => {
    const card = STAGE_CARD[ev.stage];
    if (!card) return;
    const prog = scanStageProgress(ev); // plain-English text, not raw paths
    if (prog) setSmartProgress(prog.pct * 0.6);
    const text = (prog && prog.text) || ev.detail;
    if (advanceSmartPhase(card)) {
      smartScan.detail = text || smartScan.detail;
      renderSmartScanState();
    } else if (card === smartScan.phase && text) {
      // a late stage of an earlier card (e.g. the Trash) doesn't relabel this one
      smartScan.detail = text;
      const tick = document.querySelector('#view-smart .sc-ticker');
      if (tick) tick.textContent = text;
    }
  });
  const r = await window.lcino.scan();
  setScanProgressSink(null);
  if (r.result && r.result.cancelled) smartScan.cancelled = true;

  if (r.ok && r.result && !r.result.cancelled) {
    state.scan = r.result;
    smartScan.results.cleanup = `${fmtBytes(state.scan.safeBytes)} of junk`;
    smartScan.results.clutter = largeFilesText(state.scan);
  }

  // 3) Protection — the real security state and locked zones
  const prot = await runPhase('protection', 'Reading XProtect, FileVault and firewall', 70,
    () => Promise.all([window.lcino.protectedList(), window.lcino.protectionStatus()]));
  if (prot) smartScan.results.protection = protectionText(prot[1])[0];

  // 4) Performance — what launches at login and in the background
  const startup = await runPhase('performance', 'Listing login and background items', 80, () => window.lcino.startupList());
  if (startup) {
    const n = (Array.isArray(startup.loginItems) ? startup.loginItems.length : 0) + (startup.agents?.length || 0);
    smartScan.results.performance = `${n} items`;
  }

  // 5) Applications — real update-feed check
  const ur = await runPhase('applications', 'Checking update feeds', 96, () => window.lcino.updatesScan());
  if (ur && ur.ok) state.updatesApps = ur.apps;
  if (ur) smartScan.results.applications = state.updatesApps ? updatesText(state.updatesApps)[0] : 'Could not check for updates';

  if (!smartScan.cancelled) {
    setSmartProgress(100);
    sfx('done');
  }
  smartScan.active = false;
  state.scanning = false;
  setScanProgressSink(null);
  hideWorkingPill();
  showView('smart'); // results mode
}

// What each Smart Care row says: [title, line under it].
function largeFilesText(scan) {
  const list = scan.largeFiles || [];
  return list.length ? `${list.length} files over ${scan.largeThresholdMB || 10} MB` : 'No large files';
}
function protectionText(p) {
  if (!p || !p.ok) return ['Security could not be checked', 'Open Security Status to try again'];
  const off = [[p.firewall, 'Firewall'], [p.filevault, 'FileVault'], [p.gatekeeper, 'Gatekeeper']]
    .filter(([x]) => x && x.available && x.on === false).map(([, n]) => n);
  if (!off.length) return ['Your Mac is protected', 'Firewall, FileVault and Gatekeeper'];
  return [`${off.join(' and ')} ${off.length > 1 ? 'are' : 'is'} off`, off.includes('Firewall') ? 'Worth turning on if you use public Wi-Fi' : 'Worth turning on in System Settings'];
}
function updatesText(apps) {
  const ready = apps.filter((x) => x.hasUpdate);
  if (!ready.length) return ['No updates found', `${apps.length} apps checked`];
  return [`${ready.length} app${ready.length > 1 ? 's have' : ' has'} an update`, ready.slice(0, 3).map((x) => `${x.name} ${x.latest}`).join(', ') + (ready.length > 3 ? ` and ${ready.length - 3} more` : '')];
}

async function renderSmart() {
  const view = $('#view-smart');
  if (!state.scan) {
    const mod = MODS.byId('smart');
    view.innerHTML = landingHtml(mod);
    wireLanding(view, mod, () => runSmartScanFlow());
    return;
  }

  const scan = state.scan;
  const safe = allSafeItems();
  tickSafeOnce();
  const picked = () => safe.filter((i) => state.selectedClean.has(i.path));
  const selBytes = picked().reduce((s, i) => s + (i.sizeBytes || 0), 0);

  const [prot, startup, apps] = await Promise.all([
    window.lcino.protectionStatus().catch(() => null),
    window.lcino.startupList().catch(() => null),
    window.lcino.listApps().catch(() => null)
  ]);
  // Counted the way Startup Guard lists them: without LcinoCare, and only what is on.
  const logins = (startup?.loginItems || []).filter((n) => n !== 'LcinoCare').length;
  const agents = (startup?.agents || []).filter((a) => !a.disabled && a.file !== 'com.lcino.lcinocare-scan.plist').length;
  const largeBytes = (scan.largeFiles || []).reduce((s, f) => s + f.sizeBytes, 0);
  const upd = state.updatesApps && state.updatesApps.some((x) => x.hasUpdate);

  const rows = [
    ['cleanup', 'cleanup-manager', scan.safeBytes ? `${fmtBytes(scan.safeBytes)} of caches and leftovers` : 'No junk found', scan.safeBytes ? 'Apps make these again if they need them' : 'Nothing to clean right now'],
    ['protection', 'security-status', ...protectionText(prot)],
    ['performance', 'guard', logins ? `${logins} app${logins > 1 ? 's open' : ' opens'} when you sign in` : `${agents} background item${agents === 1 ? '' : 's'}`, logins ? `And ${agents} background item${agents === 1 ? '' : 's'}` : 'Small helpers that apps start on their own'],
    ['applications', upd ? 'updates-tool' : 'apps', ...(upd ? updatesText(state.updatesApps) : [apps ? `${apps.length} apps installed` : 'Applications', 'Remove the ones you no longer use'])],
    ['clutter', 'files', largeFilesText(scan), largeBytes ? `${fmtBytes(largeBytes)} together` : 'Nothing big was found']
  ];
  const { totalBytes: total, freeBytes: free, usedBytes: used } = scan.disk;
  const rest = Math.max(0, used - scan.safeBytes);

  view.innerHTML = `
    <div class="page">
      <div class="page-body">
        <section class="hero">
          <div class="hero-row">
            <div class="hero-text">
              <h1>${scan.safeBytes ? `<span id="sc-num">${fmtBytes(scan.safeBytes)}</span> is safe to remove` : 'Your Mac is clean'}</h1>
              <p>Your Mac has ${fmtBytes(free)} free of ${fmtBytes(total)}.${scan.safeBytes ? ` After cleaning and emptying the Trash it will have about ${fmtBytes(free + scan.safeBytes)}.` : ''}</p>
              <div class="disk-key"><span><i class="d-used"></i>Files and apps<b>${fmtBytes(rest)}</b></span>${scan.safeBytes ? `<span><i class="d-safe"></i>Safe to remove<b>${fmtBytes(scan.safeBytes)}</b></span>` : ''}<span><i></i>Free<b>${fmtBytes(free)}</b></span></div>
            </div>
            ${LcinoDisc.html(scan.safeBytes)}
          </div>
        </section>
        ${fdaBanner()}
        <div class="list-card">
          ${rows.map(([icon, to, title, sub]) => `
            <div class="list-row">
              ${MODS.tile(icon)}
              <div class="lr-text"><b>${esc(title)}</b><span>${esc(sub)}</span></div>
              <button class="btn2" data-open-view="${to}" aria-label="Review ${esc(SMART_CARDS[icon][1])}">Review</button>
            </div>`).join('')}
        </div>
      </div>
      ${pageFoot(selBytes ? 'Quick Clean' : 'Nothing selected', selBytes ? `Moves ${fmtBytes(selBytes)} to the Trash. Nothing else changes.` : scan.safeBytes ? 'Pick what to clean in Cleanup.' : 'Scan again whenever you like.', `<button class="btn2 big" id="sc-again">Scan Again</button><button class="mgr-done" id="sc-run" ${selBytes ? '' : 'disabled'}>${selBytes ? `Clean ${fmtBytes(selBytes)}` : 'Clean'}</button>`)}
    </div>`;

  if (scan.safeBytes && renderSmart.shown !== scan) countUp($('#sc-num'), scan.safeBytes, fmtBytes);
  renderSmart.shown = scan; // the number counts up once per scan, not on every visit
  LcinoDisc.setDisk(scan.disk);

  $('#sc-again').onclick = () => { if (!state.scanning) runSmartScanFlow(); };
  $('#sc-run').onclick = () => confirmClean(picked());
}

// ── module landing template ───────────────────────────────────────────────

const DISC_LANDINGS = ['smart', 'cleanup', 'clutter', 'spacelens']; // pages about storage

function landingHtml(mod) {
  return `
    <div class="page module-landing" data-mod="${esc(mod.id)}">
      <div class="page-body">
        <section class="hero">
          <div class="hero-row">
            <div class="hero-text"><h1>${esc(mod.title)}</h1><p>${esc(mod.tagline)}</p></div>
            ${DISC_LANDINGS.includes(mod.id) ? LcinoDisc.html(0) : MODS.gem(mod.id, 132)}
          </div>
        </section>
        ${(mod.rows || []).length ? `
        <div class="list-card">
          ${mod.rows.map((r, i) => `
            <button class="list-row ml-row" data-ml-row="${i}">
              ${MODS.tile(r.icon)}
              <span class="lr-text"><b>${esc(r.label)}</b>${r.sub ? `<span>${esc(r.sub)}</span>` : ''}</span>
              <svg class="lr-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5.5l6.500 6.500L9 18.500" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>`).join('')}
        </div>` : ''}
        ${mod.footnote ? `<p class="footnote">${esc(mod.footnote)}</p>` : ''}
      </div>
      ${mod.scan ? pageFoot('Start with a scan', 'A scan only looks. Nothing is removed until you choose it.', '<button class="mgr-done" data-ml-scan>Scan</button>') : ''}
    </div>`;
}

// Turn a landing into its scanning state: the top panel says what is happening
// and fills a bar, and the button becomes Stop.
function startLandingScan(view, heading, ticker, onStop) {
  const stage = view.querySelector('.module-landing');
  stage.classList.add('scanning');
  const disc = stage.querySelector('.disc');
  if (disc) disc.outerHTML = LcinoDisc.html(0).replace('data-bytes', 'data-scan data-bytes');
  stage.style.setProperty('--p', 1);
  stage.querySelector('.hero-text').innerHTML = `<h1>${esc(heading)}</h1><p class="ml-ticker">${esc(ticker)}</p>`;
  stage.querySelector('.hero').insertAdjacentHTML('beforeend', '<div class="hero-progress"><i></i></div>');
  const foot = stage.querySelector('.foot-text');
  foot.innerHTML = '<b>Scanning</b><span>You can stop at any time.</span>';
  const btn = view.querySelector('[data-ml-scan]');
  btn.textContent = 'Stop';
  btn.className = 'btn2 big';
  btn.onclick = onStop;
  sfx('start');
  let shown = 1; // the bar only ever moves forward
  return {
    pct: (v) => { shown = Math.max(shown, v); stage.style.setProperty('--p', shown); },
    text: (t) => { const el = stage.querySelector('.ml-ticker'); if (el) el.textContent = t; }
  };
}

// ── sound cues ─────────────────────────────────────────────────────────────
// Soft synthesized cues, no audio files: a light tick when a scan starts, a
// falling note when it is stopped, and a rising chime when it finishes.
// Sound is a nicety — any failure is silent.
let audioCtx = null;
function sfx(kind) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const ctx = audioCtx;
    const t0 = ctx.currentTime;
    const note = (freq, start, dur, gain = 0.08, type = 'sine', endFreq = null) => {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0 + start);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + start + dur);
      amp.gain.setValueAtTime(0.0001, t0 + start);
      amp.gain.exponentialRampToValueAtTime(gain, t0 + start + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
      osc.connect(amp).connect(ctx.destination);
      osc.start(t0 + start);
      osc.stop(t0 + start + dur + 0.02);
    };
    if (kind === 'start') { note(880, 0, 0.09, 0.07, 'triangle'); note(1320, 0.06, 0.14, 0.05); }
    else if (kind === 'stop') { note(660, 0, 0.24, 0.07, 'sine', 330); }
    else if (kind === 'done') { note(784, 0, 0.35, 0.07); note(1175, 0.14, 0.5, 0.06); note(1568, 0.28, 0.6, 0.04); }
  } catch { /* sound is optional */ }
}

// Where each scan stage sits on the progress bar (0–100), and
// the plain-English line shown under the heading while it runs. The 'sizes'
// stage reports done/total and fills its own span of the bar.
const SCAN_STAGES = {
  caches:      { from: 2,  to: 8,  text: 'Looking through app caches' },
  sizes:       { from: 8,  to: 55, text: 'Measuring what each folder holds' },
  appdata:     { from: 55, to: 62, text: 'Checking app data folders' },
  duplicates:  { from: 62, to: 70, text: 'Spotting duplicate copies' },
  nodemodules: { from: 70, to: 80, text: 'Finding developer leftovers' },
  largefiles:  { from: 80, to: 92, text: 'Finding large files' },
  trash:       { from: 92, to: 99, text: 'Measuring the Trash' }
};

function scanStageProgress(ev) {
  const s = SCAN_STAGES[ev.stage];
  if (!s) return null;
  const frac = ev.total ? Math.min(1, (ev.done || 0) / ev.total) : 0;
  return { pct: s.from + (s.to - s.from) * frac, text: s.text };
}

function defaultLandingScan(mod) {
  const HEADINGS = {
    cleanup: 'Looking for junk…',
    applications: 'Checking applications…',
    clutter: 'Reviewing your files…',
    performance: 'Checking performance…'
  };
  return async () => {
    if (state.scanning) return;
    state.scanning = true;
    const view = $(`#${VIEWS[mod.id].section}`);
    const live = startLandingScan(view, HEADINGS[mod.id] || 'Scanning…', 'Getting ready', () => { sfx('stop'); window.lcino.scanCancel(); });
    setScanProgressSink((ev) => {
      const prog = scanStageProgress(ev);
      if (!prog) return;
      live.text(prog.text);
      live.pct(prog.pct);
    });

    const r = await window.lcino.scan();
    setScanProgressSink(null);
    state.scanning = false;
    if (r.result && r.result.cancelled) { showView(mod.id); return; } // back to the idle landing, last full scan kept
    if (r.ok && r.result) state.scan = r.result;
    if (r.ok) sfx('done');
    showView(mod.scanTo || 'smart');
  };
}

// A fresh map of the home folder.
function openSpaceLens() {
  sl.root = null;
  sl.name = 'Home Folder';
  sl.cloud = false;
  sl.trail = [];
  slMaps.clear();
  sfx('start');
  showView('bubble');
}

function wireLanding(view, mod, onScan) {
  const runScan = onScan || defaultLandingScan(mod);
  view.querySelectorAll('[data-ml-row]').forEach((btn) => {
    const r = mod.rows[Number(btn.dataset.mlRow)];
    btn.onclick = async () => {
      if (r.action === 'scan') { runScan(); return; }
      if (r.cloud) { openCloudMap(r.cloud); return; }
      openView(r.view, r.pane);
    };
  });
  const scanBtn = view.querySelector('[data-ml-scan]');
  if (scanBtn) scanBtn.onclick = () => runScan();
}

// One row per cloud folder on this Mac; services that aren't set up don't show.
async function renderCloudLanding() {
  const mod = MODS.byId('cloud');
  const view = $(`#${VIEWS.cloud.section}`);
  const found = await window.lcino.cloudList().catch(() => []);
  const rows = found.map((c) => ({ icon: 'cloud', label: c.name, sub: c.account || 'See what it keeps on this Mac', cloud: c }));
  view.innerHTML = landingHtml({
    ...mod, rows,
    footnote: rows.length ? mod.footnote : 'No cloud folders found on this Mac. iCloud Drive, Google Drive, OneDrive, Dropbox and Box show up here once they are set up.'
  });
  wireLanding(view, { ...mod, rows });
}

function openCloudMap(c) {
  sl.root = c.path;
  sl.name = c.account ? `${c.name} (${c.account})` : c.name;
  sl.cloud = true;
  sl.trail = [];
  slMaps.clear();
  showView('bubble');
}

function renderLanding(id) {
  const mod = MODS.byId(id);
  const view = $(`#${VIEWS[id].section}`);
  view.innerHTML = landingHtml(mod);
  // Space Lens measures folders itself and draws them live, so it skips the
  // junk scan the other modules start with.
  wireLanding(view, mod, id === 'spacelens' ? openSpaceLens : null);
}

// ── my tools ──────────────────────────────────────────────────────────────

// What My Tools is searched by: the English and the Bengali.
const toolWords = (tool) => [tool.label, tool.desc, window.LcinoI18n.bengali(tool.desc)].join(' ').toLowerCase();

function renderTools() {
  const view = $('#view-land-tools');
  let favs = [];
  try { favs = JSON.parse(localStorage.getItem('lcino.tools.favs') || '[]'); } catch { favs = []; }
  const query = (renderTools._q || '').toLowerCase();

  const ordered = [...MODS.TOOLS].sort((a, b) => (favs.includes(b.label) - favs.includes(a.label)) || a.label.localeCompare(b.label));

  view.innerHTML = `
    <div class="tools-wrap"><i class="light"></i>
      <h1 class="ml-title">My Tools</h1>
      <p class="ml-tagline">One tool for one job. Star the ones you use most.</p>
      <div class="tools-search">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        <input id="tools-search" type="text" placeholder="Search tools…" value="${esc(renderTools._q || '')}" autocomplete="off" spellcheck="false" />
      </div>
      <div class="tools-grid" id="tools-grid">
        ${ordered.map((tool) => {
          const isFav = favs.includes(tool.label);
          const hay = toolWords(tool);
          const hidden = query && !hay.includes(query);
          return `
          <div class="tool-card ${isFav ? 'fav' : ''}" data-tool="${esc(tool.label)}" style="${hidden ? 'display:none' : ''}" role="button" tabindex="0">
            <button class="tool-star ${isFav ? 'on' : ''}" data-fav="${esc(tool.label)}" title="${isFav ? 'Remove from favorites' : 'Add to favorites'}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="${isFav ? '#ffd60a' : 'none'}" stroke="${isFav ? '#ffd60a' : 'currentColor'}" stroke-width="1.6"><path d="M12 2.6l2.8 5.9 6.4.8-4.7 4.4 1.2 6.3L12 17l-5.7 3 1.2-6.3L2.8 9.3l6.4-.8z"/></svg>
            </button>
            <span class="tool-ico">${MODS.glyph(tool.icon, 21, '#fff')}</span>
            <div class="tool-name">${esc(tool.label)}</div>
            <div class="tool-desc">${esc(tool.desc)}</div>
            <button class="tool-scan">Open</button>
          </div>`;
        }).join('')}
      </div>
      <div class="tool-empty" id="tool-empty" style="display:none">No tools match your search.</div>
    </div>`;

  const open = (tool) => {
    if (tool.action === 'snapshots') openSnapshots();
    else if (tool.action === 'shredder') showView('shredder-tool');
    else if (tool.action === 'screen') confirmScreenClean();
    else openView(tool.view, tool.pane);
  };

  const cards = [...view.querySelectorAll('.tool-card')];
  cards.forEach((card) => {
    const tool = MODS.TOOLS.find((x) => x.label === card.dataset.tool);
    card.onclick = (e) => { if (!e.target.closest('.tool-star') && !e.target.closest('.tool-scan')) open(tool); };
    card.onkeydown = (e) => { if (e.key === 'Enter' && !e.target.closest('.tool-star, .tool-scan')) open(tool); };
  });
  view.querySelectorAll('.tool-scan').forEach((btn) => btn.onclick = (e) => {
    e.stopPropagation();
    const card = e.target.closest('.tool-card');
    open(MODS.TOOLS.find((x) => x.label === card.dataset.tool));
  });
  view.querySelectorAll('.tool-star').forEach((star) => star.onclick = (e) => {
    e.stopPropagation();
    const label = star.dataset.fav;
    const cur = new Set(JSON.parse(localStorage.getItem('lcino.tools.favs') || '[]'));
    if (cur.has(label)) cur.delete(label); else cur.add(label);
    localStorage.setItem('lcino.tools.favs', JSON.stringify([...cur]));
    renderTools(); // re-render — favorites float to the top
  });
  const search = view.querySelector('#tools-search');
  search.oninput = () => {
    renderTools._q = search.value;
    const q = search.value.toLowerCase();
    let any = false;
    cards.forEach((card) => {
      const tool = MODS.TOOLS.find((x) => x.label === card.dataset.tool);
      const hay = toolWords(tool);
      const show = !q || hay.includes(q);
      card.style.display = show ? '' : 'none';
      any = any || show;
    });
    document.getElementById('tool-empty').style.display = any ? 'none' : '';
  };
}

// Cards and small 3D pieces lean toward the pointer.
document.addEventListener('pointermove', (e) => {
  const card = e.target.closest?.('.tool-card');
  const old = document.querySelector('.tool-card.lean');
  if (old && old !== card) { old.classList.remove('lean'); old.style.removeProperty('--rx'); old.style.removeProperty('--ry'); }
  if (!card) return;
  const b = card.getBoundingClientRect();
  const x = (e.clientX - b.left) / b.width;
  const y = (e.clientY - b.top) / b.height;
  card.classList.add('lean');
  card.style.setProperty('--ry', `${(x - 0.5) * 14}deg`);
  card.style.setProperty('--rx', `${(0.5 - y) * 12}deg`);
  card.style.setProperty('--mx', `${x * 100}%`);
  card.style.setProperty('--my', `${y * 100}%`);
}, { passive: true });

async function openSnapshots() {
  showWorkingPill('Checking local snapshots…');
  const r = await window.lcino.snapshotsList();
  hideWorkingPill();
  if (!r.ok) { toast(`Could not read snapshots: ${r.reason}`, 'err'); return; }
  const rows = r.snapshots.map((s) => `
    <div class="snap-row">
      <b>${s.date ? fmtDate(s.date) : 'Unknown date'}</b>
      <span>${esc(s.name.replace('com.apple.TimeMachine.', '').replace('.local', ''))}</span>
    </div>`).join('');
  showModal({
    title: 'Local Time Machine Snapshots',
    bodyHtml: `${r.snapshots.length
      ? `<div class="snap-note">APFS keeps these local snapshots on your disk. Purging thins the old ones — macOS keeps whatever it still needs, and your backups on the Time Machine drive are never touched.</div>
         <div class="snap-list">${rows}</div>`
      : '<div class="snap-note">No local snapshots right now — nothing is quietly eating your disk.</div>'}`,
    confirmText: r.snapshots.length ? 'Purge Old Snapshots' : 'Close',
    danger: r.snapshots.length > 0,
    onConfirm: async () => {
      if (!r.snapshots.length) return;
      showWorkingPill('Thinning snapshots…');
      const res = await window.lcino.snapshotsPurge();
      hideWorkingPill();
      if (res.ok) toast(`Purged ${res.deleted} snapshot${res.deleted === 1 ? '' : 's'} ✓`);
      else toast(`Could not purge: ${res.reason}`, 'err');
    }
  });
}

// ── checkup report ────────────────────────────────────────────────────────

const CK_STATUS = {
  good: { text: 'Good', mark: '<path d="M6 12.5l4 4 8-9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' },
  look: { text: 'Worth a look', mark: '<path d="M12 6v7.5M12 17.6v.1" stroke="#fff" stroke-width="2.8" stroke-linecap="round"/>' },
  act: { text: 'Needs action', mark: '<path d="M12 6v7.5M12 17.6v.1" stroke="#fff" stroke-width="2.8" stroke-linecap="round"/>' },
  unknown: { text: 'Not checked', mark: '<path d="M9.3 9.4a2.8 2.8 0 1 1 3.9 2.6c-.8.4-1.2.9-1.2 1.8M12 17.6v.1" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>' },
  info: { text: 'For your information', mark: '<path d="M7 12h10" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>' }
};
const ckMark = (status, size = 22) => `<span class="ck-mark ${status}" style="width:${size}px;height:${size}px" role="img" aria-label="${CK_STATUS[status].text}"><svg viewBox="0 0 24 24" aria-hidden="true">${CK_STATUS[status].mark}</svg></span>`;

async function renderCheckup() {
  const view = $('#view-checkup');
  view.innerHTML = '<div class="card empty"><div class="spinner"></div><div style="margin-top:12px">Checking your Mac…</div></div>';
  const rep = await window.lcino.checkupRun().catch(() => null);
  if (currentView !== 'checkup') return;
  if (!rep) {
    view.innerHTML = '<div class="card empty">The checkup did not finish.<br><button class="btn" id="ck-again" style="margin-top:12px">Try Again</button></div>';
    $('#ck-again').onclick = renderCheckup;
    return;
  }
  const mac = [rep.mac.model, rep.mac.chip, rep.mac.os && `macOS ${rep.mac.os}`].filter(Boolean).join(' · ');
  const fixes = [];
  const fixBtn = (f) => (f ? `<button class="btn small" data-ck-fix="${fixes.push(f) - 1}">${esc(f.label)}</button>` : '');
  view.innerHTML = `
    <div class="card ck-top">
      ${ckMark(rep.status, 52)}
      <div class="ck-top-text">
        <h2>${esc(rep.headline)}</h2>
        <p>${esc(rep.summary)}</p>
        <small>${esc(mac)} · ${fmtDate(rep.at)}</small>
      </div>
      <div class="ck-top-btns">
        <button class="btn" id="ck-again">Check Again</button>
        <button class="btn primary" id="ck-pdf">Save as PDF</button>
      </div>
    </div>
    <div class="ck-grid">
      ${rep.sections.map((s) => `
        <div class="card ck-sec">
          <h3>${esc(s.title)}</h3>
          ${s.items.map((i) => `
            <div class="ck-row">
              ${ckMark(i.status)}
              <div class="ck-text">
                <div class="ck-line"><b>${esc(i.title)}</b><span class="ck-val ${i.status}">${esc(i.value)}</span></div>
                <p>${esc(i.detail)}</p>
                ${fixBtn(i.fix)}
              </div>
            </div>`).join('')}
        </div>`).join('')}
    </div>`;
  view.querySelectorAll('[data-ck-fix]').forEach((b) => b.onclick = () => {
    const f = fixes[+b.dataset.ckFix];
    if (f.url) window.lcino.openExternal(f.url);
    else openView(f.view, f.pane);
  });
  $('#ck-again').onclick = renderCheckup;
  $('#ck-pdf').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const r = await window.lcino.checkupSavePdf().catch(() => ({ ok: false, reason: 'The PDF could not be saved.' }));
    btn.disabled = false;
    if (r.ok) { toast('Report saved ✓'); window.lcino.reveal(r.path); }
    else if (!r.canceled) toast(r.reason, 'err');
  };
}

// ── morning report ────────────────────────────────────────────────────────

const mr = { scan: null, ticked: new Set(), run: 0 };
const MR_FRESH = 10 * 60000; // a scan this new is not repeated
const MR_HOUR = 9;

async function renderMorning() {
  const view = $('#view-morning');
  const run = ++mr.run;
  const stale = () => run !== mr.run || currentView !== 'morning';
  view.innerHTML = '<div class="card empty"><div class="spinner"></div><div style="margin-top:12px">Looking at your Mac…</div></div>';
  if (!state.scan || Date.now() - Date.parse(state.scan.at) > MR_FRESH) await runScan2();
  while (state.scanning && !stale()) await sleep(500);
  if (stale()) return;
  let rep = await window.lcino.morningReport().catch(() => ({ ok: false }));
  if (!rep.ok && !stale()) { await runScan2(); rep = await window.lcino.morningReport().catch(() => ({ ok: false })); }
  const sched = await window.lcino.scheduleGet().catch(() => ({ schedule: 'off' }));
  if (stale()) return;
  if (!rep.ok || !state.scan) {
    view.innerHTML = '<div class="card empty">The report did not finish.<br><button class="btn" id="mr-again" style="margin-top:12px">Try Again</button></div>';
    $('#mr-again').onclick = renderMorning;
    return;
  }

  const s = rep.summary;
  const groups = state.scan.groups
    .map((g) => ({ label: g.label, items: g.items.filter((i) => i.safety === 'safe') }))
    .filter((g) => g.items.length)
    .map((g) => ({ ...g, key: 'group:' + g.label, bytes: g.items.reduce((n, i) => n + i.sizeBytes, 0), note: `${g.items.length} item${g.items.length === 1 ? '' : 's'}` }));
  const installers = state.scan.largeFiles.filter((f) => s.installers.includes(f.path))
    .map((f) => ({ label: f.path.split('/').pop(), key: f.path, bytes: f.sizeBytes, note: f.path.slice(0, f.path.lastIndexOf('/')), items: [{ path: f.path, sizeBytes: f.sizeBytes }] }));
  // safe junk starts ticked, once for each scan; installers are the user's choice
  if (mr.scan !== state.scan) { mr.scan = state.scan; mr.ticked = new Set(groups.map((g) => g.key)); }
  const rows = [...groups, ...installers];
  const row = (r) => `
    <label class="row">
      <input type="checkbox" data-mr="${esc(r.key)}" ${mr.ticked.has(r.key) ? 'checked' : ''}>
      <span class="info"><div class="name">${esc(r.label)}</div><div class="path">${esc(r.note)}</div></span>
      <span class="size">${fmtBytes(r.bytes)}</span>
    </label>`;
  const change = !rep.change || Math.abs(rep.change.bytes) < 100e6 ? ''
    : rep.change.bytes > 0 ? `${fmtBytes(rep.change.bytes)} more than last time.` : `${fmtBytes(-rep.change.bytes)} less than last time.`;
  const fixes = s.attention.map((i) => i.fix);
  view.innerHTML = `
    ${fdaBanner()}
    <div class="card ck-top">
      ${ckMark(s.attention.length ? 'look' : 'good', 52)}
      <div class="ck-top-text">
        <h2>${fmtBytes(s.junkBytes + s.installerBytes)} can be cleared</h2>
        <p>${s.freeBytes === null ? '' : `${fmtBytes(s.freeBytes)} is free on your Mac.`} ${change}</p>
      </div>
      <div class="ck-top-btns"><button class="btn" id="mr-again">Check Again</button></div>
    </div>
    <div class="card">
      <h3>Safe to clean</h3>
      <div class="sub">Caches, logs and leftovers that are safe to remove. They are ticked for you.</div>
      ${groups.length ? groups.map(row).join('') : '<div class="row"><span class="info">No junk worth cleaning today.</span></div>'}
      ${installers.length ? `<h3 style="margin-top:16px">Installer files</h3>
      <div class="sub">DMG and PKG files over 10 MB. Tick the ones you no longer need.</div>${installers.map(row).join('')}` : ''}
      <div class="row"><span class="info">Ticked items go to the Trash, and only after you confirm.</span>
        <button class="btn primary" id="mr-clean"></button></div>
    </div>
    <div class="card">
      <h3>Also on your Mac</h3>
      <div class="row"><span class="info"><div class="name">Trash</div><div class="path">Still takes up space until it is emptied.</div></span>
        <span class="size">${trashText(state.scan.trash)[0]}</span>${s.trashBytes ? '<button class="btn small" id="mr-trash">Empty Trash…</button>' : ''}</div>
      ${state.scan.reviewBytes ? `<div class="row"><span class="info"><div class="name">Worth a look before cleaning</div><div class="path">Files you may still want.</div></span>
        <span class="size">${fmtBytes(state.scan.reviewBytes)}</span><button class="btn small" id="mr-review">Review</button></div>` : ''}
    </div>
    ${s.attention.length ? `<div class="card">
      <h3>Needs your attention</h3>
      ${s.attention.map((i, n) => `
        <div class="ck-row">
          ${ckMark(i.status)}
          <div class="ck-text">
            <div class="ck-line"><b>${esc(i.title)}</b><span class="ck-val ${i.status}">${esc(i.value)}</span></div>
            <p>${esc(i.detail)}</p>
            ${i.fix ? `<button class="btn small" data-mr-fix="${n}">${esc(i.fix.label)}</button>` : ''}
          </div>
        </div>`).join('')}
    </div>` : ''}
    ${rep.fine.length ? `<div class="card">
      <h3>All good</h3>
      ${rep.fine.map((i) => `<div class="row">${ckMark('good', 18)}<span class="info">${esc(i.title)}</span><span class="size">${esc(i.value)}</span></div>`).join('')}
    </div>` : ''}
    <div class="card">
      <div class="row">${sched.schedule === 'off'
        ? `<span class="info"><div class="name">Get this every morning</div><div class="path">A notification at 09:00, only on days with something to tell.</div></span><button class="btn small" id="mr-on">Turn On</button>`
        : `<span class="info"><div class="name">This report is on</div><div class="path">It checks ${sched.schedule} at ${String(sched.hour).padStart(2, '0')}:00.</div></span><button class="btn small" id="mr-time">Change Time</button>`}</div>
    </div>`;

  const chosen = () => rows.filter((r) => mr.ticked.has(r.key)).flatMap((r) => r.items);
  const paint = () => {
    const list = chosen();
    const btn = $('#mr-clean');
    btn.disabled = !list.length;
    btn.textContent = list.length ? `Clean ${fmtBytes(list.reduce((n, i) => n + i.sizeBytes, 0))}` : 'Nothing ticked';
  };
  view.querySelectorAll('[data-mr]').forEach((box) => box.onchange = () => {
    if (box.checked) mr.ticked.add(box.dataset.mr); else mr.ticked.delete(box.dataset.mr);
    paint();
  });
  paint();
  $('#mr-clean').onclick = () => confirmClean(chosen());
  $('#mr-again').onclick = async () => { await runScan2(); };
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on('#mr-trash', () => showEmptyTrash(s.trashBytes, true));
  on('#mr-review', () => openView('cleanup-manager', 'system'));
  on('#mr-time', () => showView('activity'));
  on('#mr-on', async () => {
    const r = await window.lcino.scheduleSet({ schedule: 'daily', hour: MR_HOUR }).catch(() => null);
    if (!r || !r.ok) { toast('Could not turn it on.', 'err'); return; }
    toast('The morning report is on.');
    renderMorning();
  });
  view.querySelectorAll('[data-mr-fix]').forEach((b) => b.onclick = () => {
    const f = fixes[+b.dataset.mrFix];
    if (f.url) window.lcino.openExternal(f.url);
    else openView(f.view, f.pane);
  });
}

// ── my activity ───────────────────────────────────────────────────────────

// ── test notification ─────────────────────────────────────────────────────

const NOTIFY_SETTINGS = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.lcino.care';
const NOTIFY_ASK = 'Make sure macOS shows them on your screen.';
const NOTIFY_AFTER = {
  shown: 'Sent. Did it appear at the top right of your screen? If not, open Settings and choose Temporary or Persistent. A Focus can hide it too.',
  waiting: 'macOS may be asking whether LcinoCare can send notifications. Choose Allow, then test again.',
  blocked: 'macOS does not let LcinoCare send notifications. Open Settings and allow them.'
};

// Buttons [data-nt-test] and [data-nt-settings] with a text [data-nt-text].
function wireNotifyTest(root, page) {
  const test = root.querySelector('[data-nt-test]');
  const settings = root.querySelector('[data-nt-settings]');
  settings.onclick = () => window.lcino.openExternal(NOTIFY_SETTINGS);
  test.onclick = async () => {
    test.disabled = true;
    const r = await window.lcino.notifyTest(page).catch(() => 'blocked');
    test.disabled = false;
    test.textContent = 'Test Again';
    root.querySelector('[data-nt-text]').textContent = NOTIFY_AFTER[r] || NOTIFY_AFTER.blocked;
    settings.classList.remove('hidden');
  };
}

async function renderActivity() {
  const view = $(`#${VIEWS.activity.section}`);
  view.innerHTML = `<div class="act-wrap"><div class="sc-loading"><div class="spinner"></div></div></div>`;

  const [health, hist] = await Promise.all([
    window.lcino.health(),
    window.lcino.history().catch(() => [])
  ]);
  const d = health.disk;
  const score = health.score.score;
  const grade = score >= 75 ? 'Excellent' : score >= 45 ? 'Fair' : 'Needs Care';
  const gradeClass = score >= 75 ? 'good' : score >= 45 ? 'mid' : 'low';

  view.innerHTML = `
    <div class="act-wrap"><i class="light"></i>
      <div class="act-grid">
        <div class="act-card act-health">
          <div class="act-kicker">Mac Health:</div>
          <div class="act-score ${gradeClass}">${grade}</div>
          <div class="act-sub">Health Score ${score}/100 — your Mac, right now</div>
          <div class="act-disk">
            <div class="act-disk-row"><b>Macintosh HD</b><span>${fmtBytes(d.usedBytes)} of ${fmtBytes(d.totalBytes)} used</span></div>
            <div class="act-bar"><div style="width:${Math.round(d.usedPct)}%"></div></div>
          </div>
        </div>
        <div class="act-card act-cta">
          <span class="act-cta-ico">${MODS.glyph('smart', 22, '#fff')}</span>
          <p>Clean up storage and watch your free gigabytes add up.</p>
          <button class="act-go" data-act-go="smart">Go to Smart Care</button>
        </div>
        <div class="act-card act-cta">
          <span class="act-cta-ico">${MODS.glyph('tools', 22, '#fff')}</span>
          <p>Run focused tools for a specific job in seconds.</p>
          <button class="act-go" data-act-go="tools">Open My Tools</button>
        </div>
      </div>

      <div class="act-card act-schedule">
        <div class="as-head">
          <span class="act-cta-ico">${MODS.glyph('activity', 20, '#fff')}</span>
          <div>
            <div class="as-title">Checkup Report</div>
            <div class="as-sub">Storage, battery, memory, security and backup on one page, with a button to fix what needs it. You can save it as a PDF.</div>
          </div>
          <button class="act-go act-checkup" data-act-go="checkup">Run Checkup</button>
        </div>
      </div>

      <div class="act-card act-schedule">
        <div class="as-head">
          <span class="act-cta-ico">${MODS.glyph('timeline', 20, '#fff')}</span>
          <div>
            <div class="as-title">Health Timeline</div>
            <div class="as-sub">Free space, heat, SSD wear and everything you cleaned, over weeks and months.</div>
          </div>
          <button class="act-go act-checkup" data-act-go="timeline">Open Timeline</button>
        </div>
      </div>

      <div class="act-card act-schedule">
        <div class="as-head">
          <span class="act-cta-ico">${MODS.glyph('tm', 20, '#fff')}</span>
          <div>
            <div class="as-title">Morning Report</div>
            <div class="as-sub">A quiet check at the time you pick. You get a notification only when there is something to tell, and nothing is cleaned without you.</div>
          </div>
          <button class="act-go act-checkup" data-act-go="morning">Open Report</button>
        </div>
        <div class="as-controls">
          <label>Frequency
            <select id="as-freq">
              <option value="off">Off</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
          <label>At
            <select id="as-hour">
              ${[7, 8, 9, 10, 13, 18, 21].map((h) => `<option value="${h}">${String(h).padStart(2, '0')}:00</option>`).join('')}
            </select>
          </label>
          <span class="as-state" id="as-state"></span>
        </div>
        <div class="as-notify">
          <span data-nt-text role="status">You get a notification when a scan is done. ${NOTIFY_ASK}</span>
          <button class="act-go hidden" data-nt-settings>Open Settings</button>
          <button class="act-go" data-nt-test>Test Notification</button>
        </div>
      </div>
      <div class="act-recent">
        <div class="act-recent-head">
          <h3>Recent activity</h3>
          <button class="act-viewall" data-act-go="history">View All</button>
        </div>
        ${hist.length ? hist.slice(0, 6).map((h) => `
          <div class="act-row">
            <span class="act-dot ${h.kind === 'clean' ? 'clean' : h.kind === 'trash' ? 'trash' : 'app'}"></span>
            <span class="act-text">${esc(activityText(h))}</span>
            <span class="act-when">${fmtDate(Date.parse(h.at))}</span>
            ${h.freedBytes ? `<span class="act-size">${fmtBytes(h.freedBytes)}</span>` : ''}
          </div>`).join('')
        : '<div class="act-row"><span class="act-text" style="color:var(--text-3)">Nothing yet — your first cleanup will show up here.</span></div>'}
      </div>
    </div>`;

  view.querySelectorAll('[data-act-go]').forEach((b) => b.onclick = () => showView(b.dataset.actGo));

  // care schedule
  wireNotifyTest(view, 'activity');
  const sched = await window.lcino.scheduleGet().catch(() => ({ enabled: false, schedule: 'off', hour: 10 }));
  const freq = view.querySelector('#as-freq');
  const hour = view.querySelector('#as-hour');
  const stateEl = view.querySelector('#as-state');
  freq.value = sched.schedule === 'weekly' ? 'weekly' : sched.schedule === 'daily' ? 'daily' : 'off';
  hour.value = String(sched.enabled ? sched.hour : MR_HOUR);
  hour.parentElement.style.display = sched.schedule === 'off' ? 'none' : '';
  const syncState = () => {
    stateEl.textContent = freq.value === 'off' ? 'Schedule is off' : `Scans ${freq.value} at ${String(hour.value).padStart(2, '0')}:00`;
  };
  syncState();
  freq.onchange = () => { hour.parentElement.style.display = freq.value === 'off' ? 'none' : ''; syncState(); };
  hour.onchange = syncState;
  freq.parentElement.parentElement.querySelectorAll('select').forEach((sel) => sel.addEventListener('change', async () => {
    const cfg = { schedule: freq.value, hour: parseInt(hour.value, 10) };
    stateEl.textContent = 'Saving…';
    const r = await window.lcino.scheduleSet(cfg).catch(() => null);
    stateEl.textContent = r && r.ok
      ? (cfg.schedule === 'off' ? 'Schedule is off' : `Saved — scans ${cfg.schedule} at ${String(cfg.hour).padStart(2, '0')}:00 ✓`)
      : 'Could not save — check that LcinoCare can write to your LaunchAgents folder';
    if (r && r.notifications === 'blocked') {
      showModal({
        title: 'Notifications are off',
        bodyHtml: 'The scan will still run on time, but macOS is not letting LcinoCare tell you when it is done. Turn on <b>LcinoCare</b> under Notifications in System Settings.',
        confirmText: 'Open Settings',
        onConfirm: () => window.lcino.openExternal(NOTIFY_SETTINGS)
      });
    }
  }));
}

// ── cleanup manager (System Junk / Trash Bins; Email Cleanup sits between them) ─────────

const cm = { pane: 'system', moduleId: null, sort: 'size' };

function cmSortedItems(items) {
  const list = [...items];
  return cm.sort === 'name' ? list.sort((a, b) => a.label.localeCompare(b.label)) : list.sort((a, b) => b.sizeBytes - a.sizeBytes);
}

function cmMenuHtml(id, options, current) {
  return `
    <button class="mgr-select" id="${id}">Select: <b>${esc(current)}</b> <svg width="10" height="7" viewBox="0 0 10 7" style="color:var(--mgr-accent)"><path d="M1 1.5l4 4 4-4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg></button>
    <div class="mgr-menu hidden" id="${id}-menu">
      ${options.map((o) => `<button data-cmopt="${o.id}">${esc(o.label)}</button>`).join('')}
    </div>`;
}

// One line per junk group, shown above its item list. (Item-level text lives
// in each row's detail — never borrow the first item's text for the group.)
const GROUP_DESC = {
  'browser-caches': 'Web and app caches. They rebuild on their own as you use each app.',
  'leftover-installers': 'Update installers apps downloaded and never cleaned up. The installed apps are not touched.',
  'ai-tools': 'Caches and logs of AI apps and AI code editors. Sign-ins, settings and chats are never listed.',
  'app-data-bloat': 'Large app data that can be re-downloaded. Review each one — some apps are using it right now.',
  'dev-caches': 'Package and tool caches. Your projects are untouched; tools download again when needed.',
  'logs': 'Diagnostic logs. Apps write fresh ones as they run.',
  'duplicate-copies': 'Identical copies of the same bundle sitting side by side. The two newest are kept — review the rest before removing them.'
};

// "Safe" items rebuild themselves; "Review" items deserve a look before they go.
function riskBadge(item) {
  return item.safety === 'safe'
    ? '' // the normal case on this page; only the exceptions get a label
    : '<span class="mi-risk review" title="Look before deleting — re-downloading may take time, or the app may be using it">Review</span>';
}

async function renderCleanupManager() {
  const view = $('#view-cleanup-manager');
  if (!state.scan) {
    view.innerHTML = `<div class="page"><div class="page-body">${pageHead({ icon: 'cleanup', title: 'Cleanup', desc: 'Files that apps make for themselves and can make again.', disc: 0 })}</div>${pageFoot('No scan yet', 'A scan only looks. Nothing is removed until you choose it.', '<button class="mgr-done" id="empty-scan-btn">Scan</button>')}</div>`;
    bindScanButton(view);
    return;
  }
  const scan = state.scan;
  const sysGroups = scan.groups;

  tickSafeOnce();
  if (cm.moduleId !== 'none' && !sysGroups.some((g) => g.id === cm.moduleId)) cm.moduleId = (sysGroups[0] || {}).id;

  const activeGroup = cm.pane === 'trash' ? null : sysGroups.find((g) => g.id === cm.moduleId);

  const selOptions = [
    { id: 'smartly', label: 'Smartly' },
    { id: 'all', label: 'All' },
    { id: 'none', label: 'None' }
  ];
  const itemRow = (item) => `
    <div class="list-row item" data-path="${esc(item.path)}">
      <label class="lr-check"><input type="checkbox" class="cm-check" data-path="${esc(item.path)}" aria-label="Select ${esc(item.label)}" ${state.selectedClean.has(item.path) ? 'checked' : ''} /></label>
      <div class="lr-text"><b>${esc(item.label)}</b><span class="one">${esc(item.whatItIs)}</span></div>
      ${riskBadge(item)}
      <button class="mi-sparkle" data-reveal="${esc(item.path)}" title="Show in Finder" aria-label="Show in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>
      ${ignoreBtn(item.path, item.label)}
      <div class="lr-size">${fmtBytes(item.sizeBytes)}</div>
      <button class="mi-chev" data-detail="cmd-${esc(item.id || item.path)}" aria-label="What is this?">›</button>
    </div>
    <div class="item-detail hidden" id="cmd-${esc(item.id || item.path)}">
      <b>What is this?</b> ${esc(item.whatItIs)}<br>
      <b>If deleted:</b> ${esc(item.appImpact)}
      ${item.requiresAppQuit ? `<div class="warn-line">Quit ${esc(item.appDisplayName || item.processNames.join(', '))} before deleting — LcinoCare will check this for you.</div>` : ''}
    </div>`;
  const sum = (list) => list.reduce((s, i) => s + (i.sizeBytes || 0), 0);
  const pickedIn = (g) => g.items.filter((i) => state.selectedClean.has(i.path)).length;
  // One card per group; the open one shows its items.
  const groupCard = (g) => {
    const open = activeGroup && activeGroup.id === g.id;
    const n = pickedIn(g);
    return `
      <section class="list-card group ${open ? 'open' : ''}">
        <button class="group-head" data-cmmod="${g.id}" aria-expanded="${!!open}">
          <svg class="lr-chev" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5.500l6.500 6.500L9 18.500" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span class="lr-text"><b>${esc(g.label)}</b><span data-picked="${g.id}">${n} of ${g.items.length} selected</span></span>
          <span class="lr-size">${fmtBytes(sum(g.items))}</span>
        </button>
        ${open ? `
          <div class="group-tools">
            <p>${esc(GROUP_DESC[g.id] || '')}</p>
            <div class="mgr-controls">
              <div class="menu-wrap">${cmMenuHtml('cm-select', selOptions, n === g.items.length ? 'All' : n ? 'Smartly' : 'None')}</div>
              <button class="mgr-select" id="cm-sort">Sort by: <b>${cm.sort === 'size' ? 'Size' : 'Name'}</b> <svg width="10" height="7" viewBox="0 0 10 7" style="color:var(--mgr-accent)"><path d="M1 1.5l4 4 4-4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg></button>
            </div>
          </div>
          ${cmSortedItems(g.items).map(itemRow).join('')}` : ''}
      </section>`;
  };

  const HEADS = {
    system: ['cleanup', 'Cleanup', 'Files that apps make for themselves and can make again. Your own files are never listed.', sum(sysGroups.flatMap((g) => g.items)), `${fmtBytes(scan.safeBytes)} safe to remove`],
    trash: ['trash', 'Trash', 'Files you or LcinoCare threw away, on this Mac and on connected drives. They take space until the Trash is emptied.', scan.trash.sizeBytes, trashText(scan.trash)[1]]
  };
  const [hIcon, hTitle, hDesc, hBytes, hSub] = HEADS[cm.pane];
  const hasTrash = scan.trash.sizeBytes > 0 || scan.trash.drives.length > 0;
  let body;
  if (cm.pane === 'trash') {
    const { homeBytes, unreadable, drives } = scan.trash;
    const bins = [{ name: 'This Mac', sizeBytes: homeBytes, unreadable }, ...drives];
    body = hasTrash
      ? listCard(bins.map((b) => `
          <div class="list-row">
            ${MODS.tile(b.name === 'This Mac' ? 'trash' : 'drive', 38)}
            <div class="lr-text"><b>${esc(b.name)}</b>${b.unreadable ? '<span>macOS did not let LcinoCare read this Trash, so its size is unknown.</span>' : ''}</div>
            <div class="lr-size">${b.unreadable ? '?' : fmtBytes(b.sizeBytes)}</div>
          </div>`).join('')) + '<p class="footnote">Emptying the Trash frees the space for good. LcinoCare does it through Finder, the same as Empty Trash there. Finder empties all of these together. Deleted emails and photos are not included: empty those in Mail and Photos.</p>'
      : scan.trash.unreadable ? '<p class="footnote">macOS did not let LcinoCare read the Trash, so its size is unknown.</p>'
      : cmEmptyState('The Trash is empty');
  } else {
    const list = sysGroups.filter((g) => g.items.length);
    body = list.length ? list.map(groupCard).join('') : cmEmptyState('Nothing to clean');
  }

  const footText = () => {
    const items = selectedCleanItems();
    return items.length ? [`${fmtBytes(sum(items))} selected`, `${items.length} item${items.length > 1 ? 's' : ''}. ${TRASH_NOTE}`] : ['Nothing selected', 'Tick what you want to remove.'];
  };
  const foot = cm.pane === 'trash'
    ? (hasTrash ? pageFoot('Empty the Trash', 'This cannot be undone.', '<button class="mgr-done" id="cm-empty-trash">Empty Trash</button>') : '')
    : pageFoot(...footText(), `<button class="btn2 big" id="cm-rescan">Rescan</button><button class="mgr-done" id="cm-done" ${selectedCleanItems().length ? '' : 'disabled'}>Move to Trash</button>`);

  keepScroll(view, () => {
    view.innerHTML = `
      <div class="page">
        <div class="page-body">
          ${cleanTabs(cm.pane)}
          ${pageHead({ icon: hIcon, title: hTitle, desc: hDesc, big: cm.pane === 'trash' ? trashText(scan.trash)[0] : fmtBytes(hBytes || 0), sub: hSub, disc: cm.pane === 'trash' ? hBytes || 0 : sum(selectedCleanItems()) })}
          ${fdaBanner()}
          ${body}
        </div>
        ${foot}
      </div>`;
  });

  // wiring
  view.querySelectorAll('[data-cmmod]').forEach((el) => el.onclick = () => {
    const id = el.dataset.cmmod;
    cm.moduleId = cm.moduleId === id ? 'none' : id; // a second click closes it
    renderCleanupManager();
  });
  view.querySelectorAll('.cm-check').forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) state.selectedClean.add(cb.dataset.path);
    else state.selectedClean.delete(cb.dataset.path);
    refreshCmBar();
  }));
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = (ev) => { ev.stopPropagation(); window.lcino.reveal(b.dataset.reveal); });
  view.querySelectorAll('.mi-chev').forEach((b) => b.onclick = () => {
    const d = $(`#${CSS.escape(b.dataset.detail)}`);
    if (d) { d.classList.toggle('hidden'); b.classList.toggle('open'); }
  });
  const selBtn = $('#cm-select');
  if (selBtn) {
    const menu = $('#cm-select-menu');
    selBtn.onclick = (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); };
    menu.querySelectorAll('[data-cmopt]').forEach((o) => o.onclick = () => {
      const opt = o.dataset.cmopt;
      if (opt === 'all') activeGroup.items.forEach((i) => state.selectedClean.add(i.path));
      else if (opt === 'none') activeGroup.items.forEach((i) => state.selectedClean.delete(i.path));
      else activeGroup.items.forEach((i) => { if (i.safety === 'safe') state.selectedClean.add(i.path); else state.selectedClean.delete(i.path); });
      renderCleanupManager();
    });
  }
  wireDropdown($('#cm-sort'), { size: 'Size', name: 'Name' }, cm.sort === 'name' ? 'name' : 'size', (key) => {
    cm.sort = key;
    renderCleanupManager();
  });

  const emptyBtn = $('#cm-empty-trash');
  if (emptyBtn) emptyBtn.onclick = () => showEmptyTrash(scan.trash.sizeBytes, true);

  if ($('#cm-rescan')) $('#cm-rescan').onclick = () => runScan2();
  if ($('#cm-done')) $('#cm-done').onclick = () => confirmClean(selectedCleanItems());

  function refreshCmBar() {
    const [title, sub] = footText();
    view.querySelector('.foot-text').innerHTML = `<b>${title}</b><span>${sub}</span>`;
    $('#cm-done').disabled = !selectedCleanItems().length;
    LcinoDisc.set(sum(selectedCleanItems()));
    const el = activeGroup && view.querySelector(`[data-picked="${activeGroup.id}"]`);
    if (el) el.textContent = `${pickedIn(activeGroup)} of ${activeGroup.items.length} selected`;
  }
}

const CARET = '<svg width="10" height="7" viewBox="0 0 10 7" style="color:var(--accent)"><path d="M1 1.5l4 4 4-4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>';

function cmEmptyState(title) {
  return `<div class="blank">${MODS.tile('shield', 52)}<b>${esc(title)}</b><span>Everything is in order here.</span></div>`;
}

// ── maintenance (real macOS tasks) ───────────────────────────────────────

const pm = { maint: new Set() };
const PM_HEAD = { icon: 'speed', title: 'Maintenance', desc: 'Housekeeping tasks built into macOS. Tasks marked Admin ask for your password once.' };

async function renderMaintenance() {
  const view = $('#view-perf-manager');
  if (!view.querySelector('.page')) view.innerHTML = toolWait('', PM_HEAD);
  const tasks = await window.lcino.maintenanceList();
  const rows = tasks.map((t) => `
    <label class="mgr-item maint-item">
      <input type="checkbox" class="mt-check" data-mt="${esc(t.id)}" ${pm.maint.has(t.id) ? 'checked' : ''} />
      <div class="mi-info">
        <div class="mi-name">${esc(t.label)}
          ${t.needsAdmin ? '<span class="mm-badge dim" title="macOS will ask for your password once" style="margin-left:6px">Admin</span>' : ''}
          ${t.requiresAppQuit ? `<span class="mm-badge dim" style="margin-left:6px">Quits ${esc(t.requiresAppQuit.join(', '))}</span>` : ''}
        </div>
        <div class="mi-sub">${esc(t.description)}</div>
      </div>
    </label>`).join('');

  const infoText = () => (pm.maint.size ? `${pm.maint.size} task${pm.maint.size > 1 ? 's' : ''} selected` : 'Nothing selected');
  view.innerHTML = toolPage({
    head: PM_HEAD, body: listCard(rows), info: infoText(), note: 'Only the tasks you tick will run.',
    button: `<button class="mgr-done" id="mt-run" ${pm.maint.size ? '' : 'disabled'}>Run Tasks</button>`
  });

  view.querySelectorAll('.mt-check').forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) pm.maint.add(cb.dataset.mt);
    else pm.maint.delete(cb.dataset.mt);
    view.querySelector('.mb-info').textContent = infoText();
    $('#mt-run').disabled = !pm.maint.size;
  }));
  $('#mt-run').onclick = () => runMaintenance([...pm.maint]);
}

async function runMaintenance(ids) {
  if (!ids.length) return;
  // Mail task quits Mail — check first, same courtesy as cleanup
  const tasks = await window.lcino.maintenanceList();
  const quitApps = [...new Set(tasks.filter((t) => ids.includes(t.id) && t.requiresAppQuit).flatMap((t) => t.requiresAppQuit))];
  const proceed = async () => {
    showWorkingPill('Running maintenance tasks…');
    const { results } = await window.lcino.maintenanceRun(ids);
    hideWorkingPill();
    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    showModal({
      title: 'Maintenance report',
      bodyHtml: `${ok.map((r) => `<div class="mt-line ok">✓ <b>${esc(r.label)}</b> — ${esc(r.detail || 'Completed.')}</div>`).join('')}
        ${failed.map((r) => `<div class="mt-line err">✕ <b>${esc(r.label)}</b> — ${esc(r.reason)}</div>`).join('')}`,
      confirmText: 'Done',
      onConfirm: async () => { pm.maint.clear(); renderMaintenance(); }
    });
  };
  if (quitApps.length) {
    const running = await window.lcino.appRunning(quitApps);
    if (running.length) {
      showModal({
        title: 'An app needs to quit first',
        bodyHtml: `<b>${esc(running.map((r) => r.display || r.name).join(', '))}</b> is holding files that maintenance needs. Quit it gracefully and continue?`,
        confirmText: 'Quit & Continue',
        onConfirm: async () => {
          await window.lcino.quitApps(running.flatMap((r) => r.pids));
          for (let i = 0; i < 6; i++) { await sleep(1000); if (!(await window.lcino.appRunning(quitApps)).length) break; }
          proceed();
        }
      });
      return;
    }
  }
  proceed();
}

// ── downloads tool ───────────────────────────────────────────────────────

const dl = { sort: 'size', items: null, selected: new Set() };

const DL_HEAD = { icon: 'files', title: 'Downloads', desc: 'Files over 256 KB in your Downloads folder. Pick the ones you needed only once.' };

function renderDownloads() {
  const view = $('#view-land-downloads');
  if (dl.items === null) { refreshDownloads(); return; }

  const items = [...dl.items].sort(dl.sort === 'size'
    ? (a, b) => b.sizeBytes - a.sizeBytes
    : (a, b) => b.mtimeMs - a.mtimeMs);
  const chosen = () => items.filter((i) => dl.selected.has(i.path));
  const infoText = () => (chosen().length ? `${fmtBytes(sumBytes(chosen()))} selected` : 'Nothing selected');

  keepScroll(view, () => {
    view.innerHTML = toolPage({
      head: { ...DL_HEAD, big: fmtBytes(sumBytes(items)), sub: `in ${items.length} file${items.length === 1 ? '' : 's'}`, disc: sumBytes(chosen()) },
      body: `
        <div class="mgr-controls">
          <div class="menu-wrap">
            <button class="mgr-select" id="dl-select">Select: <b>${dl.selected.size ? 'Selected' : 'None'}</b> ${CARET}</button>
            <div class="mgr-menu hidden" id="dl-select-menu">
              <button data-dlopt="none">None</button>
              <button data-dlopt="all">All</button>
              <button data-dlopt="installers">All installers</button>
            </div>
          </div>
          <button class="mgr-select" id="dl-sort">Sort by: <b>${dl.sort === 'size' ? 'Size' : 'Date'}</b> ${CARET}</button>
        </div>
        ${items.length ? listCard(items.map((i) => `
          <label class="mgr-item">
            <input type="checkbox" class="dl-check" data-path="${esc(i.path)}" aria-label="Select ${esc(i.label)}" ${dl.selected.has(i.path) ? 'checked' : ''} />
            <div class="mi-info">
              <div class="mi-name">${esc(i.label)}</div>
              <div class="mi-sub">${esc(tilt(i.path))}</div>
            </div>
            <button class="mi-sparkle" data-reveal="${esc(i.path)}" title="Show in Finder" aria-label="Show in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>
      ${ignoreBtn(i.path, i.label)}
            <div class="mi-size">${fmtBytes(i.sizeBytes)}</div>
          </label>`).join('')) : toolBlank('Downloads is tidy', 'No files over 256 KB to review.')}`,
      info: infoText(), note: TRASH_NOTE,
      button: `<button class="btn2 big" id="dl-rescan">Rescan</button><button class="mgr-done" id="dl-clean" ${chosen().length ? '' : 'disabled'}>Move to Trash</button>`
    });
  });

  view.querySelectorAll('.dl-check').forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) dl.selected.add(cb.dataset.path);
    else dl.selected.delete(cb.dataset.path);
    view.querySelector('.mb-info').textContent = infoText();
    LcinoDisc.set(sumBytes(chosen()));
    $('#dl-clean').disabled = !chosen().length;
  }));
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = (ev) => { ev.preventDefault(); window.lcino.reveal(b.dataset.reveal); });
  $('#dl-sort').onclick = () => { dl.sort = dl.sort === 'size' ? 'date' : 'size'; renderDownloads(); };
  $('#dl-rescan').onclick = () => refreshDownloads();
  const selBtn = $('#dl-select');
  const menu = $('#dl-select-menu');
  selBtn.onclick = (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); };
  menu.querySelectorAll('[data-dlopt]').forEach((o) => o.onclick = () => {
    const opt = o.dataset.dlopt;
    dl.selected.clear();
    if (opt === 'all') items.forEach((i) => dl.selected.add(i.path));
    if (opt === 'installers') items.filter((i) => i.kind === 'installer').forEach((i) => dl.selected.add(i.path));
    renderDownloads();
  });
  $('#dl-clean').onclick = () => {
    const chosen = items.filter((i) => dl.selected.has(i.path)).map((i) => ({ id: i.id, path: i.path, sizeBytes: i.sizeBytes }));
    // showTrashConfirm handles the whole chain: confirm → clean → rescan → empty-trash offer
    showTrashConfirm(chosen);
  };
}

async function refreshDownloads() {
  $('#view-land-downloads').innerHTML = toolWait('', { ...DL_HEAD, disc: 0 }, 'Looking through Downloads…');
  const r = await window.lcino.downloadsScan();
  dl.items = r.ok ? r.items : [];
  dl.selected.clear();
  renderDownloads();
}

// ── file leftovers tool ──────────────────────────────────────────────────

const lo = { items: null, error: null, scanning: false, selected: new Set() };

async function scanLeftovers() {
  if (lo.scanning) return;
  lo.scanning = true;
  const r = await window.lcino.leftoversScan().catch((e) => ({ ok: false, reason: String(e) }));
  lo.scanning = false;
  lo.items = r.items || [];
  lo.error = r.ok ? null : r.reason;
  lo.selected.clear(); // nothing is ticked for the user
  if (currentView === 'leftovers-tool') renderLeftovers();
}

function renderLeftovers() {
  const view = $('#view-land-leftovers');
  const tabs = pageTabs(APP_TABS, 'leftovers-tool', 'data-open-view');
  const head = { icon: 'files', title: 'File Leftovers', desc: 'Folders of apps that are not on this Mac. Check each one first: the app may be on a drive that is not connected, or the folder may hold work you want to keep.' };
  if (!lo.items) {
    view.innerHTML = toolWait(tabs, { ...head, disc: 0 }, 'Comparing Library folders with the apps on this Mac…');
    scanLeftovers();
    return;
  }
  const chosen = () => lo.items.filter((i) => lo.selected.has(i.path));
  const infoText = () => (chosen().length ? `${fmtBytes(sumBytes(chosen()))} selected` : 'Nothing selected');
  const list = lo.items.length ? listCard(lo.items.map((i) => `
    <label class="mgr-item">
      <input type="checkbox" class="lo-check" data-path="${esc(i.path)}" aria-label="Select ${esc(i.label)}" ${lo.selected.has(i.path) ? 'checked' : ''} />
      ${mgrTile(i.label)}
      <div class="mi-info">
        <div class="mi-name">${esc(i.label)} <span class="mm-badge dim">${esc(i.location)}</span></div>
        <div class="mi-sub">${i.bundleId ? esc(i.bundleId) : 'No app with this name'} · changed ${fmtDate(i.mtimeMs)}</div>
      </div>
      <button class="mi-sparkle" data-reveal="${esc(i.path)}" title="Show in Finder" aria-label="Show in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>
      ${ignoreBtn(i.path, i.label)}
      <div class="mi-size">${fmtBytes(i.sizeBytes)}</div>
    </label>`).join(''))
    : lo.error ? toolBlank('Could not check', lo.error) : toolBlank('No leftovers found', 'Every app folder we could identify belongs to an app on this Mac.');

  view.innerHTML = toolPage({
    tabs, head: { ...head, big: fmtBytes(sumBytes(lo.items)), sub: 'found', disc: sumBytes(chosen()) }, body: list, info: infoText(), note: TRASH_NOTE,
    button: `<button class="btn2 big" id="lo-rescan">Rescan</button><button class="mgr-done" id="lo-clean" ${chosen().length ? '' : 'disabled'}>Move to Trash</button>`
  });

  view.querySelectorAll('.lo-check').forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) lo.selected.add(cb.dataset.path);
    else lo.selected.delete(cb.dataset.path);
    view.querySelector('.mb-info').textContent = infoText();
    LcinoDisc.set(sumBytes(chosen()));
    $('#lo-clean').disabled = !chosen().length;
  }));
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = (e) => { e.preventDefault(); window.lcino.reveal(b.dataset.reveal); });
  $('#lo-rescan').onclick = () => { lo.items = null; renderLeftovers(); };
  $('#lo-clean').onclick = () => confirmClean(chosen());
}

// ── creator and developer cleanup ─────────────────────────────────────────
// Both list rows of files grouped by what happens after they go.

const FINDERS = {
  creator: {
    view: 'creator-tool', icon: 'film', title: 'Creator Cleanup', scan: () => window.lcino.creatorScan(),
    desc: 'Files that video apps make for themselves while you edit. Your projects, footage and finished videos are never listed. External drives are not searched.',
    loading: 'Looking for files left by video apps…',
    empty: 'Premiere Pro, After Effects, Final Cut Pro, iMovie, DaVinci Resolve and CapCut have left no files worth removing in your home folder.',
    kinds: [
      { id: 'rebuild', title: 'Made again by the app', text: 'Safe to remove. The app makes these files again when it needs them.', all: true },
      { id: 'slow', title: 'Comes back, but not always by itself', text: 'Read the line under each one first. Some need the original footage, some a download.' },
      { id: 'backup', title: 'Cannot be made again', text: 'Old auto-saves. Keep them if you may want to go back to an earlier version of a project.' }
    ]
  },
  developer: {
    view: 'developer-tool', icon: 'code', title: 'Developer Cleanup', scan: () => window.lcino.developerScan(),
    desc: 'Files that developer tools download or build. Your code is never listed. For node_modules, only projects that nobody changed for 60 days and that are not running now are shown.',
    loading: 'Looking through developer tools and projects…',
    empty: 'No developer caches, AI models or old node_modules folders worth removing were found.',
    kinds: [
      { id: 'rebuild', title: 'Comes back by itself', text: 'Safe to remove. The tool downloads or builds these again when it needs them.', all: true },
      { id: 'slow', title: 'Comes back, but costs time', text: 'Each one needs a big download, a long build or an install command before you can use it again.' },
      { id: 'info', title: 'Clean these in their own app', text: 'Shown so you know the size. LcinoCare does not touch them.' }
    ]
  }
};
FINDERS.plugins = {
  view: 'plugins-tool', icon: 'applications', title: 'Plug-ins & Extensions', tabs: APP_TABS, scan: () => window.lcino.pluginsScan(),
  desc: 'Small add-ons that stay behind outside your apps: audio plug-ins, drivers, screen savers, keyboards and old copies of code editor extensions.',
  loading: 'Looking for plug-ins and extensions…',
  empty: 'No plug-ins or old extensions were found. Extensions of web browsers are in Browser Care.',
  footnote: 'Extensions of web browsers are in Browser Care, under Protection.',
  kinds: [
    { id: 'dead', title: 'No longer work', text: 'macOS does not load these any more, so nothing changes when they go.' },
    { id: 'old', title: 'Old copies of editor extensions', text: 'Safe to remove. Your code editor does not use these copies any more.', all: true },
    { id: 'orphan', title: 'Their app was not found', text: 'No app from the same maker is on this Mac. Check first: the app may be on a drive that is not connected.' },
    { id: 'other', title: 'In working order', text: 'Remove one only if you know you do not use it. An app may count on it.' }
  ]
};
FINDERS.browsers = {
  view: 'browsers-tool', icon: 'globe', title: 'Browser Care', tabs: PROTECT_TABS, scan: () => window.lcino.browsersScan(),
  desc: 'What every browser keeps on this Mac, and the extensions inside it. Passwords, bookmarks, history and logins are never listed here.',
  loading: 'Looking through your browsers…',
  empty: 'Your browsers keep almost nothing on this Mac, and no extensions were found.',
  footnote: 'LcinoCare only shows extensions. Turn one off or remove it on the Extensions page of the browser. To clear history or cookies, open Privacy Items.',
  kinds: [
    { id: 'cache', title: 'Caches', text: 'Safe to remove. The browser makes these again while you use it.', all: true },
    { id: 'slow', title: 'Comes back with a download', text: 'Read the line under each one first.' },
    { id: 'wide', title: 'Extensions that can see every website', text: 'Some need this to work, such as ad blockers and password managers. Keep only the ones you know and use.', plain: true },
    { id: 'ext', title: 'Other extensions', text: 'Remove the ones you no longer use.', plain: true },
    { id: 'off', title: 'Extensions that are turned off', text: 'You are not using these now, so they are the first to remove.', plain: true }
  ]
};
FINDERS.email = {
  view: 'email-tool', icon: 'mail', title: 'Email Cleanup', tabsHtml: () => cleanTabs('email'), scan: () => window.lcino.emailScan(),
  desc: 'Mail saves a copy of every attachment you open. These copies stay on this Mac. Your emails themselves are never touched.',
  loading: 'Looking for attachments you opened…',
  empty: 'No copies of opened attachments were found.',
  footnote: 'Attachments opened in the last 24 hours are left out, because you may still be working on them.',
  kinds: [
    { id: 'copy', title: 'Copies of attachments you opened', text: 'Mail makes a new copy when you open the attachment again.', all: true },
    { id: 'changed', title: 'Copies you may have changed', text: 'These were edited after you opened them. Save the ones you need to another folder first.' },
    { id: 'cache', title: 'Caches', text: 'Safe to remove. The email app makes these again.' },
    { id: 'info', title: 'Your emails', text: 'Shown so you know the size. LcinoCare does not touch them.' }
  ]
};
FINDERS.backups = {
  view: 'backups-tool', icon: 'drive', title: 'Device Backups', scan: () => window.lcino.backupsScan(),
  desc: 'iPhone and iPad backups that Finder keeps on this Mac. A backup can be the only copy of your photos and messages, so look at the name and date first.',
  loading: 'Looking for iPhone and iPad backups…',
  empty: 'There are no iPhone or iPad backups on this Mac. Backups in iCloud do not use its space.',
  kinds: [
    { id: 'old', title: 'Older backups', text: 'This Mac also has a newer backup of the same device. Remove an old one if you will not go back to it.' },
    { id: 'last', title: 'Newest backup of each device', text: 'Keep these unless you no longer have the device, or it also backs up to iCloud. A removed backup cannot be made again from a lost or broken device.' }
  ]
};
for (const f of Object.values(FINDERS)) Object.assign(f, { data: null, scanning: false, selected: new Set() });

async function scanFinder(cr) {
  if (cr.scanning) return;
  cr.scanning = true;
  cr.data = await cr.scan().catch(() => ({ ok: false, items: [] }));
  cr.scanning = false;
  cr.selected.clear(); // nothing is ticked for the user
  if (currentView === cr.view) renderFinder(cr);
}

const finderTabs = (cr) => (cr.tabsHtml ? cr.tabsHtml() : cr.tabs ? pageTabs(cr.tabs, cr.view, 'data-open-view') : clutterTabs(cr.view));

function renderFinder(cr) {
  const view = $(`#view-${cr.view}`);
  if (!cr.data) {
    view.innerHTML = `<div class="page"><div class="page-body">${finderTabs(cr)}${pageHead({ ...cr, disc: 0 })}<div class="blank"><div class="spinner"></div><span>${esc(cr.loading)}</span></div></div></div>`;
    scanFinder(cr);
    return;
  }
  const { items } = cr.data;
  const chosen = () => items.filter((i) => cr.selected.has(i.id));
  const footText = () => {
    const sel = chosen();
    return sel.length ? [`${fmtBytes(sel.reduce((s, i) => s + i.sizeBytes, 0))} selected`, `${sel.length} item${sel.length > 1 ? 's' : ''}. ${TRASH_NOTE}`] : ['Nothing selected', 'Tick what you want to remove.'];
  };
  const row = (i) => `
    <label class="list-row item">
      ${i.files.length ? `<span class="lr-check"><input type="checkbox" class="cr-check" data-id="${esc(i.id)}" aria-label="Select ${esc(i.label)}" ${cr.selected.has(i.id) ? 'checked' : ''} /></span>` : '<span class="lr-check"></span>'}
      <div class="lr-text"><b>${esc(i.label)} <em>${esc(i.app)}</em></b><span>${esc(i.where)}${i.files.length > 1 ? ` · ${i.files.length} items` : ''}</span><span>${esc(i.note)}</span></div>
      ${i.reveal ? `<button class="mi-sparkle" data-reveal="${esc(i.reveal)}" title="Show in Finder" aria-label="Show in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>` : ''}
      ${i.files.length ? ignoreBtn(i.files.map((f) => f.path), `${i.label} (${i.app})`) : ''}
      <div class="lr-size">${i.sizeBytes ? fmtBytes(i.sizeBytes) : ''}</div>
    </label>`;
  const groups = cr.kinds.map((k) => {
    const list = items.filter((i) => i.kind === k.id);
    return list.length ? `
      <section class="kind">
        <div class="kind-head"><h2>${k.title}</h2>${k.all ? '<button class="mgr-select" id="cr-all">Select All</button>' : ''}<b>${k.plain ? list.length : fmtBytes(list.reduce((s, i) => s + i.sizeBytes, 0))}</b></div>
        <p>${k.text}</p>
        <div class="list-card">${list.map(row).join('')}</div>
      </section>` : '';
  }).join('');
  const empty = cr.data.ok && cr.data.blocked
    ? `<div class="blank">${MODS.tile(cr.icon, 52)}<b>LcinoCare could not look everywhere</b><span>macOS keeps some of these folders closed. Allow LcinoCare under Full Disk Access, then quit and reopen it.</span><button class="btn2" data-open-fda>Open Settings</button></div>`
    : cr.data.ok
    ? `<div class="blank">${MODS.tile('shield', 52)}<b>Nothing to clean</b><span>${esc(cr.empty)}</span></div>`
    : `<div class="blank">${MODS.tile(cr.icon, 52)}<b>Could not check</b><span>The search stopped unexpectedly. Try Rescan.</span></div>`;
  const limits = [
    cr.data.elsewhere ? 'Your backups are kept on another drive, so they do not use space on this Mac.' : '',
    cr.data.blocked && items.length ? 'macOS did not let LcinoCare open some of your folders, so this list may be incomplete. Allow it under Full Disk Access to see the rest.' : '',
    cr.data.complete === false ? 'Your home folder is very large, so only part of it was searched.' : ''
  ].filter(Boolean).join(' ');
  const total = items.filter((i) => i.files.length).reduce((s, i) => s + i.sizeBytes, 0);

  view.innerHTML = `
    <div class="page">
      <div class="page-body">
        ${finderTabs(cr)}
        ${pageHead({ ...cr, big: fmtBytes(total), sub: 'found', disc: sumBytes(chosen()) })}
        ${limits ? `<p class="footnote">${limits}</p>` : ''}
        ${items.length ? groups + (cr.footnote ? `<p class="footnote">${cr.footnote}</p>` : '') : empty}
      </div>
      ${pageFoot(...footText(), `<button class="btn2 big" id="cr-rescan">Rescan</button><button class="mgr-done" id="cr-clean" ${chosen().length ? '' : 'disabled'}>Move to Trash</button>`)}
    </div>`;

  const refresh = () => {
    const [title, sub] = footText();
    view.querySelector('.foot-text').innerHTML = `<b>${title}</b><span>${sub}</span>`;
    view.querySelector('#cr-clean').disabled = !chosen().length;
    LcinoDisc.set(sumBytes(chosen()));
  };
  const boxes = [...view.querySelectorAll('.cr-check')];
  boxes.forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) cr.selected.add(cb.dataset.id);
    else cr.selected.delete(cb.dataset.id);
    refresh();
  }));
  const all = view.querySelector('#cr-all');
  if (all) all.onclick = () => {
    const ids = items.filter((i) => i.kind === cr.kinds.find((k) => k.all).id).map((i) => i.id);
    const on = !ids.every((id) => cr.selected.has(id));
    ids.forEach((id) => (on ? cr.selected.add(id) : cr.selected.delete(id)));
    boxes.forEach((cb) => { cb.checked = cr.selected.has(cb.dataset.id); });
    refresh();
  };
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = (e) => { e.preventDefault(); window.lcino.reveal(b.dataset.reveal); });
  view.querySelector('#cr-rescan').onclick = () => { cr.data = null; renderFinder(cr); };
  view.querySelector('#cr-clean').onclick = () => confirmClean(chosen().flatMap((i) => i.files));
}

// ── privacy items tool ───────────────────────────────────────────────────

const pv = { data: null, active: null, selected: new Set() };
const PRIVACY_GUIDE = [
  { name: 'Camera', url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera', why: 'See which apps can use your camera.' },
  { name: 'Microphone', url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone', why: 'See which apps can listen.' },
  { name: 'Screen Recording', url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture', why: 'Apps that can capture your screen.' },
  { name: 'Full Disk Access', url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles', why: 'The most powerful grant there is — audit it.' },
  { name: 'Accessibility', url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility', why: 'Apps that can control your Mac.' },
  { name: 'Automation', url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation', why: 'Apps controlling other apps.' }
];

const BROWSER_APP = {
  chrome: 'Google Chrome', edge: 'Microsoft Edge', brave: 'Brave',
  arc: 'Arc', safari: 'Safari', firefox: 'Firefox'
};

const PV_HEAD = { icon: 'protected', title: 'Privacy Items', desc: 'History, cookies and stored data your browsers keep. After cleaning, the browser starts fresh and may ask you to sign in again.' };

async function renderPrivacyTool() {
  const view = $('#view-land-privacy');
  if (!pv.data) { await refreshPrivacy(); return; }
  const { browsers } = pv.data;
  const tabs = pageTabs(PROTECT_TABS, 'privacy-tool', 'data-open-view');
  const wirePanes = () => view.querySelectorAll('[data-pv-nav]').forEach((btn) => btn.onclick = () => { pv.active = btn.dataset.pvNav; renderPrivacyTool(); });
  if (!browsers.length) {
    view.innerHTML = toolPage({ tabs, head: { ...PV_HEAD, disc: 0 }, body: toolBlank('Browsers are tidy', 'No history, cookies or stored data found in the browsers on this Mac.') + permissionRows() });
    wirePermissions(view);
    return;
  }
  if (!pv.active || !browsers.some((b) => b.id === pv.active)) pv.active = browsers[0].id;
  const b = browsers.find((x) => x.id === pv.active);
  const cats = b.categories;
  const selectedCats = cats.filter((c) => pv.selected.has(c.id));
  const selItems = selectedCats.flatMap((c) => c.items);
  const infoText = () => { const sel = cats.filter((c) => pv.selected.has(c.id)); return sel.length ? `${fmtBytes(sumBytes(sel))} selected` : 'Nothing selected'; };

  view.innerHTML = toolPage({
    tabs, head: { ...PV_HEAD, big: fmtBytes(sumBytes(cats)), sub: `in ${b.name}`, disc: sumBytes(selectedCats) },
    body: `
      ${browsers.length > 1 ? `<div class="chips">${browsers.map((x) => `<button class="chip-btn" data-pv-nav="${x.id}" aria-pressed="${x.id === pv.active}">${esc(x.name)}</button>`).join('')}</div>` : ''}
      ${b.blocked ? '<p class="footnote"><b>macOS is guarding this data.</b> Give LcinoCare Full Disk Access in System Settings → Privacy &amp; Security to read and clean it.</p>' : ''}
      ${listCard(cats.map((c) => `
        <label class="mgr-item">
          <input type="checkbox" class="pv-check" data-pv="${esc(c.id)}" aria-label="Select ${esc(c.label)}" ${pv.selected.has(c.id) ? 'checked' : ''} />
          <div class="mi-info"><div class="mi-name">${esc(c.label)}</div><div class="mi-sub">${c.items.length} file${c.items.length > 1 ? 's' : ''}</div></div>
          <div class="mi-size">${fmtBytes(c.sizeBytes)}</div>
        </label>`).join(''))}
      ${permissionRows()}`,
    info: infoText(), note: `${esc(b.name)} has to quit first. LcinoCare will ask.`,
    button: `<button class="mgr-done" id="pv-clean" ${selItems.length && !b.blocked ? '' : 'disabled'}>Move to Trash</button>`
  });
  wirePanes();
  wirePermissions(view);

  view.querySelectorAll('.pv-check').forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) pv.selected.add(cb.dataset.pv);
    else pv.selected.delete(cb.dataset.pv);
    const picked = cats.filter((c) => pv.selected.has(c.id));
    view.querySelector('.mb-info').textContent = infoText();
    LcinoDisc.set(sumBytes(picked));
    $('#pv-clean').disabled = !picked.length || b.blocked;
  }));
  $('#pv-clean').onclick = async () => {
    const items = cats.filter((c) => pv.selected.has(c.id)).flatMap((c) => c.items.map((i, idx) => ({
      id: i.id, path: i.path, sizeBytes: idx === 0 ? c.sizeBytes : 0
    })));
    const appName = BROWSER_APP[b.id] || b.name;
    const running = await window.lcino.appRunning([appName]);
    const doClean = async () => {
      showWorkingPill(`Cleaning ${appName} privacy items…`);
      const { results, freedBytes } = await window.lcino.privacyClean(items);
      hideWorkingPill();
      const failed = results.filter((r) => !r.ok);
      if (failed.length === results.length) toast(`Could not clean: ${failed[0].reason}`, 'err');
      else toast(`${fmtBytes(freedBytes)} of privacy traces moved to Trash ✓`);
      pv.selected.clear();
      await refreshPrivacy();
    };
    if (running.length) {
      showModal({
        title: `${appName} needs to quit first`,
        bodyHtml: `<b>${esc(appName)}</b> is running and locking the files you selected. Quit it gracefully and continue? Unsaved tabs may ask to confirm.`,
        confirmText: 'Quit & Continue',
        onConfirm: async () => {
          await window.lcino.quitApps(running.flatMap((r) => r.pids));
          for (let i = 0; i < 6; i++) { await sleep(1000); if (!(await window.lcino.appRunning([appName])).length) break; }
          await doClean();
        }
      });
    } else {
      await doClean();
    }
  };
}

// Which apps may use the camera, the screen and so on. macOS keeps that list, so
// these rows open the right page in System Settings.
const permissionRows = () => `
  <section class="kind">
    <div class="kind-head"><h2>App permissions</h2></div>
    <p>See which apps have each permission, and turn off the ones you do not recognize. This happens in System Settings.</p>
    ${listCard(PRIVACY_GUIDE.map((g) => `
      <div class="mgr-item">
        ${mgrTile(g.name)}
        <div class="mi-info"><div class="mi-name">${esc(g.name)}</div><div class="mi-sub">${esc(g.why)}</div></div>
        <button class="btn2" data-pg-open="${esc(g.url)}" aria-label="Open ${esc(g.name)} in System Settings">Open</button>
      </div>`).join(''))}
  </section>`;
const wirePermissions = (view) => view.querySelectorAll('[data-pg-open]').forEach((b) => b.onclick = () => window.lcino.openExternal(b.dataset.pgOpen));

async function refreshPrivacy() {
  $('#view-land-privacy').innerHTML = toolWait(pageTabs(PROTECT_TABS, 'privacy-tool', 'data-open-view'), { ...PV_HEAD, disc: 0 }, 'Looking through your browsers…');
  pv.data = await window.lcino.privacyScan();
  pv.selected.clear();
  renderPrivacyTool();
}

// ── similar images tool ──────────────────────────────────────────────────

const si = { groups: null, scanned: 0, selected: new Set() };

const SI_HEAD = { icon: 'clutter', title: 'Similar Images', desc: 'Photos in Pictures that look almost the same: bursts, exports and copies.' };

function renderSimilarImages() {
  const view = $('#view-land-similar');
  if (si.groups === null) {
    view.innerHTML = toolPage({
      tabs: clutterTabs('similar-images'), head: { ...SI_HEAD, disc: 0 },
      body: '<p class="footnote">LcinoCare compares every image in your Pictures folder and puts the ones that look alike side by side. You choose which to remove.</p>',
      info: 'Find similar photos', note: 'A scan only looks. Nothing is removed until you choose it.', button: '<button class="mgr-done" id="si-scan">Scan</button>'
    });
    $('#si-scan').onclick = () => runSimilarScan();
    return;
  }

  const sel = si.groups.flatMap((g) => g.items).filter((i) => si.selected.has(i.path));
  keepScroll(view, () => {
    view.innerHTML = toolPage({
      tabs: clutterTabs('similar-images'),
      head: { ...SI_HEAD, big: String(si.groups.length), sub: `group${si.groups.length === 1 ? '' : 's'} in ${si.scanned} photos`, disc: sumBytes(sel) },
      body: si.groups.length ? '<p class="footnote">The newest photo in each group is kept. Click a photo to change that.</p>' + si.groups.map((g) => `
        <div class="list-card si-group">
          <div class="si-group-head">
            <b>${g.items.length} similar</b>
            <span>${fmtBytes(sumBytes(g.items))} together</span>
          </div>
          <div class="si-thumbs">
            ${g.items.map((i, idx) => `
              <button class="si-thumb ${idx === 0 ? 'keep' : ''} ${si.selected.has(i.path) ? 'selected' : ''}" data-si-path="${esc(i.path)}" aria-pressed="${si.selected.has(i.path)}" title="${esc(tilt(i.path))}">
                ${i.thumb ? `<img src="${i.thumb}" alt="" />` : MODS.tile('files', 34)}
                ${!si.selected.has(i.path) ? '<span class="si-keep">Keep</span>' : '<span class="si-sel">Remove</span>'}
              </button>`).join('')}
          </div>
        </div>`).join('') : toolBlank('No similar images', 'Every photo in Pictures looks different.'),
      info: sel.length ? `${fmtBytes(sumBytes(sel))} selected` : 'Nothing selected', note: sel.length ? `${sel.length} photo${sel.length > 1 ? 's' : ''}. ${TRASH_NOTE}` : 'Click the photos you want to remove.',
      button: `<button class="btn2 big" id="si-rescan">New Scan</button><button class="mgr-done" id="si-clean" ${sel.length ? '' : 'disabled'}>Move to Trash</button>`
    });
  });

  view.querySelectorAll('.si-thumb').forEach((t) => t.onclick = () => {
    const p = t.dataset.siPath;
    if (si.selected.has(p)) si.selected.delete(p);
    else {
      si.selected.add(p);
      // one photo of each group always stays: picking the kept one keeps another
      const group = si.groups.find((g) => g.items.some((i) => i.path === p)).items;
      if (group.every((i) => si.selected.has(i.path))) si.selected.delete(group.find((i) => i.path !== p).path);
    }
    renderSimilarImages();
  });
  $('#si-rescan').onclick = () => { si.groups = null; si.selected.clear(); renderSimilarImages(); };
  $('#si-clean').onclick = () => {
    const items = sel.map((i) => ({ id: `si-${i.path}`, path: i.path, sizeBytes: i.sizeBytes }));
    showTrashConfirm(items);
  };
}

async function runSimilarScan() {
  showWorkingPill('Hashing images…');
  const r = await window.lcino.similarScan();
  hideWorkingPill();
  if (!r.ok) { toast('Similar-image scan failed.', 'err'); return; }
  si.groups = r.groups;
  si.scanned = r.scanned || 0;
  si.selected.clear();
  // auto-select everything except each group's suggested keeper (first = newest)
  si.groups.forEach((g) => g.items.slice(1).forEach((i) => si.selected.add(i.path)));
  renderSimilarImages();
  if (!r.groups.length) toast(`${r.scanned} images hashed — no similar groups found.`);
  else toast(`${r.groupCount} similar group${r.groupCount === 1 ? '' : 's'} found in ${r.scanned} images.`);
}



// ── security status (honest macOS protection report) ─────────────────────

async function renderSecurityStatus() {
  const view = $('#view-land-secstatus');
  const tabs = pageTabs(PROTECT_TABS, 'security-status', 'data-open-view');
  const head = { icon: 'protection', title: 'Security Status', desc: 'The protection macOS already runs for you. This is a status report, not a virus scan.' };
  view.innerHTML = toolWait(tabs, head);
  const r = await window.lcino.protectionStatus().catch(() => null);
  if (!r || !r.ok) { view.innerHTML = toolPage({ tabs, head, body: toolBlank('Could not check', 'macOS did not answer. Open this page again to retry.') }); return; }
  const { xprotect: xp, filevault: fv, firewall: fw, gatekeeper: gk } = r;
  const off = [fv, fw, gk].filter((x) => x.available && x.on === false).length;

  const row = (icon, name, x, text, fix) => {
    const on = x.available ? x.on : null;
    const state = on === true ? 'On' : on === false ? 'Off' : 'Unknown';
    return `
      <div class="list-row">
        ${MODS.tile(icon)}
        <div class="lr-text"><b>${name}</b><span>${text}</span>${on === false ? `<span class="fix">${fix}</span>` : ''}</div>
        <span class="state ${on === true ? 'good' : on === false ? 'warn' : ''}">${state}</span>
      </div>`;
  };
  view.innerHTML = toolPage({
    tabs, head: { ...head, big: off ? `${off} off` : 'All on', sub: 'of 3 switches' },
    body: listCard([
      row('protection', 'Firewall', fw, 'Blocks incoming connections you did not ask for.', 'Turn it on in System Settings → Network → Firewall.'),
      row('protected', 'FileVault', fv, 'Encrypts your disk, so a lost Mac does not mean lost data.', 'Turn it on in System Settings → Privacy &amp; Security → FileVault.'),
      row('applications', 'Gatekeeper', gk, 'Stops apps from unknown developers until you allow them.', 'Turn it on in System Settings → Privacy &amp; Security.'),
      `<div class="list-row">${MODS.tile('shield')}<div class="lr-text"><b>XProtect</b><span>Apple's list of known malware. macOS updates it by itself.${xp.lastUpdate ? ` Last update: ${esc(xp.lastUpdate)}.` : ''}</span></div>${xp.signatures ? `<span class="state">Version ${esc(xp.signatures)}</span>` : ''}</div>`
    ].join(''))
  });
}

// ── shredder tool ────────────────────────────────────────────────────────

const sh = { picked: null };

function renderShredder() {
  const view = $('#view-land-shredder');
  const picked = sh.picked || [];
  const total = sumBytes(picked);

  view.innerHTML = toolPage({
    head: { icon: 'protected', title: 'Shredder', desc: 'Writes random data over a file before removing it. For papers with secrets: tax files, contracts, keys.', ...(picked.length ? { big: fmtBytes(total), sub: `in ${picked.length} file${picked.length > 1 ? 's' : ''}` } : {}) },
    body: `
      ${picked.length ? listCard(picked.map((p) => `
        <div class="mgr-item">
          ${mgrTile(p.name)}
          <div class="mi-info"><div class="mi-name">${esc(p.name)}</div><div class="mi-sub">${esc(tilt(p.path))}</div></div>
          <div class="mi-size">${fmtBytes(p.sizeBytes)}</div>
          <button class="mi-sparkle" data-sh-remove="${esc(p.path)}" title="Remove from list" aria-label="Remove ${esc(p.name)} from the list">✕</button>
        </div>`).join('')) : ''}
      <p class="footnote">On modern Macs shredding is a best effort, not a guarantee, because macOS may keep older copies in snapshots. FileVault protects secret files better. You can check it in Security Status.</p>`,
    info: picked.length ? `${picked.length} file${picked.length > 1 ? 's' : ''} ready` : 'No files chosen',
    note: picked.length ? 'Shredded files cannot be brought back, not even from the Trash.' : 'Nothing is removed until you confirm.',
    button: picked.length
      ? '<button class="btn2 big" id="sh-pick">Choose Again</button><button class="mgr-done" id="sh-run">Shred</button>'
      : '<button class="mgr-done" id="sh-pick">Choose Files</button>'
  });

  $('#sh-pick').onclick = async () => {
    const files = await window.lcino.shredderPick();
    if (!files || !files.length) return;
    sh.picked = files; // [{ path, name, sizeBytes }]
    renderShredder();
  };
  view.querySelectorAll('[data-sh-remove]').forEach((b) => b.onclick = () => {
    sh.picked = (sh.picked || []).filter((p) => p.path !== b.dataset.shRemove);
    renderShredder();
  });
  const run = $('#sh-run');
  if (run) run.onclick = () => {
    showModal({
      title: 'Shred these files?',
      bodyHtml: `<b>${picked.length} file${picked.length > 1 ? 's' : ''} · ${fmtBytes(total)}</b> will be overwritten with random bytes and removed — <b>this cannot be undone</b>, not even from the Trash.`,
      confirmText: `Shred ${fmtBytes(total)}`,
      danger: true,
      onConfirm: async () => {
        showWorkingPill('Shredding…');
        const r = await window.lcino.shredderRun(picked.map((p) => p.path));
        hideWorkingPill();
        const ok = r.results.filter((x) => x.ok).length;
        toast(`${ok} of ${r.results.length} files shredded ✓`);
        sh.picked = null;
        renderShredder();
      }
    });
  };
}

// ── app updater tool ─────────────────────────────────────────────────────

// busy: path of the app being updated. all: the Update All run, { done, total, stop }.
const ut = { data: null, busy: null, progress: '', all: null };

const UT_HEAD = { icon: 'applications', title: 'App Updater', desc: 'New versions, read straight from each app developer. LcinoCare can install them for you.' };

function renderUpdates() {
  const view = $('#view-land-updates');
  if (!view) return; // an update can finish after the user left this page
  if (!ut.data) { runUpdatesScan(); return; }
  const { apps, updates, withFeed, noFeed } = ut.data;

  const row = (a) => `
    <div class="mgr-item">
      ${mgrTile(a.name)}
      <div class="mi-info">
        <div class="mi-name">${esc(a.name)} <span class="app-ver">${esc(a.version)}${a.hasUpdate ? ' → ' + esc(a.latest) : ''}</span></div>
        <div class="mi-sub">${a.hasUpdate ? 'New version from the app\'s own developer' : a.upcoming ? `Version ${esc(a.upcoming)} is listed, but its developer hasn't released it yet` : a.hasFeed ? 'Up to date with its update feed' : 'No public update feed — updates manually'}</div>
      </div>
      ${a.hasUpdate ? `<button class="btn small primary" data-ut-install="${esc(a.path)}" ${ut.busy ? 'disabled' : ''}>${ut.busy === a.path ? esc(ut.progress) : 'Update'}</button>` : ''}
    </div>`;

  const outdated = apps.filter((a) => a.hasUpdate);
  const fresh = apps.filter((a) => a.hasFeed && !a.hasUpdate);

  const block = (title, list) => (list.length ? `<section class="kind"><div class="kind-head"><h2>${title}</h2></div>${listCard(list.map(row).join(''))}</section>` : '');
  view.innerHTML = toolPage({
    tabs: pageTabs(APP_TABS, 'updates-tool', 'data-open-view'),
    head: { ...UT_HEAD, big: String(outdated.length), sub: outdated.length === 1 ? 'update ready' : 'updates ready' },
    body: `
      ${block('Update available', outdated)}
      ${block('Up to date', fresh)}
      ${noFeed ? `<p class="footnote">${noFeed} other app${noFeed === 1 ? ' does' : 's do'} not say where to check for updates. ${noFeed === 1 ? 'It updates itself' : 'They update themselves'} or through the App Store.</p>` : ''}`,
    info: ut.all ? `Updating ${ut.all.done + 1} of ${ut.all.total}` : outdated.length ? `${outdated.length} update${outdated.length > 1 ? 's' : ''} available` : 'Everything we could check is up to date', note: `${withFeed} app${withFeed === 1 ? '' : 's'} checked.`,
    button: ut.all ? `<button class="btn2 big" id="ut-stop" ${ut.all.stop ? 'disabled' : ''}>${ut.all.stop ? 'Stopping…' : 'Stop After This One'}</button>`
      : `<button class="btn2 big" id="ut-rescan" ${ut.busy ? 'disabled' : ''}>Check Again</button>${outdated.length > 1 ? `<button class="mgr-done" id="ut-all" ${ut.busy ? 'disabled' : ''}>Update All</button>` : ''}`
  });

  view.querySelectorAll('[data-ut-install]').forEach((b) => b.onclick = () => confirmAppUpdate(b.dataset.utInstall));
  if ($('#ut-rescan')) $('#ut-rescan').onclick = () => { if (!ut.busy) runUpdatesScan(); };
  if ($('#ut-all')) $('#ut-all').onclick = () => confirmUpdateAll(outdated);
  if ($('#ut-stop')) $('#ut-stop').onclick = () => { ut.all.stop = true; renderUpdates(); };
}

function confirmAppUpdate(appPath) {
  const a = ut.data.apps.find((x) => x.path === appPath);
  if (!a || ut.busy) return;
  showModal({
    title: `Update ${a.name}?`,
    bodyHtml: `LcinoCare will download <b>${esc(a.name)} ${esc(a.latest)}</b>, check that it comes from the same developer, and install it. If ${esc(a.name)} is open, it will be closed and opened again, so <b>save your work first</b>. The old version goes to the Trash.`,
    confirmText: 'Update',
    onConfirm: () => installAppUpdate(a)
  });
}

async function confirmUpdateAll(list) {
  if (ut.busy) return;
  const open = await window.lcino.appRunning(list.map((a) => a.name)).catch(() => []);
  if (ut.busy) return;
  showModal({
    title: `Update ${list.length} apps?`,
    bodyHtml: `LcinoCare updates them one after another: ${list.map((a) => `<b>${esc(a.name)}</b>`).join(', ')}. Each download is checked to come from the same developer first, and the old versions go to the Trash.<br><br>
      ${open.length ? `<b>${open.map((r) => esc(r.display || r.name)).join(', ')}</b> ${open.length > 1 ? 'are' : 'is'} open and will be closed and opened again. <b>Save your work first.</b>` : 'If you open one of them meanwhile, it will be closed and opened again.'}`,
    confirmText: 'Update All',
    onConfirm: () => updateAll(list)
  });
}

// One at a time. An app that can't be updated is left as it was, and the rest go on.
async function updateAll(list) {
  if (ut.busy || ut.all) return;
  ut.all = { done: 0, total: list.length, stop: false };
  const results = [];
  for (const a of list) {
    if (ut.all.stop) break;
    results.push({ a, r: await applyAppUpdate(a) });
    ut.all.done += 1;
  }
  const stopped = ut.all.stop;
  ut.all = null;
  renderUpdates();
  const ok = results.filter((x) => x.r.ok);
  const failed = results.filter((x) => !x.r.ok);
  const left = list.length - results.length;
  const access = failed.some((x) => x.r.code === 'permission');
  showModal({
    title: failed.length || left ? `${ok.length} of ${list.length} apps updated` : `All ${ok.length} apps updated`,
    bodyHtml: ok.map(({ a, r }) => `<div class="mt-line ok">✓ <b>${esc(a.name)}</b> is now ${esc(r.version)}</div>`).join('')
      + failed.map(({ a, r }) => `<div class="mt-line err">✕ <b>${esc(a.name)}</b> was not changed. ${esc(r.reason)}</div>`).join('')
      + (left ? `<div class="mt-line">${left} not started${stopped ? ', because you stopped' : ''}.</div>` : ''),
    confirmText: access ? 'Open Settings' : 'Done',
    onConfirm: () => { if (access) window.lcino.openExternal(APP_MANAGEMENT); }
  });
  if (!access) $('#modal-cancel').classList.add('hidden');
}

const APP_MANAGEMENT = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AppBundles';

async function installAppUpdate(a) {
  if (ut.busy) return;
  const r = await applyAppUpdate(a);
  if (r.ok) { toast(`${a.name} is now ${r.version} ✓`); return; }
  const fix = {
    permission: ['Open Settings', () => window.lcino.openExternal(APP_MANAGEMENT)],
    manual: [`Open ${a.name}`, () => window.lcino.updatesOpenApp(a.path)]
  }[r.code] || ['Try Again', () => installAppUpdate(a)];
  showModal({ title: `${a.name} was not updated`, bodyHtml: esc(r.reason), confirmText: fix[0], onConfirm: fix[1] });
}

async function applyAppUpdate(a) {
  ut.busy = a.path;
  ut.progress = 'Starting…';
  renderUpdates();
  const r = await window.lcino.updatesInstall(a.path).catch(() => ({ ok: false, code: 'failed', reason: 'Something went wrong, so the update was not installed.' }));
  ut.busy = null;
  if (r.ok) {
    Object.assign(a, { version: r.version, hasUpdate: false });
    ut.data.updates = ut.data.apps.filter((x) => x.hasUpdate).length;
  }
  renderUpdates();
  return r;
}

window.lcino.onAppUpdateProgress?.((e) => {
  if (e.path !== ut.busy) return;
  ut.progress = e.pct === null ? e.detail.split(' ')[0] + '…' : `${e.pct}%`;
  const b = [...document.querySelectorAll('[data-ut-install]')].find((x) => x.dataset.utInstall === e.path);
  if (b) b.textContent = ut.progress;
});

async function runUpdatesScan() {
  $('#view-land-updates').innerHTML = toolWait(pageTabs(APP_TABS, 'updates-tool', 'data-open-view'), UT_HEAD, 'Asking each app developer…');
  ut.data = await window.lcino.updatesScan();
  renderUpdates();
}

// ── my clutter (bubble map) ───────────────────────────────────────────────

const slMaps = new Map(); // folder (null = home) → its measured map, so Back is instant
const sl = { root: null, name: 'Home Folder', cloud: false, trail: [] }; // Space Lens location (null = home)
let clutterPartial = [];

// Greedy golden-angle spiral packing — organic, no overlaps, area-proportional.
// If a bubble has no free spot, everything shrinks a little and is laid out
// again, so nothing ever overlaps or runs off the map.
function packBubbles(items, box) {
  const total = items.reduce((s, v) => s + v.sizeBytes, 0) || 1;
  const baseR = Math.sqrt((0.5 * box * box) / Math.PI);
  const layout = (scale) => {
    const placed = [];
    for (let i = 0; i < items.length; i++) {
      const r = Math.max(16 * Math.min(1, scale * 1.5), Math.min(box * 0.27, Math.sqrt(items[i].sizeBytes / total) * baseR) * scale);
      let x = box / 2, y = box / 2, angle = i * 2.399963, rad = i ? r + 6 : 0;
      const fits = () => x - r >= 0 && x + r <= box && y - r >= 0 && y + r <= box
        && !placed.some((p) => Math.hypot(p.x - x, p.y - y) < p.r + r + 3);
      while (!fits()) {
        if (rad > box) return null;
        x = box / 2 + Math.cos(angle) * rad;
        y = box / 2 + Math.sin(angle) * rad;
        angle += 0.35;
        rad += 0.9;
      }
      placed.push({ ...items[i], x, y, r, rank: i });
    }
    return placed;
  };
  for (let scale = 1; scale > 0.1; scale *= 0.94) {
    const placed = layout(scale);
    if (placed) return placed;
  }
  return [];
}

// A real dropdown for "Sort by:"-style buttons: opens a menu under the button,
// ticks the current choice, closes on pick, outside click or Escape.
// options: { key: 'Label' }. onPick(key) runs only when the choice changes.
function wireDropdown(btn, options, current, onPick) {
  if (!btn) return;
  const host = btn.parentElement;
  host.style.position = 'relative';
  let menu = host.querySelector(`.mgr-menu[data-for="${btn.id}"]`);
  if (!menu) {
    menu = document.createElement('div');
    menu.className = 'mgr-menu hidden';
    menu.dataset.for = btn.id;
    menu.style.left = 'auto';
    menu.style.right = '0';
    host.appendChild(menu);
  }
  menu.innerHTML = Object.entries(options).map(([key, label]) =>
    `<button data-key="${esc(key)}">${key === current ? '✓ ' : '<span style="visibility:hidden">✓ </span>'}${esc(label)}</button>`).join('');
  const close = () => {
    menu.classList.add('hidden');
    document.removeEventListener('click', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
  };
  const onOutside = (e) => { if (!menu.contains(e.target) && !btn.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  btn.onclick = (e) => {
    e.stopPropagation();
    if (!menu.classList.contains('hidden')) return close();
    menu.classList.remove('hidden');
    document.addEventListener('click', onOutside, true);
    document.addEventListener('keydown', onKey, true);
  };
  menu.querySelectorAll('[data-key]').forEach((o) => o.onclick = (e) => {
    e.stopPropagation();
    close();
    if (o.dataset.key !== current) onPick(o.dataset.key);
  });
}

// Space Lens location selector (Home / Macintosh HD / iCloud Drive / volumes / Choose Folder…)
async function wireClutterLocation(view) {
  const btn = view.querySelector('#clutter-loc');
  if (!btn) return;
  const locs = await window.lcino.listLocations().catch(() => []);
  let menu = view.querySelector('#clutter-loc-menu');
  if (!menu) {
    menu = document.createElement('div');
    menu.className = 'mgr-menu hidden';
    menu.id = 'clutter-loc-menu';
    btn.parentElement.style.position = 'relative';
    btn.parentElement.appendChild(menu);
  }
  menu.innerHTML = `
    ${locs.map((l) => `<button data-loc="${esc(l.path)}" data-name="${esc(l.name)}">${esc(l.name)}${l.fullDisk ? ' (full disk)' : ''}</button>`).join('')}
    <button data-loc="choose">Choose Folder…</button>`;
  btn.onclick = (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); };
  menu.querySelectorAll('[data-loc]').forEach((o) => o.onclick = async () => {
    menu.classList.add('hidden');
    if (o.dataset.loc === 'choose') {
      const picked = await window.lcino.chooseFolder();
      if (!picked) return;
      sl.root = picked;
      sl.name = picked.split('/').pop() || picked;
      sl.cloud = false;
    } else {
      sl.root = o.dataset.loc === locs[0]?.path ? null : o.dataset.loc; // home uses the default engine path
      sl.name = o.dataset.name;
      sl.cloud = !!locs.find((l) => l.path === o.dataset.loc)?.cloud;
    }
    sl.trail = [];
    slMaps.clear();
    renderClutter();
  });
  document.addEventListener('click', (e) => {
    if (!menu.contains(e.target) && e.target !== btn) menu.classList.add('hidden');
  }, { once: true });
}
// Opens a folder of the map; Back leads out again, folder by folder.
function slOpen(folder) {
  sl.trail.push({ root: sl.root, name: sl.name, cloud: sl.cloud });
  Object.assign(sl, { root: folder.path, name: folder.name });
  renderClutter();
}

let slRun = 0;
async function renderClutter() {
  const view = $('#view-clutter');
  const run = ++slRun;
  const up = sl.trail[sl.trail.length - 1];
  const head = () => `
    <div class="section-head">
      <h2>${up ? `<button class="btn small" id="clutter-up">‹ Back to ${esc(up.name)}</button>` : 'Folder sizes'}</h2>
      <div class="actions">
        <button class="mgr-select" id="clutter-loc"><b>${esc(sl.name)}</b> <svg width="10" height="7" viewBox="0 0 10 7" style="color:var(--acc)"><path d="M1 1.5l4 4 4-4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg></button>
        <button class="btn small" id="clutter-rescan">Map Again</button>
      </div>
    </div>`;
  const wireHead = () => {
    $('#clutter-rescan').onclick = () => { slMaps.delete(sl.root); renderClutter(); };
    if (up) $('#clutter-up').onclick = () => { Object.assign(sl, sl.trail.pop()); renderClutter(); };
    wireClutterLocation(view);
  };

  const drawMap = (entries, { partial = false, detail = '' } = {}) => {
    const top = entries.filter((e) => e.sizeBytes > 1e6).slice(0, 18);
    const box = 620;
    const bubbles = packBubbles(top, box);
    const svg = bubbles.length ? `
      <svg width="${box}" height="${box}" viewBox="0 0 ${box} ${box}">
        <defs>${[['#ff9ada', '#d42aa4', '#650c6e'], ['#c9b1ff', '#8b5cf6', '#3d1a86'], ['#a98cf5', '#5b2bb8', '#260f58']].map((c, i) => `<radialGradient id="ball${i}" cx=".34" cy=".26" r=".85"><stop offset="0" stop-color="${c[0]}"/><stop offset=".42" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[2]}"/></radialGradient>`).join('')}</defs>
        ${bubbles.map((b) => {
          const label = b.r > 34 ? `<text x="${b.x}" y="${b.y + (b.r > 48 ? -2 : 4)}" text-anchor="middle" fill="rgba(255,255,255,.95)" font-size="${Math.min(15, Math.max(10, b.r / 4.4))}" font-weight="700" font-family="system-ui">${esc(b.name.length > Math.floor(b.r / 5.2) ? b.name.slice(0, Math.max(3, Math.floor(b.r / 5.2)) - 1) + '…' : b.name)}</text>` : '';
          const sizeLbl = b.r > 52 ? `<text x="${b.x}" y="${b.y + 15}" text-anchor="middle" fill="rgba(255,255,255,.75)" font-size="11" font-weight="600" font-family="system-ui">${fmtBytes(b.sizeBytes)}</text>` : '';
          return `<g class="bubble" data-path="${esc(b.path)}" data-name="${esc(b.name)}" data-size="${b.sizeBytes}">
            <circle cx="${b.x}" cy="${b.y}" r="${b.r}" fill="url(#ball${b.rank ? 1 + (b.rank % 2) : 0})">
              <title>${esc(b.name)} — ${fmtBytes(b.sizeBytes)}</title>
            </circle>
            ${label}${sizeLbl}
          </g>`;
        }).join('')}
      </svg>` : '';
    const progressLine = partial ? `
      <div style="position:absolute;left:0;right:0;bottom:14px;display:flex;justify-content:center">
        <span class="badge acc" style="font-size:12px;padding:6px 14px">
          <span class="mini-spinner"></span>&nbsp; ${esc(detail || 'Measuring…')}
        </span>
      </div>` : '';
    const emptyNote = (!partial && !entries.length) ? `
      <div class="mgr-note" style="position:absolute;left:10%;right:10%;bottom:20px;text-align:center">
        Nothing measurable here — the folder may be empty, or macOS is guarding it.
        For protected locations (iCloud Drive, other Library areas) grant LcinoCare's host app
        <b>Full Disk Access</b> in System Settings → Privacy &amp; Security.
      </div>` : '';
    const smallNote = (!partial && entries.length && !top.length) ? `
      <div class="mgr-note" style="max-width:420px;text-align:center">
        ${sl.cloud ? `<b>${esc(sl.name)} takes almost no space on this Mac.</b><br>Its files are small or stay online until you open them.`
          : '<b>Nothing here is larger than 1 MB.</b>'}
      </div>` : '';
    const cloudNote = (!partial && sl.cloud && top.length) ? `
      <div class="mgr-note" style="margin-top:14px">
        Only files stored on this Mac are counted; online-only files take no space here.
        To free space and keep the file in the cloud, right-click it in Finder and choose <b>Remove Download</b> (some apps call it <b>Free Up Space</b> or <b>Make online-only</b>). Deleting a file removes it from the cloud too.
      </div>` : '';
    const residentsCard = partial || !top.length ? '' : `
      <div class="card" style="margin-top:14px">
        <h3>Biggest residents</h3>
        <div class="sub">Open a folder to see what is inside it, or show it in Finder.</div>
        ${top.slice(0, 12).map((e, i) => `
          <div class="row">
            ${Icons.icon(e.isDir ? 'clutter' : 'files', 26)}
            <div class="info"><div class="name">${esc(e.name)}</div><div class="path">${esc(shortPath(e.path))}</div></div>
            <div class="size">${fmtBytes(e.sizeBytes)}</div>
            ${e.isDir ? `<button class="btn small" data-sl-open="${i}" aria-label="Open ${esc(e.name)}">Open</button>` : ''}
            <button class="btn small${e.isDir ? ' ghost' : ''}" data-reveal="${esc(e.path)}">Show</button>
          </div>`).join('')}
      </div>`;
    view.innerHTML = `
      ${head()}
      <div class="clutter-stage" id="clutter-stage">${svg}${progressLine}${emptyNote}${smallNote}</div>
      ${cloudNote}${residentsCard}`;
    wireHead();
    view.querySelectorAll('[data-sl-open]').forEach((b) => b.onclick = () => slOpen(top[+b.dataset.slOpen]));
    view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = () => window.lcino.reveal(b.dataset.reveal));
    const stage = $('#clutter-stage');
    stage.querySelectorAll('.bubble').forEach((g) => {
      g.addEventListener('click', (ev) => {
        stage.querySelector('.bubble-pop')?.remove();
        const rect = stage.getBoundingClientRect();
        const entry = top.find((e) => e.path === g.dataset.path);
        const pop = document.createElement('div');
        pop.className = 'bubble-pop';
        pop.style.left = `${Math.min(rect.width - 330, Math.max(8, ev.clientX - rect.left + 12))}px`;
        pop.style.top = `${Math.max(8, ev.clientY - rect.top - 10)}px`;
        pop.innerHTML = `
          <div class="bp-name">${esc(g.dataset.name)}</div>
          <div class="bp-path" title="${esc(g.dataset.path)}">${esc(shortPath(g.dataset.path))}</div>
          <div class="bp-size">${fmtBytes(parseInt(g.dataset.size, 10))}</div>
          <div style="margin-top:8px;display:flex;gap:6px">
            ${entry?.isDir ? '<button class="btn small" id="bp-open">Open</button>' : ''}
            <button class="btn small${entry?.isDir ? ' ghost' : ''}" id="bp-reveal">Show in Finder</button>
            <button class="btn small ghost" id="bp-close">Close</button>
          </div>`;
        stage.appendChild(pop);
        if ($('#bp-open')) $('#bp-open').onclick = () => slOpen(entry);
        $('#bp-reveal').onclick = () => window.lcino.reveal(g.dataset.path);
        $('#bp-close').onclick = () => pop.remove();
      });
    });
  };

  if (slMaps.has(sl.root)) { drawMap(slMaps.get(sl.root)); return; }

  // Fresh mapping: draw bubbles progressively as sizes arrive — no blocking
  // overlay, the rest of the app stays usable while ~/Library etc. measure.
  clutterPartial = [];
  view.innerHTML = `
    ${head()}
    <div class="clutter-stage" id="clutter-stage">
      <div style="display:flex;flex-direction:column;align-items:center;gap:12px">
        <div class="spinner"></div>
        <div style="color:var(--text-2);font-size:12px" id="clutter-progress">Starting measurement…</div>
      </div>
    </div>`;
  wireHead();

  const off = window.lcino.onOverviewProgress((ev) => {
    if (currentView !== 'bubble' || run !== slRun || (ev.root ?? null) !== sl.root) return;
    if (ev.entry) {
      clutterPartial = [...clutterPartial.filter((x) => x.path !== ev.entry.path), ev.entry]
        .sort((a, b) => b.sizeBytes - a.sizeBytes);
    }
    const detail = ev.detail || 'Measuring…';
    if (clutterPartial.length >= 2) {
      drawMap(clutterPartial, { partial: true, detail });
    } else {
      const p = $('#clutter-progress');
      if (p) p.textContent = detail;
    }
  });

  const entries = sl.root ? await window.lcino.homeOverview(sl.root) : await window.lcino.homeOverview();
  off();
  if (run !== slRun) return; // another folder was opened meanwhile
  slMaps.set(sl.root, entries);
  if (currentView === 'bubble') drawMap(entries);
}

// ── duplicates view ───────────────────────────────────────────────────────

const DUP_HEAD = { icon: 'duplicates', title: 'Duplicates', desc: 'Files with exactly the same content in Documents, Desktop, Downloads, Movies and Pictures.' };

async function renderDuplicates() {
  const view = $('#view-duplicates');
  if (!state.dupes) {
    view.innerHTML = `
      <div class="page">
        <div class="page-body">
          ${clutterTabs('duplicates')}
          ${pageHead({ ...DUP_HEAD, disc: 0 })}
          <div class="list-card">
            <label class="list-row">
              <span class="lr-text"><b>Smallest file to compare</b><span>Smaller files are skipped. A lower number takes longer.</span></span>
              <span class="num-field"><input id="dup-min" type="number" value="10" min="1"> MB</span>
            </label>
          </div>
          <p class="footnote">Copies that apps keep for themselves are listed under Cleanup, in Duplicate Copies.</p>
        </div>
        ${pageFoot('Find duplicate files', 'A scan only looks. Nothing is removed until you choose it.', '<button class="mgr-done" id="dup-scan">Scan</button>')}
      </div>`;
    $('#dup-scan').onclick = async () => {
      const minSizeMB = Math.max(1, parseInt($('#dup-min').value, 10) || 10);
      $('#dup-scan').disabled = true;
      showWorkingPill('Collecting files…');
      const result = await window.lcino.findDuplicates({ minSizeMB });
      hideWorkingPill();
      state.dupes = result;
      if (currentView === 'duplicates') renderDuplicates();
    };
    return;
  }

  const { groups, wastedBytes } = state.dupes;
  const selectedItems = () => {
    const items = [];
    for (const g of groups) for (const p of g.duplicates) {
      if (state.selectedDupes.has(p)) items.push({ id: `dup-${p}`, path: p, sizeBytes: g.sizeBytes, processNames: [] });
    }
    return items;
  };

  const footText = () => {
    const items = selectedItems();
    return items.length ? [`${fmtBytes(items.reduce((s, i) => s + i.sizeBytes, 0))} selected`, `${items.length} cop${items.length > 1 ? 'ies' : 'y'}. The file marked Keep is never touched.`] : ['Nothing selected', 'Tick the copies you want to remove.'];
  };
  view.innerHTML = `
    <div class="page">
      <div class="page-body">
        ${clutterTabs('duplicates')}
        ${pageHead({ ...DUP_HEAD, big: fmtBytes(wastedBytes), sub: `in extra copies of ${groups.length} file${groups.length === 1 ? '' : 's'}`, disc: sumBytes(selectedItems()) })}
        ${groups.length ? groups.map((g) => `
          <div class="list-card dup">
            <div class="list-row item">
              <span class="lr-keep">Keep</span>
              <div class="lr-text"><b>${esc(baseName(g.keep))}</b><span class="one" title="${esc(tilt(g.keep))}">${esc(shortPath(g.keep))}</span></div>
              <div class="lr-size">${fmtBytes(g.sizeBytes)} each${g.confirmed ? '' : '<small>Likely the same; too large to compare fully</small>'}</div>
            </div>
            ${g.duplicates.map((p) => `
              <label class="list-row item">
                <span class="lr-check"><input type="checkbox" class="dup-check" data-path="${esc(p)}" aria-label="Select ${esc(baseName(p))}" ${state.selectedDupes.has(p) ? 'checked' : ''}></span>
                <span class="lr-text"><b>${esc(baseName(p))}</b><span class="one" title="${esc(tilt(p))}">${esc(shortPath(p))}</span></span>
                <button class="mi-sparkle" data-reveal="${esc(p)}" title="Show in Finder" aria-label="Show in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>
      ${ignoreBtn(p, baseName(p))}
              </label>`).join('')}
          </div>`).join('') : `<div class="blank">${MODS.tile('shield', 52)}<b>No duplicates found</b><span>Every file in your Documents, Desktop, Downloads, Movies and Pictures is unique.</span></div>`}
      </div>
      ${pageFoot(...footText(), `<button class="btn2 big" id="dup-rescan">New Scan</button>${groups.length ? `<button class="mgr-done" id="dup-clean" ${selectedItems().length ? '' : 'disabled'}>Move to Trash</button>` : ''}`)}
    </div>`;

  $('#dup-rescan') && ($('#dup-rescan').onclick = () => { state.dupes = null; renderDuplicates(); });
  view.querySelectorAll('.dup-check').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedDupes.add(cb.dataset.path);
      else state.selectedDupes.delete(cb.dataset.path);
      const [title, sub] = footText();
      view.querySelector('.foot-text').innerHTML = `<b>${title}</b><span>${sub}</span>`;
      $('#dup-clean').disabled = !selectedItems().length;
      LcinoDisc.set(sumBytes(selectedItems()));
    });
  });
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = (e) => { e.preventDefault(); window.lcino.reveal(b.dataset.reveal); });
  const dupCleanBtn = $('#dup-clean');
  if (dupCleanBtn) dupCleanBtn.onclick = () => {
    const items = selectedItems();
    if (!items.length) return toast('Select duplicates first', 'err');
    confirmClean(items);
  };
}

// ── ignore list ───────────────────────────────────────────────────────────
// The crossed-out eye on a row hides that item from every scan. The list
// itself is kept by the main process, which also refuses to remove what is on it.

const ignoreBtn = (paths, label) => `<button class="mi-sparkle" data-ignore="${esc(JSON.stringify([].concat(paths)))}" data-label="${esc(label)}" title="Ignore: never list this again" aria-label="Ignore ${esc(label)}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l16 16M9.600 6.200A9.800 9.800 0 0 1 12 5.900c5 0 8.200 4 9.300 6.100a14 14 0 0 1-2.600 3.400M6.400 7.800A14 14 0 0 0 2.700 12C3.800 14.100 7 18.100 12 18.100c1.600 0 3-.4 4.200-1M10 10a2.900 2.900 0 0 0 4 4.100"/></svg></button>`;

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-ignore]');
  if (!b) return;
  e.preventDefault();
  const paths = JSON.parse(b.dataset.ignore);
  const r = await window.lcino.ignoreAdd(paths, b.dataset.label);
  if (!r.ok) { toast(r.reason, 'err'); return; }
  applyIgnored(r, new Set(paths));
  toast(`${b.dataset.label} will not be listed again. To undo, open Ignore List in My Tools.`);
  VIEWS[currentView].render();
});

// Take ignored items off the pages that are already filled.
function applyIgnored(r, paths) {
  if (r.scan) state.scan = r.scan;
  for (const set of [state.selectedClean, state.selectedFiles, state.selectedDupes, dl.selected, lo.selected]) paths.forEach((p) => set.delete(p));
  const keep = (i) => !paths.has(i.path);
  if (dl.items) dl.items = dl.items.filter(keep);
  if (lo.items) lo.items = lo.items.filter(keep);
  for (const f of Object.values(FINDERS)) {
    if (!f.data) continue;
    f.data.items = f.data.items.filter((i) => !i.files.length || !i.files.every((x) => paths.has(x.path)));
    f.selected = new Set([...f.selected].filter((id) => f.data.items.some((i) => i.id === id)));
  }
  if (state.dupes) {
    const groups = state.dupes.groups.map((g) => ({ ...g, duplicates: g.duplicates.filter((p) => !paths.has(p)) })).filter((g) => g.duplicates.length);
    state.dupes = { ...state.dupes, groups, wastedBytes: groups.reduce((s, g) => s + g.sizeBytes * g.duplicates.length, 0) };
  }
}

// A folder may hold many listed items, so everything is looked up again.
function forgetFound() {
  dl.items = null; lo.items = null; state.dupes = null; si.groups = null;
  for (const f of Object.values(FINDERS)) f.data = null;
}

async function renderIgnoreList() {
  const view = $('#view-ignore-list');
  const items = await window.lcino.ignoreList();
  if (currentView !== 'ignore-list') return;
  keepScroll(view, () => {
    view.innerHTML = toolPage({
      tabs: pageTabs(PROTECT_TABS, 'ignore-list', 'data-open-view'),
      head: { icon: 'protected', title: 'Ignore List', desc: 'Files and folders you never want to see in a scan. LcinoCare does not list them and does not remove them. Shredder and Privacy Items still work on what you pick there.', big: String(items.length), sub: `item${items.length === 1 ? '' : 's'} ignored`, disc: 0 },
      body: items.length ? listCard(items.map((i) => `
        <div class="mgr-item">
          ${mgrTile(i.label)}
          <div class="mi-info"><div class="mi-name">${esc(i.label)}</div><div class="mi-sub" title="${esc(i.paths.map(tilt).join('\n'))}">${esc(shortPath(i.paths[0], 70))}${i.paths.length > 1 ? ` and ${i.paths.length - 1} more` : ''} · since ${fmtDate(i.at)}</div></div>
          <button class="mi-sparkle" data-reveal="${esc(i.paths[0])}" title="Show in Finder" aria-label="Show in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>
          <button class="btn2" data-unignore="${esc(i.id)}" aria-label="Stop ignoring ${esc(i.label)}">Remove</button>
        </div>`).join('')) : toolBlank('Nothing is ignored', 'Click the crossed-out eye next to an item in a scan, or add a file or folder here.'),
      info: 'Add something yourself', note: 'A folder covers everything inside it.',
      button: '<button class="mgr-done" id="ig-add">Add…</button>'
    });
  });
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = () => window.lcino.reveal(b.dataset.reveal));
  view.querySelectorAll('[data-unignore]').forEach((b) => b.onclick = async () => {
    const r = await window.lcino.ignoreRemove(b.dataset.unignore);
    if (!r.ok) { toast(r.reason, 'err'); return; }
    forgetFound();
    toast('Removed from the list. The next scan can show it again.');
    renderIgnoreList();
  });
  $('#ig-add').onclick = async () => {
    const r = await window.lcino.ignoreChoose();
    if (r.canceled) return;
    if (!r.ok) toast(r.reason, 'err');
    if (r.scan) state.scan = r.scan;
    forgetFound();
    renderIgnoreList();
  };
}

// ── large files view ──────────────────────────────────────────────────────

const FILE_AGES = [{ months: 0, label: 'Any time' }, { months: 6, label: '6 months' }, { months: 12, label: '1 year' }, { months: 24, label: '2 years' }];

async function renderFiles() {
  const view = $('#view-files');
  const head = { icon: 'files', title: 'Large & Old Files', desc: 'The biggest files in your home folder, and the ones you have not used for a long time. Check a file in Finder before you remove it.' };
  if (!state.scan) {
    view.innerHTML = `<div class="page"><div class="page-body">${clutterTabs('files')}${pageHead({ ...head, disc: 0 })}</div>${pageFoot('No scan yet', 'A scan only looks. Nothing is removed until you choose it.', '<button class="mgr-done" id="empty-scan-btn">Scan</button>')}</div>`;
    bindScanButton(view);
    return;
  }
  const threshold = state.filesThresholdMB;
  const age = FILE_AGES.find((a) => a.months === state.filesAge) || FILE_AGES[0];
  const before = Date.now() - age.months * 30.44 * 86400000;
  const files = state.scan.largeFiles.filter((f) => f.sizeBytes >= threshold * 1e6 && (!age.months || f.usedMs < before));
  const chosen = () => files.filter((f) => state.selectedFiles.has(f.path));
  const footText = () => {
    const sel = chosen();
    return sel.length ? [`${fmtBytes(sel.reduce((s, f) => s + f.sizeBytes, 0))} selected`, `${sel.length} file${sel.length > 1 ? 's' : ''}. ${TRASH_NOTE}`] : ['Nothing selected', 'Tick the files you no longer need.'];
  };

  keepScroll(view, () => {
    view.innerHTML = `
      <div class="page">
        <div class="page-body">
          ${clutterTabs('files')}
          ${pageHead({ ...head, big: fmtBytes(files.reduce((s, f) => s + f.sizeBytes, 0)), sub: `in ${files.length} file${files.length === 1 ? '' : 's'}`, disc: sumBytes(chosen()) })}
          <div class="kind-head"><h2>Files over ${threshold} MB${age.months ? `, not used for ${age.label}` : ''}</h2><label class="num-field">At least <input id="files-threshold" type="number" value="${threshold}" min="10"> MB</label></div>
          <div class="chips" role="group" aria-label="Not used for"><span class="chips-label">Not used for</span>${FILE_AGES.map((a) => `<button class="chip-btn" data-age="${a.months}" aria-pressed="${a === age}">${a.label}</button>`).join('')}</div>
          <p class="footnote">The date is when a file was last opened, changed or added, whichever is newest. macOS does not record every opening, so look at a file before you remove it.</p>
          ${files.length ? `<div class="list-card">${files.map((f) => `
            <label class="list-row item">
              <span class="lr-check"><input type="checkbox" class="file-check" data-path="${esc(f.path)}" aria-label="Select ${esc(baseName(f.path))}" ${state.selectedFiles.has(f.path) ? 'checked' : ''}></span>
              <span class="lr-text"><b class="one">${esc(baseName(f.path))}</b><span class="one" title="${esc(tilt(f.path))}">${esc(shortPath(f.path, 70))}</span></span>
              <span class="lr-date" title="${f.openedMs ? `Opened ${fmtDate(f.openedMs)}` : 'No record of it being opened'} · Changed ${fmtDate(f.mtimeMs)}">${fmtDate(f.usedMs)}</span>
              <button class="mi-sparkle" data-reveal="${esc(f.path)}" title="Show in Finder" aria-label="Show in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>
      ${ignoreBtn(f.path, baseName(f.path))}
              <span class="lr-size">${fmtBytes(f.sizeBytes)}</span>
            </label>`).join('')}</div>` : `<div class="blank">${MODS.tile('shield', 52)}<b>Nothing here</b><span>${age.months ? `No file over ${threshold} MB has been unused for ${age.label}.` : `No file is over ${threshold} MB.`}</span></div>`}
        </div>
        ${pageFoot(...footText(), `<button class="mgr-done" id="files-clean" ${chosen().length ? '' : 'disabled'}>Move to Trash</button>`)}
      </div>`;
  });

  const refresh = () => {
    const [title, sub] = footText();
    view.querySelector('.foot-text').innerHTML = `<b>${title}</b><span>${sub}</span>`;
    $('#files-clean').disabled = !chosen().length;
    LcinoDisc.set(sumBytes(chosen()));
  };
  view.querySelectorAll('.file-check').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedFiles.add(cb.dataset.path);
      else state.selectedFiles.delete(cb.dataset.path);
      refresh();
    });
  });
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = (e) => { e.preventDefault(); window.lcino.reveal(b.dataset.reveal); });
  $('#files-threshold').addEventListener('change', (e) => {
    state.filesThresholdMB = Math.max(10, parseInt(e.target.value, 10) || 10); // the scan lists nothing smaller
    renderFiles();
  });
  view.querySelectorAll('[data-age]').forEach((b) => b.onclick = () => { state.filesAge = Number(b.dataset.age); renderFiles(); });
  $('#files-clean').onclick = () => {
    const items = files.filter((f) => state.selectedFiles.has(f.path))
      .map((f) => ({ id: `file-${f.path}`, path: f.path, sizeBytes: f.sizeBytes, processNames: [] }));
    if (!items.length) return toast('Select files first', 'err');
    confirmClean(items);
  };
}

// ── apps view ─────────────────────────────────────────────────────────────

function appInitialTile(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
  const hue = h % 360;
  return `<span class="app-ico" style="background:linear-gradient(145deg, hsl(${hue} 78% 62%), hsl(${(hue + 24) % 360} 74% 44%))">${esc(name.charAt(0).toUpperCase())}</span>`;
}

const APP_SORTS = { name: 'Name', size: 'Size', date: 'Install Date', used: 'Last Opened' };
// macOS has no opening date for many apps, so that is said and not guessed.
const appUsedText = (a) => (a.running ? 'Open now' : a.openedMs ? `Last opened ${fmtDate(a.openedMs)}` : a.seenMs ? `No opening date, last sign of use ${fmtDate(a.seenMs)}` : '');

// Vendor name from a bundle id: "com.google.Chrome" → "Google".
const VENDOR_NAMES = { apple: 'Apple', google: 'Google', microsoft: 'Microsoft', adobe: 'Adobe', jetbrains: 'JetBrains', mozilla: 'Mozilla', anthropic: 'Anthropic' };
const BUNDLE_TLDS = new Set(['com', 'org', 'net', 'io', 'app', 'dev', 'co', 'me', 'ai', 'us', 'de', 'uk', 'ru', 'cn', 'jp']);
function appVendor(a) {
  if (!a || !a.bundleId) return null;
  const parts = a.bundleId.split('.');
  const raw = (BUNDLE_TLDS.has(parts[0].toLowerCase()) && parts[1] ? parts[1] : parts[0]).toLowerCase();
  if (!raw) return null;
  return VENDOR_NAMES[raw] || raw.charAt(0).toUpperCase() + raw.slice(1);
}

async function renderApps() {
  const view = $('#view-apps');
  if (!state.apps) {
    view.innerHTML = '<div class="card empty"><div class="spinner"></div><div style="margin-top:10px">Loading app inventory…</div></div>';
    state.apps = await window.lcino.listApps();
    renderApps();
    return;
  }
  const insp = state.inspected;
  state.appUsage = state.apps.some((x) => 'unused' in x);
  view.innerHTML = `
    <div class="card">
      <div class="apps-head">
        <h3>Installed applications — ${state.apps.length}</h3>
        <button class="mgr-select" id="apps-sort">Sort by: <b>${APP_SORTS[state.appSort || 'name']}</b> <svg width="10" height="7" viewBox="0 0 10 7"><path d="M1 1.5l4 4 4-4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg></button>
      </div>
      <div class="sub">Icons, sizes and install dates load in as they are measured. Click <b>Inspect</b> to see whether an app is running and every leftover it left in Library folders.</div>
      <div class="apps-layout">
      <nav class="apps-filters" id="apps-filters"></nav>
      <div id="app-list">
        ${state.apps.map((a) => `
          <div class="app-row" data-app="${esc(a.path)}">
            ${appInitialTile(a.name)}
            <div class="info">
              <div class="app-name">${esc(a.name)} <span class="app-ver" data-ver="${esc(a.path)}"></span></div>
              <div class="path"><span class="loc-badge">${esc(a.location)}</span> <span class="app-added" data-added="${esc(a.path)}" style="color:var(--text-3);font-size:11px"></span> <span class="app-used" data-used="${esc(a.path)}">${a.seenMs || a.running ? `· ${appUsedText(a)}` : ''}</span></div>
            </div>
            <div class="size" data-size="${esc(a.path)}"><span class="skel" style="width:52px"></span></div>
            <button class="btn small" data-inspect="${esc(a.path)}">Inspect</button>
          </div>`).join('')}
        <div class="blank hidden" id="apps-none">${MODS.tile('shield', 52)}<b>No unused apps</b><span>Every app here was opened, or showed signs of use, in the last 6 months.</span></div>
      </div>
      </div>
    </div>
    <div id="inspect-holder">${insp ? inspectHtml(insp) : ''}</div>
  `;

  // Sort cycles Name → Size → Date. Rows are reordered in place, so icons and
  // sizes that already loaded stay put; sizes/dates still loading sort last.
  const sortRows = () => {
    const key = state.appSort || 'name';
    const list = $('#app-list');
    if (!list) return;
    const byPath = new Map(state.apps.map((a) => [a.path, a]));
    const rows = [...list.querySelectorAll('.app-row')];
    const val = (row) => byPath.get(row.dataset.app) || {};
    rows.sort((ra, rb) => {
      const a = val(ra), b = val(rb);
      if (key === 'size') return (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1);
      if (key === 'date') return (b.addedMs ?? -1) - (a.addedMs ?? -1);
      if (key === 'used') return (a.running - b.running) || (a.seenMs ?? Infinity) - (b.seenMs ?? Infinity); // longest ago first
      return String(a.name).localeCompare(String(b.name));
    });
    rows.forEach((r) => list.appendChild(r));
  };
  const wireAppSort = () => wireDropdown($('#apps-sort'), APP_SORTS, state.appSort || 'name', (key) => {
    state.appSort = key;
    $('#apps-sort b').textContent = APP_SORTS[key];
    sortRows();
    wireAppSort(); // re-tick the new choice
  });
  wireAppSort();
  sortRows();

  // Left-hand filters (like the Uninstaller's sidebar): every app, or grouped
  // by store, vendor and install location. Store and vendor fill in once the
  // metadata pass has read each app's bundle id and App Store receipt.
  const filter = () => state.appFilter || 'all';
  const matches = (a, f) => {
    if (f === 'all') return true;
    if (f === 'unused') return !!a.unused;
    const [kind, val] = f.split(':');
    if (kind === 'store') return val === 'mas' ? a.appStore === true : a.appStore === false;
    if (kind === 'vendor') return appVendor(a) === val;
    if (kind === 'loc') return a.location === val;
    return true;
  };
  const applyFilter = () => {
    const byPath = new Map(state.apps.map((a) => [a.path, a]));
    $('#app-list').querySelectorAll('.app-row').forEach((row) => {
      row.classList.toggle('hidden', !matches(byPath.get(row.dataset.app) || {}, filter()));
    });
    $('#apps-none').classList.toggle('hidden', !(filter() === 'unused' && state.appUsage && !state.apps.some((a) => a.unused)));
  };
  const renderFilters = (ready) => {
    const nav = $('#apps-filters');
    if (!nav) return;
    const count = (f) => state.apps.filter((a) => matches(a, f)).length;
    const item = (f, label) => {
      const n = count(f);
      return n ? `<button class="af-item ${filter() === f ? 'active' : ''}" data-filter="${esc(f)}"><span>${esc(label)}</span><span class="af-count">${n}</span></button>` : '';
    };
    const vendors = [...new Set(state.apps.map(appVendor).filter(Boolean))]
      .map((v) => ({ v, n: count(`vendor:${v}`) }))
      .sort((x, y) => y.n - x.n || x.v.localeCompare(y.v));
    const locations = [...new Set(state.apps.map((a) => a.location).filter(Boolean))];
    nav.innerHTML = `
      ${item('all', 'All Applications')}
      ${state.appUsage ? `<button class="af-item ${filter() === 'unused' ? 'active' : ''}" data-filter="unused" title="Not opened for 6 months"><span>Unused 6 Months</span><span class="af-count">${count('unused')}</span></button>` : ''}
      <div class="af-head">Stores</div>
      ${ready ? item('store:mas', 'App Store') + item('store:other', 'Other') : '<div class="af-wait">Reading…</div>'}
      <div class="af-head">Vendors</div>
      ${ready ? vendors.map(({ v }) => item(`vendor:${v}`, v)).join('') : '<div class="af-wait">Reading…</div>'}
      <div class="af-head">Location</div>
      ${locations.map((l) => item(`loc:${l}`, l)).join('')}`;
    nav.querySelectorAll('[data-filter]').forEach((b) => b.onclick = () => {
      state.appFilter = b.dataset.filter;
      renderFilters(ready);
      applyFilter();
    });
  };
  renderFilters(false);
  applyFilter();

  let metaReady = false;
  window.lcino.appsUsage().then((list) => {
    const byPath = new Map(list.map((u) => [u.path, u]));
    for (const a of state.apps) Object.assign(a, byPath.get(a.path));
    state.appUsage = true;
    if (currentView !== 'apps' || !$('#apps-none')) return;
    view.querySelectorAll('[data-used]').forEach((el) => {
      const text = appUsedText(byPath.get(el.dataset.used) || {});
      el.textContent = text ? `· ${text}` : '';
    });
    if (state.appSort === 'used') sortRows();
    renderFilters(metaReady);
    applyFilter();
  }).catch(() => { /* the list works without it */ });

  // Inspect works right away — it no longer waits for every size to load.
  view.querySelectorAll('[data-inspect]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true; b.textContent = 'Measuring…';
      state.inspected = await window.lcino.inspectApp(b.dataset.inspect);
      renderApps();
      const holder = $('#inspect-holder');
      if (holder) holder.scrollIntoView({ behavior: 'smooth' });
    };
  });

  // 1) fast metadata: real icon, version, install date (parallel, gentle)
  const metaJobs = [...state.apps];
  const metaWorkers = Array.from({ length: 5 }, async () => {
    while (metaJobs.length) {
      const app = metaJobs.shift();
      if (!app || currentView !== 'apps') return;
      try {
        const meta = await window.lcino.appMeta(app.path);
        const row = view.querySelector(`.app-row[data-app="${CSS.escape(app.path)}"]`);
        if (!row) continue;
        if (meta.icon) {
          const ico = row.querySelector('.app-ico');
          if (ico) {
            // The real icon replaces the coloured letter tile entirely — no tile behind it.
            ico.removeAttribute('style');
            ico.classList.add('has-img');
            ico.innerHTML = `<img src="${meta.icon}" alt="">`;
          }
        }
        if (meta.version) {
          const ver = row.querySelector(`[data-ver="${CSS.escape(app.path)}"]`);
          if (ver) ver.textContent = `v${meta.version}`;
        }
        app.bundleId = meta.bundleId || null;
        app.appStore = !!meta.appStore;
        if (meta.addedMs) {
          app.addedMs = meta.addedMs;
          const added = row.querySelector(`[data-added="${CSS.escape(app.path)}"]`);
          if (added) added.textContent = `· Added ${fmtDate(meta.addedMs)}`;
        }
      } catch { /* skip */ }
    }
  });
  await Promise.all(metaWorkers);
  if (state.appSort === 'date') sortRows();
  metaReady = true;
  if (currentView === 'apps') { renderFilters(true); applyFilter(); }

  // 2) sizes (du — slower, fills in progressively)
  const sizeJobs = [...state.apps];
  const sizeWorkers = Array.from({ length: 4 }, async () => {
    while (sizeJobs.length) {
      const app = sizeJobs.shift();
      if (!app || currentView !== 'apps') return;
      try {
        const sizeBytes = await window.lcino.appSize(app.path);
        if (sizeBytes == null) continue;
        app.sizeBytes = sizeBytes;
        const cell = view.querySelector(`[data-size="${CSS.escape(app.path)}"]`);
        if (cell) cell.textContent = fmtBytes(sizeBytes);
      } catch { /* skip */ }
    }
  });
  await Promise.all(sizeWorkers);
  if (state.appSort === 'size') sortRows();

  const bindInspect = () => {
    const holder = $('#inspect-holder');
    if (!holder) return;
    holder.querySelectorAll('.leftover-check').forEach((cb) => {
      cb.addEventListener('change', () => {});
    });
    const btn = holder.querySelector('#uninstall-btn');
    if (btn) btn.onclick = () => {
      const insp2 = state.inspected;
      const checked = [...holder.querySelectorAll('.leftover-check:checked')].map((cb) => cb.dataset.path);
      const allPaths = [insp2.path, ...checked];
      if (insp2.running) return toast(`Quit ${insp2.name} first — it is running right now.`, 'err');
      showModal({
        title: `Uninstall ${insp2.name}?`,
        bodyHtml: `The app <b>${esc(insp2.name)}</b>${insp2.sizeBytes ? ` (${fmtBytes(insp2.sizeBytes)})` : ''} and <b>${checked.length} leftover${checked.length === 1 ? '' : 's'}</b> will be moved to the Trash. Recoverable via Finder → Put Back.`,
        confirmText: 'Uninstall',
        danger: true,
        onConfirm: async () => {
          const leftovers = checked.map((p) => ({ path: p, sizeBytes: 0 }));
          const { appRemoved, results } = await window.lcino.uninstallApp({ appPath: insp2.path, leftovers });
          const failed = results.filter((r) => !r.ok);
          if (!appRemoved) {
            toast(`${insp2.name} was not uninstalled, nothing was moved. ${failed[0].reason}`, 'err');
            return;
          }
          if (failed.length) toast(`${insp2.name} uninstalled, ${failed.length} leftover${failed.length === 1 ? '' : 's'} skipped (${failed[0].reason})`, 'err');
          else toast(`${insp2.name} uninstalled ✓`);
          state.inspected = null;
          state.apps = await window.lcino.listApps();
          renderApps();
        }
      });
    };
  };
  bindInspect();
}

function inspectHtml(insp) {
  const headIcon = insp.icon
    ? `<span class="app-ico has-img"><img src="${insp.icon}" alt=""></span>`
    : appInitialTile(insp.name || 'App');
  const kept = insp.kept || [];
  const keptBytes = kept.reduce((s, k) => s + k.sizeBytes, 0);
  return `
    <div class="card">
      <h3 style="gap:10px">${headIcon} ${esc(insp.name)} ${insp.version ? `<span style="color:var(--text-3);font-weight:400">v${esc(insp.version)}</span>` : ''}</h3>
      <div class="inspect">
        <div class="kv"><b>Bundle ID</b><span>${esc(insp.bundleId || 'unknown')}</span></div>
        <div class="kv"><b>Size</b><span>${fmtBytes(insp.sizeBytes)}</span></div>
        ${keptBytes ? `<div class="kv"><b>App data</b><span>${fmtBytes(keptBytes)}</span></div>` : ''}
        <div class="kv"><b>Running</b><span>${insp.running ? '⚠ Yes — quit before uninstalling' : 'No'}</span></div>
        <div class="kv"><b>Path</b><span>${esc(tilt(insp.path))}</span></div>
      </div>
      <h3 style="margin-bottom:6px">Leftovers in Library</h3>
      ${insp.leftovers.length ? insp.leftovers.map((l) => `
        <div class="row">
          <input type="checkbox" class="leftover-check" data-path="${esc(l.path)}" checked ${l.caution ? 'title="May contain user data"' : ''}>
          <div class="info">
            <div class="name">${esc(baseName(l.path))} ${l.caution ? '<span class="badge review">may hold user data</span>' : ''}</div>
            <div class="path path-link" data-reveal="${esc(l.path)}" title="Click to open in Finder">${esc(shortPath(l.path))}</div>
          </div>
          <div class="size">${fmtBytes(l.sizeBytes)}</div>
          <button class="icon-btn" data-reveal="${esc(l.path)}" title="Show in Finder">${Icons.glyph('folder', 15, 'currentColor')}</button>
        </div>`).join('') : '<div class="m-note">No leftovers found — a clean app.</div>'}
      ${kept.length ? `
      <h3 style="margin:14px 0 4px">Data that stays on this Mac</h3>
      <div class="m-note">It can hold your chats and files, so LcinoCare does not remove it. Some folders are shared with other apps from the same maker. To free space, delete from inside the app.</div>
      ${kept.map((k) => `
        <div class="row">
          <div class="info">
            <div class="name">${esc(baseName(k.path))}</div>
            <div class="path path-link" data-reveal="${esc(k.path)}" title="Click to open in Finder">${esc(shortPath(k.path))}</div>
          </div>
          <div class="size">${fmtBytes(k.sizeBytes)}</div>
        </div>`).join('')}` : ''}
      <div style="display:flex;gap:8px;margin-top:12px">
        <button class="btn danger" id="uninstall-btn">Uninstall (to Trash)</button>
        <button class="btn" id="close-inspect">Close</button>
      </div>
    </div>`;
}

// ── speed view ────────────────────────────────────────────────────────────

async function renderSpeed() {
  const view = $('#view-speed');
  view.innerHTML = '<div class="card empty"><div class="spinner"></div></div>';
  const render = async () => {
    const { byCpu, byMem } = await window.lcino.listProcesses();
    const maxCpu = Math.max(0.1, ...byCpu.map((p) => p.cpu));
    const maxMem = Math.max(1, ...byMem.map((p) => p.rssBytes));
    const row = (p, metric) => {
      const pct = metric === 'cpu'
        ? Math.min(100, (p.cpu / maxCpu) * 100)
        : Math.min(100, (p.rssBytes / maxMem) * 100);
      return `
      <div class="proc-row">
        <div class="p-bg" style="width:${pct}%"></div>
        <div class="p-name" title="${esc(p.name)}">${esc(p.name)}${p.type === 'app' ? '' : ' · proc'}</div>
        <div class="p-val">${metric === 'cpu' ? p.cpu.toFixed(1) + '%' : fmtMem(p.rssBytes)}</div>
        <button class="btn small" data-quit-pids="${esc(p.pids.join(','))}" data-name="${esc(p.name)}">Quit</button>
      </div>`;
    };
    if (currentView !== 'speed') return;
    view.innerHTML = `
      <div class="speed-note">
        <b>The honest speed story:</b> macOS manages RAM expertly — "RAM boosting" apps are placebo.
        What actually slows a Mac down is a heavy app hogging CPU or memory. Find it below and quit it properly.
        System processes are never shown or touched.
      </div>
      <div class="card" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <div>
            <h3 style="margin-bottom:2px">Auto-refresh</h3>
            <div class="sub" style="margin:0">Live every 3 seconds while this view is open.</div>
          </div>
          <button class="btn small" id="speed-refresh">Refresh</button>
        </div>
      </div>
      <div class="speed-cols">
        <div class="card">
          <h3>Top CPU consumers</h3>
          <div class="sub">%CPU right now</div>
          ${byCpu.map((p) => row(p, 'cpu')).join('') || '<div class="m-note">All quiet.</div>'}
        </div>
        <div class="card">
          <h3>Top memory consumers</h3>
          <div class="sub">RAM held by each app (helpers merged)</div>
          ${byMem.map((p) => row(p, 'mem')).join('') || '<div class="m-note">All quiet.</div>'}
        </div>
      </div>`;
    view.querySelectorAll('[data-quit-pids]').forEach((b) => {
      b.onclick = () => {
        const pids = b.dataset.quitPids.split(',').map(Number).filter(Boolean);
        showModal({
          title: `Quit ${b.dataset.name}?`,
          bodyHtml: 'This sends a normal quit signal (same as ⌘Q). <b>Unsaved work in that app may be lost.</b>',
          confirmText: 'Quit',
          danger: true,
          onConfirm: async () => {
            await window.lcino.quitProcesses(pids);
            toast(`Quit signal sent to ${b.dataset.name}`);
            setTimeout(render, 700);
          }
        });
      };
    });
    $('#speed-refresh').onclick = render;
  };
  await render();
  state.speedTimer = setInterval(render, 3000);
}

// ── protected view ────────────────────────────────────────────────────────

// ── Battery Therapy ───────────────────────────────────────────────────────

const bt = { status: null, energy: null, run: 0 };
const BT_HEAD = { icon: 'battery', title: 'Battery Therapy' };

const forTime = (min) => {
  const h = Math.floor(min / 60);
  if (h >= 48) return `${Math.floor(h / 24)} days`;
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;
};

// The battery in the top panel, filled to its real charge.
function batteryArt(b) {
  const label = `${b.percent}% charged${b.charging ? ', charging' : ''}`;
  return `<div class="batt${b.charging ? ' charging' : ''}${b.percent <= 20 && !b.pluggedIn ? ' low' : ''}" role="img" aria-label="${label}"><div class="batt-body"><i style="--charge:${b.percent / 100}"></i><b>${b.percent}%</b></div><span class="batt-tip"></span></div>`;
}

const dayMs = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const dayText = (day) => new Date(dayMs(day)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// One line over time, used by Battery Therapy, Heat Check and Health Timeline.
// points: [{ at, v, tip }]; a pause longer than `gap` breaks the line; `bands`
// are shaded stretches [from, to]; `marks` are moments [{ at, tip }].
function lineChart({ points, low, high, tick, when, aria, gap = Infinity, bands = [], marks = [], from = points[0].at, to = points.at(-1).at }) {
  const W = 900, H = 170, L = 52, R = 18, T = 14, B = 28;
  const x = (at) => +(L + ((at - from) / Math.max(1, to - from)) * (W - L - R)).toFixed(1);
  const y = (v) => +(T + ((high - Math.min(high, Math.max(low, v))) / (high - low)) * (H - T - B)).toFixed(1);
  const runs = [];
  points.forEach((p, i) => { if (!i || p.at - points[i - 1].at > gap) runs.push([]); runs.at(-1).push(`${x(p.at)},${y(p.v)}`); });
  const dot = (p) => { const [cx, cy] = p.split(','); return `<circle class="t-dot" cx="${cx}" cy="${cy}" r="4"/>`; };
  return `
    <div class="list-card trend">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">
        ${bands.map(([a, b]) => `<rect class="t-slow" x="${x(a) - 3}" y="${T}" width="${(x(b) - x(a) + 6).toFixed(1)}" height="${H - T - B}" rx="3"/>`).join('')}
        ${[high, (high + low) / 2, low].map((v) => `<path class="t-grid" d="M${L} ${y(v)}H${W - R}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${tick(v)}</text>`).join('')}
        ${runs.map((r) => (r.length > 1 ? `<path class="t-area" d="M${r.join('L')}V${H - B}H${r[0].split(',')[0]}Z"/><path class="t-line" pathLength="1" d="M${r.join('L')}"/>` : '')).join('')}
        ${points.length <= 40 ? runs.flat().map(dot).join('') : runs.filter((r) => r.length === 1).flat().map(dot).join('')}
        ${points.length <= 400 ? points.map((p) => `<circle class="t-hit" cx="${x(p.at)}" cy="${y(p.v)}" r="9"><title>${esc(p.tip)}</title></circle>`).join('') : ''}
        ${marks.map((m) => `<g class="t-mark"><path d="M${x(m.at)} ${T}V${H - B}"/><circle cx="${x(m.at)}" cy="${T}" r="6"/><title>${esc(m.tip)}</title></g>`).join('')}
        <text x="${L}" y="${H - 6}">${when(from)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${when(to)}</text>
      </svg>
    </div>`;
}

function batteryTrend(history) {
  const head = '<div class="kind-head"><h2>Battery health over time</h2></div>';
  if (history.length < 2) {
    return `<section class="kind">${head}<p>${history.length ? `First reading noted: ${history[0].capacityPct}%. ` : ''}LcinoCare notes the battery's health once a day. The line starts here after the second day, and becomes useful after a few weeks.</p></section>`;
  }
  const first = history[0], last = history.at(-1);
  const low = Math.max(0, Math.floor((Math.min(...history.map((h) => h.capacityPct)) - 1) / 10) * 10);
  const diff = last.capacityPct - first.capacityPct;
  const step = Math.abs(diff) === 1 ? 'point' : 'points';
  const text = diff < 0 ? `Down ${-diff} ${step} since ${dayText(first.day)}.` : diff > 0 ? `Up ${diff} ${step} since ${dayText(first.day)}. macOS corrects this number now and then.` : `No change since ${dayText(first.day)}.`;
  return `
    <section class="kind">${head}<p>${text}</p>
      ${lineChart({ points: history.map((h) => ({ at: dayMs(h.day), v: h.capacityPct, tip: `${dayText(h.day)}: ${h.capacityPct}%${h.cycles != null ? `, ${h.cycles} cycles` : ''}` })), low, high: 100, tick: (v) => `${v}%`, when: (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), aria: `Battery health from ${first.capacityPct}% on ${dayText(first.day)} to ${last.capacityPct}% on ${dayText(last.day)}` })}
    </section>`;
}

const energyWait = (text) => listCard(`<div class="list-row"><div class="spinner small"></div><div class="lr-text"><span>${text}</span></div></div>`);
const energyPlain = (text) => listCard(`<div class="list-row"><div class="lr-text"><span>${text}</span></div></div>`);

// The apps that use the most energy now, each with a Quit button. Battery
// Therapy and Heat Check both show this list.
function energyAppsHtml(e, { title = 'Using the most energy now', text = 'Share of all energy the running programs use at this moment.' } = {}) {
  const top = e?.apps?.length ? Math.max(...e.apps.map((a) => a.share)) : 1;
  const apps = !e ? energyWait('Measuring for a few seconds…')
    : !e.ok ? energyPlain('macOS did not answer. Press Check Again.')
      : !e.apps.length ? energyPlain('No app stands out right now.')
        : listCard(e.apps.map((a, i) => `
          <div class="list-row">
            ${MODS.tile(a.isApp ? 'applications' : 'code', 34)}
            <div class="lr-text"><b>${esc(a.name)}</b><div class="bar"><i style="width:${Math.max(2, (a.share / top) * 100)}%"></i></div>${a.own ? '<span>This app. It uses almost nothing once you switch to another app.</span>' : a.isApp ? '' : '<span>A background tool, not an app with a window.</span>'}</div>
            <span class="lr-size">${a.share}%</span>
            <span class="bt-act">${a.pids.length ? `<button class="btn2" data-app-quit="${i}" aria-label="Quit ${esc(a.name)}">Quit</button>` : ''}</span>
          </div>`).join(''));
  return `<section class="kind"><div class="kind-head"><h2>${title}</h2></div><p>${text}${e?.ok ? ` macOS itself takes ${e.systemShare}%.` : ''}</p>${apps}</section>`;
}

const HC_APPS = { title: 'Heating it up the most now', text: 'All energy a Mac uses turns into heat. This is each app\'s share of it at this moment.' };

function wireAppQuit(root, e, after) {
  root.querySelectorAll('[data-app-quit]').forEach((el) => el.onclick = () => {
    const a = e.apps[+el.dataset.appQuit];
    showModal({
      title: `Quit ${a.name}?`,
      bodyHtml: 'The app is asked to close. <b>Save your work in it first: some apps close without asking.</b>',
      confirmText: 'Quit',
      danger: true,
      onConfirm: async () => {
        const r = await window.lcino.quitProcesses(a.pids);
        if (r.length && r.every((x) => !x.ok)) return toast(`${a.name} could not be closed`, 'err');
        toast(`${a.name} was asked to close`);
        setTimeout(after, 1500);
      }
    });
  });
}

function batteryEnergyHtml(e) {
  const awake = !e ? energyWait('Looking…')
    : !e.awakeKnown ? energyPlain('macOS did not answer. Press Check Again.')
      : !e.awake.length ? listCard(`<div class="list-row">${MODS.tile('shield', 34)}<div class="lr-text"><b>Nothing is</b><span>Your Mac can go to sleep when you leave it.</span></div></div>`)
        : listCard(e.awake.map((a) => `
          <div class="list-row">
            ${MODS.tile(a.command ? 'code' : 'login', 34)}
            <div class="lr-text"><b>${esc(a.name)}</b><span>${a.command ? 'A command that stops sleep. You, or an app you use, started it. It ends when that app or Terminal window closes.' : a.screen ? 'Keeps the screen on. Normal during a call or a video.' : 'Keeps the Mac awake. Normal while it is working or playing sound.'}</span></div>
            <span class="state">for ${forTime(a.minutes)}</span>
          </div>`).join(''));
  return `
    ${energyAppsHtml(e)}
    <section class="kind"><div class="kind-head"><h2>Keeping your Mac awake</h2></div>${awake}</section>`;
}

function drawBattery() {
  const view = $('#view-battery');
  const b = bt.status;
  let head = { ...BT_HEAD, desc: 'This Mac has no battery and runs on mains power. You can still see what uses the most energy.' };
  let top = '';
  if (!b.ok) {
    head.desc = 'How your battery is doing, and what uses it up.';
    top = listCard(`<div class="list-row">${MODS.tile('battery')}<div class="lr-text"><b>The battery could not be read</b><span>macOS did not answer. Press Check Again.</span></div></div>`);
  } else if (b.hasBattery) {
    const time = b.minutesLeft && b.charging !== null ? (b.charging ? `, full in about ${forTime(b.minutesLeft)}` : !b.pluggedIn ? `, about ${forTime(b.minutesLeft)} left` : '') : '';
    const using = !b.pluggedIn && b.watts < 0 ? ` Using ${Math.abs(b.watts).toFixed(1)} W.` : '';
    head.desc = `${b.charging ? 'Charging' : b.pluggedIn ? 'Plugged in, not charging' : 'On battery'}${time}.${using}`;
    if (b.capacityPct != null) Object.assign(head, { big: `${b.capacityPct}%`, sub: 'of its original capacity' });
    if (b.percent != null) head.art = batteryArt(b);
    const chip = { good: 'good', look: 'warn', act: 'bad', info: '' };
    const icon = { health: 'battery', cycles: 'undo', heat: 'activity', full: 'login', lowpower: 'performance' };
    top = listCard(b.advice.map((a) => `
      <div class="list-row">
        ${MODS.tile(icon[a.id])}
        <div class="lr-text"><b>${esc(a.title)}</b><span>${esc(a.detail)}</span></div>
        <span class="state ${chip[a.status]}">${esc(a.value)}</span>
        ${a.url ? `<button class="btn2" data-bt-url="${esc(a.url)}">Open Settings</button>` : ''}
      </div>`).join('')) + batteryTrend(b.history);
  }
  view.innerHTML = toolPage({
    head, body: `${top}<div class="bt-energy">${batteryEnergyHtml(bt.energy)}</div>`,
    info: 'This page only looks', note: 'An app closes only when you press Quit next to it.',
    button: `<button class="mgr-done" id="bt-again"${bt.energy ? '' : ' disabled'}>Check Again</button>`
  });
  $('#bt-again').onclick = renderBattery;
  view.querySelectorAll('[data-bt-url]').forEach((el) => el.onclick = () => window.lcino.openExternal(el.dataset.btUrl));
  if (bt.energy) wireAppQuit(view, bt.energy, () => { if (currentView === 'battery') renderBattery(); });
}

async function renderBattery() {
  const run = ++bt.run;
  const mine = () => run === bt.run && currentView === 'battery';
  bt.energy = null;
  if (!bt.status) $('#view-battery').innerHTML = toolWait('', { ...BT_HEAD, desc: 'How your battery is doing, and what uses it up.' }, 'Reading the battery…');
  else drawBattery();
  const energy = window.lcino.batteryEnergy().catch(() => ({ ok: false, apps: [], awake: [] }));
  const status = await window.lcino.batteryStatus().catch(() => ({ ok: false }));
  if (!mine()) return;
  bt.status = status;
  drawBattery();
  const e = await energy;
  if (!mine()) return;
  bt.energy = e;
  keepScroll($('#view-battery'), drawBattery);
}

// ── SSD Health ────────────────────────────────────────────────────────────

const SD_HEAD = { icon: 'drive', title: 'SSD Health', desc: 'How worn the drive inside your Mac is, and what writes to it.' };
let sdRun = 0;

// A chip in the top panel; the glow is the life that is left.
function chipArt(left) {
  return `<div class="chip-art" role="img" aria-label="${left}% of its life left"><i class="pins"></i><i class="pins side"></i><div class="chip-top"><i style="--life:${left / 100}"></i></div></div>`;
}

function dailyWrites(days, since) {
  const head = '<div class="kind-head"><h2>Written to the SSD each day</h2></div>';
  if (!days.length) {
    return `<section class="kind">${head}<p>LcinoCare started counting on ${dayText(since)}. The first bar appears tomorrow. After a week you also see how many years the drive lasts at your pace.</p></section>`;
  }
  const avg = days.reduce((s, d) => s + d.bytes, 0) / days.length;
  const most = Math.max(...days.map((d) => d.bytes));
  // over three months a bar stands for a week, or they get too thin to read
  const bars = days.length <= 92 ? days : Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => days.slice(i * 7, i * 7 + 7))
    .map((w) => ({ day: w[0].day, week: true, bytes: w.reduce((s, d) => s + d.bytes, 0) / w.length }));
  const max = Math.max(...bars.map((d) => d.bytes), 1);
  return `
    <section class="kind">${head}<p>${days.length > 1 ? `${fmtBytes(avg)} a day on average.` : `${fmtBytes(avg)} on ${dayText(days[0].day)}.`}</p>
      <div class="list-card day-bars">
        <div class="db-plot" role="img" aria-label="Between ${fmtBytes(Math.min(...days.map((d) => d.bytes)))} and ${fmtBytes(most)} written a day" style="gap:${bars.length > 45 ? 2 : 5}px">
          ${bars.map((d) => `<span title="${d.week ? 'Week of ' : ''}${dayText(d.day)}: ${fmtBytes(d.bytes)}${d.week ? ' a day' : ''}"><i style="height:${Math.max(2, (d.bytes / max) * 100)}%"></i></span>`).join('')}
        </div>
        <div class="db-axis"><span>${dayText(days[0].day)}</span>${days.length > 1 ? `<span>most in a day: ${fmtBytes(most)}</span><span>${dayText(days.at(-1).day)}</span>` : ''}</div>
      </div>
    </section>`;
}

async function renderSsd() {
  const view = $('#view-ssd');
  const run = ++sdRun;
  view.innerHTML = toolWait('', SD_HEAD, 'Asking the drive…');
  const [s, w] = await Promise.all([
    window.lcino.ssdStatus().catch(() => ({ ok: false })),
    window.lcino.ssdWrites().catch(() => ({ ok: false, apps: [] }))
  ]);
  if (run !== sdRun || currentView !== 'ssd') return;
  const button = '<button class="mgr-done" id="sd-again">Check Again</button>';
  const foot = { info: 'This page only looks', note: 'Nothing on the drive is changed.', button };
  if (!s.ok) {
    view.innerHTML = toolPage({ head: SD_HEAD, body: toolBlank('The drive did not answer', 'This Mac does not share the wear of its drive, or was busy for a moment.'), ...foot });
    $('#sd-again').onclick = renderSsd;
    return;
  }
  const chip = { good: 'good', look: 'warn', act: 'bad' };
  const icon = { life: 'drive', errors: 'shield', spare: 'tools', heat: 'activity', space: 'spacelens' };
  const top = Math.max(1, ...w.apps.map((a) => a.bytes));
  const left = Math.max(0, 100 - s.usedPct);
  view.innerHTML = toolPage({
    head: { ...SD_HEAD, big: `${left}%`, sub: 'of its planned life left', art: chipArt(left) },
    body: `
      ${listCard(s.advice.map((a, i) => `
        <div class="list-row">
          ${MODS.tile(icon[a.id])}
          <div class="lr-text"><b>${esc(a.title)}</b><span>${esc(a.detail)}</span></div>
          <span class="state ${chip[a.status]}">${esc(a.value)}</span>
          ${a.fix ? `<button class="btn2" data-sd-fix="${i}">${esc(a.fix.label)}</button>` : ''}
        </div>`).join(''))}
      <section class="kind"><div class="kind-head"><h2>Since the drive was new</h2></div>
        <div class="list-card totals">
          <div><b>${fmtBytes(s.written)}</b><span>written</span></div>
          <div><b>${fmtBytes(s.read)}</b><span>read. Reading does not wear it.</span></div>
          <div><b>${s.hours.toLocaleString('en-US')} h</b><span>at work. Sleep and idle time hardly count.</span></div>
        </div>
      </section>
      ${dailyWrites(s.days, s.since)}
      <section class="kind"><div class="kind-head"><h2>Writing the most</h2></div><p>Since each app was opened, on all drives. Only apps running now are counted.</p>
        ${listCard(!w.ok || !w.apps.length ? `<div class="list-row"><div class="lr-text"><span>${w.ok ? 'No running app has written much.' : 'macOS did not answer. Press Check Again.'}</span></div></div>` : w.apps.map((a) => `
          <div class="list-row">
            ${MODS.tile(a.system ? 'smart' : a.isApp ? 'applications' : 'code', 34)}
            <div class="lr-text"><b>${esc(a.name)}</b><div class="bar"><i style="width:${Math.max(2, (a.bytes / top) * 100)}%"></i></div>${a.system ? '<span>Parts of macOS running for you, such as Spotlight, Photos and iCloud.</span>' : a.isApp ? '' : '<span>A background tool, not an app with a window.</span>'}</div>
            <span class="lr-size">${fmtBytes(a.bytes)}</span>
          </div>`).join(''))}
      </section>`,
    ...foot
  });
  $('#sd-again').onclick = renderSsd;
  view.querySelectorAll('[data-sd-fix]').forEach((el) => el.onclick = () => {
    const f = s.advice[+el.dataset.sdFix].fix;
    if (f.url) window.lcino.openExternal(f.url); else openView(f.view);
  });
}

// ── Heat Check ────────────────────────────────────────────────────────────

const HC_HEAD = { icon: 'heat', title: 'Heat Check', desc: 'How warm your Mac is, and whether heat slows it down.' };
let hcRun = 0;

// Turns as fast as the real fan does, just slower to the eye.
const fanArt = () => `<div class="fan-art" aria-hidden="true"><svg viewBox="0 0 100 100"><g class="fan-blades">${Array.from({ length: 11 }, (_, i) => `<path transform="rotate(${(i * 360) / 11} 50 50)" d="M47 40C47 26 55 12 70 9C63 18 57 29 55 41Z"/>`).join('')}</g><circle cx="50" cy="50" r="13"/><circle class="hub" cx="50" cy="50" r="6"/></svg></div>`;

const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function heatDay(s) {
  const all = s.chip === null ? s.history : [...s.history.filter((h) => h.at < s.at), { at: s.at, chip: s.chip, slowed: s.slowed || 0 }];
  if (s.chip === null && !all.length) return '';
  const head = '<div class="kind-head"><h2>Last 24 hours</h2></div>';
  if (all.length < 3) return `<section class="kind">${head}<p>LcinoCare notes the temperature every 5 minutes while it is open or in the menu bar. The line appears in about 10 minutes.</p></section>`;
  const high = Math.max(80, Math.ceil(Math.max(...all.map((h) => h.chip)) / 20) * 20);
  const GAP = 12 * 60000; // a longer pause: the Mac slept or LcinoCare was closed
  const slowRuns = [];
  all.forEach((h, i) => { if (!h.slowed) return; if (!i || !all[i - 1].slowed || h.at - all[i - 1].at > GAP) slowRuns.push([h.at, h.at]); slowRuns.at(-1)[1] = h.at; });
  const slow = all.filter((h) => h.slowed);
  const peak = all.reduce((a, b) => (b.chip > a.chip ? b : a));
  const slowText = slow.length ? ` Heat slowed the Mac down in ${slow.length} of ${all.length} readings, last at ${clock(slow.at(-1).at)}.` : ' Heat did not slow the Mac down in any reading.';
  return `
    <section class="kind">${head}<p>Hottest: ${Math.round(peak.chip)}°C at ${clock(peak.at)}.${slowText}</p>
      ${lineChart({ points: all.map((h) => ({ at: h.at, v: h.chip, tip: `${clock(h.at)}: ${Math.round(h.chip)}°C${h.slowed ? ', slowed by heat' : ''}` })), low: 20, high, tick: (v) => `${v}°`, when: clock, gap: GAP, bands: slowRuns, aria: `Chip temperature from ${clock(all[0].at)} to ${clock(all.at(-1).at)}` })}
    </section>`;
}

async function renderHeat() {
  const view = $('#view-heat');
  const run = ++hcRun;
  const mine = () => run === hcRun && currentView === 'heat';
  view.innerHTML = toolWait('', HC_HEAD, 'Reading the sensors…');
  const read = () => window.lcino.heatStatus().catch(() => ({ ok: false }));
  let s = await read();
  if (!mine()) return;
  const button = '<button class="mgr-done" id="hc-again">Check Again</button>';
  if (!s.ok) {
    view.innerHTML = toolPage({ head: HC_HEAD, body: toolBlank('The sensors did not answer', 'This Mac does not share its temperature, or was busy for a moment.'), info: 'This page only looks', note: 'Nothing on your Mac is changed.', button });
    $('#hc-again').onclick = renderHeat;
    return;
  }
  const chipClass = { good: 'good', look: 'warn', act: 'bad', info: '' };
  const icon = { speed: 'speed', chip: 'heat', fan: 'fan' };
  const rows = () => listCard(s.advice.map((a) => `
    <div class="list-row">
      ${MODS.tile(icon[a.id])}
      <div class="lr-text"><b>${esc(a.title)}</b><span>${esc(a.detail)}</span></div>
      <span class="state ${chipClass[a.status]}">${esc(a.value)}</span>
    </div>`).join(''));
  const watts = () => `${HC_HEAD.desc}${s.watts ? ` Using ${s.watts.toFixed(1)} W now.` : ''}`;
  view.innerHTML = toolPage({
    head: { ...HC_HEAD, desc: watts(), big: s.chip !== null ? `${Math.round(s.chip)}°C` : '', sub: 'on the chip now', art: s.fans?.length ? fanArt() : '' },
    body: `<div id="hc-rows">${rows()}</div><div id="hc-day">${heatDay(s)}</div><div id="hc-apps">${energyAppsHtml(null, HC_APPS)}</div>`,
    info: 'Updates by itself', note: 'An app closes only when you press Quit next to it.', button
  });
  $('#hc-again').onclick = renderHeat;

  const spin = () => {
    const blades = view.querySelector('.fan-blades');
    if (blades) blades.getAnimations().forEach((a) => a.updatePlaybackRate(Math.max(...s.fans.map((f) => f.rpm)) / 1000));
  };
  spin();

  const apps = async () => {
    const e = await window.lcino.batteryEnergy().catch(() => ({ ok: false, apps: [] }));
    if (!mine()) return;
    $('#hc-apps').innerHTML = energyAppsHtml(e, HC_APPS);
    wireAppQuit($('#hc-apps'), e, () => { if (mine()) apps(); });
  };
  let ticks = 0;
  let busy = false;
  const tick = async () => {
    if (busy || document.hidden) return;
    busy = true;
    const next = await read();
    busy = false;
    if (!mine() || !next.ok) return;
    s = next;
    const big = view.querySelector('.hero-num b');
    if (big && s.chip !== null) big.textContent = `${Math.round(s.chip)}°C`;
    view.querySelector('.hero-text p').textContent = watts();
    $('#hc-rows').innerHTML = rows();
    spin();
    if (++ticks % 10 === 0) { $('#hc-day').innerHTML = heatDay(s); apps(); }
  };
  state.heatTimer = setInterval(tick, 3000);
  apps();
}

// ── DMG Mover ─────────────────────────────────────────────────────────────

const DM_HEAD = { icon: 'move', title: 'DMG Mover', desc: 'DMGs you build on this Mac move to another drive by themselves, one folder per project.' };
const DM_WAITS = { 60: '1 hour', 1440: '1 day', 10080: '1 week' };
let dmRun = 0;

function dmWhen(i, s) {
  if (i.why === 'open') return 'Open right now, so it stays';
  if (i.why === 'new') return 'Just made, so it stays for now';
  if (!s.on) return `Made ${agoText(i.madeAt)}`;
  const left = i.moveAt - Date.now();
  if (left <= 0) return s.connected ? 'Moves at the next look, within half an hour' : `Waits for ${s.drive}`;
  const h = Math.ceil(left / 3600000);
  return `Moves in ${h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`}`;
}

async function renderDmg(quiet = false) {
  const view = $('#view-dmg-tool');
  const run = ++dmRun;
  if (quiet !== true) view.innerHTML = toolWait('', DM_HEAD, 'Looking for DMGs…');
  const s = await window.lcino.dmgStatus().catch(() => ({ ok: false }));
  if (run !== dmRun || currentView !== 'dmg-tool') return;
  if (!s.ok) { view.innerHTML = toolPage({ head: DM_HEAD, body: toolBlank('DMGs could not be read', 'Open this page again to retry.') }); return; }
  const total = s.found.reduce((n, i) => n + i.sizeBytes, 0);
  const free = s.found.filter((i) => !i.why);
  const section = (title, text, rows) => `<section class="kind"><div class="kind-head"><h2>${title}</h2></div>${text ? `<p>${text}</p>` : ''}${rows}</section>`;
  const place = !s.dest ? 'Pick a folder on another drive to start.' : s.connected ? esc(s.dest.replace('/Volumes/', '').split('/').join(' › ')) : `${esc(s.drive)} is not connected. Nothing moves until you plug it in.`;
  const body = `
    ${listCard(`
      <div class="list-row">${MODS.tile('drive')}<div class="lr-text"><b>Where they go</b><span>${place}</span></div>
        ${s.dest && s.connected ? `<button class="mi-sparkle" data-reveal="${esc(s.dest)}" title="Show in Finder" aria-label="Show the folder in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>` : ''}
        <button class="btn small" id="dm-choose">${s.dest ? 'Change…' : 'Choose…'}</button></div>
      <div class="list-row">${MODS.tile('timeline')}<div class="lr-text"><b>How long they stay first</b><span>So you can still upload or test a new build.</span></div>
        <select id="dm-wait" aria-label="How long they stay first">${Object.entries(DM_WAITS).map(([k, t]) => `<option value="${k}" ${+k === s.wait ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`)}
    ${s.found.length ? section('On this Mac', '', listCard(s.found.map((i) => `
      <div class="list-row">${mgrTile(i.project)}
        <div class="lr-text"><b>${esc(i.name)}</b><span>${esc(dmWhen(i, s))} · goes to ${esc(i.project)}</span><span class="one" title="${esc(i.path)}">${esc(shortPath(i.path, 74))}</span></div>
        <span class="size">${fmtBytes(i.sizeBytes)}</span>
        <button class="mi-sparkle" data-reveal="${esc(i.path)}" title="Show in Finder" aria-label="Show ${esc(i.name)} in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>
        <button class="btn small" data-dm-move="${esc(i.path)}" aria-label="Move ${esc(i.name)} now" ${i.why || !s.connected ? 'disabled' : ''}>Move Now</button>
      </div>`).join(''))) : listCard(`<div class="list-row">${MODS.tile('shield')}<div class="lr-text"><b>No DMGs on this Mac</b><span>New ones show up here after you build them.</span></div></div>`)}
    ${s.log.length ? section('Moved', '', listCard(s.log.map((m) => `
      <div class="list-row">${mgrTile(m.project)}
        <div class="lr-text"><b>${esc(m.name)}</b><span>Moved ${agoText(m.at)} to ${esc(m.project)}</span></div>
        <span class="size">${fmtBytes(m.bytes)}</span>
        <button class="mi-sparkle" data-reveal="${esc(m.to)}" title="Show in Finder" aria-label="Show ${esc(m.name)} in Finder" ${s.connected ? '' : 'disabled'}>${Icons.glyph('folder', 16, 'currentColor')}</button>
      </div>`).join(''))) : ''}
    <p class="footnote">Every copy is compared with the original before the original is removed. DMGs you downloaded, files that are open, and files a Git project keeps are left alone.</p>`;
  keepScroll(view, () => {
    view.innerHTML = toolPage({
      head: { ...DM_HEAD, big: fmtBytes(total), sub: `in ${s.found.length} DMG${s.found.length === 1 ? '' : 's'} on this Mac` }, body,
      info: s.on ? 'DMG Mover is on' : 'DMG Mover is off', note: s.on ? 'It works while LcinoCare is open or in the menu bar.' : s.dest ? 'Nothing moves by itself.' : 'Choose a folder first.',
      button: `${free.length && s.connected ? '<button class="btn2 big" id="dm-all">Move All Now</button>' : ''}<button class="${s.on ? 'btn2 big' : 'mgr-done'}" id="dm-on" ${s.dest ? '' : 'disabled'}>${s.on ? 'Turn Off' : 'Turn On'}</button>`
    });
  });
  const move = async (paths) => {
    view.querySelectorAll('button, select').forEach((b) => { b.disabled = true; });
    showWorkingPill(paths.length > 1 ? `Moving ${paths.length} DMGs…` : 'Moving…');
    const r = await window.lcino.dmgMove(paths).catch(() => null);
    hideWorkingPill();
    if (!r || !r.ok) toast(r?.reason || 'That did not work', 'err');
    else if (r.failed.length) toast(`${r.failed[0].name} stayed here. ${r.failed[0].reason}`, 'err');
    else toast(r.moved.length ? `${r.moved.length === 1 ? r.moved[0].name : `${r.moved.length} DMGs`} moved. ${fmtBytes(r.bytes)} is free again.` : 'Nothing was moved.');
    renderDmg(true);
  };
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = () => window.lcino.reveal(b.dataset.reveal));
  view.querySelectorAll('[data-dm-move]').forEach((b) => b.onclick = () => move([b.dataset.dmMove]));
  if ($('#dm-all')) $('#dm-all').onclick = () => move(free.map((i) => i.path));
  $('#dm-wait').onchange = async (e) => { await window.lcino.dmgSet({ wait: +e.target.value }); renderDmg(true); };
  $('#dm-on').onclick = async () => { await window.lcino.dmgSet({ on: !s.on }); renderDmg(true); };
  $('#dm-choose').onclick = async () => {
    const r = await window.lcino.dmgChoose();
    if (r.canceled) return;
    if (!r.ok) toast(r.reason, 'err');
    renderDmg(true);
  };
}
window.lcino.onDmgChanged(() => { if (currentView === 'dmg-tool') renderDmg(true); });

// ── Health Timeline ───────────────────────────────────────────────────────

const TL_HEAD = { icon: 'timeline', title: 'Health Timeline', desc: 'How your Mac changes over weeks and months.' };
const TL_RANGES = [[30, '30 days'], [90, '3 months'], [365, '1 year']];
const tl = { data: null, range: 30, run: 0 };

const activityText = (h) => (h.kind === 'clean' ? `Moved ${h.count} item${h.count === 1 ? '' : 's'} to Trash`
  : h.kind === 'trash' ? 'Emptied the Trash'
    : h.kind === 'uninstall' ? `Uninstalled ${h.count} app${h.count === 1 ? '' : 's'}`
      : h.kind === 'macos' ? `Updated macOS from ${h.from} to ${h.to}`
        : FT_KINDS[h.kind] ? FT_KINDS[h.kind].text(h.count) : h.kind);
const activityIcon = (h) => ({ clean: 'cleanup', trash: 'trash', uninstall: 'applications', macos: 'smart' }[h.kind] || (FT_KINDS[h.kind] ? 'filetherapy' : 'activity'));

const inDays = (n) => (n < 14 ? `${n} day${n === 1 ? '' : 's'}` : n < 60 ? `${Math.round(n / 7)} weeks` : `${Math.round(n / 30)} months`);

function drawTimeline() {
  const view = $('#view-timeline');
  const d = tl.data;
  const start = d.now - tl.range * 86400000;
  const within = (list) => list.filter((x) => dayMs(x.day) >= start);
  const days = within(d.days), wear = within(d.wear), writes = within(d.writes), battery = within(d.battery);
  const events = d.events.filter((e) => e.at >= start);
  const last = days.at(-1);
  const signed = (b) => `${b < 0 ? '−' : '+'}${fmtBytes(Math.abs(b))}`;
  const change = days.length > 1 ? last.free - days[0].free : null;
  const cleaned = events.reduce((s, e) => s + e.bytes, 0);
  const hot = days.filter((x) => x.hot);
  const peak = hot.length ? hot.reduce((a, b) => (b.hot > a.hot ? b : a)) : null;
  const slow = days.filter((x) => x.slow).length;
  const worn = wear.at(-1);
  const wornBy = wear.length > 1 ? worn.usedPct - wear[0].usedPct : 0;

  const cards = [
    ['Free space', fmtBytes(last.free), change === null ? `of ${fmtBytes(last.total)}` : Math.abs(change) < 1e8 ? 'About the same as before' : `${signed(change)} since ${dayText(days[0].day)}`],
    ['Cleaned', cleaned ? fmtBytes(cleaned) : 'Nothing yet', 'moved to the Trash by LcinoCare'],
    ['Hottest', peak ? `${Math.round(peak.hot)}°C` : 'Not noted yet', peak ? `on ${dayText(peak.day)}${slow ? `. Slowed by heat on ${slow} day${slow === 1 ? '' : 's'}` : ''}` : 'comes in while LcinoCare runs'],
    worn ? ['SSD wear', `${worn.usedPct}% used`, wornBy > 0 ? `${wornBy} point${wornBy === 1 ? '' : 's'} more than on ${dayText(wear[0].day)}` : wear.length > 1 ? `No change since ${dayText(wear[0].day)}` : `First noted on ${dayText(worn.day)}`] : null
  ].filter(Boolean);

  // too short to draw: say it once instead of under every heading
  let charts = `<section class="kind"><div class="kind-head"><h2>Lines over time</h2></div><p>LcinoCare notes your free space, heat and SSD wear once a day. It started on ${dayText(d.days[0].day)}, so the first lines appear tomorrow.</p></section>`;
  if (days.length > 1) {
    const G = 1e9;
    const top = Math.max(...days.map((x) => x.free)) / G;
    const step = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find((s) => s * 2 >= top * 1.05) || Math.ceil(top);
    const from = dayMs(days[0].day), to = dayMs(last.day);
    const at = (x) => dayMs(x.day);
    const when = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const gap = 4 * 86400000;
    const cleanups = events.filter((e) => e.bytes >= 1e8 && e.at >= from && e.at < to + 86400000);
    const full = d.daysToFull !== null
      ? `<b class="tl-warn">At this pace the disk is full in about ${inDays(d.daysToFull)}.</b> `
      : '';
    charts = `
      <section class="kind"><div class="kind-head"><h2>Free space</h2></div><p>${full}${cleanups.length ? 'The marks show when you cleaned up.' : full ? '' : 'Room left on your Mac, noted once a day.'}</p>
        ${lineChart({ points: days.map((x) => ({ at: at(x), v: x.free / G, tip: `${dayText(x.day)}: ${fmtBytes(x.free)} free` })), low: 0, high: step * 2, tick: (v) => `${v} GB`, when, gap, aria: `Free space from ${fmtBytes(days[0].free)} to ${fmtBytes(last.free)}`, marks: cleanups.map((e) => ({ at: Math.min(to, e.at), tip: `${when(e.at)}: ${activityText(e)}, ${fmtBytes(e.bytes)}` })) })}
      </section>
      ${hot.length > 1 ? `<section class="kind"><div class="kind-head"><h2>Hottest moment of each day</h2></div>
        ${lineChart({ points: hot.map((x) => ({ at: at(x), v: x.hot, tip: `${dayText(x.day)}: ${Math.round(x.hot)}°C${x.slow ? ', slowed by heat' : ''}` })), low: 20, high: peak.hot > 100 ? 120 : 100, tick: (v) => `${v}°`, when, gap, from, to, aria: `Between ${Math.round(Math.min(...hot.map((x) => x.hot)))} and ${Math.round(peak.hot)} degrees`, bands: hot.filter((x) => x.slow).map((x) => [at(x), at(x)]) })}
      </section>` : ''}
      ${writes.length ? dailyWrites(writes, wear[0].day) : ''}
      ${battery.length > 1 ? batteryTrend(battery) : ''}`;
  }

  view.innerHTML = toolPage({
    head: { ...TL_HEAD, disc: 0 },
    body: `
      <div class="chips" role="group" aria-label="Time span">${TL_RANGES.map(([n, label]) => `<button class="chip-btn" data-tl="${n}" aria-pressed="${n === tl.range}">${label}</button>`).join('')}</div>
      <div class="list-card totals t${cards.length}">${cards.map(([k, v, s]) => `<div><em>${k}</em><b>${esc(v)}</b><span>${esc(s)}</span></div>`).join('')}</div>
      ${charts}
      <section class="kind"><div class="kind-head"><h2>What happened</h2></div>
        ${events.length ? listCard(events.slice(0, 40).map((e) => `
          <div class="list-row">
            ${MODS.tile(activityIcon(e), 34)}
            <div class="lr-text"><b>${esc(activityText(e))}</b><span>${new Date(e.at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span></div>
            ${e.bytes ? `<span class="lr-size">${fmtBytes(e.bytes)}</span>` : ''}
          </div>`).join('')) : `<p>Nothing in this time. Cleanups, uninstalled apps, File Therapy and macOS updates show up here.</p>`}
      </section>`,
    info: 'Kept on this Mac only', note: 'One small note a day, for up to three years.',
    button: '<button class="mgr-done" id="tl-checkup">Run Checkup</button>'
  });
  $('#tl-checkup').onclick = () => showView('checkup');
  view.querySelectorAll('[data-tl]').forEach((b) => b.onclick = () => { tl.range = +b.dataset.tl; keepScroll(view, drawTimeline); });
}

async function renderTimeline() {
  const run = ++tl.run;
  $('#view-timeline').innerHTML = toolWait('', { ...TL_HEAD, disc: 0 }, 'Reading the notes…');
  const data = await window.lcino.timeline().catch(() => null);
  if (run !== tl.run || currentView !== 'timeline') return;
  if (!data || !data.ok) {
    $('#view-timeline').innerHTML = toolPage({ head: { ...TL_HEAD, disc: 0 }, body: toolBlank('The notes could not be read', 'Open this page again to retry.') });
    return;
  }
  tl.data = data;
  drawTimeline();
}

// ── Startup Guard ─────────────────────────────────────────────────────────

const SG_HEAD = { icon: 'guard', title: 'Startup Guard' };
const SG_SETTINGS = 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension';
let sgRun = 0;

const agoText = (at) => {
  const m = Math.round((Date.now() - at) / 60000);
  return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 1440 ? `${Math.round(m / 60)} hour${m < 90 ? '' : 's'} ago` : m < 2880 ? 'yesterday' : `on ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
};

function guardRow(i, isNew) {
  const who = i.empty ? 'An empty entry. It starts nothing.'
    : i.missing ? 'The program it should start is gone, so this is a leftover.'
      : `${i.when}. ${i.kind === 'login' ? '' : i.by ? `Made by ${i.by.replace(/\.$/, '')}.` : i.script ? 'Runs a script.' : 'Maker unknown.'}`;
  return `
    <div class="list-row">
      ${mgrTile(i.app || i.name.replace(/^(com|org|net|io)\.[^.]+\./, ''))}
      <div class="lr-text"><b>${esc(i.name)}${i.scope === 'system' || i.scope === 'daemon' ? '<em>For all users</em>' : i.off ? '<em>Off</em>' : ''}</b>
        <span>${isNew ? `Added ${agoText(i.newAt)}. ` : ''}${esc(who)}</span>${i.runs ? `<span class="one" title="${esc(i.runs)}">${esc(shortPath(i.runs, 74))}</span>` : ''}</div>
      ${i.kind === 'helper' ? `<button class="mi-sparkle" data-reveal="${esc(i.key)}" title="Show in Finder" aria-label="Show ${esc(i.name)} in Finder">${Icons.glyph('folder', 16, 'currentColor')}</button>` : ''}
      ${isNew ? `<button class="btn small ghost" data-sg-keep="${esc(i.key)}">Keep</button>` : ''}
      ${i.canToggle ? `<button class="btn small" data-sg-off="${esc(i.key)}" data-to="${i.off ? '' : '1'}" aria-label="Turn ${i.off ? 'on' : 'off'} ${esc(i.name)}">Turn ${i.off ? 'On' : 'Off'}</button>`
        : i.off ? '' : `<button class="btn small" data-sg-settings aria-label="Open Settings for ${esc(i.name)}">Open Settings</button>`}
    </div>`;
}

async function renderGuard(quiet = false) {
  const view = $('#view-guard');
  const run = ++sgRun;
  if (quiet !== true) view.innerHTML = toolWait('', { ...SG_HEAD, desc: 'Watches what starts with your Mac.' }, 'Looking at what starts with your Mac…');
  const [s, login] = await Promise.all([window.lcino.guardStatus().catch(() => ({ ok: false })), window.lcino.getLoginItem().catch(() => 'off')]);
  if (run !== sgRun || currentView !== 'guard') return;
  if (!s.ok) {
    view.innerHTML = toolPage({ head: { ...SG_HEAD, desc: 'Watches what starts with your Mac.' }, body: toolBlank('The list could not be read', 'Open this page again to retry.') });
    return;
  }
  const active = s.items.filter((i) => !i.off);
  const fresh = active.filter((i) => i.newAt).sort((a, b) => b.newAt - a.newAt);
  const rest = active.filter((i) => !i.newAt);
  const section = (title, list, text = '') => (list.length ? `<section class="kind"><div class="kind-head"><h2>${title}</h2></div>${text ? `<p>${text}</p>` : ''}${listCard(list.map((i) => guardRow(i, title === 'New')).join(''))}</section>` : '');
  const body = `
    ${listCard(`<div class="list-row">${MODS.tile('login')}<div class="lr-text"><b id="sg-login-t">Open LcinoCare at login</b><span>${login === 'ask' ? 'macOS is waiting for you: allow LcinoCare in System Settings under Login Items.' : login === 'on' ? 'After a restart it waits quietly in the menu bar and keeps watching.' : 'Off now. After a restart nothing is watched until you open LcinoCare.'}</span></div>${login === 'ask' ? '<button class="btn small" data-sg-settings>Open Settings</button>' : ''}<button class="switch" id="sg-login" role="switch" aria-checked="${login !== 'off'}" aria-labelledby="sg-login-t"></button></div>`)}
    ${section('New', fresh, 'These added themselves in the last 30 days. Keep what you want, turn off the rest.')}
    ${!fresh.length && s.on ? `<div class="list-card"><div class="list-row">${MODS.tile('guard')}<div class="lr-text"><b>Nothing new</b><span>No app has added itself since ${new Date(s.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.</span></div><span class="state good">All known</span></div></div>` : ''}
    ${section('Opens when you sign in', rest.filter((i) => i.kind === 'login'), 'You change these yourself in System Settings.')}
    ${s.logins ? '' : `<section class="kind"><div class="kind-head"><h2>Opens when you sign in</h2></div>${listCard(`<div class="list-row">${MODS.tile('login')}<div class="lr-text"><b>Login items cannot be read yet</b><span>Allow LcinoCare to use System Events under Automation. Until then only background helpers are watched.</span></div><button class="btn small" data-sg-automation>Open Settings</button></div>`)}</section>`}
    ${section('Background helpers', rest.filter((i) => i.kind !== 'login'), 'Small programs that apps start on their own.')}
    ${section('Turned off', s.items.filter((i) => i.off))}
    ${s.on ? `<section class="kind"><div class="kind-head"><h2>Notifications</h2></div>${listCard(`<div class="list-row">${MODS.tile('activity')}<div class="lr-text"><b>Can you see them?</b><span data-nt-text role="status">${NOTIFY_ASK}</span></div><button class="btn small hidden" data-nt-settings>Open Settings</button><button class="btn small" data-nt-test>Test Notification</button></div>`)}</section>` : ''}
    <p class="footnote">Some apps keep their helper inside the app itself. macOS announces those on its own, and lists them in System Settings → General → Login Items.</p>`;
  keepScroll(view, () => {
    view.innerHTML = toolPage({
      head: { ...SG_HEAD, desc: s.on ? 'Everything that starts with your Mac. You are told as soon as an app adds itself.' : 'Everything that starts with your Mac. Paused: you are not told when an app adds itself.', big: String(active.length), sub: active.length === 1 ? 'item starts by itself' : 'items start by themselves' },
      body, info: s.on ? 'Startup Guard is on' : 'Startup Guard is off', note: 'It works while LcinoCare is open or in the menu bar.',
      button: `<button class="${s.on ? 'btn' : 'mgr-done'}" id="sg-on">${s.on ? 'Turn Guard Off' : 'Turn Guard On'}</button>`
    });
  });
  $('#sg-login').onclick = async (e) => {
    const want = e.currentTarget.getAttribute('aria-checked') !== 'true';
    e.currentTarget.disabled = true;
    const now = await window.lcino.setLoginItem(want).catch(() => null);
    if (want ? now !== 'on' && now !== 'ask' : now !== 'off') toast('macOS did not accept the change. You can set it in System Settings under Login Items.', 'err');
    await renderGuard(true);
    $('#sg-login')?.focus();
  };
  if (s.on) wireNotifyTest(view, 'guard');
  $('#sg-on').onclick = async () => { await window.lcino.guardSetOn(!s.on); renderGuard(true); };
  view.querySelectorAll('[data-reveal]').forEach((b) => b.onclick = () => window.lcino.reveal(b.dataset.reveal));
  view.querySelectorAll('[data-sg-settings]').forEach((b) => b.onclick = () => window.lcino.openExternal(SG_SETTINGS));
  view.querySelectorAll('[data-sg-automation]').forEach((b) => b.onclick = () => window.lcino.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation'));
  view.querySelectorAll('[data-sg-keep]').forEach((b) => b.onclick = async () => { b.disabled = true; await window.lcino.guardKeep(b.dataset.sgKeep); renderGuard(true); });
  view.querySelectorAll('[data-sg-off]').forEach((b) => b.onclick = () => {
    const item = s.items.find((i) => i.key === b.dataset.sgOff);
    const off = !!b.dataset.to;
    const go = async () => {
      b.disabled = true;
      const r = await window.lcino.guardSetOff({ key: item.key, off }).catch(() => null);
      if (!r || !r.ok) toast(r?.reason || 'That did not work', 'err');
      else toast(off ? `${item.name} is off. It will not start again.` : `${item.name} is on again${r.live ? '' : '. It starts at the next sign-in'}.`);
      renderGuard(true);
    };
    if (!off) { go(); return; }
    showModal({ title: `Turn off ${item.name}?`, bodyHtml: `It stops now and no longer starts with your Mac.${item.app ? ` ${esc(item.app)} may lose something it does in the background, such as updating itself.` : ''} You can turn it on again here.`, confirmText: 'Turn Off', onConfirm: go });
  });
}

// ── Network Check ─────────────────────────────────────────────────────────

const NC_HEAD = { icon: 'network', title: 'Network Check', desc: 'Finds out where a slow connection gets stuck.' };
const NC_CLASS = { good: 'good', look: 'warn', act: 'bad', info: '' };
let ncRun = 0;
let ncTesting = false;

const mbps = (n) => (n < 10 ? n.toFixed(1) : String(Math.round(n)));

// This Mac → router → internet, with a light running along each stretch.
function ncPath(s) {
  const worst = (ids) => ['act', 'look', 'good'].find((st) => s?.steps.some((x) => ids.includes(x.id) && x.status === st)) || (s ? 'info' : 'wait');
  const away = !!s && !s.steps.length;
  const stretch = (cls, label) => `<div class="nc-way ${cls}"><span>${label}</span><i></i></div>`;
  const node = (icon, label) => `<div class="nc-node">${MODS.tile(icon, 52)}<b>${label}</b></div>`;
  return `<div class="nc-path">${node('screen', 'This Mac')}${stretch(away ? 'act' : worst(['wifi', 'cable', 'router']), s?.steps[0]?.id === 'cable' ? 'Cable' : 'Wi-Fi')}${node('router', 'Router')}${stretch(away ? 'info' : worst(['line', 'dns']), 'Line')}${node('globe', 'Internet')}</div>`;
}

const ncUse = (down) => (down >= 25 ? 'Enough for 4K video.' : down >= 8 ? 'Enough for HD video, but not for 4K.' : down >= 3 ? 'Enough for websites and small videos.' : 'Slow, even for websites with many pictures.');
function ncUpload(up) {
  const m = 8000 / up / 60;
  return m < 1.5 ? 'A 1 GB file uploads in about a minute.' : m < 90 ? `A 1 GB file uploads in about ${Math.round(m)} minutes.` : `A 1 GB file uploads in about ${Math.round(m / 60)} hours.`;
}

function ncSpeedHtml(t, tests) {
  const row = (icon, title, text, end) => `<div class="list-row">${MODS.tile(icon)}<div class="lr-text"><b>${title}</b><span>${text}</span></div>${end}</div>`;
  let rows;
  if (t === 'run') rows = `<div class="list-row"><div class="spinner"></div><div class="lr-text" role="status"><b>Testing the speed…</b><span>First the download, then the upload. It takes about 20 seconds.</span></div><button class="btn small" id="nc-stop">Stop</button></div>`;
  else if (t?.ok) {
    const limit = { wifi: 'The Wi-Fi is the brake here. A cable, or a place closer to the router, can be faster.', line: 'Your Wi-Fi could carry much more, so the limit is your internet plan or the line.' }[t.limit];
    rows = row('cloud', 'Download', ncUse(t.down), `<span class="lr-size nc-num">${mbps(t.down)} Mbps</span>`)
      + row('shrink', 'Upload', ncUpload(t.up), `<span class="lr-size nc-num">${mbps(t.up)} Mbps</span>`)
      + (t.busyMs ? row('tm', 'Delay while the line is busy', t.busyMs > 300 ? 'Video calls can stutter while something else downloads or uploads.' : 'Video calls keep working while something else downloads.', `<span class="state ${t.busyMs > 300 ? 'warn' : 'good'}">${t.busyMs} ms</span>`) : '')
      + `<div class="list-row"><div class="lr-text"><b>${limit || 'This is what your connection gives now'}</b><span>The test used ${fmtBytes(t.bytes)}. Other devices that use the internet at the same time make the numbers smaller.</span></div><button class="btn small" id="nc-test">Test Again</button></div>`;
  } else {
    rows = row('speed', t ? 'The speed could not be measured' : 'How fast is it?', t ? 'The connection may have dropped. Check it, then try again.' : 'Uses 60 to 100 MB on a 30 Mbps line, and more on a faster one. It starts only when you press the button.', '<button class="btn small" id="nc-test">Test Speed</button>');
  }
  const old = t?.ok ? tests.slice(1) : tests;
  return `<section class="kind"><div class="kind-head"><h2>Speed</h2></div>${listCard(rows)}</section>
    ${old.length ? `<section class="kind"><div class="kind-head"><h2>Earlier tests</h2></div>${listCard(old.map((e) => `<div class="list-row"><div class="lr-text"><b>${mbps(e.down)} Mbps down, ${mbps(e.up)} Mbps up</b></div><span class="lr-size">${agoText(e.at)}</span></div>`).join(''))}</section>` : ''}`;
}

async function renderNetwork() {
  const view = $('#view-network');
  const run = ++ncRun;
  const mine = () => run === ncRun && currentView === 'network';
  const foot = { info: 'This page only looks', note: 'It sends short test signals to Apple, Cloudflare and Google, and nothing about you.' };
  const button = (busy) => `<button class="mgr-done" id="nc-again" ${busy ? 'disabled' : ''}>Check Again</button>`;
  view.innerHTML = toolPage({ head: NC_HEAD, body: `${ncPath(null)}<div class="nc-wait" role="status">Checking Wi-Fi, router and internet… about 8 seconds</div>`, ...foot, button: button(true) });
  const s = await window.lcino.networkCheck().catch(() => ({ ok: false }));
  if (!mine()) return;
  if (!s.ok) {
    view.innerHTML = toolPage({ head: NC_HEAD, body: toolBlank('The check did not finish', 'Try again in a moment.'), ...foot, button: button(false) });
    $('#nc-again').onclick = renderNetwork;
    return;
  }
  const v = s.verdict;
  const tile = { wifi: 'network', router: 'router', line: 'globe', dns: 'globe' }[v.at] || 'shield';
  const icon = { wifi: 'network', cable: 'network', router: 'router', line: 'globe', dns: 'files' };
  const steps = s.steps.map((x) => `
    <div class="list-row">
      ${MODS.tile(icon[x.id])}
      <div class="lr-text"><b>${esc(x.title)}</b><span>${esc(x.detail)}</span>${x.facts ? `<span>${esc(x.facts)}</span>` : ''}</div>
      <span class="state ${NC_CLASS[x.status]}">${esc(x.value)}</span>
    </div>`).join('');
  view.innerHTML = toolPage({
    head: NC_HEAD,
    body: `${ncPath(s)}
      <div class="list-card nc-verdict ${v.status}"><div class="list-row">${MODS.tile(tile)}<div class="lr-text"><b>${esc(v.title)}</b><span>${esc(v.detail)}</span></div></div></div>
      ${steps ? `<section class="kind"><div class="kind-head"><h2>Step by step</h2></div>${listCard(steps)}</section><div id="nc-speed"></div>` : ''}`,
    ...foot, button: button(false)
  });
  $('#nc-again').onclick = renderNetwork;

  const speed = (t, tests) => {
    const box = $('#nc-speed');
    if (!box) return;
    box.innerHTML = ncSpeedHtml(t, tests);
    $('#nc-again').disabled = t === 'run'; // both at once would spoil the numbers
    if ($('#nc-stop')) $('#nc-stop').onclick = () => { ncTesting = false; window.lcino.networkStop(); };
    if ($('#nc-test')) $('#nc-test').onclick = async () => {
      ncTesting = true;
      speed('run', tests);
      const r = await window.lcino.networkSpeed(s.wireless).catch(() => ({ ok: false }));
      if (!mine()) return;
      ncTesting = false;
      speed(r.stopped ? null : r, r.tests || tests);
    };
  };
  speed(null, s.tests);
}

// ── App Hang Alert ────────────────────────────────────────────────────────

const AH_HEAD = { icon: 'hang', title: 'App Hang Alert' };
const AH_END = { recovered: 'Started working again by itself.', closed: 'It closed.', forced: 'You forced it to close.' };
let ahRun = 0;
let ahShown = '';

const stuckFor = (ms) => {
  const m = Math.round(ms / 60000);
  return ms < 60000 ? 'Stuck for less than a minute.' : m < 2 ? 'Stuck for about a minute.' : m < 90 ? `Stuck for about ${m} minutes.` : 'Stuck for more than an hour.';
};

const wasStuck = (ms) => {
  const m = Math.round(ms / 60000);
  return ms < 60000 ? 'Was stuck for less than a minute.' : m < 2 ? 'Was stuck for about a minute.' : m < 90 ? `Was stuck for about ${m} minutes.` : 'Was stuck for more than an hour.';
};

async function renderHang(quiet = false) {
  const view = $('#view-hang');
  const run = ++ahRun;
  if (quiet !== true) { ahShown = ''; view.innerHTML = toolWait('', { ...AH_HEAD, desc: 'Tells you when an app stops responding.' }, 'Asking macOS about your apps…'); }
  const s = await window.lcino.hangStatus().catch(() => ({ ok: false }));
  if (run !== ahRun || currentView !== 'hang') return;
  setTimeout(() => { if (run === ahRun && currentView === 'hang') renderHang(true); }, 5000); // the page keeps itself current
  const now = Date.now();
  const rows = (s.stuck || []).map((a) => [a, stuckFor(now - a.since)]);
  const shown = JSON.stringify([s.ok, s.on, rows.map(([a, t]) => [a.pid, a.muted, t]), s.muted, (s.log || []).map((e) => [e.at, agoText(e.at)])]);
  if (shown === ahShown) return;
  ahShown = shown;
  if (!s.ok) {
    view.innerHTML = toolPage({ head: { ...AH_HEAD, desc: 'Tells you when an app stops responding.' }, body: toolBlank('macOS did not answer', 'This version of macOS may not say which apps are stuck. LcinoCare keeps trying while this page is open.') });
    return;
  }
  const muteButton = (a) => (s.muted.some((m) => m.id === a.id) ? '' : `<button class="btn small ghost" data-ah-mute="${esc(a.id)}" aria-label="No alerts for ${esc(a.name)}">No Alerts</button>`);
  const stuck = rows.map(([a, t]) => `<div class="list-row">${mgrTile(a.name)}<div class="lr-text"><b>${esc(a.name)}</b><span>${t} It may only be busy, so waiting can be enough.</span></div>${muteButton(a)}<button class="btn small" data-ah-quit="${a.pid}" aria-label="Force ${esc(a.name)} to quit">Force Quit</button></div>`).join('');
  const seen = new Set();
  const log = s.log.map((e) => {
    const first = !seen.has(e.id);
    seen.add(e.id);
    return `<div class="list-row">${mgrTile(e.name)}<div class="lr-text"><b>${esc(e.name)}</b><span>${wasStuck(e.ms)} ${AH_END[e.end] || ''}</span></div><span class="lr-size">${agoText(e.at)}</span>${first ? muteButton(e) : ''}</div>`;
  }).join('');
  const section = (title, text, html) => (html ? `<section class="kind"><div class="kind-head"><h2>${title}</h2></div>${text ? `<p>${text}</p>` : ''}${listCard(html)}</section>` : '');
  const body = `
    ${stuck ? section('Not responding now', 'Force Quit closes an app at once. What you did not save in it may be lost.', stuck)
    : listCard(`<div class="list-row">${MODS.tile('hang')}<div class="lr-text"><b>No app is stuck</b><span>macOS calls an app stuck when your click or key has waited for it for about 15 seconds.</span></div><span class="state good">All fine</span></div>`)}
    ${section('Last 30 days', '', log)}
    ${section('No alerts for these', 'Useful for apps that are often busy for minutes, such as while they export a video.', s.muted.map((a) => `<div class="list-row">${mgrTile(a.name)}<div class="lr-text"><b>${esc(a.name)}</b></div><button class="btn small" data-ah-unmute="${esc(a.id)}" aria-label="Alert me again about ${esc(a.name)}">Alert Again</button></div>`).join(''))}
    ${s.on ? `<section class="kind"><div class="kind-head"><h2>Notifications</h2></div>${listCard(`<div class="list-row">${MODS.tile('activity')}<div class="lr-text"><b>Can you see them?</b><span data-nt-text role="status">${NOTIFY_ASK}</span></div><button class="btn small hidden" data-nt-settings>Open Settings</button><button class="btn small" data-nt-test>Test Notification</button></div>`)}</section>` : ''}`;
  keepScroll(view, () => {
    view.innerHTML = toolPage({
      head: { ...AH_HEAD, desc: s.on ? 'You are told when an app stops responding, and can close it from here.' : 'Paused: you are not told when an app stops responding.', big: String(rows.length), sub: rows.length === 1 ? 'app is stuck now' : 'apps are stuck now' },
      body, info: s.on ? 'App Hang Alert is on' : 'App Hang Alert is off', note: 'It works while LcinoCare is open or in the menu bar.',
      button: `<button class="${s.on ? 'btn' : 'mgr-done'}" id="ah-on">${s.on ? 'Turn Alert Off' : 'Turn Alert On'}</button>`
    });
  });
  if (s.on) wireNotifyTest(view, 'hang');
  $('#ah-on').onclick = async () => { await window.lcino.hangSetOn(!s.on); renderHang(true); };
  const mute = (id, off) => async () => { await window.lcino.hangMute({ id, off }); renderHang(true); };
  view.querySelectorAll('[data-ah-mute]').forEach((b) => b.onclick = mute(b.dataset.ahMute, true));
  view.querySelectorAll('[data-ah-unmute]').forEach((b) => b.onclick = mute(b.dataset.ahUnmute, false));
  view.querySelectorAll('[data-ah-quit]').forEach((b) => b.onclick = () => {
    const a = s.stuck.find((x) => x.pid === +b.dataset.ahQuit);
    showModal({
      title: `Force ${a.name} to quit?`,
      bodyHtml: '<b>What you did not save in it may be lost.</b> If it is exporting or opening something big, waiting is better.',
      confirmText: 'Force Quit',
      danger: true,
      onConfirm: async () => {
        b.disabled = true;
        const r = await window.lcino.hangForceQuit(a.pid).catch(() => null);
        if (r?.ok) toast(`${a.name} was closed`);
        else if (r?.recovered) toast(`${a.name} is working again, so it was left open`);
        else toast(r?.reason || 'That did not work', 'err');
        ahShown = '';
        renderHang(true);
      }
    });
  });
}

window.lcino.onHangChanged(() => { if (currentView === 'hang') renderHang(true); });
window.lcino.onGuardChanged(() => { if (currentView === 'guard') renderGuard(true); });
function confirmScreenClean() {
  showModal({
    title: 'Clean the screen?',
    bodyHtml: 'Every screen turns black, so dust and smears are easy to see, and keys do nothing while you wipe.<br><br><b>Hold Esc for 2 seconds to finish.</b> It also ends by itself after 3 minutes. The power, volume and brightness keys keep working.',
    confirmText: 'Start',
    onConfirm: () => window.lcino.screenClean()
  });
}

window.lcino.onOpenPage((view) => { if (VIEWS[view]) showView(view); });

async function renderProtected() {
  const view = $('#view-protected');
  const items = await window.lcino.protectedList();
  view.innerHTML = `
    <div class="card">
      <h3>Places LcinoCare will never touch</h3>
      <div class="sub">These are locked out at the engine level — not just hidden in the interface. Even a bug could not make LcinoCare delete them.</div>
      ${items.map((i) => `
        <div class="row">
          <svg viewBox="0 0 24 24" width="15" height="15" style="color:var(--text-3);flex-shrink:0"><rect x="5" y="10" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>
          <div class="info"><div class="name">${esc(i.label)}</div><div class="path" style="white-space:normal">${esc(i.detail)}</div></div>
          <span class="badge locked">Protected</span>
        </div>`).join('')}
    </div>`;
}

// ── history view ──────────────────────────────────────────────────────────

async function renderHistory() {
  const view = $('#view-history');
  const [entries, batches] = await Promise.all([window.lcino.history(), window.lcino.tidyHistory()]);
  const canUndo = batches.some((b) => b.left);
  view.innerHTML = entries.length ? `
    ${canUndo ? '<div class="banner ft-undo-banner"><span>File Therapy changes can be undone.</span><button class="btn small" id="hist-undo">Open Undo</button></div>' : ''}
    <div class="card">
      <table class="tbl">
        <thead><tr><th>When</th><th>Action</th><th>Items</th><th>Size</th></tr></thead>
        <tbody>
          ${entries.map((e) => `
            <tr>
              <td>${new Date(e.at).toLocaleString()}</td>
              <td>${e.kind === 'clean' ? 'Cleanup' : e.kind === 'trash' ? 'Emptied Trash' : FT_KINDS[e.kind] ? FT_KINDS[e.kind].name : 'App uninstalled'}</td>
              <td>${e.count}</td>
              <td>${e.freedBytes == null ? '—' : fmtBytes(e.freedBytes)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>` : `
    <div class="card empty"><div class="e-icon">🗂</div>
      <div class="e-title">Nothing cleaned yet</div>Every cleanup LcinoCare performs is recorded here.</div>`;
  if ($('#hist-undo')) $('#hist-undo').onclick = () => openView('filetherapy-tool', 'history');
}

// ── search ────────────────────────────────────────────────────────────────

let searchSeq = 0;

async function onSearchInput() {
  const q = $('#search-input').value.trim();
  const holder = $('#search-results');
  if (q.length < 2) { holder.classList.add('hidden'); return; }
  const seq = ++searchSeq;
  const grouped = await window.lcino.search(q);
  if (seq !== searchSeq) return;

  const sections = [
    ['feature', 'Features'],
    ['cleaner', 'Cleanable items'],
    ['file', 'Files'],
    ['app', 'Applications']
  ];
  let html = '';
  for (const [type, label] of sections) {
    const entries = grouped[type] || [];
    if (!entries.length) continue;
    html += `<div class="sr-section">${label}</div>`;
    for (const e of entries) {
      html += `
        <div class="sr-item" data-search-view="${e.view || ''}" data-search-path="${esc(e.path || '')}">
          <div style="min-width:0"><div class="sr-title">${esc(e.title)}</div><div class="sr-sub">${esc(e.subtitle || '')}</div></div>
          ${e.sizeBytes ? `<span class="sr-size">${fmtBytes(e.sizeBytes)}</span>` : ''}
        </div>`;
    }
  }
  holder.innerHTML = html || '<div class="sr-item"><div class="sr-sub">No matches. Try "cache", "video", "duplicate", or an app name.</div></div>';
  holder.classList.remove('hidden');

  holder.querySelectorAll('.sr-item').forEach((item) => {
    item.onclick = () => {
      holder.classList.add('hidden');
      $('#search-input').value = '';
      const viewName = item.dataset.searchView;
      const path = item.dataset.searchPath;
      if (viewName) { openView(viewName, viewName === 'cleanup-manager' ? 'system' : undefined); return; }
      if (path) {
        const group = state.scan && state.scan.groups.find((g) => g.items.some((i) => i.path === path));
        if (group) {
          tickSafeOnce();
          state.selectedClean.add(path);
          cm.moduleId = group.id; // open the card it is in
          openView('cleanup-manager', 'system');
          const row = document.querySelector(`#view-cleanup-manager .item[data-path="${CSS.escape(path)}"]`);
          if (row) row.scrollIntoView({ block: 'center' });
        } else {
          window.lcino.reveal(path);
        }
      }
    };
  });
}

// ── boot ──────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  // inject brand + build the module sidebar from the registry
  $('#brand-logo-holder').innerHTML = Icons.brandLogo(30);
  const nav = $('#nav');
  nav.innerHTML = '<i id="nav-pill"></i>' + MODS.MODULES.map((m) => `
    <button class="nav-item" data-view="${m.id}" title="${esc(m.nav || m.title)}">
      <span class="nav-ico"></span><span class="nav-label">${esc(m.nav || m.title)}</span>
    </button>`).join('');
  $$('#nav .nav-item').forEach((b) => {
    b.querySelector('.nav-ico').innerHTML = MODS.glyph(b.dataset.view, 18, 'currentColor');
    b.addEventListener('click', () => showView(b.dataset.view));
  });

  $('#search-input').addEventListener('input', onSearchInput);
  $('#search-input').addEventListener('focus', onSearchInput);
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
      e.preventDefault();
      $('#search-input').focus();
      $('#search-input').select();
    }
    if (e.key === 'Escape') {
      $('#search-results').classList.add('hidden');
      $('#modal-backdrop').classList.add('hidden');
    }
  });
  document.addEventListener('click', (e) => {
    if (!$('#search-wrap').contains(e.target)) $('#search-results').classList.add('hidden');
  });

  // light, dark, or the same as macOS
  const look = $('#look');
  const looks = [...look.querySelectorAll('[data-look]')];
  const showLook = (mode) => {
    look.dataset.on = mode;
    looks.forEach((b) => { b.setAttribute('aria-checked', b.dataset.look === mode); b.tabIndex = b.dataset.look === mode ? 0 : -1; });
  };
  // Arrow keys move inside a group of buttons where one is always on.
  const arrows = (buttons, pick) => buttons.forEach((b, i) => {
    b.onclick = () => pick(b);
    b.onkeydown = (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = buttons[(i + step + buttons.length) % buttons.length];
      next.focus();
      pick(next);
    };
  });
  const pickLook = (b) => { showLook(b.dataset.look); window.lcino.appearanceSet(b.dataset.look).then(showLook, () => toast('The appearance could not be changed.', 'err')); };
  arrows(looks, pickLook);
  showLook(await window.lcino.appearanceGet().catch(() => 'system'));
  window.lcino.onAppearance(showLook);

  // English or Bengali
  const lang = $('#lang');
  const langs = [...lang.querySelectorAll('[data-lang]')];
  const showLang = (id) => {
    lang.dataset.on = id;
    langs.forEach((b) => { b.setAttribute('aria-checked', b.dataset.lang === id); b.tabIndex = b.dataset.lang === id ? 0 : -1; });
  };
  arrows(langs, (b) => { showLang(b.dataset.lang); window.lcino.languageSet(b.dataset.lang).then(showLang, () => toast('The language could not be changed.', 'err')); });
  showLang(window.lcino.lang);
  window.lcino.onLanguage(showLang);

  const info = await window.lcino.appInfo();
  $('#sidebar-version').innerHTML = `LcinoCare v${esc(info.version)}<br>${esc(info.slogan)}`;

  showView('smart');
  window.lcino.health().then((h) => window.LcinoDisc.setDisk(h.disk)).catch(() => { /* the disc keeps its neutral shape */ });
  // No automatic scan on launch — Smart Care's landing invites the first Scan.
  if (window.LcinoOnboarding && window.LcinoOnboarding.shouldShow()) {
    window.LcinoOnboarding.show(() => { /* landing awaits the first Scan */ });
  } else {
    setTimeout(doUpdateCheck, 6000); // quiet update check after launch
  }
  if (window.lcino.onCheckUpdates) {
    window.lcino.onCheckUpdates(() => doUpdateCheck(true));
  }
  if (window.lcino.onUpdateEvent) {
    window.lcino.onUpdateEvent((ev) => renderUpdateBanner(ev));
  }
});

// ── self-update banner (Phase C) ─────────────────────────────────────────

const UB = { dismissedFor: null, downloading: false, downloaded: false };

function renderUpdateBanner(ev) {
  if (!ev) return;
  if (ev.status === 'available') {
    UB.version = ev.version;
    if (UB.dismissedFor === ev.version) return;
    drawUpdateBanner({ mode: 'available', version: ev.version });
  } else if (ev.status === 'downloading') {
    drawUpdateBanner({ mode: 'downloading', pct: ev.pct });
  } else if (ev.status === 'downloaded') {
    drawUpdateBanner({ mode: 'downloaded', version: ev.version });
  } else if (ev.status === 'error') {
    drawUpdateBanner({ mode: 'error', message: ev.error });
  } else if (ev.status === 'none') {
    const el = document.getElementById('update-banner');
    if (el) el.remove();
    if (UB.silentCheck) toast('LcinoCare is up to date ✓');
  }
}

function drawUpdateBanner({ mode, version, pct, message }) {
  const main = $('#main');
  let el = document.getElementById('update-banner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'update-banner';
    el.className = 'update-banner';
    main.insertBefore(el, main.querySelector('#content'));
  }
  if (mode === 'available') {
    el.classList.remove('err');
    el.innerHTML = `
      <span class="ub-dot"></span>
      <span class="ub-text"><b>LcinoCare ${esc(version)}</b> is out — your Mac deserves the latest care.</span>
      <button class="btn small primary" id="ub-download">Download Update</button>
      <button class="btn small ghost ub-x" id="ub-dismiss" title="Hide until next version">✕</button>`;
    $('#ub-download').onclick = async () => {
      const r = await window.lcino.updateDownload();
      if (r && r.fallback) { await window.lcino.openExternal('https://github.com/LCINO/lcinocare/releases/latest/download/LcinoCare-arm64.dmg'); }
    };
    $('#ub-dismiss').onclick = () => { UB.dismissedFor = UB.version; el.remove(); };
  } else if (mode === 'downloading') {
    el.classList.remove('err');
    el.innerHTML = `<span class="ub-dot dl"></span><span class="ub-text">Downloading update… <b>${pct || 0}%</b></span>`;
  } else if (mode === 'downloaded') {
    el.classList.remove('err');
    el.innerHTML = `
      <span class="ub-dot dl"></span>
      <span class="ub-text"><b>Update downloaded.</b> Relaunch to install — it takes two seconds.</span>
      <button class="btn small primary" id="ub-install">Install & Relaunch</button>`;
    $('#ub-install').onclick = async () => {
      const r = await window.lcino.updateInstall();
      if (r && !r.ok) await window.lcino.openExternal('https://github.com/LCINO/lcinocare/releases/latest/download/LcinoCare-arm64.dmg');
    };
  } else if (mode === 'error') {
    el.classList.add('err');
    el.innerHTML = `<span class="ub-text">Update check failed — <span style="opacity:.7">${esc(message || 'unknown error')}</span>. You can always download the latest DMG from <a href="#" id="ub-fallback" style="color:var(--acc);text-decoration:underline">GitHub</a>.</span><button class="btn small ghost ub-x" id="ub-dismiss">✕</button>`;
    $('#ub-fallback').onclick = () => window.lcino.openExternal('https://github.com/LCINO/lcinocare/releases/latest');
    $('#ub-dismiss').onclick = () => el.remove();
  }
}

async function doUpdateCheck(manual = false) {
  try {
    UB.silentCheck = !manual;
    const r = await window.lcino.updateCheck();
    if (r.hasUpdate) {
      renderUpdateBanner({ status: 'available', version: r.version });
      if (manual) toast(`LcinoCare ${r.version} is available!`);
    } else if (manual) {
      toast('LcinoCare is up to date ✓');
      document.getElementById('update-banner')?.remove();
    } else if (r.error && manual) {
      toast(`Update check failed — ${r.error}`, 'err');
    }
    UB.silentCheck = false;
  } catch { /* offline — stay quiet */ }
}

// ── my clutter (bubble map) ───────────────────────────────────────────────
