// "Maşını yoxla" canlı oxuma açıq olanda: əsl obd.js + session.js-dəki kimi startPoll sarğısı ilə.
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '../www/js', f), 'utf8');
const store = {};
const ctx = { Log: { add() {} }, Store: { get: (k, d) => store[k] || d, set: (k, v) => { store[k] = v; } }, setTimeout, clearTimeout,
  Transport: { scan() {} }, ELM: { send: async c => (c === 'ATI' ? ['ELM327 v2.1'] : ['?']) } };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(read('obd.js').split('\n})();')[0] + '\n})();', ctx);
vm.runInContext(read('autodiag.js'), ctx);
const O = ctx.OBD;
const orig = O.startPoll; O.startPoll = function (ids) { (ids || []).slice(); return orig.apply(O, arguments); };
ctx.PIDS = { '05': { dec: b => ({ v: b[0] - 40 }) }, '0C': { dec: () => ({ v: 800 }) } };
Object.assign(O, { readDtcs: async m => ({ ok: true, codes: m === '03' ? ['P0101'] : [] }), readReadiness: async () => null,
  readFreeze: async () => ({ dtc: null, pids: {}, status: 'yoxdur' }), readAll: async () => [{ b: [130] }] });
O.S.state = 'ecu'; O.S.supported = ['05', '0C']; O.S.selected = ['05'];
(async () => {
  O.S.polling = true;
  const x = await ctx.AutoDiag.run(() => {});
  assert.strictEqual(O.polling, true, 'oxuma bərpa olunmalıdır');
  assert.deepStrictEqual(Array.from(O.selected), ['05']);
  assert.strictEqual(O.S.hold, false);
  O.stopPoll();
  assert(/MAF/.test(ctx.AutoDiag.text(x)) && /SENSORLARIN/.test(ctx.AutoDiag.text(x)) && /surət ola bilər/.test(ctx.AutoDiag.text(x)));
  const t = ctx.AutoDiag.trend([{ vin: 'A', avg: { '05': 90 } }, { vin: 'B', avg: { '05': 1 } }, { vin: 'A', avg: { '05': 80 } }], 'A');
  assert.deepStrictEqual(Array.from(t[0].values), ['80.0', '90.0']);
  console.log('Resume/assessment tests: passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
