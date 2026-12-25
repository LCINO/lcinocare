'use strict';

// LcinoCare — lists every text in the source that may reach the screen, with {}
// for the parts that change. test/i18n.test.js uses it to find texts that have
// no Bengali yet. Run: node --expose-internals scripts/i18n-strings.js
// (the parser is the one inside Node, so the project needs no extra package)

const acorn = require('internal/deps/acorn/acorn/dist/acorn');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const list = (dir, skip) => fs.readdirSync(path.join(SRC, dir)).filter((f) => /\.(js|html)$/.test(f) && !skip.test(f)).map((f) => path.join(SRC, dir, f));
const files = [...list('renderer', /^mock/), ...list('main', /preload|mediaworker/)];

const found = new Set();
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&nbsp;': '\u00a0', '&#39;': "'", '&rarr;': '→' };

// Code that only looks like text: selectors, paths, bundle ids, CSS.
function isCode(s) {
  if (!s.includes(' ') && /^[a-z0-9_:.\/@#[\]='"*>()$-]+$/.test(s)) return true;
  if (/^[/~.#-]/.test(s) || /^(https?:|x-apple|com\.|--)/.test(s)) return true;
  if (/^[\w-]+(\/[\w.{}-]+)+$/.test(s)) return true;
  return /[{};]\s*$/.test(s) && /[:=]/.test(s) && !/\{\}$/.test(s);
}

function add(raw, literal) {
  const s = raw.replace(/&[a-z#0-9]+;/g, (e) => ENTITIES[e] ?? e).replace(/\s+/g, ' ').trim();
  if (!/[A-Za-z]{2}/.test(s.replace(/\{\}/g, '')) || /[\u0980-\u09FF]/.test(s)) return;
  if (!literal || !isCode(s)) found.add(s);
}

function addHtml(raw) {
  const html = raw.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<!--[\s\S]*?-->|<svg[\s\S]*?<\/svg>/g, '<x>');
  for (const m of html.matchAll(/\b(?:title|aria-label|placeholder)="([^"]*)"/g)) add(m[1]);
  for (const t of html.replace(/<[a-z!/][^>]*>/gi, '\u0001').split('\u0001')) {
    if (!/="|"\s*$/.test(t) || / [a-z]+ /.test(t)) add(t);
  }
}

function walk(node, parent) {
  if (!node || typeof node.type !== 'string') return;
  if (node.type === 'CallExpression' && (node.callee.name === 'require' || node.callee.object?.name === 'console')) return;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    if (parent?.type === 'Property' && parent.key === node && !node.value.includes(' ')) return;
    if (/<\w/.test(node.value)) addHtml(node.value); else add(node.value, true);
  }
  if (node.type === 'TemplateLiteral') {
    const s = node.quasis.map((q) => q.value.cooked).join('{}');
    if (/<[\w/]/.test(s)) addHtml(s); else add(s, true);
  }
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) v.forEach((c) => walk(c, node));
    else if (v && typeof v.type === 'string') walk(v, node);
  }
}

for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.html')) addHtml(text);
  else walk(acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, allowHashBang: true }));
}
process.stdout.write(JSON.stringify([...found]));
