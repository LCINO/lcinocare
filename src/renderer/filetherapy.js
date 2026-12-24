'use strict';

/* LcinoCare — File Therapy screens: Organize, Smart Rename, Duplicates,
   Shrink Images, Video to MP3 and History & Undo.
   Loaded before app.js and uses its helpers ($, esc, fmtBytes, showModal…) at
   run time. The main process owns every path; this file only sends ids. */

// How File Therapy's entries read in My Activity and History.
const FT_KINDS = {
  organize: { name: 'Files organized', text: (n) => `Organized ${ftPlural(n, 'file')}` },
  rename: { name: 'Files renamed', text: (n) => `Renamed ${ftPlural(n, 'file')}` },
  duplicates: { name: 'Duplicates removed', text: (n) => `Removed ${ftPlural(n, 'duplicate file')}` },
  shrink: { name: 'Images shrunk', text: (n) => `Shrunk ${ftPlural(n, 'image')}` },
  originals: { name: 'Originals removed', text: (n) => `Removed ${ftPlural(n, 'original image')}` },
  mp3: { name: 'MP3s made', text: (n) => `Made ${ftPlural(n, 'MP3')}` },
  undo: { name: 'Files put back', text: (n) => `Put back ${ftPlural(n, 'file')}` }
};

// Colours and glyphs per file type, shared by the folders and file badges.
const FT_TYPES = {
  images: { c: ['#4fd8ea', '#128fa8'], g: '<rect x="4" y="5" width="16" height="14" rx="2.4"/><circle cx="9" cy="10" r="1.5"/><path d="M5 17l4.6-4.4 3 2.8 2.8-2.6L19.4 16"/>' },
  videos: { c: ['#b79bff', '#6d28d9'], g: '<rect x="4" y="5.5" width="16" height="13" rx="2.6"/><path d="M10.4 9.4v5.2l4.4-2.6z" fill="#fff"/>' },
  audio: { c: ['#ff8fc0', '#c2185b'], g: '<path d="M9.5 17V6.8l8.5-1.6v10.2"/><circle cx="7.4" cy="17" r="2.1"/><circle cx="15.9" cy="15.4" r="2.1"/>' },
  pdfs: { c: ['#ff8a7a', '#c62828'], g: '<path d="M13.4 4H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8.6z"/><path d="M13.4 4v4.6H18M9 13h6M9 16h4"/>' },
  text: { c: ['#a9b4c0', '#5b6672'], g: '<path d="M5.5 7h13M5.5 11h13M5.5 15h8"/>' },
  documents: { c: ['#7fa3ff', '#2440c8'], g: '<rect x="5" y="4.5" width="14" height="15" rx="2.2"/><path d="M5 9.5h14M5 14.5h14M11 9.5v10"/>' },
  archives: { c: ['#ffc95c', '#c77700'], g: '<path d="M5 8.5l7-3.8 7 3.8v7l-7 3.8-7-3.8zM5 8.5l7 3.8 7-3.8M12 12.3v7"/>' }
};
const FT_WHY = {
  downloading: 'Still downloading or just saved',
  empty: 'Empty file',
  icloud: 'Stored in iCloud, not on this Mac',
  protected: 'Protected, never touched',
  unknown: 'File type not recognised',
  silent: 'Has no sound',
  format: 'macOS cannot open this video type'
};
// Where a suggested name came from.
const FT_NAMED = {
  title: 'Title saved in the file',
  text: 'First line of the file',
  'picture-text': 'Text in the picture',
  photo: 'What the picture shows',
  date: 'Only the date was found'
};
const FT_SHOW = 6; // files listed per folder before "Show all"

const ft = {
  pane: 'organize',
  over: null, // sources, destination, drives
  plan: null, // last Organize preview
  off: new Set(), // ids the user unticked
  open: new Set(), // folders showing all their files
  names: null, // last Smart Rename result
  pick: new Set(), // ids to rename
  typed: new Map(), // id -> name shown in the box
  big: null, // last Shrink Images result
  vids: null, // last Video to MP3 result
  sel: { shrink: new Set(), mp3: new Set() }, // ticked in those two
  dups: null, // last Duplicates result
  remove: new Set(), // ids of extra copies to remove
  hist: null,
  done: null, // success or error card of the last action, per pane
  working: null, // { pane, title, done, total, name }
  thumbs: new Map()
};

// A long conversion reports parts of a file, so 0.4 of 3 reads "0 of 3".
const ftStep = (w) => `${Math.floor(w.done)} of ${w.total}`;
const ftPlural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const ftOnScreen = () => currentView === 'filetherapy-tool';
const ftDraw = () => { if (ftOnScreen()) renderFileTherapy(); };

function ftIcon(type, size = 34) {
  const t = FT_TYPES[type] || FT_TYPES.text;
  return `<span class="ft-ico" style="width:${size}px;height:${size}px;background:linear-gradient(145deg,${t.c[0]},${t.c[1]})"><svg width="${Math.round(size * 0.6)}" height="${Math.round(size * 0.6)}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${t.g}</svg></span>`;
}
// A small preview of the file itself, over its type badge until it loads.
const ftThumb = (id, type) => `<span class="ft-thumb" data-ft-thumb="${esc(id)}">${ftIcon(type, 34)}</span>`;
const ftTypeOf = (name) => {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (/^(jpe?g|png|gif|hei[cf]|webp|tiff?|bmp|svg|avif|psd|ai|raw|cr[23]|nef|arw|dng)$/.test(ext)) return 'images';
  if (/^(mp4|mov|m4v|mkv|avi|webm|mpe?g|wmv|flv|3gp)$/.test(ext)) return 'videos';
  if (/^(mp3|m4a|wav|aac|flac|ogg|opus|aiff?|wma)$/.test(ext)) return 'audio';
  if (ext === 'pdf') return 'pdfs';
  if (/^(zip|rar|7z|tar|t?gz|bz2|xz|dmg|pkg|iso)$/.test(ext)) return 'archives';
  if (/^(docx?|xlsx?|csv|pptx?|pages|numbers|key|od[tsp]|epub)$/.test(ext)) return 'documents';
  return 'text';
};

// ── landing ───────────────────────────────────────────────────────────────

function renderFileTherapyLanding() {
  const mod = MODS.byId('filetherapy');
  const view = $('#view-land-filetherapy');
  view.innerHTML = landingHtml(mod);
  wireLanding(view, mod, ftLandingScan);
}

// One Scan prepares both the sorting preview and the duplicate list.
async function ftLandingScan() {
  if (ft.working) { openView('filetherapy-tool'); return; }
  const view = $('#view-land-filetherapy');
  const stage = view.querySelector('.module-landing');
  const btn = view.querySelector('[data-ml-scan]');
  stage.classList.add('scanning');
  stage.insertAdjacentHTML('beforeend', '<div class="ml-scanstate"><div class="ml-scan-heading">Reading your folders…</div><div class="ml-ticker">Looking at loose files</div></div>');
  sfx('start');
  btn.textContent = 'Stop';
  btn.classList.add('running');
  btn.style.setProperty('--p', 8);
  let stopped = false;
  btn.onclick = () => { stopped = true; sfx('stop'); window.lcino.tidyCancel(); };
  ft.working = {
    pane: 'landing',
    onProgress: (e) => {
      btn.style.setProperty('--p', 15 + 84 * (e.total ? e.done / e.total : 1));
      const t = view.querySelector('.ml-ticker');
      if (t && e.name) t.textContent = `Comparing ${e.name}`;
    }
  };
  const settle = new Promise((r) => setTimeout(r, 900)); // long enough to read the heading
  try {
    await ftLoadPlan();
    if (!stopped) await ftLoadDups();
    await settle;
  } finally { ft.working = null; }
  if (currentView !== 'filetherapy') return;
  if (stopped) { showView('filetherapy'); return; }
  sfx('done');
  openView('filetherapy-tool', 'organize');
}

// ── data ──────────────────────────────────────────────────────────────────

async function ftLoadPlan() {
  ft.over = await window.lcino.tidyOverview();
  ft.plan = await window.lcino.tidyPreview();
  ft.off.clear();
  ft.open.clear();
}

async function ftLoadDups() {
  const r = await window.lcino.tidyFindDuplicates();
  ft.dups = r;
  ft.remove = new Set(r.ok ? r.groups.flatMap((g) => g.files.slice(1).map((f) => f.id)) : []);
}

async function ftLoadNames() {
  const r = await window.lcino.tidySuggestNames();
  ft.names = r;
  const items = r.ok ? r.items : [];
  ft.pick = new Set(items.filter((i) => i.why !== 'date').map((i) => i.id));
  ft.typed = new Map(items.map((i) => [i.id, i.suggested]));
}

// Files moved, so every list is out of date.
function ftForget() { ft.plan = null; ft.names = null; ft.big = null; ft.vids = null; ft.dups = null; ft.hist = null; }

// Run one long job with the progress screen showing.
async function ftWork(title, job, note = '') {
  if (ft.working) { toast('File Therapy is still working.', 'err'); return null; }
  const pane = ft.pane;
  ft.done = null;
  ft.working = { pane, title, note, done: 0, total: 0, name: '' };
  ftDraw();
  let r;
  try { r = await job(); } catch (err) { r = { ok: false, reason: String((err && err.message) || err) }; }
  ft.working = null;
  return r;
}

window.lcino.onTidyProgress((e) => {
  const w = ft.working;
  if (!w) return;
  if (w.onProgress) { w.onProgress(e); return; }
  Object.assign(w, e);
  const box = ftOnScreen() && document.querySelector('#ft-progress');
  if (!box) return;
  box.querySelector('.ft-bar-fill').style.width = `${e.total ? (e.done / e.total) * 100 : 0}%`;
  box.querySelector('.ft-p-count').textContent = e.total ? ftStep(e) : '';
  box.querySelector('.ft-p-name').textContent = e.name || '';
});

// ── shell ─────────────────────────────────────────────────────────────────

function renderFileTherapy() {
  const view = $('#view-filetherapy-tool');
  const count = {
    organize: ft.plan && ft.plan.ok ? ft.plan.items.length : 0,
    rename: ft.names && ft.names.ok ? ft.names.items.length : 0,
    shrink: ft.big && ft.big.ok ? ft.big.items.length : 0,
    mp3: ft.vids && ft.vids.ok ? ft.vids.items.length : 0,
    duplicates: ft.dups && ft.dups.ok ? ft.dups.groups.reduce((s, g) => s + g.files.length - 1, 0) : 0
  };
  const nav = (id, label) => `
    <button class="mgr-nav ft-nav ${ft.pane === id ? 'active' : ''}" data-ft-pane="${id}">
      <span>${label}</span>${count[id] ? `<span class="ft-count">${count[id].toLocaleString()}</span>` : ''}
    </button>`;
  view.innerHTML = `
    <div class="mgr two ft">
      <div class="mgr-side">
        ${nav('organize', 'Organize')}
        ${nav('rename', 'Smart Rename')}
        ${nav('duplicates', 'Duplicates')}
        ${nav('shrink', 'Shrink Images')}
        ${nav('mp3', 'Video to MP3')}
        ${nav('history', 'History & Undo')}
        <div class="ft-promise">Nothing is overwritten or erased for good. Your own folders are left alone, and nothing is uploaded.</div>
      </div>
      <div class="mgr-items" id="ft-main"></div>
    </div>`;
  view.querySelectorAll('[data-ft-pane]').forEach((b) => b.onclick = () => {
    ft.pane = b.dataset.ftPane;
    ft.done = null;
    renderFileTherapy();
  });
  const main = $('#ft-main');
  if (ft.working && ft.working.pane !== 'landing') { ftRenderWorking(main); return; }
  if (ft.done) { ftRenderDone(main); return; }
  ({ organize: ftRenderOrganize, rename: ftRenderRename, shrink: ftRenderShrink, mp3: ftRenderMp3, duplicates: ftRenderDuplicates, history: ftRenderHistory })[ft.pane](main);
}

function ftRenderWorking(main) {
  const w = ft.working;
  main.innerHTML = `
    <div class="mgr-empty" id="ft-progress" role="status">
      <div class="ft-fly" aria-hidden="true">
        <i style="background:linear-gradient(145deg,#4fd8ea,#128fa8)"></i><i style="background:linear-gradient(145deg,#ff8a7a,#c62828)"></i><i style="background:linear-gradient(145deg,#b79bff,#6d28d9)"></i>
        ${ftFolder()}
      </div>
      <div class="me-title">${esc(w.title)}</div>
      <div class="ft-bar"><div class="ft-bar-fill" style="width:${w.total ? (w.done / w.total) * 100 : 0}%"></div></div>
      <div class="ft-p-count">${w.total ? ftStep(w) : ''}</div>
      <div class="ft-p-name">${esc(w.name)}</div>
      ${w.note ? `<div class="ft-p-note">${esc(w.note)}</div>` : ''}
      <button class="btn" id="ft-stop">Stop</button>
    </div>`;
  $('#ft-stop').onclick = (e) => { e.target.disabled = true; e.target.textContent = 'Stopping…'; window.lcino.tidyCancel(); };
}

const ftFolder = () => `
  <svg viewBox="0 0 120 92" width="120" height="92" aria-hidden="true">
    <defs><linearGradient id="ftFold" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ffd977"/><stop offset="1" stop-color="#d98a12"/></linearGradient></defs>
    <path d="M10 16a9 9 0 0 1 9-9h25l12 12h45a9 9 0 0 1 9 9v46a9 9 0 0 1-9 9H19a9 9 0 0 1-9-9z" fill="#b5650a"/>
    <path d="M10 36a8 8 0 0 1 8-8h84a8 8 0 0 1 8 8v38a9 9 0 0 1-9 9H19a9 9 0 0 1-9-9z" fill="url(#ftFold)"/>
    <path d="M16 33h88" stroke="#fff" stroke-opacity=".5" stroke-width="2" stroke-linecap="round"/>
  </svg>`;

// Result of the last action, with Undo right there.
function ftRenderDone(main) {
  const d = ft.done;
  const problems = [...(d.failed || []).map((f) => `<li><b>${esc(f.name)}</b> ${esc(f.reason)}</li>`), ...(d.renamed || []).map((f) => `<li><b>${esc(f.name)}</b> That name was taken, so it is now “${esc(f.now)}”.</li>`)];
  main.innerHTML = `
    <div class="ft-done">
      <div class="ft-check ${d.good ? '' : 'warn'}">${d.good
        ? '<svg viewBox="0 0 24 24" width="44" height="44" fill="none"><path d="M6 12.6l4 4 8-9" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg viewBox="0 0 24 24" width="44" height="44" fill="none"><path d="M12 6.5v7M12 17.4v.1" stroke="#fff" stroke-width="2.8" stroke-linecap="round"/></svg>'}</div>
      <div class="ft-done-title">${esc(d.title)}</div>
      <div class="ft-done-sub">${esc(d.sub)}</div>
      ${problems.length ? `<div class="ft-problems"><div>${ftPlural(problems.length, 'file')} to know about</div><ul>${problems.join('')}</ul></div>` : ''}
      <div class="ft-done-actions">
        ${d.undoId ? '<button class="btn" id="ft-d-undo">Undo</button>' : ''}
        ${d.reveal ? '<button class="btn" id="ft-d-reveal">Show in Finder</button>' : ''}
        ${d.originalsId ? '<button class="btn" id="ft-d-orig">Remove Originals…</button>' : ''}
        <button class="mgr-done" id="ft-d-ok">Done</button>
      </div>
    </div>`;
  $('#ft-d-ok').onclick = () => { ft.done = null; renderFileTherapy(); };
  if (d.undoId) $('#ft-d-undo').onclick = () => ftUndo(d.undoId);
  if (d.originalsId) $('#ft-d-orig').onclick = () => ftRemoveOriginals(d.originalsId);
  if (d.reveal) $('#ft-d-reveal').onclick = () => window.lcino.reveal(d.reveal);
}

const ftLoading = (main, text) => { main.innerHTML = `<div class="mgr-empty"><div class="spinner"></div><div class="me-sub">${esc(text)}</div></div>`; };
const ftEmpty = (title, sub, button = '') => `<div class="mgr-empty ft-empty">${ftFolder()}<div class="me-title">${esc(title)}</div><div class="me-sub">${esc(sub)}</div>${button}</div>`;
const ftBlocked = (r) => (r.blocked && r.blocked.length ? `<div class="mgr-note ft-warn">LcinoCare cannot read ${esc(r.blocked.join(', '))}. Allow it in System Settings → Privacy &amp; Security → Files and Folders.</div>` : '');

// Load small previews for the rows in view, a few at a time.
function ftLoadThumbs(main) {
  const show = (el, url) => { if (url) el.innerHTML = `<img src="${url}" alt="">`; };
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      const id = e.target.dataset.ftThumb;
      if (ft.thumbs.has(id)) { show(e.target, ft.thumbs.get(id)); continue; }
      window.lcino.tidyThumb(id).then((url) => { ft.thumbs.set(id, url); show(e.target, url); }).catch(() => {});
    }
  }, { root: main, rootMargin: '120px' });
  main.querySelectorAll('[data-ft-thumb]').forEach((el) => {
    if (['images', 'videos', 'pdfs'].includes(el.dataset.ftType || ftTypeOf(el.dataset.ftName || ''))) seen.observe(el);
  });
}

// ── organize ──────────────────────────────────────────────────────────────

async function ftRenderOrganize(main) {
  if (!ft.plan || !ft.over) {
    ftLoading(main, 'Looking at your loose files…');
    try { await ftLoadPlan(); } catch (err) { ft.plan = { ok: false, reason: String(err.message || err) }; }
    if (ft.pane === 'organize') ftDraw();
    return;
  }
  const o = ft.over;
  const p = ft.plan;
  const items = p.ok ? p.items : [];
  const chosen = items.filter((i) => !ft.off.has(i.id));
  const folders = (p.categories || []).map((c) => ({ ...c, files: items.filter((i) => i.category === c.id) })).filter((c) => c.files.length);

  const folderHtml = (c) => {
    const on = c.files.filter((i) => !ft.off.has(i.id)).length;
    const shown = ft.open.has(c.id) ? c.files : c.files.slice(0, FT_SHOW);
    return `
      <section class="ft-folder">
        <label class="ft-folder-head">
          <input type="checkbox" data-ft-folder="${c.id}" ${on === c.files.length ? 'checked' : ''} ${on && on < c.files.length ? 'data-some' : ''}>
          ${ftIcon(c.id, 38)}
          <span class="ft-folder-name"><b>${esc(c.folder)}</b><small>${ftPlural(c.files.length, 'file')} · ${fmtBytes(c.files.reduce((s, i) => s + i.sizeBytes, 0))}</small></span>
        </label>
        ${shown.map((i) => `
          <label class="mgr-item ft-row">
            <input type="checkbox" data-ft-item="${i.id}" ${ft.off.has(i.id) ? '' : 'checked'}>
            ${ftThumb(i.id, i.category).replace('data-ft-thumb', `data-ft-type="${i.category}" data-ft-thumb`)}
            <span class="mi-info"><span class="mi-name">${esc(i.name)}</span><span class="mi-sub">${esc(i.source)} <i class="ft-arrow">→</i> ${esc(c.folder)}</span></span>
            <span class="mi-size">${fmtBytes(i.sizeBytes)}</span>
          </label>`).join('')}
        ${c.files.length > FT_SHOW ? `<button class="ft-more" data-ft-more="${c.id}">${ft.open.has(c.id) ? 'Show less' : `Show all ${c.files.length}`}</button>` : ''}
      </section>`;
  };

  const skipped = p.skipped || [];
  const free = o.locations.find((l) => o.destRoot.startsWith(`${l.path}/`));
  main.innerHTML = `
    <div class="ft-head">
      <div><div class="mgr-pane-title">Organize</div><div class="mgr-pane-desc">Loose files go into a folder for their type. Check the list, then organize.</div></div>
      <button class="btn small" id="ft-refresh">Refresh</button>
    </div>
    <div class="ft-route">
      <div class="ft-from"><span class="ft-lab">From</span>${o.sources.map((s) => `<button class="ft-chip ${s.on ? 'on' : ''}" data-ft-source="${s.id}" aria-pressed="${s.on}">${esc(s.label)}</button>`).join('')}</div>
      <div class="ft-to"><span class="ft-lab">To</span><button class="ft-chip ft-dest" id="ft-dest" title="${esc(o.destRoot)}">${esc(o.destLabel)} / File Therapy <span aria-hidden="true">▾</span></button></div>
    </div>
    ${free && free.freeBytes != null ? `<div class="ft-free">${esc(free.label)} has ${fmtBytes(free.freeBytes)} free.</div>` : ''}
    ${o.destReady ? '' : `<div class="mgr-note ft-warn">${esc(o.destLabel)} is not connected. Plug it in, or choose another place.</div>`}
    ${ftBlocked(p)}
    ${!p.ok ? `<div class="mgr-note ft-warn">${esc(p.reason)}</div>` : ''}
    ${folders.map(folderHtml).join('')}
    ${skipped.length ? `<details class="ft-skipped"><summary>${ftPlural(skipped.length, 'file')} will stay where ${skipped.length === 1 ? 'it is' : 'they are'}</summary>${skipped.map((s) => `<div><b>${esc(s.name)}</b><span>${FT_WHY[s.reason] || ''}</span></div>`).join('')}</details>` : ''}
    ${p.ok && !items.length ? `<div class="ft-inline-empty">${ftFolder()}<div class="me-title">${o.sources.some((s) => s.on) ? 'Already tidy' : 'No folder chosen'}</div><div class="me-sub">${o.sources.some((s) => s.on) ? 'There are no loose files to sort right now.' : 'Turn on Downloads, Desktop or Documents above.'}</div></div>` : ''}
  `;
  if (items.length) {
    main.insertAdjacentHTML('afterend', `
      <div class="mgr-bar ft-bar-main">
        <div class="mb-info" id="ft-sum">${ftPlural(chosen.length, 'file')} selected<span>·</span>${fmtBytes(chosen.reduce((s, i) => s + i.sizeBytes, 0))}</div>
        <button class="mgr-done" id="ft-go" ${chosen.length && o.destReady ? '' : 'disabled'}>Organize ${ftPlural(chosen.length, 'File')}</button>
      </div>`);
    $('#ft-go').onclick = () => ftOrganize(chosen.map((i) => i.id));
  }

  const redraw = () => { const y = main.scrollTop; renderFileTherapy(); $('#ft-main').scrollTop = y; };
  const toggle = (id, on) => { if (on) ft.off.delete(id); else ft.off.add(id); };
  main.querySelectorAll('[data-some]').forEach((c) => { c.indeterminate = true; });
  main.querySelectorAll('[data-ft-item]').forEach((c) => c.onchange = () => { toggle(c.dataset.ftItem, c.checked); redraw(); });
  main.querySelectorAll('[data-ft-folder]').forEach((c) => c.onchange = () => {
    folders.find((f) => f.id === c.dataset.ftFolder).files.forEach((i) => toggle(i.id, c.checked));
    redraw();
  });
  main.querySelectorAll('[data-ft-more]').forEach((b) => b.onclick = () => {
    const id = b.dataset.ftMore;
    if (!ft.open.delete(id)) ft.open.add(id);
    redraw();
  });
  const reload = () => { ftForget(); ftDraw(); };
  main.querySelectorAll('[data-ft-source]').forEach((b) => b.onclick = async () => {
    await window.lcino.tidySetSources({ [b.dataset.ftSource]: !b.classList.contains('on') });
    reload();
  });
  $('#ft-refresh').onclick = reload;
  const options = Object.fromEntries(o.locations.map((l) => [l.id, `${l.label}${l.freeBytes != null ? ` — ${fmtBytes(l.freeBytes)} free` : ''}`]));
  options.choose = 'Choose Folder…';
  const current = o.locations.find((l) => o.destRoot === `${l.path}/File Therapy`);
  wireDropdown($('#ft-dest'), options, current ? current.id : '', async (id) => {
    const r = id === 'choose' ? await window.lcino.tidyChooseDest() : await window.lcino.tidySetDest(id);
    if (r.canceled) return;
    if (!r.ok) { toast(r.reason, 'err'); return; }
    reload();
  });
  ftLoadThumbs(main);
}

async function ftOrganize(ids) {
  const r = await ftWork('Putting files in their folders…', () => window.lcino.tidyOrganize(ids));
  if (!r) return;
  ftForget();
  if (r.ok && r.moved) sfx('done');
  ft.done = r.ok ? {
    good: r.moved > 0 && !r.failed.length,
    title: r.moved ? `${ftPlural(r.moved, 'file')} organized` : 'No files were moved',
    sub: r.stopped ? 'You stopped it. The rest stay where they were.' : r.moved ? `${fmtBytes(r.bytes)} sorted into ${shortPath(r.destRoot)}.` : 'Everything is still where it was.',
    failed: r.failed, undoId: r.batchId, reveal: r.moved ? r.destRoot : null
  } : { good: false, title: 'Nothing was moved', sub: r.reason };
  ftDraw();
}

// ── smart rename ──────────────────────────────────────────────────────────

async function ftRenderRename(main) {
  if (!ft.names) {
    const r = await ftWork('Looking inside your files…', async () => { await ftLoadNames(); return ft.names; }, 'The first time can take up to a minute.');
    if (r && !r.ok) ft.names = r;
    if (r) ftDraw();
    return;
  }
  const n = ft.names;
  const again = '<button class="mgr-done" id="ft-again">Find Names</button>';
  const rescan = () => { ft.names = null; renderFileTherapy(); };
  if (!n.ok || !n.items.length) {
    main.innerHTML = (n.ok ? ftBlocked(n) : '') + (n.ok
      ? ftEmpty('Names look good', `Checked ${ftPlural(n.checked, 'file')}. None is called “untitled” or has a random name.`, again)
      : ftEmpty(n.stopped ? 'Search stopped' : 'Could not finish', n.stopped ? 'Nothing was changed.' : n.reason, again));
    $('#ft-again').onclick = rescan;
    return;
  }
  const row = (i) => `
    <div class="mgr-item ft-row ft-name">
      <input type="checkbox" data-ft-pick="${i.id}" aria-label="Rename ${esc(i.name)}" ${ft.pick.has(i.id) ? 'checked' : ''}>
      ${ftThumb(i.id, i.category).replace('data-ft-thumb', `data-ft-type="${i.category}" data-ft-thumb`)}
      <span class="mi-info">
        <span class="mi-sub">${esc(i.name)} · ${esc(i.source)}</span>
        <span class="ft-field"><input type="text" data-ft-typed="${i.id}" value="${esc(ft.typed.get(i.id))}" maxlength="120" spellcheck="false" aria-label="New name for ${esc(i.name)}"><span>${esc(i.ext)}</span></span>
      </span>
      <span class="ft-why">${FT_NAMED[i.why]}</span>
    </div>`;
  const found = n.items.filter((i) => i.why !== 'date');
  const dated = n.items.filter((i) => i.why === 'date');
  main.innerHTML = `
    <div class="ft-head">
      <div><div class="mgr-pane-title">Smart Rename</div><div class="mgr-pane-desc">These names say nothing about the file, so here are better ones from what is inside. Click a name to change it.</div></div>
      <button class="btn small" id="ft-again">Refresh</button>
    </div>
    ${ftBlocked(n)}
    ${found.length ? `<section class="ft-folder">${found.map(row).join('')}</section>` : ''}
    ${dated.length ? `<section class="ft-folder"><div class="ft-group-note"><b>Nothing readable inside</b>These would only get a date. Tick them, or type your own name.</div>${dated.map(row).join('')}</section>` : ''}`;
  main.insertAdjacentHTML('afterend', `
    <div class="mgr-bar ft-bar-main">
      <div class="mb-info" id="ft-sum"></div>
      <button class="mgr-done" id="ft-go"></button>
    </div>`);
  // Updated in place, so typing never loses the cursor.
  const sum = () => {
    const go = $('#ft-go');
    $('#ft-sum').textContent = `${ftPlural(ft.pick.size, 'file')} selected`;
    go.textContent = `Rename ${ftPlural(ft.pick.size, 'File')}`;
    go.disabled = !ft.pick.size;
  };
  sum();
  const box = (id) => main.querySelector(`[data-ft-pick="${id}"]`);
  const pick = (id, on) => { if (on) ft.pick.add(id); else ft.pick.delete(id); box(id).checked = on; sum(); };
  main.querySelectorAll('[data-ft-pick]').forEach((c) => c.onchange = () => {
    const id = c.dataset.ftPick;
    if (c.checked && !ft.typed.get(id).trim()) { c.checked = false; toast('Type a name first.'); return; }
    pick(id, c.checked);
  });
  main.querySelectorAll('[data-ft-typed]').forEach((t) => {
    t.oninput = () => { ft.typed.set(t.dataset.ftTyped, t.value); pick(t.dataset.ftTyped, !!t.value.trim()); };
    t.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) t.blur(); };
  });
  $('#ft-again').onclick = rescan;
  $('#ft-go').onclick = ftRename;
  ftLoadThumbs(main);
}

async function ftRename() {
  const picks = [...ft.pick].map((id) => ({ id, name: ft.typed.get(id) }));
  const r = await ftWork('Renaming files…', () => window.lcino.tidyRename(picks));
  if (!r) return;
  ftForget();
  if (r.ok && r.renamed) sfx('done');
  ft.done = r.ok ? {
    good: r.renamed > 0 && !r.failed.length,
    title: r.renamed ? `${ftPlural(r.renamed, 'file')} renamed` : 'No files were renamed',
    sub: r.stopped ? 'You stopped it. The rest keep their old names.' : r.renamed ? 'They are in the same folders as before.' : 'Every file still has its old name.',
    failed: r.failed, undoId: r.batchId
  } : { good: false, title: 'Nothing was renamed', sub: r.reason };
  ftDraw();
}

// ── duplicates ────────────────────────────────────────────────────────────

async function ftRenderDuplicates(main) {
  if (!ft.dups) {
    const r = await ftWork('Comparing files…', async () => { await ftLoadDups(); return ft.dups; });
    if (r && !r.ok) ft.dups = r;
    if (r) ftDraw();
    return;
  }
  const d = ft.dups;
  const again = '<button class="mgr-done" id="ft-again">Find Duplicates</button>';
  const rescan = () => { ft.dups = null; renderFileTherapy(); };
  if (!d.ok || !d.groups.length) {
    main.innerHTML = (d.ok ? ftBlocked(d) : '') + (d.ok
      ? ftEmpty('No duplicates', `Compared ${ftPlural(d.checked, 'file')}. Every one is different.`, again)
      : ftEmpty(d.stopped ? 'Search stopped' : 'Could not finish', d.stopped ? 'Nothing was changed.' : d.reason, again));
    $('#ft-again').onclick = rescan;
    return;
  }
  const extras = d.groups.flatMap((g) => g.files.filter((f) => ft.remove.has(f.id)).map(() => g.sizeBytes));
  main.innerHTML = `
    <div class="ft-head">
      <div><div class="mgr-pane-title">Duplicates</div><div class="mgr-pane-desc">These files have exactly the same content, even when the names differ. One copy always stays.</div></div>
      <button class="btn small" id="ft-again">Refresh</button>
    </div>
    ${ftBlocked(d)}
    ${d.groups.map((g) => `
      <section class="ft-folder">
        <div class="ft-folder-head">
          ${ftThumb(g.files[0].id, ftTypeOf(g.files[0].name)).replace('data-ft-thumb', `data-ft-type="${ftTypeOf(g.files[0].name)}" data-ft-thumb`)}
          <span class="ft-folder-name"><b>${esc(g.files[0].name)}</b><small>${g.files.length} identical copies · ${fmtBytes(g.sizeBytes)} each</small></span>
        </div>
        ${g.files.map((f) => {
          const out = ft.remove.has(f.id);
          return `
          <label class="mgr-item ft-row ft-dup ${out ? 'out' : ''}">
            <input type="checkbox" data-ft-dup="${f.id}" data-ft-group="${g.id}" ${out ? 'checked' : ''}>
            <span class="mi-info"><span class="mi-name">${esc(f.name)}</span><span class="mi-sub">${esc(f.source)} · ${fmtDate(f.mtimeMs)}</span></span>
            <span class="ft-tag ${out ? 'trash' : 'keep'}">${out ? 'To Trash' : 'Keep'}</span>
          </label>`;
        }).join('')}
      </section>`).join('')}`;
  main.insertAdjacentHTML('afterend', `
    <div class="mgr-bar ft-bar-main">
      <div class="mb-info">${ftPlural(extras.length, 'extra copy').replace('copys', 'copies')} selected<span>·</span>${fmtBytes(extras.reduce((s, b) => s + b, 0))}</div>
      <button class="mgr-done" id="ft-go" ${extras.length ? '' : 'disabled'}>Move to Trash</button>
    </div>`);
  $('#ft-again').onclick = rescan;
  main.querySelectorAll('[data-ft-dup]').forEach((c) => c.onchange = () => {
    const g = d.groups.find((x) => x.id === c.dataset.ftGroup);
    if (c.checked && g.files.every((f) => f.id === c.dataset.ftDup || ft.remove.has(f.id))) {
      c.checked = false;
      toast('One copy always stays. Untick another copy first.');
      return;
    }
    if (c.checked) ft.remove.add(c.dataset.ftDup); else ft.remove.delete(c.dataset.ftDup);
    const y = main.scrollTop;
    renderFileTherapy();
    $('#ft-main').scrollTop = y;
  });
  $('#ft-go').onclick = () => showModal({
    title: `Move ${extras.length} extra ${extras.length === 1 ? 'copy' : 'copies'} to the Trash?`,
    bodyHtml: 'One copy of each file stays. You can undo this from History &amp; Undo.',
    confirmText: 'Move to Trash',
    onConfirm: ftRemoveDups
  });
  ftLoadThumbs(main);
}

async function ftRemoveDups() {
  const ids = [...ft.remove];
  const r = await ftWork('Moving extra copies to the Trash…', () => window.lcino.tidyRemoveDuplicates(ids));
  if (!r) return;
  ftForget();
  if (r.ok && r.removed) sfx('done');
  ft.done = r.ok ? {
    good: r.removed > 0 && !r.failed.length,
    title: r.removed ? `${r.removed} extra ${r.removed === 1 ? 'copy' : 'copies'} moved to the Trash` : 'Nothing was removed',
    sub: r.stopped ? 'You stopped it. The rest stay where they were.' : r.removed ? `Empty the Trash to free ${fmtBytes(r.bytes)}.` : 'Every copy is still where it was.',
    failed: r.failed, undoId: r.batchId
  } : { good: false, title: 'Nothing was removed', sub: r.reason };
  ftDraw();
}

// ── shrink images and video to MP3 ────────────────────────────────────────

const ftTime = (s) => {
  const t = Math.round(s);
  const [h, m, x] = [Math.floor(t / 3600), Math.floor(t / 60) % 60, String(t % 60).padStart(2, '0')];
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const ftMb = (b) => (b >= 1048576 && b < 104857600 ? `${(b / 1048576).toFixed(1)} MB` : fmtBytes(b));

// Both tools are a list of files with "now → after" sizes and one button.
async function ftRenderConvert(main, t) {
  if (!ft[t.key]) {
    const r = await ftWork(t.looking, async () => {
      ft[t.key] = await t.find();
      ft.sel[t.pane] = new Set((ft[t.key].items || []).filter(t.ticked).map((i) => i.id));
      return ft[t.key];
    });
    if (r && !r.ok) ft[t.key] = r;
    if (r) ftDraw();
    return;
  }
  const d = ft[t.key];
  const sel = ft.sel[t.pane];
  const rescan = () => { ft[t.key] = null; renderFileTherapy(); };
  const skipped = d.skipped || [];
  const skippedHtml = skipped.length ? `<details class="ft-skipped"><summary>${ftPlural(skipped.length, 'video')} cannot be converted</summary>${skipped.map((s) => `<div><b>${esc(s.name)}</b><span>${FT_WHY[s.reason] || ''}</span></div>`).join('')}</details>` : '';
  const head = `
    <div class="ft-head">
      <div><div class="mgr-pane-title">${t.title}</div><div class="mgr-pane-desc">${t.desc}</div></div>
      <button class="btn small" id="ft-again">Refresh</button>
    </div>`;
  if (!d.ok || !d.items.length) {
    main.innerHTML = d.ok
      ? `${head}${ftBlocked(d)}<div class="ft-inline-empty">${ftFolder()}<div class="me-title">${t.none}</div><div class="me-sub">${t.noneSub}</div></div>${skippedHtml}`
      : ftEmpty(d.stopped ? 'Search stopped' : 'Could not finish', d.stopped ? 'Nothing was changed.' : d.reason, '<button class="mgr-done" id="ft-again">Try Again</button>');
    $('#ft-again').onclick = rescan;
    return;
  }
  const row = (i) => `
    <label class="mgr-item ft-row">
      <input type="checkbox" data-ft-sel="${i.id}" ${sel.has(i.id) ? 'checked' : ''}>
      ${ftThumb(i.id, t.type).replace('data-ft-thumb', `data-ft-type="${t.type}" data-ft-thumb`)}
      <span class="mi-info"><span class="mi-name">${esc(i.name)}</span><span class="mi-sub">${t.sub(i)}</span></span>
      <span class="ft-sizes">${ftMb(i.sizeBytes)} <i class="ft-arrow">→</i> <b>${ftMb(i.newSize)}</b></span>
    </label>`;
  main.innerHTML = `${head}${ftBlocked(d)}
    ${t.groups(d.items).filter((g) => g.items.length).map((g) => `
      <section class="ft-folder">${g.title ? `<div class="ft-group-note"><b>${g.title}</b>${g.note}</div>` : ''}${g.items.map(row).join('')}</section>`).join('')}
    ${skippedHtml}`;
  main.insertAdjacentHTML('afterend', `
    <div class="mgr-bar ft-bar-main"><div class="mb-info" id="ft-sum"></div><button class="mgr-done" id="ft-go"></button></div>`);
  const sum = () => {
    const chosen = d.items.filter((i) => sel.has(i.id));
    $('#ft-sum').innerHTML = `${ftPlural(chosen.length, t.word)} selected${chosen.length ? `<span>·</span>${t.total(chosen)}` : ''}`;
    $('#ft-go').textContent = t.button(chosen.length);
    $('#ft-go').disabled = !chosen.length;
  };
  sum();
  main.querySelectorAll('[data-ft-sel]').forEach((c) => c.onchange = () => {
    if (c.checked) sel.add(c.dataset.ftSel); else sel.delete(c.dataset.ftSel);
    sum();
  });
  $('#ft-again').onclick = rescan;
  $('#ft-go').onclick = async () => {
    const r = await ftWork(t.working, () => t.run([...sel]));
    if (!r) return;
    ftForget();
    if (r.ok && r.done) sfx('done');
    ft.done = r.ok
      ? { good: r.done > 0 && !r.failed.length, failed: r.failed, undoId: r.batchId, ...t.result(r) }
      : { good: false, title: t.nothing, sub: r.reason };
    ftDraw();
  };
  ftLoadThumbs(main);
}

const ftAdd = (items, k) => items.reduce((s, i) => s + i[k], 0);

const ftRenderShrink = (main) => ftRenderConvert(main, {
  pane: 'shrink', key: 'big', type: 'images', word: 'image',
  title: 'Shrink Images',
  desc: 'Pictures keep their full width and height. Only very fine detail is compressed, which is hard to see.',
  looking: 'Measuring your pictures…', working: 'Shrinking pictures…', nothing: 'Nothing was changed',
  none: 'Nothing to shrink', noneSub: 'Your JPG and PNG pictures are already small, or cannot be made smaller safely.',
  find: () => window.lcino.tidyFindLarge(), run: (ids) => window.lcino.tidyShrink(ids),
  ticked: (i) => !i.toJpg,
  sub: (i) => `${esc(i.source)} · ${Math.round((1 - i.newSize / i.sizeBytes) * 100)}% smaller`,
  groups: (items) => [
    { items: items.filter((i) => !i.toJpg) },
    { title: 'PNG to JPG', note: 'These get much smaller as JPG. Leave out anything you still want to edit as PNG.', items: items.filter((i) => i.toJpg) }
  ],
  total: (c) => `saves ${ftMb(ftAdd(c, 'sizeBytes') - ftAdd(c, 'newSize'))}`,
  button: (n) => `Shrink ${ftPlural(n, 'Image')}`,
  result: (r) => ({
    title: r.done ? `${ftPlural(r.done, 'image')} shrunk` : 'Nothing was changed',
    sub: r.done ? `${ftMb(r.before)} became ${ftMb(r.after)}. The originals are kept in File Therapy/Originals, so the space is free once you remove them.${r.stopped ? ' You stopped it, so the rest were left alone.' : ''}` : r.stopped ? 'You stopped it before anything changed.' : 'Every picture is as it was.',
    originalsId: r.batchId
  })
});

const ftRenderMp3 = (main) => ftRenderConvert(main, {
  pane: 'mp3', key: 'vids', type: 'videos', word: 'video',
  title: 'Video to MP3',
  desc: 'Saves the sound of a video as an MP3 in File Therapy/Audio. The video itself is not changed.',
  looking: 'Looking for videos…', working: 'Making MP3s…', nothing: 'No MP3 was made',
  none: 'No videos to convert', noneSub: 'Videos in Downloads, Desktop, Documents and File Therapy show up here.',
  find: () => window.lcino.tidyFindVideos(), run: (ids) => window.lcino.tidyToMp3(ids),
  ticked: () => false, // the user says which ones
  sub: (i) => `${esc(i.source)} · ${ftTime(i.seconds)}${i.exists ? ' · an MP3 with this name exists' : ''}`,
  groups: (items) => [{ items }],
  total: (c) => `about ${ftMb(ftAdd(c, 'newSize'))} of MP3`,
  button: (n) => (n ? `Make ${ftPlural(n, 'MP3')}` : 'Make MP3'),
  result: (r) => ({
    title: r.done ? `${ftPlural(r.done, 'MP3')} made` : 'No MP3 was made',
    sub: r.done ? `Saved in ${shortPath(`${r.destRoot}/Audio`)}.${r.stopped ? ' You stopped it, so the rest were not made.' : ''}` : r.stopped ? 'You stopped it. No half-made file was left behind.' : 'Your videos are as they were.',
    reveal: r.done ? `${r.destRoot}/Audio` : null
  })
});

function ftRemoveOriginals(id) {
  showModal({
    title: 'Move the original pictures to the Trash?',
    bodyHtml: 'The smaller pictures stay. After this, Undo no longer works for them, but you can still use Put Back in the Trash until you empty it.',
    confirmText: 'Move to Trash',
    onConfirm: async () => {
      const r = await ftWork('Moving originals to the Trash…', () => window.lcino.tidyTrashOriginals(id));
      if (!r) return;
      ft.hist = null;
      ft.done = r.ok
        ? { good: r.removed > 0 && !r.failed.length, title: r.removed ? `${ftPlural(r.removed, 'original')} moved to the Trash` : 'Nothing was removed', sub: r.removed ? `Empty the Trash to free ${ftMb(r.bytes)}.` : 'The originals are still in File Therapy/Originals.', failed: r.failed }
        : { good: false, title: 'Nothing was removed', sub: r.reason };
      ftDraw();
    }
  });
}

// ── history & undo ────────────────────────────────────────────────────────

async function ftRenderHistory(main) {
  ftLoading(main, 'Loading history…');
  ft.hist = await window.lcino.tidyHistory().catch(() => []);
  if (ft.pane !== 'history' || !ftOnScreen() || !main.isConnected) return;
  if (!ft.hist.length) {
    main.innerHTML = ftEmpty('Nothing to undo yet', 'When you change files here, you can put them back from here.');
    return;
  }
  main.innerHTML = `
    <div class="ft-head"><div><div class="mgr-pane-title">History &amp; Undo</div><div class="mgr-pane-desc">Undo puts files back in the folder they came from, with the name they had.</div></div></div>
    ${ft.hist.map((b) => `
      <div class="mgr-item ft-hist">
        <span class="ft-ico" style="width:38px;height:38px;background:${b.kind === 'organize' ? 'linear-gradient(145deg,#ffcf5c,#c97a0a)' : b.kind === 'rename' ? 'linear-gradient(145deg,#b79bff,#6d28d9)' : b.kind === 'mp3' ? 'linear-gradient(145deg,#ff8fc0,#c2185b)' : b.kind === 'shrink' ? 'linear-gradient(145deg,#5ee07a,#1e9e46)' : 'linear-gradient(145deg,#4fd8ea,#128fa8)'}">${MODS.glyph({ organize: 'filetherapy', rename: 'rename', shrink: 'shrink', mp3: 'mp3' }[b.kind] || 'duplicates', 22)}</span>
        <span class="mi-info">
          <span class="mi-name">${b.kind === 'duplicates' ? `Removed ${b.count} extra ${b.count === 1 ? 'copy' : 'copies'}` : FT_KINDS[b.kind].text(b.count)}</span>
          <span class="mi-sub">${new Date(b.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · ${esc(b.sample.join(', '))}${b.count > b.sample.length ? ` and ${b.count - b.sample.length} more` : ''}</span>
        </span>
        <span class="mi-size">${b.kind === 'shrink' ? 'saved ' : ''}${fmtBytes(b.bytes)}</span>
        ${b.originals ? `<button class="btn small" data-ft-orig="${b.id}">Remove Originals…</button>` : ''}
        ${b.left ? `<button class="btn small" data-ft-undo="${b.id}">${b.left < b.count ? `Undo ${b.left} left` : 'Undo'}</button>` : `<span class="ft-tag keep">${b.gone ? 'Originals removed' : 'Undone'}</span>`}
      </div>`).join('')}`;
  main.querySelectorAll('[data-ft-orig]').forEach((b) => b.onclick = () => ftRemoveOriginals(b.dataset.ftOrig));
  main.querySelectorAll('[data-ft-undo]').forEach((b) => b.onclick = () => ftUndo(b.dataset.ftUndo));
}

async function ftUndo(id) {
  const r = await ftWork('Putting files back…', () => window.lcino.tidyUndo(id));
  if (!r) return;
  ftForget();
  if (r.ok && r.restored) sfx('done');
  ft.done = r.ok ? {
    good: r.restored > 0 && !r.failed.length,
    title: !r.restored ? 'Nothing was put back' : r.kind === 'mp3' ? `${ftPlural(r.restored, 'MP3')} removed` : `${ftPlural(r.restored, 'file')} put back`,
    sub: r.stopped ? 'You stopped it. You can undo the rest from History & Undo.' : r.failed.length ? 'Some files could not be put back.' : r.kind === 'mp3' ? 'Your videos were never changed. An MP3 you edited yourself is kept.' : 'Everything is where it was before.',
    failed: r.failed, renamed: r.renamed
  } : { good: false, title: 'Could not undo', sub: r.reason };
  ftDraw();
}
