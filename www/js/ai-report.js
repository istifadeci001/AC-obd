// AI üçün TAM HESABAT: bir TXT-də bütün göstəricilər, müqayisələr, hesablamalar və karobka xam cavabları.
// Yalnız OXUMA. Hər ölçmə bir dəfə sayılır (köhnə dəyər təkrar yazılmır). Bağlantı kəsilsə də qeyd davam edir.
(function () {
  'use strict';
  var STEP = 3000, MAXROWS = 4800, MAXTCM = 1200, KEY = 'aireport_v1', VD_DEF = 1.8;
  // Yalnız oxuma sorğuları (21/22). 2201A0 və 21A0 açıq mənbədə Hyundai/Kia TCM üçün göstərilib, bu avtomobildə təsdiqlənməyib.
  var TCM_REQ = ['2201A0', '21A0', '2101', '2102'];
  var MON = { 0x21: 'Katalizator (1-ci sıra)', 0x35: 'VVT (1-ci sıra)', 0x39: 'EVAP qapaq', 0x3A: 'EVAP 2,3 mm', 0x3B: 'EVAP 1,0 mm', 0x3C: 'EVAP 0,5 mm', 0x3D: 'EVAP təmizləmə axını', 0x41: 'O2 qızdırıcı B1S1', 0x42: 'O2 qızdırıcı B1S2', 0x01: 'O2 sensor B1S1', 0x02: 'O2 sensor B1S2', 0xA1: 'Misfire ümumi' };

  function create(t) { return { t0: t, seen: {}, rows: [], st: {}, notes: [], tcm: [], tcmDtc: {}, tcmOk: null, tcmTries: 0, fuel: { L: 0, sec: 0, km: 0, idleL: 0, idleSec: 0, src: '' }, last: null, snap: {}, vin: '', lastData: 0 }; }
  function hex2(n) { return ('0' + n.toString(16)).slice(-2).toUpperCase(); }
  function f(v, d) { return v === null || v === undefined || !isFinite(v) ? '—' : Number(v).toFixed(d === undefined ? 2 : d); }

  // v: {pid: dəyər} cari (təzə) dəyərlər; isNew: {pid:true} yalnız bu addımda YENİ oxunanlar
  function add(d, v, isNew, ms, vd) {
    var ids = Object.keys(isNew);
    var dt = d.last === null ? 0 : (ms - d.last) / 1000;
    if (d.last !== null && dt > 15) note(d, ms, 'Qeyddə ' + Math.round(dt) + ' san boşluq (bağlantı kəsilib, zəng gəlib, ekran sönüb və ya mühərrik/açar sönülü olub).');
    d.last = ms;
    if (!ids.length) return;
    var warm = v['05'] >= 70, idle = v['0D'] === 0 && v['0C'] >= 400;
    var reg = v['0C'] === undefined ? null : v['0C'] < 400 ? 'off' : (warm ? 'w' : 'c') + (v['0D'] > 0 ? 'drive' : 'idle');
    var k = Math.floor((ms - d.t0) / STEP), row = d.rows[d.rows.length - 1];
    if (!row || row.k !== k) {
      if (d.rows.length >= MAXROWS) d.rows.shift();
      row = { k: k, v: {} }; d.rows.push(row);
    }
    ids.forEach(function (id) {
      var x = v[id]; if (x === undefined || !isFinite(x)) return;
      row.v[id] = Math.round(x * 1000) / 1000;
      ['all', reg].forEach(function (g) {
        if (!g) return;
        var m = d.st[g] || (d.st[g] = {}), s = m[id] || (m[id] = { n: 0, sum: 0, sq: 0, min: x, max: x });
        s.n++; s.sum += x; s.sq += x * x; s.min = Math.min(s.min, x); s.max = Math.max(s.max, x);
      });
    });
    d.lastData = ms;
    // sərfiyyat (təxmini)
    if (dt > 0 && dt <= 5 && v['0C'] >= 400) {
      var lph = fuelRate(v, vd);
      if (lph) {
        d.fuel.src = lph.src; d.fuel.L += lph.v * dt / 3600; d.fuel.sec += dt; d.fuel.km += (v['0D'] || 0) * dt / 3600;
        if (idle && warm) { d.fuel.idleL += lph.v * dt / 3600; d.fuel.idleSec += dt; }
      }
    }
  }

  function fuelRate(v, vd) {
    vd = vd || VD_DEF;
    if (v['5E'] !== undefined) return { v: v['5E'], src: 'PID 5E (ECU)' };
    var lam = v['44'] > 0.5 && v['44'] < 1.5 ? v['44'] : 1, air = null, src = '';
    if (v['10'] !== undefined) { air = v['10']; src = 'MAF (PID 10)'; }
    else if (v['43'] !== undefined && v['0C'] !== undefined) { air = v['43'] / 100 * 1.184 * vd * v['0C'] / 120; src = 'ECU mütləq yükü (PID 43), mühərrik ' + vd + ' L fərziyyəsi'; }
    else if (v['0B'] !== undefined && v['0F'] !== undefined && v['0C'] !== undefined) { air = v['0B'] * 1000 * vd / 1000 * v['0C'] / 120 * 0.8 / (287 * (v['0F'] + 273.15)) * 1000; src = 'MAP/IAT/RPM modeli, mühərrik ' + vd + ' L, VE=0.8 fərziyyəsi'; }
    if (air === null) return null;
    // Yanacaq kəsilməsi (mühərriklə tormozlama). PID 03 = 4 yüksək yükdə zənginləşməni də bildirir,
    // ona görə yalnız hərəkətdə, aşağı yükdə və 1000 rpm-dən yuxarıda sıfır sayılır.
    if ((v['03'] === 4 || v['34'] > 1.5) && v['04'] < 35 && v['0D'] > 0 && v['0C'] > 1000) return { v: 0, src: src };
    return { v: air / (14.7 * lam) * 3600 / 745, src: src };
  }

  function note(d, ms, s) { d.notes.push({ t: ms, s: s }); if (d.notes.length > 200) d.notes.shift(); }
  function mean(d, g, id) { var s = d.st[g] && d.st[g][id]; return s ? s.sum / s.n : null; }
  function stat(d, g, id) { return (d.st[g] && d.st[g][id]) || null; }
  function sd(s) { return Math.sqrt(Math.max(0, s.sq / s.n - Math.pow(s.sum / s.n, 2))); }

  // Proqramın öz müqayisəsi. Hədlər ümumi təxmini qaydalardır, istehsalçı norması deyil.
  function checks(d) {
    var out = [];
    function c(name, val, range, lo, hi, n, need, unit) {
      var verdict = val === null || n < need ? 'MƏLUMAT AZ' : (val >= lo && val <= hi ? 'NORMADA' : 'DİQQƏT');
      out.push([name, val === null ? '—' : f(val) + ' ' + unit, range, verdict, n]);
    }
    function q(name, g, id, pick, range, lo, hi, need, unit) {
      var s = stat(d, g, id); c(name, s ? pick(s) : null, range, lo, hi, s ? s.n : 0, need, unit);
    }
    var avg = function (s) { return s.sum / s.n; }, max = function (s) { return s.max; };
    q('Soyuducu temperaturu (maks)', 'all', '05', max, '80…100', 80, 100, 20, '°C');
    q('İsti boş gediş dövrü (orta)', 'widle', '0C', avg, '550…900', 550, 900, 20, 'rpm');
    q('İsti boş gedişin sabitliyi (standart sapma)', 'widle', '0C', sd, '0…60', 0, 60, 20, 'rpm');
    ['widle', 'wdrive'].forEach(function (g) {
      var a = stat(d, g, '06'), b = stat(d, g, '07');
      c('Yanacaq korreksiyası STFT+LTFT, ' + (g === 'widle' ? 'isti boş gediş' : 'isti sürüş'), a && b ? avg(a) + avg(b) : null, '−10…+10', -10, 10, a ? a.n : 0, 20, '%');
    });
    q('Kollektor təzyiqi, isti boş gediş', 'widle', '0B', avg, '25…45', 25, 45, 20, 'kPa');
    q('Ön sensor λ, isti boş gediş', 'widle', '34', avg, '0.97…1.03', 0.97, 1.03, 20, 'λ');
    q('Şarj gərginliyi, mühərrik işləyir', 'widle', '42', avg, '13.2…14.9', 13.2, 14.9, 5, 'V');
    q('Gərginlik, mühərrik sönülü (açar açıq, min)', 'off', 'RV', function (s) { return s.min; }, '12.0…13.2', 12.0, 13.2, 3, 'V');
    return out;
  }

  function mode06Lines(d) {
    var reads = (d.snap.mode06 && d.snap.mode06.reads) || [], out = [];
    reads.forEach(function (r) {
      (r.tests || []).forEach(function (t) {
        var res = t.limit === 'OUT' ? 'KEÇMƏYİB (ECU-nun öz min/maks həddindən kənar; testin dəqiq adı istehsalçıya məxsusdur)' : (t.limit === 'IN' ? 'keçib' : 'müqayisə edilmir');
        out.push('MID ' + hex2(r.mid) + ' ' + (MON[r.mid] || (r.mid >= 0xA2 && r.mid <= 0xAD ? 'Misfire silindr ' + (r.mid - 0xA1) : 'digər monitor')) + ' | TID ' + hex2(t.tid) + ' | dəyər ' + t.v + ' | min ' + t.mn + ' | maks ' + t.mx + ' | ' + res);
      });
    });
    return out;
  }

  // Karobka xam cavablarının hər baytını RPM, sürət və temperaturla riyazi müqayisə edir (namizəd axtarışı).
  function corr(a, b) {
    var n = a.length, ma = 0, mb = 0, i, sab = 0, sa = 0, sb = 0;
    for (i = 0; i < n; i++) { ma += a[i] / n; mb += b[i] / n; }
    for (i = 0; i < n; i++) { var x = a[i] - ma, y = b[i] - mb; sab += x * y; sa += x * x; sb += y * y; }
    return sa && sb ? sab / Math.sqrt(sa * sb) : 0;
  }
  function tcmAnalysis(d) {
    var out = [];
    TCM_REQ.forEach(function (req) {
      var s = d.tcm.filter(function (x) { return x.req === req; });
      if (!s.length) return;
      var len = Math.min.apply(null, s.map(function (x) { return x.hex.length / 2; }));
      out.push(req + ': ' + s.length + ' cavab, uzunluq ' + len + ' bayt.');
      if ((req === '2201A0' || req === '21A0') && len > 13) {
        var t = s.map(function (x) { return parseInt(x.hex.substr(26, 2), 16) - 40; });
        if (Math.max.apply(null, t) === -40) out.push('  ATF temperaturu: bayt 13 boşdur (0), bu cavabdan temperatur çıxmır.');
        else out.push('  ATF temperaturu NAMİZƏDİ (bayt 13 − 40, TƏSDİQLƏNMƏYİB): ilk ' + t[0] + ', son ' + t[t.length - 1] + ', min ' + Math.min.apply(null, t) + ', maks ' + Math.max.apply(null, t) + ' °C');
      }
      if (s.length < 20) { out.push('  Bayt müqayisəsi üçün ən azı 20 cavab lazımdır.'); return; }
      for (var i = 2; i < len; i++) {
        var b = s.map(function (x) { return parseInt(x.hex.substr(i * 2, 2), 16); });
        var mn = Math.min.apply(null, b), mx = Math.max.apply(null, b);
        if (mn === mx) continue;
        var cs = [['sürət', 'spd'], ['rpm', 'rpm'], ['temp', 'clt']].map(function (p) {
          var ix = s.map(function (x, j) { return x[p[1]] === null ? -1 : j; }).filter(function (j) { return j >= 0; });
          return p[0] + ' ' + (ix.length < 10 ? '—' : corr(ix.map(function (j) { return b[j]; }), ix.map(function (j) { return s[j][p[1]]; })).toFixed(2));
        });
        out.push('  bayt ' + i + ': min ' + mn + ', maks ' + mx + ' | korrelyasiya: ' + cs.join(', '));
      }
    });
    return out;
  }

  // rpm / sürət nisbəti: eyni 3 saniyəlik sətirdə hər ikisi yeni oxunubsa
  function ratios(d) {
    var h = {};
    d.rows.forEach(function (r) {
      if (r.v['0D'] >= 20 && r.v['0C'] >= 700) { var k = Math.round(r.v['0C'] / r.v['0D'] / 2) * 2; h[k] = (h[k] || 0) + 1; }
    });
    return Object.keys(h).sort(function (a, b) { return a - b; }).map(function (k) { return k + ': ' + h[k]; }).join(' | ');
  }

  function text(d) {
    var P = window.PIDS || {}, name = function (id) { var p = P[id]; return id === 'RV' ? 'Adapter gərginliyi' : ((p && (p.az || p.en)) || 'PID ' + id); };
    var unit = function (id) { return id === 'RV' ? 'V' : ((P[id] && P[id].unit) || ''); };
    var clock = function (ms) { return new Date(ms).toLocaleTimeString(); };
    var snap = d.snap || {}, ids = Object.keys(d.st.all || {}).sort();
    var L = ['AC OBD: AI ÜÇÜN TAM HESABAT', '',
      '=== SÜNİ İNTELLEKTƏ TAPŞIRIQ ===',
      'Mən usta deyiləm. Sən avtomobil ustasının yerinə bu məlumatı yoxla, müqayisə et və hesabla. Sadə Azərbaycan dilində yaz:',
      '1) Ümumi vəziyyət: mühərrik, yanacaq sistemi, katalizator, sensorlar, akkumulyator/şarj, karobka.',
      '2) Problemləri ehtimal sırası ilə ver, hər biri üçün sübut olan rəqəmi göstər.',
      '3) Proqramın hesabladığı nəticələri zaman sırasındakı rəqəmlərlə özün yenidən yoxla.',
      '4) Nə etməliyəm, nə qədər təcilidir, ustaya nə deməliyəm.',
      '5) Məlumat çatmırsa aç de, uydurma. Bu qəti diaqnoz deyil.', '',
      '=== AVTOMOBİL VƏ QEYD ===',
      'VIN (ilk 11 simvol): ' + (d.vin ? d.vin.slice(0, 11) : 'oxunmayıb'),
      'Qeydin başlaması: ' + new Date(d.t0).toLocaleString() + ' | son məlumat: ' + (d.lastData ? new Date(d.lastData).toLocaleString() : '—'),
      'Avtomobil, il, mühərrik, yürüş (istifadəçi doldurur): ______', 'Şikayət (istifadəçi doldurur): ______', ''];
    L.push('=== XƏTA KODLARI ===');
    var dtc = snap.dtc;
    [['stored', 'Saxlanmış (03)'], ['pending', 'Gözləyən (07)'], ['permanent', 'Daimi (0A)']].forEach(function (k) {
      var x = dtc && dtc[k[0]]; L.push(k[1] + ': ' + (!x || !x.ok ? 'oxunmayıb' : (x.codes.length ? x.codes.join(', ') : 'yoxdur')));
    });
    var rd = snap.readiness;
    L.push('', '=== HAZIRLIQ TESTLƏRİ ===');
    if (rd && rd.items) { L.push('Check Engine lampası: ' + (rd.mil ? 'YANIR' : 'yanmır')); rd.items.forEach(function (i) { L.push(i.name + ': ' + (!i.sup ? 'dəstəklənmir' : i.done ? 'tamamlanıb' : 'tamamlanmayıb')); }); }
    else L.push('oxunmayıb');
    L.push('', '=== FREEZE FRAME ===', snap.freeze ? JSON.stringify(snap.freeze) : 'oxunmayıb');
    L.push('', '=== MODE 06: ECU-NUN ÖZ TESTLƏRİ (dəyər min…maks arasında deyilsə test keçməyib; vahidlər xamdır) ===');
    var m6 = mode06Lines(d); L.push.apply(L, m6.length ? m6 : ['oxunmayıb']);
    L.push('', '=== PROQRAMIN MÜQAYİSƏSİ (hədlər ümumi təxmini qaydalardır, istehsalçı norması deyil) ===', 'göstərici | ölçülən | adi hədd | nəticə | ölçmə sayı');
    checks(d).forEach(function (r) { L.push(r.join(' | ')); });
    var fu = d.fuel;
    L.push('', '=== YANACAQ SƏRFİ (TƏXMİNİ HESAB) ===');
    if (fu.sec < 30) L.push('Məlumat az.');
    else {
      L.push('Mənbə: ' + fu.src, 'Hesablanan vaxt: ' + Math.round(fu.sec / 60) + ' dəq, məsafə: ' + f(fu.km) + ' km, sərf: ' + f(fu.L) + ' L, orta ' + f(fu.L * 3600 / fu.sec) + ' L/saat');
      if (fu.idleSec >= 30) L.push('İsti boş gediş: ' + f(fu.idleL * 3600 / fu.idleSec) + ' L/saat');
      L.push(fu.km >= 5 ? '100 km-ə: ' + f(fu.L * 100 / fu.km, 1) + ' L' : '100 km-ə sərf: ən azı 5 km sürüş lazımdır. Dəqiq üsul: tam bakdan tam baka, litr ÷ km × 100.');
    }
    L.push('', '=== BÜTÜN SENSORLAR: rejimlər üzrə orta / min / maks (ölçmə sayı) ===');
    [['all', 'HAMISI'], ['cidle', 'SOYUQ boş gediş (<70 °C)'], ['cdrive', 'SOYUQ sürüş'], ['widle', 'İSTİ boş gediş'], ['wdrive', 'İSTİ sürüş'], ['off', 'Mühərrik sönülü']].forEach(function (g) {
      var m = d.st[g[0]]; if (!m) return;
      L.push('', '-- ' + g[1] + ' --');
      Object.keys(m).sort().forEach(function (id) { var s = m[id]; L.push('[' + id + '] ' + name(id) + ': ' + f(s.sum / s.n) + ' / ' + f(s.min) + ' / ' + f(s.max) + ' (' + s.n + ') ' + unit(id)); });
    });
    var sup = (window.OBD && OBD.supported) || [];
    var never = sup.filter(function (id) { return ids.indexOf(id) < 0; });
    if (never.length) L.push('', 'ECU dəstəkləyir, amma rəqəm kimi yazılmayıb: ' + never.join(' '));
    L.push('', '=== KAROBKA (TCM) ===');
    if (d.tcmOk === null) L.push(d.tcmTries ? 'Hələ cavab yoxdur (' + d.tcmTries + ' cəhd).' : 'Karobka oxunuşu açılmayıb (tətbiqdə "Karobka oxunuşu" seçimini işarələyin).');
    else {
      L.push('Cavab verən sorğular: ' + (d.tcmOk.length ? d.tcmOk.join(', ') : 'heç biri'));
      Object.keys(d.tcmDtc).forEach(function (m) { L.push('TCM Mode ' + m + ' cavabı: ' + d.tcmDtc[m]); });
      var a = tcmAnalysis(d); L.push.apply(L, a);
      if (d.tcm.length) {
        L.push('', 'TCM xam cavabları: vaxt;sorğu;rpm;sürət;temp;hex');
        d.tcm.forEach(function (x) { L.push([clock(x.t), x.req, x.rpm === null ? '' : Math.round(x.rpm), x.spd === null ? '' : x.spd, x.clt === null ? '' : x.clt, x.hex].join(';')); });
      }
    }
    var rt = ratios(d);
    L.push('', 'RPM ÷ sürət paylanması (sürət ≥20 km/s; nisbət: sətir sayı). Sabit qruplar ötürmələrə uyğun gələ bilər, dəqiq pillə deyil: ' + (rt || 'məlumat yoxdur'));
    L.push('', '=== HADİSƏLƏR ===');
    d.notes.forEach(function (n) { L.push(clock(n.t) + ' ' + n.s); });
    L.push('', '=== ZAMAN SIRASI (3 san; boş xana = həmin anda yeni ölçmə yoxdur) ===', ['vaxt'].concat(ids).join(';'), ['ad'].concat(ids.map(name)).join(';'));
    d.rows.forEach(function (r) { L.push([clock(d.t0 + r.k * STEP)].concat(ids.map(function (id) { return r.v[id] === undefined ? '' : r.v[id]; })).join(';')); });
    return L.join('\n');
  }

  var api = { create: create, add: add, checks: checks, text: text, fuelRate: fuelRate, tcmAnalysis: tcmAnalysis };
  window.AIReport = api;
  if (typeof document === 'undefined' || !window.OBD || !OBD.on) return;

  // ---- tətbiq hissəsi ----
  var cur = null, file = '', msg = '', saving = false, savedAt = 0, tcmBusy = false, tcmAt = 0;
  var tcmOn = Store.get('aireport_tcm', false) === true;
  function stamp(ms) { var d = new Date(ms), p = function (n) { return ('0' + n).slice(-2); }; return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()); }
  function begin(now) { cur = create(now); file = 'ACOBD-AI-' + stamp(now) + '.txt'; tcmAt = 0; }
  (function () {
    var o = Store.get(KEY, null);
    // 2 saatdan köhnə olmayan qeyd davam etdirilir (tətbiq bağlanıb-açılsa da)
    if (o && o.d && Date.now() - o.d.lastData < 7200000) { cur = o.d; file = o.file; cur.seen = {}; }
  })();

  function refreshSnap() {
    var s = window.AutoLog && AutoLog.session && AutoLog.session();
    if (s && s.snap) ['dtc', 'readiness', 'freeze', 'mode06'].forEach(function (k) { if (s.snap[k] && !s.snap[k].error) cur.snap[k] = s.snap[k]; });
    var c = window.Session && Session.ctx;
    if (c && c.vin) cur.vin = c.vin;
    if (s && s.snap && s.snap.vehicle && s.snap.vehicle.vin) cur.vin = s.snap.vehicle.vin;
  }
  function save(manual) {
    if (!cur || !cur.lastData) { if (manual) { msg = 'Hələ məlumat yoxdur.'; paint(); } return; }
    refreshSnap();
    var t = text(cur);
    try { var j = { file: file, d: cur }; if (JSON.stringify(j).length < 2500000) Store.set(KEY, j); } catch (e) {}
    if (window.ACOBDFiles) {
      if (saving) return;
      saving = true;
      ACOBDFiles.saveText(file, t).then(function () { saving = false; msg = 'Saxlandı: Documents/ACOBD/' + file; paint(); }, function (e) { saving = false; msg = 'Saxlanmadı: ' + e.message; paint(); });
    } else if (manual) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/plain;charset=utf-8' })); a.download = file; document.body.appendChild(a); a.click(); a.remove();
    }
  }

  // Karobka: sorğular növbəyə ayrıca girir, sonda mühərrik ünvanı bərpa olunur.
  async function readTcm() {
    if (tcmBusy || !tcmOn || !cur || OBD.state !== 'ecu' || OBD.S.sim || OBD.S.hold) return;
    // cavab yoxdursa: cəmi 3 cəhd, aralarında 60 san
    if (cur.tcmOk === null && cur.tcmTries && Date.now() - tcmAt < 60000) return;
    tcmBusy = true; tcmAt = Date.now();
    var d = cur;
    try {
      var first = d.tcmOk === null;
      var list = first ? TCM_REQ : d.tcmOk;
      if (list.length) await ELM.exclusive(async function (tx) {
        try {
          await tx.send('ATSH7E1', 2000); await tx.send('ATCRA7E9', 2000);
          var ok = [];
          for (var i = 0; i < list.length; i++) {
            var req = list[i], pre = hex2(parseInt(req.slice(0, 2), 16) + 0x40) + req.slice(2), lines;
            try { lines = await tx.send(req, 1500); } catch (e) { if (e.message === 'abort') throw e; continue; }
            var m = Mode06.reassemble(lines).filter(function (x) { return x.complete && x.hex.indexOf(pre) === 0; })[0];
            if (!m) continue;
            ok.push(req);
            if (d.tcm.length >= MAXTCM) d.tcm.shift();
            d.tcm.push({ t: Date.now(), req: req, hex: m.hex, rpm: val('0C'), spd: val('0D'), clt: val('05') });
          }
          if (first && !ok.length) d.tcmTries = (d.tcmTries || 0) + 1;
          if (first && (ok.length || d.tcmTries >= 3)) {
            d.tcmOk = ok;
            for (var mode of ['03', '07', '0A']) { try { d.tcmDtc[mode] = (await tx.send(mode, 5000)).join(' | '); } catch (e) { d.tcmDtc[mode] = 'cavab yoxdur'; } }
          }
        } finally { try { await tx.send('ATSH7DF', 2000); } finally { await tx.send('ATAR', 2000); } }
      });
    } catch (e) { if (window.Log) Log.add('TCM', e.message); }
    tcmBusy = false;
  }
  function val(id) { var r = OBD.values[id]; return r && r.t && !r.nodata && Date.now() - r.t < 8000 ? r.v : null; }

  function paint() {
    var view = document.getElementById('view'), h = (location.hash || '#dashboard').slice(1);
    if (!view || (h !== 'dashboard' && h !== 'diag')) return;
    var box = document.getElementById('ai-box');
    if (!box) {
      box = document.createElement('div'); box.id = 'ai-box'; box.className = 'card';
      box.innerHTML = '<h3>AI üçün TAM HESABAT (1 TXT)</h3><p class="sm" id="ai-info"></p><label class="sm" style="text-transform:none"><input type="checkbox" id="ai-tcm"> Karobka oxunuşu (yalnız oxuma sorğuları, Kia/Hyundai, sınaq)</label><button class="btn" id="ai-save">Hesabatı saxla</button><button class="btn alt" id="ai-new">Yeni qeydə başla</button><p class="sm" id="ai-msg"></p>';
      view.insertBefore(box, view.firstChild);
      box.querySelector('#ai-save').onclick = function () { save(true); };
      box.querySelector('#ai-new').onclick = function () { save(false); begin(Date.now()); msg = 'Yeni qeyd başladı.'; paint(); };
      box.querySelector('#ai-tcm').onchange = function (e) { tcmOn = e.target.checked; Store.set('aireport_tcm', tcmOn); if (cur && tcmOn) { cur.tcmOk = null; cur.tcmTries = 0; tcmAt = 0; } };
    }
    box.querySelector('#ai-tcm').checked = tcmOn;
    box.querySelector('#ai-info').textContent = cur && cur.lastData ? 'Qeyd: ' + Math.round((cur.lastData - cur.t0) / 60000) + ' dəq, ' + cur.rows.length + ' sətir' + (tcmOn ? ', karobka cavabı: ' + cur.tcm.length : '') : 'Adapter qoşulanda qeyd özü başlayır.';
    box.querySelector('#ai-msg').textContent = msg;
  }

  var painted = 0;
  OBD.on(function (type) {
    var now = Date.now();
    if (type === 'state') { if (cur && (OBD.state === 'reconnecting' || OBD.state === 'error' || OBD.state === 'idle')) { note(cur, now, 'Bağlantı: ' + OBD.state); save(false); } return; }
    if (OBD.S.sim) return;
    var v = {}, isNew = {};
    if (cur && cur.lastData && now - cur.lastData > 7200000) cur = null;
    if (!cur) begin(now);
    Object.keys(OBD.values).forEach(function (id) {
      var r = OBD.values[id];
      if (!r || !r.t || r.nodata || !isFinite(r.v) || now - r.t >= 8000) return;
      v[id] = r.v;
      if (cur.seen[id] !== r.t) { cur.seen[id] = r.t; isNew[id] = true; }
    });
    var vd = window.Fuel && Fuel.cfg ? Fuel.cfg().vd : VD_DEF;
    add(cur, v, isNew, now, vd);
    if (tcmOn && now - tcmAt > 6000) readTcm();
    if (now - savedAt > 60000) { savedAt = now; save(false); }
    if (now - painted > 2000) { painted = now; paint(); }
  });
  window.addEventListener('hashchange', function () { setTimeout(paint, 120); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) save(false); });
  setTimeout(paint, 500);
})();
