'use strict';

// LcinoCare — cloud folders on this Mac.
// Cloud apps keep a normal folder here: new ones under ~/Library/CloudStorage
// ("GoogleDrive-me@mail.com", "OneDrive-Personal", "Dropbox"), older ones in
// the home folder. This finds those folders by name. It never signs in and
// never looks inside, so opening the Cloud page raises no macOS prompt.

const fs = require('fs');
const os = require('os');
const path = require('path');

const SERVICES = [
  { id: 'gdrive', name: 'Google Drive', storage: /^GoogleDrive(?:-(.+))?$/i, home: /^(?:Google Drive|My Drive)(?: \((.+)\))?$/i },
  { id: 'onedrive', name: 'OneDrive', storage: /^OneDrive(?:-(.+))?$/i, home: /^OneDrive(?: - (.+))?$/i },
  { id: 'dropbox', name: 'Dropbox', storage: /^Dropbox(?:-(.+)| \((.+)\))?$/i, home: /^Dropbox(?: \((.+)\))?$/i },
  { id: 'box', name: 'Box', storage: /^Box(?:-(.+))?$/i, home: /^Box(?: Sync)?$/i }
];

const readdir = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };

function list(home = os.homedir()) {
  const found = [];
  const seen = new Set();
  const add = (service, p, account) => {
    const key = real(p);
    if (seen.has(key) || !isDir(p)) return; // ~/Dropbox is often a link to the CloudStorage folder
    seen.add(key);
    found.push({ id: `${service.id}:${key}`, service: service.id, name: service.name, account: account && account !== service.name ? account : null, path: key });
  };

  const icloud = path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  add({ id: 'icloud', name: 'iCloud Drive' }, icloud);

  const storage = path.join(home, 'Library', 'CloudStorage');
  for (const [dir, key] of [[storage, 'storage'], [home, 'home']]) {
    for (const e of readdir(dir)) {
      for (const s of SERVICES) {
        const m = e.name.match(s[key]);
        if (m) add(s, path.join(dir, e.name), m.slice(1).find(Boolean));
      }
    }
  }

  // Dropbox writes down where its folder is, which may be another drive.
  try {
    const info = JSON.parse(fs.readFileSync(path.join(home, '.dropbox', 'info.json'), 'utf8'));
    for (const a of Object.values(info)) if (a && typeof a.path === 'string') {
      const m = path.basename(a.path).match(SERVICES[2].home);
      add(SERVICES[2], a.path, m && m[1]);
    }
  } catch { /* no Dropbox */ }

  const order = ['icloud', ...SERVICES.map((s) => s.id)];
  return found.sort((a, b) => order.indexOf(a.service) - order.indexOf(b.service) || a.path.localeCompare(b.path));
}

// Google Drive's folder holds just "My Drive"; a map of one bubble says
// nothing, so step into a lone folder. Only for folders list() returned.
function mapRoot(p) {
  for (let i = 0; i < 2; i++) {
    const visible = readdir(p).filter((e) => !e.name.startsWith('.') && e.name !== 'Icon\r');
    if (visible.length !== 1 || !visible[0].isDirectory()) break;
    p = path.join(p, visible[0].name);
  }
  return p;
}

module.exports = { list, mapRoot };
