'use strict';

// LcinoCare — shows the app in Bengali. The pages are written in English; this
// layer swaps each text for its Bengali one from bn.js just before it is drawn,
// so page code never has to know about languages. A text without a Bengali
// entry stays English: tool names, badges and macOS names are left that way on
// purpose. Used by the pages (a <script>) and by the main process (require).

(function (root) {
  const dict = typeof module !== 'undefined' && module.exports ? require('./bn') : root.LCINO_BN;

  const MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  const DAYS = { sun: 'রবিবার', mon: 'সোমবার', tue: 'মঙ্গলবার', wed: 'বুধবার', thu: 'বৃহস্পতিবার', fri: 'শুক্রবার', sat: 'শনিবার' };
  const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  const TAIL = '(?:,? (\\d{4}))?((?:,| at)? \\d{1,2}:\\d{2}.*)?';
  const DAY_FIRST = new RegExp(`^(?:([a-z]{3})[a-z]*,? )?(\\d{1,2}) ${MON}${TAIL}$`, 'i');
  const MONTH_FIRST = new RegExp(`^(?:([a-z]{3})[a-z]*,? )?${MON} (\\d{1,2})${TAIL}$`, 'i');
  const month = (m) => MONTHS['janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m.toLowerCase()) / 3];

  // "3 Mar 2025", "Mar 3, 2025" and "Monday, 3 March 2025" → "3 মার্চ 2025"
  function date(s) {
    let m = DAY_FIRST.exec(s);
    let [week, day, mon] = m ? [m[1], m[2], m[3]] : [];
    if (!m) { m = MONTH_FIRST.exec(s); if (!m) return null; [week, mon, day] = [m[1], m[2], m[3]]; }
    if (week && !DAYS[week.toLowerCase()]) return null;
    return `${week ? `${DAYS[week.toLowerCase()]}, ` : ''}${day} ${month(mon)}${m[4] ? ` ${m[4]}` : ''}${(m[5] || '').replace(/^ at/, ',')}`;
  }

  // Keys with {} are patterns. A hole glued to a word is its plural ending.
  const plain = new Map();
  const patterns = [];
  // "· 3 GB swap" may also be met without its dot.
  const undotted = Object.entries(dict).filter(([en, bn]) => en.startsWith('· ') && bn.startsWith('· ')).map(([en, bn]) => [en.slice(2), bn.slice(2)]);
  for (const [en, bn] of [...undotted, ...Object.entries(dict)]) {
    if (!en.includes('{}')) { plain.set(en, bn); continue; }
    const bits = en.split('{}');
    const re = bits.map((bit, i) => {
      const text = bit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (i === bits.length - 1) return text;
      // Two holes side by side: the first takes it all, and part() sorts it out.
      if (bits[i + 1] === '' && i + 1 < bits.length - 1) return `${text}(.*)`;
      // After a full stop comes another sentence or nothing, so "245.1" is no match.
      if (/[.!?…]$/.test(bit)) return `${text}((?: .*)?)`;
      return text + (/[a-z]{2}$/.test(bit) && !/^[a-z]/i.test(bits[i + 1]) ? '([a-z]{0,4}|[^a-z].*?)' : '(.*?)');
    }).join('');
    const letters = bits.join('').replace(/[^a-z]/gi, '').length;
    patterns.push({
      re: new RegExp(`^${re}$`, 's'), bn, letters,
      counts: [...bn.matchAll(/\{(\d)\}(?:টা| (?:মিনিট|ঘণ্টা|দিন|সপ্তাহ|মাস|বছর)(?![\u0980-\u09FF]))/g)].map((m) => m[1] - 1), // must be numbers
      own: bits.map((bit) => /[.!?…] ?$/.test(bit)), // this hole holds sentences of its own
      probe: bits.reduce((a, b) => (b.length > a.length ? b : a)),
      weak: letters < 4 // "on {}", "for {}": only around a number or a date
    });
  }
  patterns.sort((a, b) => b.letters - a.letters);

  // Bengali glues its endings to the word before: "3টা ফাইল" + "-এর" → "3টা ফাইলের".
  const ENDINGS = { 'এর': ['ের', 'র', 'য়ের'], 'র': ['ের', 'র', 'য়ের'], 'এ': ['ে', 'তে', 'য়'], 'তে': ['ে', 'তে', 'য়'], 'কে': ['কে', 'কে', 'কে'] };
  const BN_END = /[\u0980-\u09E5\u09F0-\u09FF]$/;
  function join(bn, parts) {
    return bn.replace(/\{(\d)\}(?:-(এর|র|এ|তে|কে)(?![\u0980-\u09FF]))?/g, (_all, n, ending) => {
      const part = parts[n - 1] ?? '';
      if (!ending) return part;
      if (!BN_END.test(part)) return `${part}-${ending}`;
      const kind = /[\u09BE\u0986]$/.test(part) ? 2 : /[\u09BF-\u09CC\u0985-\u0994]$/.test(part) ? 1 : 0;
      return part + (kind === 2 && ending !== 'এ' && ending !== 'তে' ? ENDINGS[ending][1] : ENDINGS[ending][kind]);
    });
  }

  const FILE = /\.[a-z0-9]{2,5}$/i;
  const PATH = /^[~/](?!.* · )/; // but "~/Library/Caches · 5 items" has words behind it
  const NEXT = '(?=[A-Z0-9“]|macOS|iPhone|iPad|npm)'; // how a new sentence starts
  const SEVERAL = new RegExp(`[.!?…] +${NEXT}| · `); // more than one text in a row
  const cache = new Map();
  const missed = new Set();

  // `whole` false: refuse a pattern that would swallow the end of a sentence in
  // one of its holes, because the sentences are better translated one by one.
  function lookup(s, inner, whole = true) {
    const exact = plain.get(s) ?? (inner ? plain.get(s[0].toUpperCase() + s.slice(1)) ?? plain.get(s[0].toLowerCase() + s.slice(1)) : undefined);
    if (exact !== undefined) return exact;
    const d = date(s);
    if (d) return d;
    for (const p of patterns) {
      if (!s.includes(p.probe)) continue;
      const m = p.re.exec(s);
      if (!m) continue;
      const holes = m.slice(1);
      if (p.counts.some((n) => !/^\d[\d.,]*$/.test(holes[n]))) continue;
      if (p.weak && (/^[·✓⚠—] /.test(s) || holes.some((h) => h.split(' ').length > 4) || !holes.some((h) => /\d/.test(h) && !FILE.test(h)))) continue;
      if (p.letters < 12 && holes.some((h, i) => !p.own[i] && h.split(' ').length > 7)) continue; // a sentence that happens to hold these words
      if (holes.some((h, i) => !p.own[i] && /^[.!?…]( |$)/.test(h))) continue; // the next sentence, not a part of this one
      if (!whole && holes.some((h, i) => !p.own[i] && (SEVERAL.test(h.replace(/^ · /, '')) || /[.!?…]$/.test(h.trim())))) continue;
      return join(p.bn, holes.map((h) => part(h)));
    }
    if (/[^.]\.$/.test(s) && !SEVERAL.test(s)) { // the same words with a full stop
      const bare = lookup(s.slice(0, -1), inner, whole);
      if (bare !== null) return `${bare}।`;
    }
    return null;
  }

  function find(s, inner) {
    const whole = SEVERAL.test(s) ? null : lookup(s, inner);
    if (whole !== null) return whole;
    const several = SEVERAL.test(s) ? lookup(s, inner, false) : null;
    if (several !== null) return several;
    const edge = /^([·✓⚠—] )?(.*?)( ·)?$/s.exec(s); // a dot or a tick in front or behind
    if (edge[1] || edge[3]) {
      const mid = find(edge[2], inner);
      return mid === null ? null : (edge[1] || '') + mid + (edge[3] || '');
    }
    return split(s) ?? (SEVERAL.test(s) ? lookup(s, inner) : null);
  }

  // A text put together from several: translate what can be.
  function split(s) {
    for (const [cut, glue] of [[/ · /, ' · '], [new RegExp(`(?<=[.!?…]) ${NEXT}`), ' '], [/, /, ', ']]) {
      const bits = s.split(cut);
      if (bits.length < 2) continue;
      const done = bits.map((b) => part(b));
      if (done.some((b, i) => b !== bits[i])) return done.join(glue);
    }
    return null;
  }

  function part(s) {
    const [, before, core, after] = /^(\s*)(.*?)(\s*)$/s.exec(s);
    if (!/[A-Za-z]{2}/.test(core) || PATH.test(core)) return s;
    const found = find(core, true);
    return found === null ? s : before + found + after;
  }

  function bengali(s) {
    if (typeof s !== 'string' || !/[A-Za-z]{2}/.test(s)) return s;
    if (cache.has(s)) return cache.get(s);
    const [, before, core, after] = /^(\s*)(.*?)(\s*)$/s.exec(s);
    const text = core.replace(/\s+/g, ' ');
    let out = s;
    if (!PATH.test(text) && !/^[\d.,]+ [KMGT]?B$/.test(text)) {
      const found = find(text);
      if (found === null) missed.add(text); else out = before + found + after;
    }
    if (cache.size > 6000) cache.clear();
    cache.set(s, out);
    return out;
  }

  const api = { bengali, missed };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  // ── in a page ─────────────────────────────────────────────────────────────

  const ATTRS = ['title', 'aria-label', 'placeholder'];
  // Tags stay English, as do badges and anything marked translate="no".
  const SKIP = 'script, style, textarea, [translate="no"], .state, .badge, .ft-tag, .mi-risk, .mm-badge, .loc-badge';
  const texts = new WeakMap(); // node → { en, shown }
  const attrs = new WeakMap(); // element → { name: { en, shown } }
  let on = false;

  function swap(known, now) {
    const en = known && known.shown === now ? known.en : now; // not ours: the page wrote it
    return { en, shown: on ? bengali(en) : en };
  }
  function doText(node) {
    if (node.parentElement?.closest(SKIP)) return;
    const next = swap(texts.get(node), node.data);
    texts.set(node, next);
    if (node.data !== next.shown) node.data = next.shown;
  }
  function doAttr(el, name) {
    if (!el.hasAttribute(name) || el.closest('[translate="no"]')) return;
    const known = attrs.get(el) || {};
    const next = swap(known[name], el.getAttribute(name));
    attrs.set(el, { ...known, [name]: next });
    if (el.getAttribute(name) !== next.shown) el.setAttribute(name, next.shown);
  }
  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) { doText(node); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    for (const name of ATTRS) doAttr(node, name);
    const it = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (it.nextNode()) {
      if (it.currentNode.nodeType === Node.TEXT_NODE) doText(it.currentNode);
      else for (const name of ATTRS) doAttr(it.currentNode, name);
    }
  }

  // Runs before the browser draws, so English never flashes up.
  const watch = new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === 'childList') c.addedNodes.forEach((n) => { if (n.isConnected) walk(n); });
      else if (c.type === 'characterData') { if (c.target.isConnected) doText(c.target); }
      else doAttr(c.target, c.attributeName);
    }
  });

  api.set = (lang) => {
    if (on === (lang === 'bn')) return;
    on = lang === 'bn';
    document.documentElement.lang = on ? 'bn' : 'en';
    watch.disconnect();
    if (document.body) walk(document.body);
    if (on) watch.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  };
  root.LcinoI18n = api;
  // The screen for wiping the display has no bridge; it gets the language in its address.
  api.set(root.lcino?.lang || new URLSearchParams(location.search).get('lang') || 'en');
  root.lcino?.onLanguage?.(api.set);
})(typeof window === 'undefined' ? globalThis : window);
