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
  window.AutoDiag.selfTest().filter(t => !t.name.startsWith("Modul")).forEach(t => assert(t.ok, t.name));
  const A = window.AutoDiag;
  assert.deepStrictEqual(Array.from(A.parseEcus(['7E8064100BE3EA813', '7E906410098188001', 'SEARCHING...'])), ['7E8', '7E9']);
  assert.deepStrictEqual(Array.from(A.parseEcus(['18DAF110064100BE3EA813'])), ['10']);
  assert.deepStrictEqual(Array.from(A.parseEcus(['486B104100BE3EA813C0'])), ['10']);
  assert(A.isDue({ km: 1000 }, '2027-01-01', 1000));
  assert(!A.isDue({ date: '', km: 1000 }, '2027-01-01', 900));
  assert(A.analyze({ mode06: [{ mid: 1, tests: [{ tid: 2, limit: 'OUT' }] }] }).findings.length === 1);
  const g = A.charts({ '05': [80, 90, 85], '0C': [800, 800], '0D': [1] });
  assert.strictEqual((g.match(/<polyline/g) || []).length, 2);
  assert(!/NaN|Infinity/.test(g));
  assert.strictEqual(A.charts({}), '');
  const tr = A.tripNew(0);
  for (let i = 0; i <= 36; i++) A.tripAdd(tr, 100, i * 1000);
  assert(Math.abs(tr.km - 1) < 1e-9);
  A.tripAdd(tr, 100, 100000);
  assert(Math.abs(tr.km - 1) < 1e-9);
  assert(/orta 100 km\/s/.test(A.tripText(tr)));
  const O2 = { state: () => ({ reg: { idle: { ser: { '14': { t: [1000, 2000], v: [0.1, 0.8] } } } } }), collect: () => ({}), analyze: () => ({ results: [{ title: 'Katalizator', level: 'Aşağı' }] }) };
  assert.deepStrictEqual(Array.from(A.o2Summary(O2, 0, 3000)), ['Katalizator: Aşağı']);
  assert.strictEqual(A.o2Summary(O2, 1500, 3000), null, 'previous connection');
  assert.strictEqual(A.o2Summary(O2, 0, 2000 + 31 * 60000), null, 'stale');
  assert(A.wrap('aaaa bbbb cccccccccccc', s => s.length <= 5).every(l => l.length <= 5));
  const pdf = A.buildPdf(['JPG1', 'JPG2'], 10, 10);
  assert(pdf.startsWith('%PDF-1.4') && pdf.endsWith('%%EOF') && /\/Count 2/.test(pdf));
  assert.strictEqual(pdf.indexOf('xref\n'), +/startxref\n(\d+)/.exec(pdf)[1]);
  const now = new Date('2027-01-01T12:00:00').getTime();
  const plan = A.notifyPlan([{ name: 'Yağ', date: '2027-02-01' }, { name: 'Filtr', km: 500 }, { name: 'Əyləc', km: 900 }], 600, now);
  assert.strictEqual(plan.length, 2);
  assert(plan[0].at > now + 86400000);
  assert.strictEqual(plan[1].at, now + 5000);
  const st = A.selfTest();
  assert(st.filter(t => !t.name.startsWith('Modul')).every(t => t.ok), JSON.stringify(st.filter(t => !t.ok && !t.name.startsWith('Modul'))));
  assert(st.some(t => t.name === 'Modul: O2Diag'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(A.parseAbs(['5801562 30E'.replace(' ', '')]))), [{ code: 'C1623', status: '0E' }]);
  assert.strictEqual(A.parseAbs(['008', '0: 58 02 56 23 0E 40', '1: 35 60 AA AA AA AA AA']).length, 2);
  assert.strictEqual(A.parseAbs(['7F1878', '5800']).length, 0);
  assert.throws(() => A.parseAbs(['NO DATA']));
  assert.throws(() => A.parseAbs(['7F1811']));
  const x = await window.AutoDiag.run(() => {});
  assert.deepStrictEqual(Array.from(x.codes), ['P0301']);
  assert(/P0301/.test(window.AutoDiag.text(x)));
  assert.strictEqual(store.diaghist.length, 1);
  OBD.state = 'off';
  await assert.rejects(() => window.AutoDiag.run(() => {}));
  console.log('Autodiag tests: passed');
})().catch(e => { console.error(e); process.exit(1); });
