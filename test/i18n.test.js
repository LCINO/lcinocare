'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const bn = require('../src/i18n/bn');
const { bengali } = require('../src/i18n/i18n');
const language = require('../src/main/language');
const search = require('../src/main/search');

test('every text has its Bengali, or is listed as staying English', () => {
  const script = path.join(__dirname, '..', 'scripts', 'i18n-strings.js');
  const texts = JSON.parse(execFileSync(process.execPath, ['--expose-internals', script], { encoding: 'utf8', maxBuffer: 1e8 }));
  assert.ok(texts.length > 2000);
  const english = new Set(fs.readFileSync(path.join(__dirname, 'i18n-english.txt'), 'utf8').split('\n'));
  const missing = texts.filter((t) => bn[t] === undefined && !english.has(t.replace(/\n/g, '\\n')));
  assert.deepStrictEqual(missing, [], 'add them to src/i18n/bn.js, or to test/i18n-english.txt if they stay English');
});

test('the Bengali only uses parts its English has', () => {
  for (const [en, text] of Object.entries(bn)) {
    const holes = en.split('{}').length - 1;
    for (const [, n] of text.matchAll(/\{(\d*)\}/g)) assert.ok(n >= 1 && n <= holes, `${en} → ${text}`);
  }
});

test('changing parts land in the right place', () => {
  const same = {
    '3 items · 2.3 GB': '3টা আইটেম · 2.3 GB',
    'Renamed 3 files': '3টা ফাইলের নাম বদলানো হয়েছে',
    'Quit Final Cut Pro?': 'Final Cut Pro বন্ধ করবেন?',
    'Files over 100 MB, not used for 6 months': '100 MB-র চেয়ে বড় ফাইল, 6 মাস ব্যবহার হয়নি',
    'No change since 3 Mar 2025.': '3 মার্চ 2025-এর পর কোনো বদল নেই।',
    'Opened Mar 5, 2025': 'খোলা হয়েছে 5 মার্চ 2025',
    'Opens when you sign in.': 'সাইন ইন করলে খোলে।',
    '20% of 245 GB is free. Plenty of room for updates and big files.': '245 GB-এর 20% খালি আছে। আপডেট আর বড় ফাইলের জন্য যথেষ্ট জায়গা আছে।',
    '· No opening date, last sign of use Dec 16, 2026': '· খোলার তারিখ নেই, শেষ ব্যবহারের চিহ্ন 16 ডিসেম্বর 2026',
    '21 items. You can put everything back until you empty the Trash.': '21টা আইটেম। Trash খালি না করা পর্যন্ত সবকিছু ফেরত আনতে পারবেন।',
    '11.4 GB of 16.0 GB in use · 1.2 GB swap.': '16.0 GB-এর মধ্যে 11.4 GB ব্যবহার হচ্ছে · 1.2 GB swap।',
    '11.4 GB of 16.0 GB in use · 2.9 GB cached files, freed when apps need it.': '16.0 GB-এর মধ্যে 11.4 GB ব্যবহার হচ্ছে · 2.9 GB ক্যাশ করা ফাইল, কোনো অ্যাপের দরকার হলে খালি হয়ে যায়।',
    'Starts when you sign in. Made by Apple.': 'সাইন ইন করলে চালু হয়। বানিয়েছে Apple।',
    '49.2 GB of 245.1 GB': '245.1 GB-এর মধ্যে 49.2 GB',
    '  Cancel ': '  বাতিল '
  };
  for (const [en, want] of Object.entries(same)) assert.strictEqual(bengali(en), want, en);
});

test('names, paths, sizes and file names are left alone', () => {
  for (const s of ['Smart Care', 'Shrink Images', 'Ignore List', 'Google Chrome', 'Tax file', 'on 3 beach.jpg', 'photo (2).png', '~/Library/Caches/Google', '/Applications/Safari.app', '12.4 GB', 'node_modules', '']) {
    assert.strictEqual(bengali(s), s);
  }
  assert.strictEqual(bengali('~/Library/Caches · 5 items'), '~/Library/Caches · 5টা আইটেম');
  assert.strictEqual(bengali(null), null);
});

test('the language is remembered, and starts as the language of macOS', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-test-'));
  try {
    assert.strictEqual(language.init(dir, ['en-US', 'bn-BD']), 'en');
    assert.strictEqual(language.t('Cancel'), 'Cancel');
    assert.strictEqual(language.init(dir, ['bn-BD']), 'bn');
    assert.strictEqual(language.set(dir, 'fr'), false);
    assert.strictEqual(language.set(dir, 'en'), true);
    assert.strictEqual(language.init(dir, ['bn-BD']), 'en');
    language.set(dir, 'bn');
    assert.strictEqual(language.t('Cancel'), 'বাতিল');
  } finally {
    language.set(dir, 'en');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('search finds a page by its Bengali words', () => {
  search.buildFrom(null, []);
  const views = (q) => (search.query(q).feature || []).map((e) => e.view);
  assert.ok(views('ব্যাটারি').includes('battery'));
  assert.ok(views('গরম').includes('heat'));
  assert.ok(views('ডুপ্লিকেট').includes('duplicates'));
  assert.ok(views('বড়').includes('files')); // the same letter stored the other way
});

test('notifications are Bengali to the end', () => {
  const guard = require('../src/main/guard'), dmg = require('../src/main/dmgmover');
  const item = { name: 'Updater', by: 'Google LLC', when: 'Starts when you sign in' };
  const sent = [
    guard.message([item]), guard.message([{ ...item, back: true }]), guard.message([{ ...item, by: null, when: 'Runs every 5 minutes' }]),
    guard.message([item, { name: 'Slack' }, { name: 'Zoom' }, { name: 'X' }]),
    dmg.message({ moved: [{ name: 'App.dmg' }], failed: [], bytes: 2e9 }), dmg.message({ moved: [{}, {}], failed: [], bytes: 2e9 }),
    dmg.message({ moved: [], failed: [{ name: 'App.dmg', reason: 'The other drive was unplugged while it was being copied. The file is still on your Mac.' }] })
  ];
  sent.push(require('../src/main/hang').message({ name: 'Slack' }));
  const morning = require('../src/main/morning');
  sent.push(morning.message({ junkBytes: 3e9, installers: ['a', 'b'], installerBytes: 4e8, trashBytes: 2e9, attention: [{}, {}] }));
  sent.push(morning.message({ junkBytes: 0, installers: [], installerBytes: 0, trashBytes: 0, attention: [{}] }));
  for (const m of sent) for (const text of [m.title, m.body]) {
    assert.doesNotMatch(bengali(text).replace(/Updater|Google LLC|Slack|Zoom|App\.dmg|DMG|Mac|GB|MB|Trash/g, ''), /[A-Za-z]{2}|[\u0980-\u09ff]\. /, bengali(text));
  }
});
