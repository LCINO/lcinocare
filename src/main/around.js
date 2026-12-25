'use strict';

// LcinoCare — what is around this Mac, for the menu bar: how safe the Wi-Fi is,
// and which devices are connected. Read-only. The name of the network is never
// asked for (macOS wants location access for it), and device addresses and
// serial numbers are never passed on.

const { execFile } = require('child_process');
const fsp = require('fs').promises;

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15000, maxBuffer: 8 * 1048576 }, (err, out) => resolve(err ? '' : String(out)));
  });
}
const json = (out) => { try { return JSON.parse(out); } catch { return null; } };

// ── Wi-Fi ─────────────────────────────────────────────────────────────────

// status: 'good' | 'look' | 'act' | 'info'
const NETS = [
  [/_wpa3_transition$/, 'good', 'WPA2/WPA3', 'Safe. What you send over this Wi-Fi is encrypted.'],
  [/_wpa3_/, 'good', 'WPA3', 'Safe, with the newest protection Wi-Fi has.'],
  [/_mixed$/, 'look', 'WPA/WPA2', 'Fair. The router still allows the old WPA. If it is yours, set it to WPA2 or WPA3 only.'],
  [/_wpa2_/, 'good', 'WPA2', 'Safe. What you send over this Wi-Fi is encrypted.'],
  [/_wpa_/, 'look', 'WPA', 'An old standard that can be broken. If the router is yours, set it to WPA2 or WPA3.'],
  [/_(wep|wps)$/, 'act', 'Weak', 'This protection can be broken in minutes. If the router is yours, set it to WPA2 or WPA3.'],
  [/_none$/, 'act', 'Open', 'No password, so people nearby can see which sites you visit. Use your phone\u2019s hotspot for banking and work.']
];

function parseWifi(data) {
  const cards = (data?.SPAirPortDataType || []).flatMap((d) => d.spairport_airport_interfaces || []);
  const card = cards.find((c) => c.spairport_current_network_information) || cards.find((c) => /^en\d/.test(c._name || ''));
  if (!card) return null; // no Wi-Fi in this Mac, or it could not be read
  const net = card.spairport_current_network_information;
  if (!net) {
    const off = /_off$/.test(card.spairport_status_information || '');
    return { status: 'info', value: off ? 'Off' : 'Not connected', detail: 'This Mac is not on a Wi-Fi network.' };
  }
  const hit = NETS.find(([re]) => re.test(net.spairport_security_mode || ''));
  if (!hit) return { status: 'info', value: 'Unknown', detail: 'macOS did not say how this Wi-Fi is protected.' };
  const word = { good: 'Safe', look: 'Fair', act: 'Not safe' }[hit[1]];
  return { status: hit[1], value: `${word} \u00b7 ${hit[2]}`, detail: hit[3] };
}

// ── devices ───────────────────────────────────────────────────────────────

const pct = (v) => { const n = parseInt(v, 10); return n >= 0 && n <= 100 ? n : null; };

// Earbuds report each side; the emptier one is what matters. The case is not
// what you listen with, so it only counts when nothing else is known.
function batteryOf(d) {
  const worn = [d.device_batteryLevelMain, d.device_batteryLevelLeft, d.device_batteryLevelRight].map(pct).filter((n) => n !== null);
  return worn.length ? Math.min(...worn) : pct(d.device_batteryLevelCase);
}

function parseBluetooth(data) {
  return (data?.SPBluetoothDataType || []).flatMap((c) => c.device_connected || []).flatMap((o) => Object.entries(o)).map(([name, d]) => ({
    name, kind: d.device_minorType || 'Bluetooth', battery: batteryOf(d)
  }));
}

// Plugged-in USB devices with a name of their own. Hubs are only the way in, and
// some makers left the example text of their chip supplier in place of a name.
const NO_NAME = /\bhub\b|product string|^usb ?[\d.]* ?(device|bus)?$|billboard/i;
function parseUsb(data) {
  const out = [];
  const walk = (items) => {
    for (const d of items || []) {
      const name = String(d._name || '').trim();
      const stores = Object.keys(d).some((k) => /media/i.test(k)); // shown as a drive
      if (d.USBKeyHardwareType === 'Removable' && name && !NO_NAME.test(name) && !stores) out.push({ name, kind: 'USB', battery: null });
      walk(d._items);
    }
  };
  walk((data?.SPUSBHostDataType || data?.SPUSBDataType || []).flatMap((b) => b._items || []));
  return out;
}

// Drives Finder shows: "/dev/disk6s1 on /Volumes/HDD (hfs, local, …)".
function parseMounts(out) {
  return out.split('\n').map((l) => l.match(/ on (\/Volumes\/(.+)) \(([^)]*)\)$/)).filter((m) => m && !/\bnobrowse\b/.test(m[3])).map((m) => ({
    path: m[1], name: m[2], kind: /^(smbfs|nfs|afpfs|webdav)/.test(m[3]) ? 'Shared folder' : 'Drive'
  }));
}

async function drives() {
  return Promise.all(parseMounts(await run('/sbin/mount', [])).map(async ({ path, name, kind }) => {
    // a network folder that went away would keep us waiting
    const st = kind === 'Drive' ? await fsp.statfs(path).catch(() => null) : null;
    return { name, kind, battery: null, freeBytes: st ? st.bavail * st.bsize : null };
  }));
}

function merge(bluetooth, usb, disks) {
  const seen = new Set();
  return [...bluetooth, ...disks, ...usb].filter((d) => {
    const key = d.name.toLowerCase();
    if (d.kind === 'USB' && seen.has(key)) return false; // also on Bluetooth, or a drive
    seen.add(key);
    return true;
  }).sort((a, b) => (b.battery !== null) - (a.battery !== null) || (a.battery ?? 0) - (b.battery ?? 0)); // the emptiest battery first
}

const FRESH = 10000;
let last = null;
let now = null;

// Shared by everyone who asks within ten seconds.
function read() {
  if (last && Date.now() - last.at < FRESH) return Promise.resolve(last);
  now ||= (async () => {
    const [sp, disks] = await Promise.all([
      run('/usr/sbin/system_profiler', ['SPAirPortDataType', 'SPBluetoothDataType', 'SPUSBHostDataType', 'SPUSBDataType', '-json']).then(json),
      drives()
    ]);
    last = { at: Date.now(), wifi: parseWifi(sp), devices: merge(parseBluetooth(sp), parseUsb(sp), disks) };
    return last;
  })().finally(() => { now = null; });
  return now;
}

module.exports = { read, parseWifi, parseBluetooth, parseUsb, parseMounts, merge };
