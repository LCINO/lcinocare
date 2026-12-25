'use strict';

// The menu bar: Wi-Fi safety, connected devices, battery time, and the rule
// that ends Screen Cleaning Mode.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const around = require('../src/main/around');
const { minutesLeft } = require('../src/main/health');
const { holdToEnd } = require('../src/main/screenclean');

const wifi = (mode) => around.parseWifi({ SPAirPortDataType: [{ spairport_airport_interfaces: [
  { _name: 'awdl0' }, { _name: 'en1', spairport_status_information: 'spairport_status_connected', spairport_current_network_information: { _name: 'Home', spairport_security_mode: mode } }
] }] });

test('every kind of Wi-Fi protection macOS names gets the right verdict', () => {
  const m = 'spairport_security_mode_';
  const want = {
    [`${m}wpa3_personal`]: 'good', [`${m}wpa3_enterprise`]: 'good', pairport_security_mode_wpa3_transition: 'good',
    [`${m}wpa2_personal`]: 'good', [`${m}wpa2_enterprise`]: 'good',
    [`${m}wpa2_personal_mixed`]: 'look', [`${m}wpa_personal`]: 'look', [`${m}wpa_enterprise`]: 'look',
    [`${m}wep`]: 'act', [`${m}none`]: 'act',
    something_new: 'info'
  };
  for (const [mode, status] of Object.entries(want)) assert.equal(wifi(mode).status, status, mode);
  assert.equal(wifi(undefined).status, 'info', 'unknown is never called safe');
  assert.doesNotMatch(JSON.stringify(wifi(`${m}none`)), /Home/, 'the network name is not passed on');
});

test('Wi-Fi off, not connected, and no Wi-Fi at all', () => {
  const card = (s) => around.parseWifi({ SPAirPortDataType: [{ spairport_airport_interfaces: [{ _name: 'en0', spairport_status_information: s }] }] });
  assert.equal(card('spairport_status_off').value, 'Off');
  assert.equal(card('spairport_status_inactive').value, 'Not connected');
  assert.equal(around.parseWifi(null), null);
  assert.equal(around.parseWifi({}), null);
});

test('Bluetooth: connected devices only, the emptier earbud counts, no addresses', () => {
  const list = around.parseBluetooth({ SPBluetoothDataType: [{
    device_connected: [
      { Buds: { device_address: 'AA:BB', device_minorType: 'Headphones', device_batteryLevelLeft: '80%', device_batteryLevelRight: '15%', device_batteryLevelCase: '5%' } },
      { Mouse: { device_address: 'AA:CC', device_minorType: 'Mouse' } }
    ],
    device_not_connected: [{ Phone: { device_minorType: 'Mobile Phone' } }]
  }] });
  assert.deepEqual(list, [{ name: 'Buds', kind: 'Headphones', battery: 15 }, { name: 'Mouse', kind: 'Mouse', battery: null }]);
});

test('USB: hubs, built-in parts, storage and nameless chips are left out', () => {
  const r = 'Removable';
  const list = around.parseUsb({ SPUSBHostDataType: [{ _name: 'USB 3.1 Bus', _items: [
    { _name: 'USB3 Gen2 Hub', USBKeyHardwareType: 'Built-in' },
    { _name: 'USB3.1 Hub', USBKeyHardwareType: r, _items: [
      { _name: 'VLI Product String', USBKeyHardwareType: r }, { _name: 'Yeti Microphone', USBKeyHardwareType: r, USBDeviceKeySerialNumber: '123' },
      { _name: 'Extreme SSD', USBKeyHardwareType: r, Media: [{}] }
    ] }
  ] }] });
  assert.deepEqual(list, [{ name: 'Yeti Microphone', kind: 'USB', battery: null }]);
});

test('drives: what Finder shows, and nothing macOS keeps hidden', () => {
  const list = around.parseMounts([
    '/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse)',
    '/dev/disk6s1 on /Volumes/My HDD (2) (hfs, local, nodev)',
    '/dev/disk3s3 on /Volumes/Recovery (apfs, local, journaled, nobrowse)',
    '//me@nas/share on /Volumes/share (smbfs, nodev)'
  ].join('\n'));
  assert.deepEqual(list, [{ path: '/Volumes/My HDD (2)', name: 'My HDD (2)', kind: 'Drive' }, { path: '/Volumes/share', name: 'share', kind: 'Shared folder' }]);
});

test('the emptiest battery comes first, and a device is listed once', () => {
  const d = (name, kind, battery = null) => ({ name, kind, battery });
  const out = around.merge([d('Keys', 'Keyboard', 90), d('Mouse', 'Mouse'), d('Buds', 'Headset', 10)], [d('keys', 'USB'), d('Mic', 'USB')], [d('HDD', 'Drive')]);
  assert.deepEqual(out.map((x) => x.name), ['Buds', 'Keys', 'Mouse', 'HDD', 'Mic']);
});

test('battery time is read, and "no estimate" is not a number', () => {
  assert.equal(minutesLeft(' -InternalBattery-0 (id=1)\t82%; discharging; 5:12 remaining present: true'), 312);
  assert.equal(minutesLeft('100%; charged; 0:00 remaining present: true'), null);
  assert.equal(minutesLeft('82%; discharging; (no estimate) present: true'), null);
});

test('only Esc held alone, long enough, ends Screen Cleaning Mode', async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let ended = 0;
  const h = holdToEnd(() => { ended += 1; }, 60);
  const down = (key, isAutoRepeat = false) => h.key({ type: 'keyDown', key, isAutoRepeat });
  const up = (key) => h.key({ type: 'keyUp', key });
  down('Escape'); await wait(20); up('Escape'); await wait(80);
  assert.equal(ended, 0, 'a tap');
  down('Escape'); await wait(20); down('a'); down('Escape', true); await wait(80);
  assert.equal(ended, 0, 'pressed among other keys');
  up('Escape');
  down('Escape'); await wait(20); down('Escape', true); await wait(80);
  assert.equal(ended, 1);
});
