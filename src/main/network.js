'use strict';

// LcinoCare — Network Check: where a slow connection gets stuck. It measures the
// way out step by step (Wi-Fi, router, internet line, DNS) and names the first
// step that has trouble, because everything behind it suffers too. Read-only.
// The name of the Wi-Fi is never asked for or passed on.

const { execFile } = require('child_process');
const dns = require('dns').promises;
const fs = require('fs');
const http = require('http');
const path = require('path');

const FILE = 'network-speed.json';
const KEEP = 10;
const COUNT = 25;
const HOSTS = ['1.1.1.1', '8.8.8.8', '17.253.144.10']; // Cloudflare, Google, Apple
const NAMES = ['apple.com', 'google.com', 'wikipedia.org'];
const PAGE = 'http://captive.apple.com/hotspot-detect.html'; // the page macOS itself asks for

const LOSS = 10; // percent
const DROPS = 4; // on the line, where 75 signals are sent and a healthy one loses none
const SLOW = { router: 40, line: 150, dns: 300 }; // milliseconds

// Some of these tools answer with an error code and still say what we need.
function run(cmd, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 16 * 1048576, env: { ...process.env, LC_ALL: 'C' } }, (_err, out) => resolve(String(out || '')));
  });
}

// ── reading the answers ───────────────────────────────────────────────────

// The first way out is the one in use. A VPN puts itself first, and the real
// router is then the next one on a network port.
function parseRoutes(out) {
  const rows = out.split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c[0] === 'default' && c.length >= 4);
  const real = rows.find((c) => /^en\d+$/.test(c[3]) && /^\d+(\.\d+){3}$/.test(c[1]));
  if (!rows.length) return null;
  return { router: real?.[1] || null, port: real?.[3] || rows[0][3], vpn: /^(utun|ppp|ipsec)/.test(rows[0][3]) };
}

const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

// The middle value, because a sleepy Wi-Fi chip answers a few times late.
function parsePing(out) {
  const m = out.match(/(\d+) packets transmitted, (\d+) packets received/);
  if (!m || !+m[1]) return { loss: 100, ms: null };
  const times = [...out.matchAll(/ time=([\d.]+) ms/g)].map((t) => +t[1]);
  return { loss: Math.max(0, Math.round((1 - m[2] / m[1]) * 100)), ms: middle(times) };
}

function parseWifi(data) {
  const cards = (data?.SPAirPortDataType || []).flatMap((d) => d.spairport_airport_interfaces || []);
  const card = cards.find((c) => c.spairport_current_network_information) || cards.find((c) => /^en\d/.test(c._name || ''));
  if (!card) return null;
  const net = card.spairport_current_network_information;
  if (!net) return { port: card._name, on: !/_off$/.test(card.spairport_status_information || ''), joined: false };
  const [signal, noise] = (String(net.spairport_signal_noise || '').match(/-\d+/g) || []).map(Number);
  return {
    port: card._name, on: true, joined: true, signal: signal ?? null, noise: noise ?? null,
    rate: Number(net.spairport_network_rate) || null,
    band: { 2: '2.4', 5: '5', 6: '6' }[String(net.spairport_network_channel || '').match(/([256])(?:\.4)?\s?GHz/)?.[1]] || null
  };
}

// One server that is busy or blocked must not blame the line: only what at least
// two of them lost counts.
function lineOf(pings) {
  const heard = pings.filter((p) => p.loss < 100);
  if (!heard.length) return { loss: 100, ms: null };
  const best = heard.reduce((a, b) => ((b.ms ?? Infinity) < (a.ms ?? Infinity) ? b : a));
  const both = heard.filter((p) => p.loss > 0).length > 1;
  return { loss: both ? Math.round(heard.reduce((n, p) => n + p.loss, 0) / heard.length) : 0, ms: best.ms };
}

// ── what it means ─────────────────────────────────────────────────────────

const bad = (p, limit) => p.loss >= LOSS || (p.ms !== null && p.ms > limit);
const gone = (p) => (p.loss > 0 ? `${p.loss}% lost` : took(p));
const took = (p) => (p.ms === null ? 'No answer' : `${p.ms < 1 ? 'under 1' : Math.round(p.ms)} ms`);
const lost = (p, limit) => (p.loss >= limit ? `${p.loss}% of the test signals got lost.` : 'Hardly anything got lost on the way.');

// m: { route, wifi, router, line, dnsMs, page } → the steps and one verdict.
// status: 'good' | 'look' | 'act' | 'info'
function judge(m) {
  const wireless = !!m.wifi && !!m.route && m.wifi.port === m.route.port && m.wifi.joined;
  if (!m.route || !m.route.port) {
    const off = m.wifi && !m.wifi.on;
    return { wireless, steps: [], verdict: { status: 'act', at: 'wifi', title: 'This Mac is not on a network', detail: off ? 'Wi-Fi is off. Turn it on in the menu bar or in System Settings.' : 'Join a Wi-Fi network or plug in a network cable.' } };
  }
  const steps = [];
  const online = m.page === 'ok' || m.line.loss < 100;
  const quiet = m.router.loss === 100; // many routers never answer; that is no fault while the internet works

  // Wi-Fi or cable
  const sig = wireless ? m.wifi.signal : null;
  const weak = sig !== null && sig < -75;
  const fair = sig !== null && !weak && sig < -67;
  if (wireless) {
    const facts = m.wifi.band && m.wifi.rate ? `${m.wifi.band} GHz, ${m.wifi.rate} Mbps link` : m.wifi.band ? `${m.wifi.band} GHz` : '';
    steps.push({
      id: 'wifi', status: sig === null ? 'info' : weak ? 'act' : fair ? 'look' : 'good', title: 'Wi-Fi signal',
      value: sig === null ? 'Unknown' : weak ? 'Weak' : fair ? 'Fair' : 'Strong',
      detail: sig === null ? 'macOS did not say how strong the signal is.' : weak ? 'Too far from the router, or a wall is in the way.' : fair ? 'Good enough, but a wall or some distance slows it down.' : 'The router reaches this Mac well.', facts
    });
  } else steps.push({ id: 'cable', status: 'good', title: 'Network cable', value: 'Connected', detail: 'This Mac is on a cable, so Wi-Fi plays no part.', facts: '' });

  const routerBad = !!m.route.router && !quiet && bad(m.router, SLOW.router);
  if (m.route.router) {
    steps.push({
      id: 'router', status: quiet ? (online ? 'info' : 'act') : routerBad ? 'act' : 'good', title: 'Router',
      value: quiet ? (online ? 'Not measured' : 'No answer') : m.router.loss >= LOSS ? gone(m.router) : took(m.router),
      detail: quiet ? (online ? 'It does not answer test signals. Many routers do not.' : 'It does not answer this Mac.') : lost(m.router, LOSS), facts: ''
    });
  }

  // Only what the line adds counts, or a slow router would be blamed twice.
  const line = { loss: quiet ? m.line.loss : Math.max(0, m.line.loss - m.router.loss), ms: m.line.ms === null ? null : Math.max(0, m.line.ms - (quiet ? 0 : m.router.ms || 0)) };
  const blocked = m.line.loss === 100 && m.page === 'ok';
  const lineBad = !blocked && bad(line, SLOW.line);
  const drops = !blocked && !lineBad && line.loss >= DROPS;
  steps.push({
    id: 'line', status: blocked ? 'info' : m.page === 'login' ? 'look' : !online ? 'act' : lineBad ? (routerBad ? 'look' : 'act') : drops ? 'look' : 'good', title: 'Internet line',
    value: blocked ? 'Works' : m.page === 'login' ? 'Sign in first' : !online ? 'No internet' : line.loss >= DROPS ? gone(line) : took(m.line),
    detail: blocked ? 'Websites open. This network blocks test signals, so the delay is unknown.' : m.page === 'login' ? 'This network shows its own page before it lets you out.' : !online ? 'Nothing beyond the router answers.' : lost(line, DROPS), facts: ''
  });

  const dnsBad = online && m.page !== 'login' && (m.dnsMs === null || m.dnsMs > SLOW.dns);
  if (online && m.page !== 'login') {
    steps.push({
      id: 'dns', status: dnsBad ? 'look' : 'good', title: 'DNS', value: m.dnsMs === null ? 'No answer' : took({ ms: m.dnsMs }),
      detail: 'Finds the address of a website before it opens.', facts: ''
    });
  }

  const say = (status, at, title, detail) => ({ wireless, steps, verdict: { status, at, title, detail } });
  const closer = m.wifi?.band === '2.4' ? 'Move closer to the router, or pick its 5 GHz network if it has one.' : 'Move closer to the router, or put it in the open, away from walls and metal.';
  if (m.page === 'login') return say('look', 'line', 'This network wants you to sign in', 'Open any website in your browser. Its sign-in page should come up.');
  if (!online && quiet && m.route.router) return say('act', 'router', 'The router does not answer', 'Unplug the router, wait 30 seconds and plug it in again.');
  if (!online) return say('act', 'line', 'The internet line is down', 'Your router works, but nothing gets out. Restart the router once. If that does not help, call your internet provider.');
  if (routerBad) {
    if (weak || fair) return say('act', 'wifi', 'The Wi-Fi is the problem', `The signal is too weak where this Mac is. ${closer}`);
    return wireless ? say('act', 'router', 'It gets stuck between this Mac and the router', 'The signal is strong, so the router is busy or the Wi-Fi channel is crowded. Pause big downloads on other devices, or restart the router.')
      : say('act', 'router', 'It gets stuck at the router', 'Check the cable, pause big downloads on other devices, or restart the router.');
  }
  if (lineBad) {
    if (m.route.vpn) return say('act', 'line', 'The VPN or the internet line is slow', 'A VPN is on. Turn it off and check again to see which of the two it is.');
    return say('act', 'line', 'The internet line is the problem', 'Your Wi-Fi and router are fine. Check again in a few minutes. If it stays like this, call your internet provider.');
  }
  if (drops) return say('look', 'line', 'The internet line loses some data', 'Your Wi-Fi and router are fine, but after the router some of it gets lost. Pages and calls can stop for a moment. If it stays like this, tell your internet provider.');
  if (dnsBad) return say('look', 'dns', 'Websites are slow to start', 'The DNS server answers late. Restart the router, or set 1.1.1.1 as DNS in System Settings, Network.');
  if (weak) return say('look', 'wifi', 'It works, but the Wi-Fi is weak', closer);
  return say('good', null, 'No problem found', 'Every step answers in time. If it is slow only now and then, check again at that moment.');
}

// ── speed ─────────────────────────────────────────────────────────────────

function parseSpeed(out) {
  let d;
  try { d = JSON.parse(out); } catch { return null; }
  const down = d.dl_throughput / 1e6;
  const up = d.ul_throughput / 1e6;
  if (!(down > 0) || !(up > 0)) return null;
  const rpm = Math.min(...[d.dl_responsiveness, d.ul_responsiveness, d.responsiveness].filter((n) => n > 0));
  return { down, up, busyMs: Number.isFinite(rpm) ? Math.round(60000 / rpm) : null, bytes: (d.dl_bytes_transferred || 0) + (d.ul_bytes_transferred || 0) };
}

// Wi-Fi carries about half of what its link promises. 'wifi': it is the brake,
// 'line': it has plenty of room, so the brake is behind it. Else nobody can tell.
function limitOf(down, wifi) {
  if (!wifi?.joined || !wifi.rate) return null;
  return down > wifi.rate * 0.45 ? 'wifi' : down < wifi.rate * 0.25 ? 'line' : null;
}

// ── the tool ──────────────────────────────────────────────────────────────

function askPage() {
  return new Promise((resolve) => {
    const req = http.get(PAGE, { timeout: 5000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 20000) req.destroy(); });
      res.on('end', () => resolve(res.statusCode === 200 && /<title>\s*Success/i.test(body) ? 'ok' : res.statusCode < 500 ? 'login' : 'none'));
      res.on('error', () => resolve('none'));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve('none'));
    req.on('close', () => resolve('none'));
  });
}

async function askDns() {
  const resolver = new dns.Resolver({ timeout: 2000, tries: 1 });
  const times = await Promise.all(NAMES.map(async (name) => {
    const at = performance.now();
    return resolver.resolve4(name).then(() => performance.now() - at, () => null);
  }));
  return middle(times.filter((t) => t !== null));
}

const ping = (host) => run('/sbin/ping', ['-n', '-c', String(COUNT), '-i', '0.2', '-W', '1500', '-t', '8', host]).then(parsePing);

const readWifi = () => run('/usr/sbin/system_profiler', ['SPAirPortDataType', '-json']).then((out) => {
  try { return parseWifi(JSON.parse(out)); } catch { return null; } // no Wi-Fi in this Mac
});

async function measure() {
  // First and by itself: macOS looks around for networks here, which would delay the test signals.
  const [routes, wifi] = await Promise.all([run('/usr/sbin/netstat', ['-rn', '-f', 'inet']), readWifi()]);
  const route = parseRoutes(routes);
  const none = { loss: 100, ms: null };
  if (!route) return { route, wifi, router: none, line: none, dnsMs: null, page: 'none' };
  const [router, line, dnsMs, page] = await Promise.all([route.router ? ping(route.router) : none, Promise.all(HOSTS.map(ping)).then(lineOf), askDns(), askPage()]);
  return { route, wifi, router, line, dnsMs, page };
}

function create({ dataDir, now = Date.now, measured = measure, wifiNow = readWifi }) {
  const file = path.join(dataDir, FILE);
  let checking = null;
  let test = null; // the running speed test

  function log() {
    try {
      const l = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(l) ? l.filter((e) => e && e.at > 0 && e.down > 0 && e.up > 0).slice(0, KEEP) : [];
    } catch { return []; }
  }

  function check() {
    checking ||= measured().then((m) => ({ ok: true, ...judge(m), tests: log() }))
      .catch(() => ({ ok: false })).finally(() => { checking = null; });
    return checking;
  }

  function speed(wireless = false) {
    if (test) return test.done;
    const t = { stopped: false };
    t.done = new Promise((resolve) => {
      t.child = execFile('/usr/bin/networkQuality', ['-c', '-s', '-M', '20'], { timeout: 45000, maxBuffer: 16 * 1048576 }, async (_err, out) => {
        const r = t.stopped ? null : parseSpeed(String(out || ''));
        const wifi = r && wireless ? await wifiNow().catch(() => null) : null; // the link is at its real speed now
        test = null;
        if (t.stopped) return resolve({ ok: false, stopped: true });
        if (!r) return resolve({ ok: false });
        const tests = [{ at: now(), down: r.down, up: r.up }, ...log()].slice(0, KEEP);
        try { fs.writeFileSync(`${file}.tmp`, JSON.stringify(tests)); fs.renameSync(`${file}.tmp`, file); } catch { /* the result still counts */ }
        resolve({ ok: true, ...r, limit: limitOf(r.down, wifi), tests });
      });
    });
    test = t;
    return t.done;
  }
  const stop = () => { if (test) { test.stopped = true; test.child.kill(); } return { ok: true }; };

  return { check, speed, stop };
}

module.exports = { create, judge, limitOf, lineOf, parseRoutes, parsePing, parseWifi, parseSpeed };
