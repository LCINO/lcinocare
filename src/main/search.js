'use strict';

// LcinoCare — global search.
// One flat index over every module's data; the UI groups results by type.
// The index is rebuilt from the latest scan + app inventory; feature
// shortcuts are always present even before the first scan.

const { bengali } = require('../i18n/i18n');

// Bengali spellings can differ in how the same letter is stored (ড় or ড + dot).
const norm = (s) => s.normalize('NFC').toLowerCase();

const features = [
  { view: 'dashboard', title: 'Dashboard', keywords: 'health score cpu memory ram disk battery storage overview status monitor ড্যাশবোর্ড স্বাস্থ্য অবস্থা মেমোরি ডিস্ক ব্যাটারি স্টোরেজ জায়গা' },
  { view: 'cleanup-manager', title: 'Cleanup', keywords: 'smart clean junk system cache leftover installer bloat trash empty cleaner safe delete ক্লিন ক্লিনআপ পরিষ্কার জাঙ্ক ক্যাশ মোছা মুছুন ডিলিট ট্র্যাশ জায়গা খালি আবর্জনা' },
  { view: 'duplicates', title: 'Duplicates', keywords: 'duplicate same copy clone photo video file double ডুপ্লিকেট একই কপি ছবি ভিডিও ফাইল' },
  { view: 'filetherapy', title: 'File Therapy', keywords: 'file therapy organize sort tidy downloads desktop documents folder type scattered duplicate copy undo smart rename name untitled shrink compress image photo smaller video mp3 audio convert ফাইল গোছানো গুছিয়ে সাজানো নাম বদল রিনেম ছবি ছোট কমপ্রেস ভিডিও অডিও ডাউনলোড ডেস্কটপ' },
  { view: 'backups-tool', title: 'Device Backups', keywords: 'iphone ipad ios backup mobilesync phone আইফোন আইপ্যাড ব্যাকআপ ফোন ডিভাইস' },
  { view: 'browsers-tool', title: 'Browser Care', keywords: 'browser care chrome safari firefox edge brave arc cache extension add-on offline web ai model ব্রাউজার ক্রোম সাফারি ক্যাশ এক্সটেনশন' },
  { view: 'email-tool', title: 'Email Cleanup', keywords: 'email mail attachment outlook thunderbird download copy junk ইমেইল মেইল অ্যাটাচমেন্ট' },
  { view: 'plugins-tool', title: 'Plug-ins & Extensions', keywords: 'plugin extension add-on vst audio driver screen saver keyboard vscode প্লাগইন প্লাগ-ইন এক্সটেনশন অ্যাড-অন ড্রাইভার' },
  { view: 'tools', title: 'Screen Cleaning', keywords: 'clean screen display keyboard wipe black dust smear স্ক্রিন পরিষ্কার মোছা কিবোর্ড ধুলা দাগ' },
  { view: 'dmg-tool', title: 'DMG Mover', keywords: 'dmg mover disk image installer build move external drive hdd hard disk backup project ডিএমজি বিল্ড সরানো ড্রাইভ হার্ডডিস্ক ব্যাকআপ' },
  { view: 'ignore-list', title: 'Ignore List', keywords: 'ignore exclude skip hide whitelist বাদ লুকানো ইগনোর' },
  { view: 'files', title: 'Large & Old Files', keywords: 'old unused large big huge file video movie size mb gb finder বড় পুরোনো ফাইল ভিডিও সাইজ' },
  { view: 'apps', title: 'Applications', keywords: 'app application uninstall remove leftover residual program software অ্যাপ আনইনস্টল মোছা সফটওয়্যার প্রোগ্রাম' },
  { view: 'speed', title: 'Speed & Memory', keywords: 'speed memory booster slow process cpu quit heavy monitor স্পিড স্লো মেমোরি র‍্যাম প্রসেস ভারী ধীর' },
  { view: 'battery', title: 'Battery Therapy', keywords: 'battery therapy health charge cycle capacity energy power drain sleep awake low power temperature ব্যাটারি চার্জ সাইকেল ঘুম' },
  { view: 'ssd', title: 'SSD Health', keywords: 'ssd health drive disk wear life written tbw smart temperature lifespan ড্রাইভ ডিস্ক ক্ষয় আয়ু হার্ডডিস্ক এসএসডি' },
  { view: 'guard', title: 'Startup Guard', keywords: 'startup guard login items background items new login item launch agent daemon background autostart boot sign in open at login alert notify block স্টার্টআপ চালু লগইন ব্যাকগ্রাউন্ড নিজে থেকে বন্ধ' },
  { view: 'hang', title: 'App Hang Alert', keywords: 'app hang alert not responding stuck frozen freeze force quit beach ball spinning crash kill আটকে হ্যাং ফ্রিজ সাড়া জোর করে বন্ধ' },
  { view: 'network', title: 'Network Check', keywords: 'network check internet slow wifi wi-fi router speed test speedtest download upload mbps ping latency dns connection offline নেটওয়ার্ক ইন্টারনেট স্লো ওয়াইফাই রাউটার স্পিড টেস্ট ডাউনলোড আপলোড নেট লাইন' },
  { view: 'perf-manager', title: 'Maintenance', keywords: 'maintenance tasks dns flush ram spotlight reindex mail speed up মেইনটেন্যান্স যত্ন মেমোরি খালি র‍্যাম' },
  { view: 'heat', title: 'Heat Check', keywords: 'heat check hot temperature thermal throttle slow fan noise rpm chip cpu cool warm গরম তাপমাত্রা ঠান্ডা ফ্যান হিট' },
  { view: 'morning', title: 'Morning Report', keywords: 'morning report daily today summary reminder notification junk dmg installer সকাল সকালের রিপোর্ট আজকের প্রতিদিন নোটিফিকেশন' },
  { view: 'timeline', title: 'Health Timeline', keywords: 'health timeline history trend change over time weeks months free space graph chart টাইমলাইন হিস্ট্রি সপ্তাহ মাস গ্রাফ খালি জায়গা' },
  { view: 'protected', title: 'Protected Items', keywords: 'protected never delete safe system keychain macos locked সুরক্ষিত নিরাপদ পাসওয়ার্ড' },
  { view: 'history', title: 'History', keywords: 'history log cleaned deleted record হিস্ট্রি আগের কাজ মোছা রেকর্ড' }
];

let index = [];

function buildFrom(scanData, appsList) {
  index = [];
  for (const f of features) {
    index.push({ type: 'feature', title: f.title, subtitle: 'Go to view', keywords: f.keywords, view: f.view });
  }
  if (scanData) {
    for (const group of scanData.groups || []) {
      for (const item of group.items) {
        index.push({
          type: 'cleaner',
          title: item.label,
          subtitle: item.path,
          // findable in either language
          keywords: [item.label, item.safety, group.label, item.whatItIs || ''].flatMap((s) => [s, bengali(s)]).join(' '),
          sizeBytes: item.sizeBytes,
          path: item.path,
          payload: item
        });
      }
    }
    for (const nm of scanData.nodeModules || []) {
      index.push({
        type: 'file',
        title: `node_modules — ${nm.path.replace(/^.*\/([^/]+)\/node_modules$/, '$1')}`,
        subtitle: nm.path,
        keywords: 'node_modules npm dependencies project javascript',
        sizeBytes: nm.sizeBytes,
        path: nm.path
      });
    }
    for (const f of scanData.largeFiles || []) {
      index.push({
        type: 'file',
        title: f.path.split('/').pop(),
        subtitle: f.path,
        keywords: `large file ${f.kind} ${f.path.split('.').pop()}`,
        sizeBytes: f.sizeBytes,
        path: f.path
      });
    }
  }
  for (const app of appsList || []) {
    index.push({
      type: 'app',
      title: app.name,
      subtitle: `${app.location} — inspect for uninstall`,
      keywords: `app ${app.name} uninstall remove`,
      path: app.path
    });
  }
}

function query(q, limitPerType = 6) {
  const tokens = norm(q).split(/\s+/).filter(Boolean);
  if (!tokens.length) return {};
  const scored = [];
  for (const entry of index) {
    const title = norm(entry.title);
    const kw = norm(entry.keywords);
    let score = 0;
    for (const t of tokens) {
      if (title.startsWith(t)) score += 3;
      else if (title.includes(t)) score += 2;
      else if (kw.includes(t)) score += 1;
      else { score = 0; break; }
    }
    if (score > 0) scored.push({ score, entry });
  }
  scored.sort((a, b) => b.score - a.score);
  const grouped = {};
  for (const { entry } of scored) {
    grouped[entry.type] = grouped[entry.type] || [];
    if (grouped[entry.type].length < limitPerType) grouped[entry.type].push(entry);
  }
  return grouped;
}

module.exports = { buildFrom, query };
