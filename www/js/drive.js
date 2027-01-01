// Sürüş qeydi: vəziyyəti özü tanıyır (soyuq/isti, boş gediş/şəhər/yol/trass), avtomatik TXT yazır.
(function () {
  'use strict';
  var TEMP = { cold: 'SOYUQ MÜHƏRRİK (<70 °C)', warm: 'İSTİ MÜHƏRRİK (≥70 °C)' };
  var MODE = { idle: 'Boş gediş / dayanıb', city: 'Şəhər (60 km/s-dək)', mid: 'Yol (60–90 km/s)', high: 'Trass (90+ km/s)' };
  function classify(cool, rpm, spd) {
    if (cool === null || rpm === null || spd === null || rpm < 400) return null;
    return (cool < 70 ? 'cold' : 'warm') + ':' + (spd < 3 ? 'idle' : spd <= 60 ? 'city' : spd < 90 ? 'mid' : 'high');
  }
  function create(t) { return { t0: t, last: null, cats: {}, rows: [], rowT: 0, maxCool: null, run: 0, src: '' }; }
  function stat(o, id, v) {
    var s = o[id] || (o[id] = { n: 0, sum: 0, min: v, max: v, sq: 0 });
    s.n++; s.sum += v; s.sq += v * v; s.min = Math.min(s.min, v); s.max = Math.max(s.max, v);
  }
  // v: {pid: dəyər}. Sərfiyyat: PID 5E, yoxdursa MAF-dan (benzin, λ=1 fərziyyəsi).
  function add(d, v, ms, isNew) {
    var n = function (id) { return v[id] === undefined ? null : v[id]; };
    var key = classify(n('05'), n('0C'), n('0D')), dt = d.last === null ? 0 : (ms - d.last) / 1000;
    d.last = ms;
    if (!key) return null;
    if (dt > 5 || dt < 0) dt = 0;
    var c = d.cats[key] || (d.cats[key] = { sec: 0, km: 0, L: 0, fsec: 0, fkm: 0, pid: {} });
    var km = n('0D') * dt / 3600, lh = null;
    if (n('5E') !== null) { lh = n('5E'); d.src = 'PID 5E (ECU)'; }
    else if (n('10') !== null) { lh = n('10') * 3600 / (14.7 * 745); d.src = 'MAF-dan təxmini hesab (benzin üçün)'; }
    else if (window.AIReport) { var r = AIReport.fuelRate(v, window.Fuel && Fuel.cfg ? Fuel.cfg().vd : 1.8); if (r) { lh = r.v; d.src = 'TƏXMİNİ: ' + r.src; } }
    c.sec += dt; c.km += km; d.run += dt;
    if (lh !== null) { c.L += lh * dt / 3600; c.fsec += dt; c.fkm += km; }
    d.maxCool = Math.max(d.maxCool === null ? -99 : d.maxCool, n('05'));
    // hər ölçmə yalnız bir dəfə sayılır
    Object.keys(v).forEach(function (id) { if (isFinite(v[id]) && (!isNew || isNew[id])) stat(c.pid, id, v[id]); });
    if (ms - d.rowT >= 10000 && d.rows.length < 1080) {
      d.rowT = ms;
      d.rows.push([Math.round((ms - d.t0) / 1000), key].concat(['05', '0C', '0D', '04', '11', '06', '07', '10', n('14') === null ? '34' : '14', '15', '42'].map(function (id) { return n(id) === null ? '' : +n(id).toFixed(2); })).join(';'));
    }
    return key;
  }
  function mean(d, temp, id, modes) {
    var n = 0, s = 0;
    (modes || Object.keys(MODE)).forEach(function (m) { var c = d.cats[temp + ':' + m], p = c && c.pid[id]; if (p) { n += p.n; s += p.sum; } });
    return n >= 10 ? s / n : null;
  }
  // Yalnız ölçülən məlumatdan "şübhə" çıxarır, hökm vermir.
  function reasons(d, codes) {
    var out = [], a = mean(d, 'warm', '06'), b = mean(d, 'warm', '07'), trim = a !== null && b !== null ? a + b : null;
    var idle = 0; Object.keys(d.cats).forEach(function (k) { if (/idle$/.test(k)) idle += d.cats[k].sec; });
    if (d.run >= 600 && d.maxCool < 75) out.push('Mühərrik 10 dəqiqədən sonra da isinməyib (maks ' + d.maxCool.toFixed(0) + ' °C): termostat və ya temperatur sensoru sərfi artıra bilər.');
    if (trim !== null && Math.abs(trim) > 10) out.push('Fuel trim ' + trim.toFixed(1) + ' %: ' + (trim > 0 ? 'kasıb qarışıq kompensasiya olunur (hava sızması, MAF, yanacaq təzyiqi)' : 'zəngin qarışıq azaldılır (forsunka, hava filtri, sensor)') + '.');
    if (d.run >= 300 && idle / d.run > 0.3) out.push('Vaxtın ' + Math.round(idle * 100 / d.run) + ' %-i boş gedişdə keçib: bu, sərfi artırır.');
    var idleRpm = mean(d, 'warm', '0C', ['idle']);
    if (idleRpm !== null && idleRpm > 1000) out.push('İsti boş gediş dövrü yüksəkdir (' + idleRpm.toFixed(0) + ').');
    ['city', 'mid', 'high'].forEach(function (m) {
      var c = d.cats['warm:' + m]; if (!c) return;
      var up = c.pid['14'], dn = c.pid['15'];
      if (up && up.n >= 30 && up.max - up.min < 0.1) out.push(MODE[m] + ': ön O2 sensoru (PID 14) dəyişmir — sensor şübhəsi.');
      var sd = function (p) { return Math.sqrt(Math.max(0, p.sq / p.n - Math.pow(p.sum / p.n, 2))); };
      if (up && dn && dn.n >= 30 && sd(up) > 0.2 && sd(dn) > 0.8 * sd(up)) out.push(MODE[m] + ': arxa O2 sensoru ön sensor qədər dəyişir — katalizator şübhəsi (təsdiq üçün P0420 / Mode 06 yoxlanmalıdır).');
    });
    if (codes && codes.length) out.push('Xəta kodları: ' + codes.join(', ') + '.');
    return out.length ? out : ['Toplanan məlumatda sərfi artıran açıq əlamət görünmür (təkər təzyiqi, yük, sürüş tərzi ölçülmür).'];
  }
  function l100(c) { return c.fkm > 0.5 ? (c.L * 100 / c.fkm).toFixed(1) + ' L/100 km' : c.fsec > 30 ? (c.L * 3600 / c.fsec).toFixed(1) + ' L/saat' : 'məlumat azdır'; }
  function text(d, info) {
    info = info || {};
    var P = window.PIDS || {}, name = function (id) { var p = P[id]; return (p && (p.az || p.en)) || 'PID ' + id; };
    var L = ['AC OBD — SÜRÜŞ HESABATI', 'SÜNİ İNTELLEKT ÜÇÜN TAPŞIRIQ: aşağıdakı real OBD məlumatına əsasən avtomobilimin vəziyyətini sadə Azərbaycan dilində qiymətləndir. Ehtimalları sübutdan ayır, məlumat çatmırsa de.',
      'Başlama: ' + new Date(d.t0).toLocaleString(), 'VIN: ' + (info.vin ? info.vin.slice(0, 11) + '******' : 'oxunmayıb'), 'Sərfiyyat mənbəyi: ' + (d.src || 'ECU 5E və MAF vermir, hesablanmır'), '', 'SƏRFİYYAT VƏ ÇOX YANACAQ SƏBƏBLƏRİ:'];
    reasons(d, info.codes).forEach(function (r) { L.push('- ' + r); });
    Object.keys(TEMP).forEach(function (t) {
      Object.keys(MODE).forEach(function (m) {
        var c = d.cats[t + ':' + m]; if (!c) return;
        L.push('', '== ' + TEMP[t] + ' · ' + MODE[m] + ' ==', 'Müddət ' + Math.round(c.sec) + ' san, məsafə ' + c.km.toFixed(2) + ' km, sərf ' + l100(c), 'Sensor: orta / min / maks (ölçmə sayı)');
        Object.keys(c.pid).forEach(function (id) { var s = c.pid[id]; L.push(name(id) + ' [' + id + ']: ' + (s.sum / s.n).toFixed(2) + ' / ' + s.min.toFixed(2) + ' / ' + s.max.toFixed(2) + ' (' + s.n + ') ' + ((P[id] && P[id].unit) || '')); });
      });
    });
    L.push('', 'HƏR 10 SANİYƏ:', 'saniyə;vəziyyət;temp;dövr;sürət;yük;drossel;STFT;LTFT;MAF;O2_ön;O2_arxa;gərginlik');
    return L.concat(d.rows).join('\n');
  }
  window.Drive = { classify: classify, create: create, add: add, reasons: reasons, text: text };
  if (typeof document === 'undefined' || !window.OBD || !OBD.on) return;

  var cur = null, file = '', shown = 0, saved = 0, note = '';
  // Yenidən qoşulanda Session təmizlənir: son oxunan VIN/kodlar qeydin özündə saxlanır.
  function info() {
    var i = liveInfo();
    if (!cur) return i;
    cur.info = cur.info || { vin: '', codes: [] };
    if (i.vin) cur.info.vin = i.vin;
    if (i.codes.length) cur.info.codes = i.codes;
    return cur.info;
  }
  function liveInfo() {
    var c = (window.Session && Session.ctx) || {}, codes = [];
    ['stored', 'pending', 'permanent'].forEach(function (k) { ((c.dtc && c.dtc[k] && c.dtc[k].codes) || []).forEach(function (x) { if (codes.indexOf(x) < 0) codes.push(x); }); });
    return { vin: c.vin, codes: codes };
  }
  function save() {
    if (!cur || !cur.run) return;
    var t = text(cur, info()); Store.set('drive_last', { file: file, text: t });
    if (window.ACOBDFiles) ACOBDFiles.saveText(file, t).then(function () { note = 'Avto saxlandı: Documents/ACOBD/' + file; }, function (e) { note = 'Saxlanmadı: ' + e.message; });
  }
  function download() {
    save();
    var last = Store.get('drive_last', null);
    if (!last) { note = 'Hələ qeyd yoxdur.'; return paint(); }
    if (window.ACOBDFiles) { ACOBDFiles.saveText(last.file, last.text).then(function () { note = 'Saxlandı: Documents/ACOBD/' + last.file; paint(); }, function (e) { note = 'Saxlanmadı: ' + e.message; paint(); }); return; }
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([last.text])); a.download = last.file; a.click();
  }
  function paint() {
    var view = document.getElementById('view'), h = (location.hash || '#dashboard').slice(1);
    if (!view || (h !== 'dashboard' && h !== 'diag')) return;
    var box = document.getElementById('drive-box');
    if (!box) { box = document.createElement('div'); box.id = 'drive-box'; box.className = 'card'; view.appendChild(box); }
    var k = cur && cur.key, p = k ? k.split(':') : null;
    box.innerHTML = '<h3>Avto sürüş qeydi</h3><p><b>' + (p ? TEMP[p[0]] + ' · ' + MODE[p[1]] : 'Mühərrik işləyəndə qeyd başlayır') + '</b></p><p class="sm" id="drive-note"></p><button class="btn" id="drive-dl">TXT yüklə (süni intellekt üçün)</button>';
    document.getElementById('drive-note').textContent = note;
    document.getElementById('drive-dl').onclick = download;
  }
  OBD.on(function (type) {
    if (type === 'state') {
      if (OBD.state === 'ecu' && OBD.S.deviceId) Store.set('lastAdapter', { id: OBD.S.deviceId, name: OBD.S.deviceName });
      if (OBD.state === 'connecting') { save(); cur = null; }
      if (OBD.state === 'idle' || OBD.state === 'error') save();
      return;
    }
    var now = Date.now(), v = {}, isNew = {};
    if (OBD.S.sim) return;
    Object.keys(OBD.values).forEach(function (id) { var r = OBD.values[id]; if (id !== 'RV' && r && r.t && !r.nodata && now - r.t < 8000 && isFinite(r.v)) v[id] = r.v; });
    if (!cur) { cur = create(now); file = 'ACOBD-surus-' + now + '.txt'; saved = now; }
    cur.seen = cur.seen || {};
    Object.keys(v).forEach(function (id) { var t = OBD.values[id].t; if (cur.seen[id] !== t) { cur.seen[id] = t; isNew[id] = true; } });
    cur.key = add(cur, v, now, isNew);
    info();
    if (now - saved > 30000) { saved = now; save(); }
    if (now - shown > 2000) { shown = now; paint(); if (navigator.wakeLock && !cur.lock) cur.lock = navigator.wakeLock.request('screen').catch(function () {}); }
  });
  window.addEventListener('hashchange', function () { setTimeout(paint, 80); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) save(); else if (cur) cur.lock = null; });
  // Tətbiq açılanda sonuncu adapterə özü qoşulur.
  setTimeout(function () { var a = Store.get('lastAdapter', null); paint(); if (a && OBD.state === 'idle') OBD.connect(a.id, a.name); }, 2000);
})();
