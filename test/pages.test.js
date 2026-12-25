'use strict';

// Every button, tool and search result has to lead to a page that exists.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const app = read('renderer/app.js');
const block = app.slice(app.indexOf('const VIEWS = {'), app.indexOf('\n};', app.indexOf('const VIEWS = {')));
const views = new Map([...block.matchAll(/^ {2}'?([\w-]+)'?: \{(.*)$/gm)].map((m) => [m[1], (m[2].match(/section: '([\w-]+)'/) || [])[1] || `view-${m[1]}`]));

const ctx = { window: {} };
vm.runInNewContext(read('renderer/modules.js'), ctx);
const { MODULES, TOOLS } = ctx.window.LcinoModules;
const search = require('../src/main/search');
search.buildFrom(null, null);

test('no link leads to a missing page', () => {
  assert.ok(views.size > 30);
  const links = [
    ...MODULES.flatMap((m) => [m.id, m.scanTo, ...(m.rows || []).map((r) => r.view)]), ...TOOLS.map((t) => t.view),
    ...[...app.matchAll(/(?:showView|openView)\('([\w-]+)'/g)].map((m) => m[1]),
    ...[...read('main/checkup.js').matchAll(/view: '([\w-]+)'/g)].map((m) => m[1])
  ].filter(Boolean);
  for (const v of links) assert.ok(views.has(v), v);
  for (const file of ['renderer/index.html', 'renderer/mock.html']) {
    const html = read(file);
    for (const [name, section] of views) assert.ok(html.includes(`id="${section}"`), `${name} in ${file}`);
  }
});

test('search finds the merged pages by their old names', () => {
  const first = (q) => (search.query(q).feature || []).map((e) => e.view);
  assert.ok(first('smart clean').includes('cleanup-manager'));
  for (const q of ['login items', 'background items', 'startup']) assert.ok(first(q).includes('guard'), q);
  for (const e of Object.values(search.query('e')).flat()) if (e.view) assert.ok(views.has(e.view), e.view);
});

test('My Tools names each page once', () => {
  const seen = TOOLS.filter((t) => t.view).map((t) => `${t.view}/${t.pane || ''}`);
  assert.equal(seen.filter((v, i) => seen.indexOf(v) !== i).join(), '');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8'), new RegExp(`${TOOLS.length} focused tools`));
});
