const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const path = require('node:path');

function harness({ prefs = null, packaged = false, busy = null, missing = false, pending = [], backupFails = false, duringBackup } = {}) {
  const calls = [], handlers = {}, states = [];
  const updater = new EventEmitter();
  updater.installerPath = '/cache/setup.exe';
  updater.setFeedURL = () => {};
  updater.quitAndInstall = () => calls.push('install');
  const timers = {}, store = { value: prefs };
  const app = { isPackaged: packaged, on() {}, getPath: () => '/data', getVersion: () => '1.1.111' };
  const modules = {
    electron: { app, ipcMain: { removeHandler: (name) => { delete handlers[name]; }, handle: (name, fn) => { assert.ok(!handlers[name], "Duplicate IPC handler: " + name); handlers[name] = fn; } }, BrowserWindow: { getAllWindows: () => [{ removeAllListeners() {}, destroy: () => calls.push('destroy') }] } },
    'electron-updater': { autoUpdater: updater },
    './local-db': { getPendingOutbox: () => pending, getPath: () => '/data/local.db', close: () => calls.push('close') },
    './db-backup': { createBackup: async () => { calls.push('backup'); if (duringBackup) await duringBackup(handlers); if (backupFails) throw new Error('Backup failed'); } },
    fs: { readFileSync: () => JSON.stringify(store.value), writeFileSync: (_name, value) => { store.value = JSON.parse(value); }, existsSync: (name) => name.endsWith('update-prefs.json') ? store.value !== null : name === updater.installerPath ? !missing : name.endsWith('.db'), mkdirSync() {}, appendFileSync() {} },
    path,
  };
  const context = { require: (name) => { if (!(name in modules)) throw new Error(name); return modules[name]; }, module: { exports: {} }, process: { env: { NODE_ENV: packaged ? 'production' : 'development' } }, console: { log() {}, error() {} }, setTimeout: (fn, ms) => { if (ms === 45000) timers.startup = fn; return 0; }, clearTimeout() {}, setInterval: (fn) => { timers.tick = fn; return 1; }, clearInterval() {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'updater.js'), 'utf8'), context);
  context.module.exports.initAutoUpdater({ isDestroyed: () => false, webContents: { send: (_channel, state) => states.push(state) } }, { getBusyReason: () => busy });
  return { timers, store, calls, states, handlers, updater, install: handlers['updater:install'] };
}
(async () => {
  const ok = harness();
  assert.equal((await ok.install()).installing, true);
  assert.deepEqual(ok.calls, ['backup', 'backup', 'install']);
  assert.equal(ok.states.at(-1).status, 'installing');
  await ok.install();
  assert.equal(ok.calls.filter(x => x === 'install').length, 1, 'Repeated clicks must not launch twice');
  const missing = harness({ missing: true });
  assert.match((await missing.install()).error, /installer is missing/);
  assert.deepEqual(missing.calls, []);
  const blocked = harness({ pending: [{}] });
  assert.equal((await blocked.install()).blocked, true);
  assert.deepEqual(blocked.calls, []);
  assert.equal(blocked.states.at(-1).retryAction, 'install');
  assert.equal((await blocked.handlers['updater:check']()).skipped, true);
  const eligibility = harness();
  eligibility.updater.checkForUpdates = async () => ({ isUpdateAvailable: false, updateInfo: { version: '2.0.0' } });
  assert.equal((await eligibility.handlers['updater:check']()).upToDate, true);
  eligibility.updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { version: '2.0.0' } });
  assert.equal((await eligibility.handlers['updater:check']()).updateAvailable, true);
  const failed = harness({ backupFails: true });
  assert.match((await failed.install()).error, /Backup failed/);
  assert.equal(failed.states.at(-1).status, 'error');
  assert.equal(failed.calls.includes('install'), false);
  const active = harness({ duringBackup: async handlers => { handlers['updater:setOperationsActive'](null, true); } });
  assert.equal((await active.install()).blocked, true);
  assert.equal(active.calls.includes('install'), false, 'New operations during backup must prevent installation');
  const newPending = [];
  const syncing = harness({ pending: newPending, duringBackup: async () => { newPending.push({}); } });
  assert.equal((await syncing.install()).reason, 'pending-outbox');
  assert.equal(syncing.calls.includes('install'), false);
  let finishDownload;
  const downloading = harness();
  downloading.updater.downloadUpdate = () => new Promise(resolve => { finishDownload = resolve; });
  const download = downloading.handlers['updater:download']();
  assert.equal((await downloading.handlers['updater:check']()).skipped, true);
  assert.match((await downloading.install()).error, /Wait/);
  assert.equal((await downloading.handlers['updater:download']()).ok, false);
  finishDownload([]);
  assert.equal((await download).ok, true);
  const cart = harness({ busy: 'open-cart' });
  assert.equal((await cart.install()).reason, 'open-cart');
  assert.deepEqual(cart.calls, [], 'A sale in the cart must stop the update before the backup');

  const HOUR = 60 * 60 * 1000;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const checks = (h) => { let count = 0; h.updater.checkForUpdates = async () => { count += 1; return null; }; return () => count; };
  const recent = harness({ packaged: true, prefs: { lastAutomaticCheckAt: Date.now() - HOUR } });
  const recentChecks = checks(recent);
  recent.timers.startup(); recent.timers.tick(); await settle();
  assert.equal(recentChecks(), 0, 'A recent check must not be repeated');
  const nextStart = harness({ packaged: true, prefs: { lastAutomaticCheckAt: Date.now() - HOUR, snoozeUntil: 'next-startup' } });
  const nextStartChecks = checks(nextStart);
  nextStart.timers.startup(); await settle();
  assert.equal(nextStartChecks(), 1, 'A next-startup reminder must check even after a recent check');
  const due = harness({ packaged: true, prefs: { lastAutomaticCheckAt: Date.now() - 7 * HOUR } });
  const dueChecks = checks(due);
  due.timers.tick(); await settle();
  assert.equal(dueChecks(), 1);
  const remind = harness({ packaged: true, prefs: { lastAutomaticCheckAt: Date.now() } });
  remind.updater.emit('update-available', { version: '2.0.0' });
  remind.handlers['updater:snooze'](null, 1);
  assert.equal(remind.handlers['updater:getState']().snoozed, true);
  const before = remind.states.length;
  remind.timers.tick();
  assert.equal(remind.states.length, before, 'No reminder while snoozed');
  remind.store.value.snoozeUntil = Date.now() - 1;
  remind.timers.tick();
  assert.equal(remind.states.at(-1).status, 'available', 'The reminder must return when the snooze ends');
  const offline = harness({ packaged: true, prefs: {} });
  offline.updater.checkForUpdates = async () => { throw new Error('offline'); };
  offline.timers.tick(); await settle();
  const wait = offline.store.value.lastAutomaticCheckAt + 6 * HOUR - Date.now();
  assert.ok(wait > 25 * 60 * 1000 && wait <= 30 * 60 * 1000, 'A failed check must retry in about 30 minutes');
  console.log('Install lifecycle regression checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
