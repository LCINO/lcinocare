'use strict';

// LcinoCare — English or Bengali. The choice is kept in language.json. Until
// the user picks one, the app follows the first language of macOS.

const fs = require('fs');
const path = require('path');
const { bengali } = require('../i18n/i18n');

const LANGS = ['en', 'bn'];
const file = (dir) => path.join(dir, 'language.json');
let current = 'en';

function init(dir, preferred = []) {
  current = /^bn\b/i.test(preferred[0] || '') ? 'bn' : 'en';
  try {
    const { lang } = JSON.parse(fs.readFileSync(file(dir), 'utf8'));
    if (LANGS.includes(lang)) current = lang;
  } catch { /* not chosen yet */ }
  return current;
}

function set(dir, lang) {
  if (!LANGS.includes(lang)) return false;
  current = lang;
  try { fs.writeFileSync(file(dir), JSON.stringify({ lang })); } catch { /* holds until the app quits */ }
  return true;
}

// For text macOS draws itself: menus, notifications and file dialogs.
const t = (text) => (current === 'bn' ? bengali(text) : text);

module.exports = { LANGS, init, set, get: () => current, t };
