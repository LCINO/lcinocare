'use strict';

// Network Check: reading what macOS says, and blaming the right step.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create, judge, limitOf, lineOf, parseRoutes, parsePing, parseWifi, parseSpeed } = require('../src/main/network');

test('the router and the port, also behind a VPN', () => {
  const home = 'Routing tables\n\nInternet:\nDestination        Gateway            Flags               Netif Expire\ndefault            10.0.0.1           UGScg                 en1\n127                127.0.0.1          UCS                   lo0\n';
  assert.deepEqual(parseRoutes(home), { router: '10.0.0.1', port: 'en1', vpn: false });
  assert.deepEqual(parseRoutes(`default link#22 UCSg utun4\n${home}`), { router: '10.0.0.1', port: 'en1', vpn: true });
  assert.equal(parseRoutes('Routing tables\n'), null);
});

test('the answers of ping', () => {
  const lines = [2, 3, 80, 2.5].map((t, i) => `64 bytes from 10.0.0.1: icmp_seq=${i} ttl=64 time=${t} ms`).join('\n');
  assert.deepEqual(parsePing(`${lines}\n5 packets transmitted, 4 packets received, 20.0% packet loss`), { loss: 20, ms: 2.5 }, 'one late answer does not count');
  assert.deepEqual(parsePing('20 packets transmitted, 0 packets received, 100.0% packet loss'), { loss: 100, ms: null });
  assert.deepEqual(parsePing(''), { loss: 100, ms: null });
});

test('Wi-Fi without the name of the network', () => {
  const card = (net, status) => ({ SPAirPortDataType: [{ spairport_airport_interfaces: [{ _name: 'en1', spairport_status_information: status, ...(net && { spairport_current_network_information: net }) }] }] });
  const w = parseWifi(card({ _name: 'Secret Home', spairport_network_channel: '161 (5GHz, 80MHz)', spairport_network_rate: 650, spairport_signal_noise: '-59 dBm / -93 dBm' }, 'spairport_status_connected'));
  assert.deepEqual(w, { port: 'en1', on: true, joined: true, signal: -59, noise: -93, rate: 650, band: '5' });
  assert.equal(parseWifi(card({ spairport_network_channel: '6 (2GHz, 20MHz)' }, '')).band, '2.4');
  assert.equal(parseWifi(card(null, 'spairport_status_off')).on, false);
  assert.equal(parseWifi({}), null);
});

test('one busy server does not blame the line', () => {
  const p = (loss, ms) => ({ loss, ms });
  assert.deepEqual(lineOf([p(0, 40), p(28, 20), p(0, 50)]), p(0, 20));
  assert.deepEqual(lineOf([p(12, 24), p(8, 42), p(4, 54)]), p(8, 24));
  assert.deepEqual(lineOf([p(100, null), p(0, 42), p(100, null)]), p(0, 42));
  assert.deepEqual(lineOf([p(100, null), p(100, null), p(100, null)]), p(100, null));
});

const M = (o = {}) => ({
  route: { router: '10.0.0.1', port: 'en1', vpn: false, ...o.route }, wifi: { port: 'en1', on: true, joined: true, signal: -55, band: '5', rate: 650, ...o.wifi },
  router: { loss: 0, ms: 3, ...o.router }, line: { loss: 0, ms: 40, ...o.line }, dnsMs: o.dnsMs === undefined ? 20 : o.dnsMs, page: o.page || 'ok'
});
const at = (o) => { const { verdict: v } = judge(M(o)); return [v.status, v.at]; };
const NONE = { loss: 100, ms: null };

test('the first step with trouble gets the blame', () => {
  assert.deepEqual(at(), ['good', null]);
  assert.deepEqual(at({ line: { loss: 4 }, router: { loss: 4 } }), ['good', null], 'one lost answer is nothing');
  assert.deepEqual(at({ wifi: { signal: -80 }, router: { loss: 20 }, line: { loss: 30 } }), ['act', 'wifi']);
  assert.deepEqual(at({ router: { ms: 90 }, line: { ms: 130 } }), ['act', 'router'], 'strong signal, slow router');
  assert.deepEqual(at({ line: { ms: 260 } }), ['act', 'line']);
  assert.deepEqual(at({ line: { loss: 30 } }), ['act', 'line']);
  assert.deepEqual(at({ line: { loss: 8 } }), ['look', 'line']);
  assert.equal(judge(M({ line: { loss: 8 } })).steps.find((s) => s.id === 'line').value, '8% lost');
  assert.deepEqual(at({ dnsMs: 700 }), ['look', 'dns']);
  assert.deepEqual(at({ dnsMs: null }), ['look', 'dns']);
  assert.deepEqual(at({ wifi: { signal: -80 } }), ['look', 'wifi'], 'weak, but it works');
});

test('no internet at all', () => {
  assert.deepEqual(at({ line: NONE, page: 'none', dnsMs: null }), ['act', 'line']);
  assert.deepEqual(at({ router: NONE, line: NONE, page: 'none', dnsMs: null }), ['act', 'router']);
  assert.deepEqual(at({ line: NONE, page: 'login' }), ['look', 'line'], 'a hotel page is not a broken line');
  const off = judge({ ...M(), route: null, wifi: { port: 'en1', on: false, joined: false } });
  assert.match(off.verdict.detail, /Wi-Fi is off/);
  assert.equal(off.steps.length, 0);
});

test('a network that does not answer test signals is not called broken', () => {
  const quiet = judge(M({ router: NONE }));
  assert.equal(quiet.verdict.status, 'good');
  assert.equal(quiet.steps.find((s) => s.id === 'router').status, 'info');
  const office = judge(M({ router: NONE, line: NONE, page: 'ok' }));
  assert.equal(office.verdict.status, 'good');
  assert.equal(office.steps.find((s) => s.id === 'line').value, 'Works');
});

test('on a cable the Wi-Fi is left out', () => {
  const r = judge(M({ route: { port: 'en0' }, wifi: { signal: -85 }, router: { loss: 30 } }));
  assert.equal(r.steps[0].id, 'cable');
  assert.equal(r.wireless, false);
  assert.deepEqual([r.verdict.at, /cable/.test(r.verdict.detail)], ['router', true]);
});

test('a slow line with a VPN names the VPN', () => assert.match(judge(M({ route: { vpn: true }, line: { ms: 300 } })).verdict.title, /VPN/));

test('the speed, and what limits it', () => {
  const r = parseSpeed(JSON.stringify({ dl_throughput: 31175432, ul_throughput: 41768556, dl_responsiveness: 220.4, ul_responsiveness: 333.8, dl_bytes_transferred: 26720654, ul_bytes_transferred: 33030144 }));
  assert.deepEqual([Math.round(r.down), Math.round(r.up), r.busyMs, r.bytes], [31, 42, 272, 59750798]);
  assert.equal(parseSpeed('{"error_code":-1009}'), null);
  assert.equal(parseSpeed('not json'), null);
  assert.equal(limitOf(31, { joined: true, rate: 650 }), 'line');
  assert.equal(limitOf(70, { joined: true, rate: 130 }), 'wifi');
  assert.equal(limitOf(40, { joined: true, rate: 130 }), null);
  assert.equal(limitOf(40, null), null);
});

test('one check at a time, and an unreadable log is no problem', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nettest-'));
  fs.writeFileSync(path.join(dataDir, 'network-speed.json'), '{broken');
  let runs = 0;
  const n = create({ dataDir, measured: async () => { runs++; return M(); } });
  const [a, b] = await Promise.all([n.check(), n.check()]);
  assert.equal(runs, 1);
  assert.deepEqual([a.ok, b.ok, a.tests], [true, true, []]);
  const broken = create({ dataDir, measured: async () => { throw new Error('x'); } });
  assert.deepEqual(await broken.check(), { ok: false });
  assert.deepEqual(n.stop(), { ok: true }, 'nothing to stop');
});
