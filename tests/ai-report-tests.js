const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const ctx = {}; ctx.window = ctx; vm.createContext(ctx);
const load = f => vm.runInContext(fs.readFileSync(path.join(__dirname, '../www/js', f), 'utf8'), ctx);
['ai-report.js', 'drive.js', 'engine-state.js'].forEach(load);
const A = ctx.AIReport, d = A.create(0);
const v = { '05': 90, '0C': 700, '0D': 0, '43': 26, '06': -2, '07': -2, '34': 1.0, '42': 14.2, '0B': 40 };
const all = {}; Object.keys(v).forEach(k => all[k] = true);
for (let s = 0; s <= 60; s++) A.add(d, v, s % 2 ? {} : all, s * 1000, 1.8);
assert.strictEqual(d.st.all['0C'].n, 31, 'unchanged values must not be counted again');
const idle = d.fuel.idleL * 3600 / d.fuel.idleSec;
assert(idle > 0.6 && idle < 1.6, 'idle fuel ' + idle);
assert.strictEqual(A.fuelRate({ '0C': 2000, '43': 20, '03': 4 }, 1.8).v, 0, 'fuel cut');
d.snap.mode06 = { reads: [{ mid: 0x21, tests: [{ tid: 0xB4, v: 171, mn: 0, mx: 99, limit: 'OUT' }] }] };
d.snap.dtc = { pending: { ok: true, codes: ['P0420'] } };
d.tcmOk = ['21A0'];
for (let i = 0; i < 25; i++) d.tcm.push({ t: i, req: '21A0', hex: '61A0' + '00'.repeat(11) + (40 + i).toString(16).padStart(2, '0') + i.toString(16).padStart(2, '0'), rpm: 1000 + i * 10, spd: i, clt: 50 });
const t = A.text(d);
assert(/P0420/.test(t) && /KEÇMƏYİB/.test(t) && /ATF temperaturu NAMİZƏDİ/.test(t) && /korrelyasiya: sürət 1\.00/.test(t) && /ZAMAN SIRASI/.test(t));
assert(/İsti boş gediş dövrü \(orta\) \| 700\.00 rpm \| 550…900 \| NORMADA/.test(t));
// drive: stale values are not re-counted, fuel works without MAF
const D = ctx.Drive, dd = D.create(0);
for (let s = 0; s <= 20; s++) D.add(dd, v, s * 1000, s === 0 ? all : {});
assert.strictEqual(dd.cats['warm:idle'].pid['0C'].n, 1);
assert(dd.cats['warm:idle'].L > 0);
// cold fast idle is warm-up, not "stationary rev"
const E = ctx.EngineState;
assert.strictEqual(E.classify({ rpm: 1474, spd: 0, clt: 7 }), 'WARMUP');
assert.strictEqual(E.classify({ rpm: 2500, spd: 0, clt: 20 }), 'STATIONARY_REV');
console.log('AI report tests: passed');
