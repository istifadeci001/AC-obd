const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '../www/js/autodiag.js'), 'utf8');
const store = {};
const OBD = { state: 'ecu', polling: false, supported: ['05', '0C'], S: { protocol: 'CAN' },
  readDtcs: async m => ({ ok: true, codes: m === '03' ? ['P0301'] : [] }),
  readReadiness: async () => ({ items: [], mil: true, ecus: 1 }),
  readFreeze: async () => ({ dtc: null, pids: {}, status: 'yoxdur' }),
  readAll: async p => [{ b: [p === '05' ? 130 : 12] }] };
const window = { OBD, PIDS: { '05': { dec: b => ({ v: b[0] - 40 }) }, '0C': { dec: b => ({ v: b[0] * 64 }) } } };
const ctx = { window, OBD, Store: { get: (k, d) => store[k] || d, set: (k, v) => { store[k] = v; } } };
vm.createContext(ctx); vm.runInContext(code, ctx);
(async () => {
  window.AutoDiag.selfTest().forEach(t => assert(t.ok, t.name));
  const x = await window.AutoDiag.run(() => {});
  assert.deepStrictEqual(Array.from(x.codes), ['P0301']);
  assert(/P0301/.test(window.AutoDiag.text(x)));
  assert.strictEqual(store.diaghist.length, 1);
  OBD.state = 'off';
  await assert.rejects(() => window.AutoDiag.run(() => {}));
  console.log('Autodiag tests: passed');
})().catch(e => { console.error(e); process.exit(1); });
