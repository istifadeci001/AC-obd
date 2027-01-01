// AC OBD: bir düyməli Avtomatik Diaqnostika. Yalnız real oxunan məlumatdan nəticə çıxarır.
(function () {
  'use strict';
  var PIDLIST = ['04', '05', '06', '07', '08', '09', '0B', '0C', '0D', '0F', '10', '11', '42'];
  var SEV = ['MƏLUMAT', 'AŞAĞI', 'ORTA', 'YÜKSƏK', 'TƏCİLİ'];
  var NOT_CHECKED = ['ABS (əyləc)', 'SRS (airbag)', 'BCM (kuzov)', 'EPS (sükan)', 'TPMS (təkər təzyiqi)', 'HVAC (kondisioner)', 'ESP (sabitlik)', 'TCM-in istehsalçıya məxsus kodları'];
  var last = null, busy = false;

  function avg(a) { return a && a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; }
  function has(codes, re) { return codes.filter(function (c) { return re.test(c); }); }

  // ATH1 ilə alınan 0100 cavabından cavab verən blokların ünvanlarını çıxarır.
  function parseEcus(lines) {
    var out = [];
    (lines || []).forEach(function (l) {
      var s = String(l).replace(/\s/g, '').toUpperCase();
      var m = /^(7E[89A-F])[0-9A-F]{2}4100/.exec(s) || /^18DAF1([0-9A-F]{2})[0-9A-F]{2}4100/.exec(s) || /^[0-9A-F]{2}6B([0-9A-F]{2})4100/.exec(s);
      if (m && out.indexOf(m[1]) < 0) out.push(m[1]);
    });
    return out.sort();
  }
  async function scanEcus() {
    var lines = await ELM.exclusive(async function (tx) {
      try { await tx.send('ATH1', 2000); return await tx.send('0100', 5000); }
      finally { try { await tx.send('ATH0', 2000); } catch (e) { await tx.send('ATH0', 2000); } }
    });
    return parseEcus(lines);
  }
  function ecuName(a) { return a === '7E8' ? a + ' (adətən mühərrik)' : a === '7E9' ? a + ' (çox vaxt sürətlər qutusu)' : a; }
  function outTests(list) {
    var o = [];
    (list || []).forEach(function (r) { r.tests.forEach(function (t) { if (t.limit === 'OUT') o.push('MID ' + r.mid.toString(16).toUpperCase() + ' / TID ' + t.tid.toString(16).toUpperCase()); }); });
    return o;
  }

  // data: {codes:[], read:{stored,pending,permanent}, live:{pid:[..]}, mil:bool|null}
  function analyze(d) {
    var codes = d.codes || [], live = d.live || {}, out = [], used = {};
    var m = function (id) { return avg(live[id]); };
    var rpm = m('0C'), running = rpm !== null && rpm > 400;
    var cool = live['05'] && live['05'].length ? Math.max.apply(null, live['05']) : null;
    var volt = m('42'), warm = cool !== null && cool >= 70;
    var trim = function (s, l) { return running && warm && m(s) !== null && m(l) !== null ? m(s) + m(l) : null; };
    var trims = [trim('06', '07'), trim('08', '09')].filter(function (x) { return x !== null; });
    var lean = trims.length ? trims.some(function (x) { return x > 12; }) : null;
    var rich = trims.length ? trims.some(function (x) { return x < -12; }) : null;
    function add(sev, system, title, cs, ev, causes, next) {
      cs.forEach(function (c) { used[c] = 1; });
      out.push({ sev: sev, system: system, title: title, codes: cs, evidence: ev, causes: causes, next: next });
    }
    function word(x) { return x === null ? 'canlı məlumatla yoxlanıla bilmədi (mühərrik isti və işlək olmalıdır)' : (x ? 'canlı sensorlar bu xətanı DƏSTƏKLƏYİR' : 'canlı sensorlar hazırda bunu TƏSDİQLƏMİR (fasiləli ola bilər)'); }

    var mis = has(codes, /^P03(0\d|1\d)$/), ln = has(codes, /^P017[14]$/), rc = has(codes, /^P017[25]$/), cat = has(codes, /^P04[23]0$/);
    if (cool !== null && cool > 110) add(4, 'Soyutma', 'Mühərrik qızır (' + cool.toFixed(0) + ' °C)', has(codes, /^P0217$/), 'ölçülən temperatur', ['Soyuducu maye azdır', 'Ventilyator işləmir', 'Termostat bağlı qalıb'], 'Maşını saxlayın, mühərriki söndürün. İsti qapağı açmayın.');
    if (mis.length) add(3, 'Alışdırma / yanma', 'Silindrdə buraxma (misfire)', mis.concat(ln), ln.length || lean ? 'Kasıb qarışıq əlaməti də var: əvvəl onu araşdırmaq lazımdır' : word(null), lean || ln.length ? ['Hava sorma (vakuum sızması)', 'Yanacaq təzyiqi zəif', 'Forsunka'] : ['Şam', 'Alışdırma bobini', 'Forsunka', 'Kompressiya'], 'Check Engine lampası yanıb-sönürsə sürməyin. Ustaya bu hesabatı göstərin.');
    if (ln.length && !mis.length) add(2, 'Yanacaq sistemi', 'Qarışıq kasıbdır', ln, word(lean), ['Hava sorma', 'MAF sensoru çirklidir', 'Yanacaq filtri/nasosu'], 'Hava şlanqları və yanacaq təzyiqi yoxlanmalıdır.');
    if (rc.length) add(2, 'Yanacaq sistemi', 'Qarışıq zəngindir', rc, word(rich), ['Forsunka axıdır', 'MAF / temperatur sensoru', 'Hava filtri tutulub'], 'Əvvəl hava filtrinə baxılmalıdır.');
    if (cat.length) add(2, 'Egzoz / katalizator', 'Katalizator effektivliyi aşağıdır', cat, mis.length || ln.length || rc.length ? 'Digər xətalarla əlaqəli ola bilər' : word(null), ['Katalizator köhnəlib', 'Arxa O2 sensoru', 'Egzoz sızması'], mis.length || ln.length || rc.length ? 'Katalizatoru DƏYİŞMƏYİN: əvvəl misfire/qarışıq xətaları aradan qaldırılmalıdır.' : 'O2 sensorları və egzoz sızması yoxlanmalıdır.');
    var th = has(codes, /^P012[58]$/);
    if (th.length) add(1, 'Soyutma', 'Mühərrik iş temperaturuna gec çatır', th, cool !== null ? 'ölçülən maksimum ' + cool.toFixed(0) + ' °C' : word(null), ['Termostat açıq qalıb', 'Temperatur sensoru'], 'Termostat yoxlanmalıdır.');
    var vc = has(codes, /^P056[0-3]$/), low = volt !== null && running && volt < 13.2, high = volt !== null && volt > 15.1;
    if (vc.length || low || high) add(high || low ? 3 : 2, 'Elektrik / şarj', high ? 'Gərginlik yüksəkdir' : 'Şarj gərginliyi problemi', vc, volt !== null ? 'ölçülən ' + volt.toFixed(1) + ' V' : word(null), ['Generator', 'Akkumulyator / klemmalar', 'Kəmər'], 'Akkumulyator və generator ölçdürülməlidir.');
    var net = has(codes, /^U/);
    if (net.length) add(2, 'Bloklararası rabitə', 'Modullar arasında əlaqə xətası', net, low ? 'Aşağı gərginlik buna səbəb ola bilər' : 'fiziki yoxlama tələb edir', ['Zəif akkumulyator', 'Kontakt / naqil', 'İdarəetmə bloku'], 'Əvvəl akkumulyator yoxlanmalıdır.');
    var tr = has(codes, /^P0[7-9]\d\d$/);
    if (tr.length) add(3, 'Transmissiya', 'Sürətlər qutusu xətası', tr, 'universal OBD qutunu tam yoxlaya bilmir', ['Transmissiya yağı', 'Solenoid / sensor'], 'Qutu mütəxəssisi istehsalçı cihazı ilə yoxlamalıdır.');
    var ev = has(codes, /^P04[45]\w$/);
    if (ev.length) add(1, 'Yanacaq buxarı (EVAP)', 'Yanacaq buxarı sistemində sızma/nasazlıq', ev, 'tüstü testi (fiziki) tələb edir', ['Bak qapağı boş və ya zədəli', 'EVAP şlanqı / klapanı'], 'Bak qapağını bağlayıb bir neçə gün sonra yenidən yoxlayın.');
    if (!ln.length && !rc.length && !mis.length && (lean || rich)) add(1, 'Yanacaq sistemi', 'Kod yoxdur, amma yanacaq korreksiyası normadan kənardır (' + (lean ? 'kasıb' : 'zəngin') + ')', [], 'ölçülən fuel trim', lean ? ['Hava sorma', 'Zəif yanacaq təzyiqi'] : ['Forsunka', 'Hava filtri'], 'Bir həftə sonra diaqnostikanı təkrarlayın.');
    codes.forEach(function (c) { if (!used[c]) add(2, 'Digər (' + c.charAt(0) + ')', 'Xəta kodu ' + c, [c], 'bu kod üçün avtomatik sensor qaydası yoxdur', ['Kodun izahına baxın'], 'Hesabatı ustaya göstərin.'); });
    var bad = outTests(d.mode06);
    if (bad.length) add(1, 'Bort testləri (Mode 06)', 'ECU testi öz hədlərindən kənardadır', [], bad.join(', '), ['Testin mənası istehsalçıdan asılıdır'], 'Nəticəni ustaya göstərin; təkcə buna görə hissə dəyişməyin.');
    out.sort(function (a, b) { return b.sev - a.sev; });

    var r = d.read || {}, readAny = r.stored || r.pending || r.permanent;
    var verdict;
    if (out.length && out[0].sev >= 4) verdict = 'TƏCİLİ: sürməyi dayandırın.';
    else if (out.length && out[0].sev === 3) verdict = 'Ciddi problem əlaməti var: tezliklə ustaya göstərin.';
    else if (out.length) verdict = 'Diqqət tələb edən məqamlar var.';
    else if (!readAny) verdict = 'Nəticə yoxdur: xəta kodları oxunmadı.';
    else if (!running) verdict = 'Oxunan kod yoxdur, amma mühərrik işləmədiyi üçün sensorlar yoxlanmadı.';
    else verdict = 'Yoxlanılan mühərrik məlumatlarında problem görünmür.';
    if (!r.stored || !r.pending) verdict += ' (Bəzi kod növləri oxunmadı.)';
    return { verdict: verdict, findings: out, running: running, warm: warm };
  }

  function text(x) {
    var L = ['AC OBD — AVTOMATİK DİAQNOSTİKA', 'Tarix: ' + x.t, 'VIN: ' + (x.vin || 'oxunmadı'), 'Protokol: ' + (x.protocol || 'məlum deyil'), 'Cavab verən ECU sayı (PID 01): ' + (x.ecus === null ? 'oxunmadı' : x.ecus),
      '', 'NƏTİCƏ: ' + x.result.verdict, 'MIL (Check Engine): ' + (x.mil === null ? 'oxunmadı' : x.mil ? 'yanır' : 'sönülüdür'), ''];
    [['stored', 'Saxlanmış'], ['pending', 'Gözləyən'], ['permanent', 'Daimi']].forEach(function (k) {
      var d = x.dtc[k[0]]; L.push(k[1] + ' kodlar: ' + (d && d.ok ? d.codes.join(', ') || 'yoxdur' : 'oxunmadı'));
    });
    x.result.findings.forEach(function (f, i) {
      L.push('', (i + 1) + '. [' + SEV[f.sev] + '] ' + f.title, 'Sistem: ' + f.system);
      f.codes.forEach(function (c) { var e = window.DTC_DB && window.DTC_DB[c]; L.push('Kod ' + c + ': ' + ((e && (e.az || e.en)) || 'izah bazada yoxdur')); });
      L.push('Sensor sübutu: ' + f.evidence, 'Ehtimal olunan səbəblər: ' + f.causes.join('; '), 'Növbəti addım: ' + f.next);
    });
    L.push('', 'FREEZE FRAME: ' + (x.freeze && x.freeze.dtc ? x.freeze.dtc + ' ' + Object.keys(x.freeze.pids).map(function (p) { return p + '=' + x.freeze.pids[p].v.toFixed(1); }).join(', ') : (x.freeze && x.freeze.status) || 'oxunmadı'));
    L.push('', 'MONİTORLAR: ' + (x.monitors.length ? x.monitors.map(function (i) { return i.name + ' = ' + (!i.sup ? 'dəstəklənmir' : i.done ? 'hazır' : 'tamamlanmayıb'); }).join('; ') : 'oxunmadı'));
    var tests = (x.mode06 || []).reduce(function (n, r) { return n + r.tests.length; }, 0);
    L.push('', 'MODE 06 / O2 TESTLƏRİ: ' + (tests ? tests + ' test oxundu, hədlərdən kənar: ' + (outTests(x.mode06).join(', ') || 'yoxdur') : 'oxunmadı və ya dəstəklənmir'));
    L.push('', 'O2 / KATALİZATOR: ' + (x.o2 ? '\n- ' + x.o2.join('\n- ') : 'O2 testi aparılmayıb (O2 bölməsində testi edin, sonra yenidən yoxlayın)'));
    L.push('', 'CAVAB VERƏN ECU-LAR: ' + ((x.ecuList || []).map(ecuName).join(', ') || 'müəyyən edilmədi'));
    L.push('', 'SENSORLAR (orta / min / maks):');
    Object.keys(x.live).forEach(function (id) { var a = x.live[id], p = window.PIDS[id]; L.push(((p && (p.az || p.en)) || id) + ': ' + avg(a).toFixed(1) + ' / ' + Math.min.apply(null, a).toFixed(1) + ' / ' + Math.max.apply(null, a).toFixed(1) + ' ' + ((p && p.unit) || '')); });
    L.push('', 'YOXLANILMAYIB (istehsalçı protokolu / xüsusi cihaz tələb edir):', NOT_CHECKED.join(', '), '', 'Bu, ehtimala əsaslanan analizdir, fiziki yoxlamanı əvəz etmir.');
    return L.join('\n');
  }

  async function run(progress) {
    if (!window.OBD || OBD.state !== 'ecu') throw new Error('Avtomobilə qoşulmayıb. Əvvəl "Qoşul" bölməsində adapteri qoşun.');
    var wasPolling = OBD.polling; if (wasPolling) OBD.stopPoll();
    var x = { t: new Date().toLocaleString(), dtc: {}, live: {}, monitors: [], mil: null, ecus: null, freeze: null, mode06: [], ecuList: [], vin: (window.Session && Session.ctx.vin) || '' };
    var errors = [];
    async function step(name, fn) { progress(name); try { await fn(); } catch (e) { errors.push(name + ': ' + e.message); } }
    try {
      await step('Xəta kodları oxunur', async function () {
        x.dtc.stored = await OBD.readDtcs('03'); x.dtc.pending = await OBD.readDtcs('07'); x.dtc.permanent = await OBD.readDtcs('0A');
        x.dtc.t = new Date().toISOString(); if (window.Session) Session.ctx.dtc = x.dtc;
      });
      await step('Monitorlar oxunur', async function () { var r = await OBD.readReadiness(); if (r) { x.monitors = r.items; x.mil = r.mil; x.ecus = r.ecus; } });
      await step('Freeze Frame oxunur', async function () { x.freeze = await OBD.readFreeze(); if (window.Session) Session.ctx.freeze = x.freeze; });
      var ids = PIDLIST.filter(function (p) { return OBD.supported.indexOf(p) >= 0 && window.PIDS[p]; });
      for (var n = 1; n <= 8; n++) {
        await step('Sensorlar ölçülür ' + n + '/8', async function () {
          for (var i = 0; i < ids.length; i++) {
            var c = await OBD.readAll(ids[i], 1); if (!c.length) continue;
            var d = window.PIDS[ids[i]].dec(c[0].b);
            if (d && isFinite(d.v)) (x.live[ids[i]] = x.live[ids[i]] || []).push(d.v);
          }
        });
        if (OBD.state !== 'ecu') throw new Error('Əlaqə kəsildi, diaqnostika yarımçıq qaldı.');
      }
      await step('Mode 06 / O2 testləri oxunur', async function () {
        if (!OBD.mode06List) return;
        var mids = await OBD.mode06List();
        for (var i = 0; i < mids.length; i++) { progress('Mode 06 testi ' + (i + 1) + '/' + mids.length); x.mode06.push(await OBD.mode06Read(mids[i])); }
      });
      await step('O2 testinin nəticəsi yoxlanır', async function () { if (window.O2Diag && !O2Diag.state().on) x.o2 = o2Summary(O2Diag, connectedAt, Date.now()); });
      await step('ECU-lar axtarılır', async function () { if (window.ELM && ELM.exclusive) x.ecuList = await scanEcus(); });
    } finally { if (wasPolling && OBD.state === 'ecu') OBD.startPoll(); }
    x.protocol = OBD.S.protocol;
    var s = x.dtc, codes = [];
    ['stored', 'pending', 'permanent'].forEach(function (k) { ((s[k] && s[k].codes) || []).forEach(function (c) { if (codes.indexOf(c) < 0) codes.push(c); }); });
    x.codes = codes;
    x.result = analyze({ codes: codes, mode06: x.mode06, live: x.live, read: { stored: s.stored && s.stored.ok, pending: s.pending && s.pending.ok, permanent: s.permanent && s.permanent.ok } });
    x.errors = errors; last = x;
    var h = Store.get('diaghist', []);
    x.prev = h[0] ? h[0].codes : null;
    h.unshift({ t: x.t, vin: x.vin, codes: codes, verdict: x.result.verdict });
    Store.set('diaghist', h.slice(0, 30));
    return x;
  }

  function isDue(r, today, km) { return !!((r.date && r.date <= today) || (r.km && km >= r.km)); }

  // Hər sensor üçün kiçik xətt qrafiki (ölçmələr sıra ilə). Xarici kitabxana yoxdur.
  function charts(live) {
    return Object.keys(live || {}).map(function (id) {
      var a = live[id]; if (!a || a.length < 2) return '';
      var lo = Math.min.apply(null, a), hi = Math.max.apply(null, a);
      var pts = a.map(function (v, i) { return (i * 300 / (a.length - 1)).toFixed(1) + ',' + (hi === lo ? 30 : 55 - (v - lo) * 50 / (hi - lo)).toFixed(1); }).join(' ');
      var p = (window.PIDS && window.PIDS[id]) || {};
      var label = String((p.az || p.en || id) + ': ' + lo.toFixed(1) + ' – ' + hi.toFixed(1) + ' ' + (p.unit || '')).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
      return '<p class="sm">' + label + '</p><svg viewBox="0 0 300 60" width="100%" role="img" aria-label="' + label + '"><polyline fill="none" stroke="currentColor" stroke-width="2" points="' + pts + '"/></svg>';
    }).join('');
  }

  // Səfər statistikası. 5 san-dən böyük boşluqlar məsafəyə daxil edilmir.
  function tripNew(ms) { return { start: ms, end: ms, last: null, v: 0, km: 0, sec: 0, max: 0, n: 0 }; }
  function tripAdd(t, v, ms) {
    t.end = ms; if (v == null || !isFinite(v)) return t;
    var dt = t.last == null ? 0 : (ms - t.last) / 1000;
    if (dt > 0 && dt <= 5) { t.km += (t.v + v) / 2 * dt / 3600; t.sec += dt; }
    t.last = ms; t.v = v; t.n++; t.max = Math.max(t.max, v); return t;
  }
  function tripText(t) {
    var d = Math.round((t.end - t.start) / 1000);
    return Math.floor(d / 60) + ' dəq ' + (d % 60) + ' san · ' + t.km.toFixed(2) + ' km · orta ' + (t.sec ? (t.km * 3600 / t.sec).toFixed(0) : 0) + ' km/s · maks ' + t.max + ' km/s' + (t.n ? '' : ' · sürət oxunmadı');
  }
  var trip = null;
  function tripStop() {
    if (!trip) return;
    var list = Store.get('trips', []);
    list.unshift({ date: new Date(trip.start).toLocaleString(), text: tripText(trip) });
    Store.set('trips', list.slice(0, 20)); trip = null; paint();
  }
  async function tripTick(mine) {
    if (trip !== mine) return;
    if (!window.OBD || OBD.state !== 'ecu') return tripStop();
    var v = null;
    try { var c = await OBD.readAll('0D', 1); if (c.length) v = window.PIDS['0D'].dec(c[0].b).v; } catch (e) { /* növbəti ölçmədə yenidən */ }
    if (trip !== mine) return;
    tripAdd(mine, v, Date.now());
    var el = $('ad-trip'); if (el) el.textContent = tripText(mine);
    setTimeout(function () { tripTick(mine); }, 1000);
  }
  function tripHtml() {
    return '<div class="card"><h3>Səfər statistikası</h3><p id="ad-trip">' + (trip ? esc(tripText(trip)) : 'Səfər başlamayıb') + '</p><button class="btn" data-ad="' + (trip ? 'tstop">Səfəri bitir' : 'tstart">Səfəri başlat') + '</button>' +
      Store.get('trips', []).map(function (r) { return '<p class="sm">' + esc(r.date + ' — ' + r.text) + '</p>'; }).join('') +
      '<p class="sm">Məsafə sürət sensorundan hesablanır, təxminidir. Tətbiq açıq qalmalıdır.</p></div>';
  }

  // O2 testi: yalnız bu qoşulmada və son 30 dəqiqədə toplanmış ölçmələr istifadə olunur.
  var connectedAt = 0;
  if (window.OBD && OBD.on) OBD.on(function (t) { if (t === 'state' && OBD.state === 'connecting') connectedAt = Date.now(); });
  function o2Summary(O2, since, now) {
    var reg = (O2 && O2.state().reg) || {}, newest = 0, oldest = Infinity;
    Object.keys(reg).forEach(function (k) {
      var ser = reg[k].ser || {};
      Object.keys(ser).forEach(function (id) { var t = ser[id].t; if (t.length) { oldest = Math.min(oldest, t[0]); newest = Math.max(newest, t[t.length - 1]); } });
    });
    if (!newest || oldest < since || now - newest > 30 * 60000) return null;
    return O2.analyze(O2.collect()).results.map(function (r) { return r.title + ': ' + r.level; });
  }

  // Hər səhifə JPEG şəklidir: Azərbaycan hərfləri üçün ayrıca PDF şrifti lazım olmur.
  // Giriş və çıxış "binary string"-dir (hər simvol bir bayt).
  function buildPdf(jpegs, w, h) {
    var out = '%PDF-1.4\n', off = [], kids = [];
    function obj(n, body) { off[n] = out.length; out += n + ' 0 obj\n' + body + '\nendobj\n'; }
    function stream(dict, data) { return '<< ' + dict + ' /Length ' + data.length + ' >>\nstream\n' + data + '\nendstream'; }
    jpegs.forEach(function (j, i) {
      var p = 3 + i * 3; kids.push(p + ' 0 R');
      obj(p, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I ' + (p + 2) + ' 0 R >> >> /Contents ' + (p + 1) + ' 0 R >>');
      obj(p + 1, stream('', 'q 595 0 0 842 0 0 cm /I Do Q'));
      obj(p + 2, stream('/Type /XObject /Subtype /Image /Width ' + w + ' /Height ' + h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', j));
    });
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + jpegs.length + ' >>');
    var xref = out.length, n = 3 + jpegs.length * 3;
    out += 'xref\n0 ' + n + '\n0000000000 65535 f \n';
    for (var i = 1; i < n; i++) out += ('000000000' + off[i]).slice(-10) + ' 00000 n \n';
    return out + 'trailer\n<< /Size ' + n + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
  }
  // Uzun sətirləri səhifə eninə görə bölür.
  function wrap(text, fits) {
    var out = [];
    String(text).split('\n').forEach(function (line) {
      var cur = '';
      line.split(' ').forEach(function (word) {
        var t = cur ? cur + ' ' + word : word;
        if (fits(t)) { cur = t; return; }
        if (cur) out.push(cur);
        cur = word;
        while (cur.length > 1 && !fits(cur)) { var k = cur.length - 1; while (k > 1 && !fits(cur.slice(0, k))) k--; out.push(cur.slice(0, k)); cur = cur.slice(k); }
      });
      out.push(cur);
    });
    return out;
  }
  function savePdf(t) {
    var c = document.createElement('canvas'); c.width = 1240; c.height = 1754;
    var g = c.getContext('2d'), font = '26px sans-serif'; g.font = font;
    var lines = wrap(t, function (s) { return g.measureText(s).width <= 1080; }), pages = [];
    for (var i = 0; i < lines.length; i += 44) {
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; g.font = font;
      lines.slice(i, i + 44).forEach(function (l, k) { g.fillText(l, 80, 110 + k * 36); });
      pages.push(atob(c.toDataURL('image/jpeg', 0.85).split(',')[1]));
    }
    var pdf = buildPdf(pages, c.width, c.height), name = 'AC-OBD-diaqnoz-' + Date.now() + '.pdf';
    if (window.ACOBDFiles && ACOBDFiles.savePdf) return ACOBDFiles.savePdf(name, btoa(pdf)).then(function () { msg('Saxlandı: Documents/ACOBD/' + name); }, function (e) { msg('Saxlanmadı: ' + e.message); });
    var bytes = Uint8Array.from(pdf, function (ch) { return ch.charCodeAt(0); });
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); a.download = name; a.click(); msg('Yükləmə başladı.');
  }

  // Tarixli xatırlatma həmin gün 09:00-da; vaxtı və ya km-i çatmış olan dərhal bildirilir.
  function notifyPlan(list, km, now) {
    var out = [];
    (list || []).forEach(function (r, i) {
      var at = r.date ? new Date(r.date + 'T09:00:00').getTime() : 0;
      var due = (r.km && km >= r.km) || (at && at <= now);
      if (due) at = now + 5000;
      if (at) out.push({ id: i + 1, title: 'AC OBD: servis', body: r.name + (due ? ' — vaxtı çatıb' : ' — bu gün'), at: at });
    });
    return out;
  }
  function syncNotify() {
    if (!window.ACOBDNotify) return;
    ACOBDNotify.sync(notifyPlan(Store.get('service', []), Store.get('odometer', 0), Date.now())).catch(function (e) { msg('Bildiriş qurulmadı: ' + e.message); });
  }

  // Kia ABS: sorğu Car Scanner yazısından götürülüb (7D1, KWP 18 00 FF 00). Yalnız oxuyur.
  function parseAbs(lines) {
    var hex = '';
    (lines || []).forEach(function (l) {
      var s = String(l).replace(/\s/g, '').toUpperCase().replace(/^[0-9A-F]:/, '');
      if (/^7F1878/.test(s)) return; // ECU "gözləyin" deyir
      if (/^([0-9A-F]{2})+$/.test(s)) hex += s;
    });
    if (/^7F18/.test(hex)) throw new Error('ABS bloku sorğunu rədd etdi (kod ' + hex.slice(4, 6) + ')');
    if (!/^58[0-9A-F]{2}/.test(hex)) throw new Error('ABS blokundan anlaşılan cavab gəlmədi');
    var n = parseInt(hex.slice(2, 4), 16), out = [];
    if (hex.length < 4 + n * 6) throw new Error('ABS cavabı yarımçıqdır');
    for (var i = 0; i < n; i++) {
      var p = 4 + i * 6, v = parseInt(hex.slice(p, p + 4), 16);
      out.push({ code: 'PCBU'[v >> 14] + ('000' + (v & 0x3FFF).toString(16).toUpperCase()).slice(-4), status: hex.slice(p + 4, p + 6) });
    }
    return out;
  }
  async function readAbs() {
    if (!window.OBD || OBD.state !== 'ecu') throw new Error('Əvvəl avtomobilə qoşulun.');
    if (!/11\s*\/|11 ?bit/i.test((OBD.S && OBD.S.protocol) || '')) throw new Error('Bu funksiya yalnız CAN 11-bit protokolunda işləyir.');
    var wasPolling = OBD.polling; if (wasPolling) OBD.stopPoll();
    try {
      return parseAbs(await ELM.exclusive(async function (tx) {
        try { await tx.send('ATSH7D1', 2000); await tx.send('ATCRA7D9', 2000); return await tx.send('1800FF00', 6000); }
        finally { try { await tx.send('ATSH7DF', 2000); } finally { await tx.send('ATAR', 2000); } }
      }));
    } finally { if (wasPolling && OBD.state === 'ecu') OBD.startPoll(OBD.selected); }
  }

  function selfTest() {
    var live = { '0C': [800], '05': [90], '06': [10], '07': [8], '42': [14.1] }, ok = { stored: true, pending: true, permanent: true };
    var tests = [
      ['Kasıb qarışıq sübutu', function () { return /DƏSTƏKLƏYİR/.test(analyze({ codes: ['P0171'], live: live, read: ok }).findings[0].evidence); }],
      ['Oxunmayan kod "sağlam" sayılmır', function () { return /Nəticə yoxdur/.test(analyze({ codes: [], live: {}, read: {} }).verdict); }],
      ['Misfire katalizatordan əvvəl gəlir', function () { return analyze({ codes: ['P0420', 'P0301'], live: live, read: ok }).findings[0].codes[0] === 'P0301'; }],
      ['Qızma təcili sayılır', function () { return analyze({ codes: [], live: { '05': [118], '0C': [900] }, read: ok }).findings[0].sev === 4; }],
      ['ECU ünvanlarının oxunması', function () { return parseEcus(['7E8064100BE3EA813'])[0] === '7E8'; }],
      ['Səfər məsafəsi', function () { var t = tripNew(0); tripAdd(t, 36, 0); tripAdd(t, 36, 1000); return Math.abs(t.km - 0.01) < 1e-9; }],
      ['Qrafik', function () { return charts({ '05': [1, 2] }).indexOf('<polyline') >= 0; }],
      ['PDF quruluşu', function () { return buildPdf(['x'], 1, 1).indexOf('%EOF') > 0; }],
      ['Bildiriş planı', function () { return notifyPlan([{ name: 'a', km: 1 }], 2, 0).length === 1; }],
      ['Servis vaxtı', function () { return isDue({ km: 5 }, '2000-01-01', 5); }]
    ];
    'I18N Store DTC_DB Log PIDS Transport ELM OBD Report Adapter Formula Compat AIRules Session LiveDiag O2Diag Fuel EngineState TransmissionDiagnostics SelfTest AppNav GLOSS'.split(' ').forEach(function (n) { tests.push(['Modul: ' + n, function () { return !!window[n]; }]); });
    return tests.map(function (t) { var r = false; try { r = t[1](); } catch (e) {} return { name: t[0], ok: r }; });
  }

  window.AutoDiag = { parseAbs: parseAbs, notifyPlan: notifyPlan, buildPdf: buildPdf, wrap: wrap, o2Summary: o2Summary, tripNew: tripNew, tripAdd: tripAdd, tripText: tripText, charts: charts, parseEcus: parseEcus, isDue: isDue, analyze: analyze, run: run, text: text, selfTest: selfTest };
  if (window.Report) Report.addSection('AVTOMATİK DİAQNOSTİKA', function () { return last ? text(last) : ''; });

  if (typeof document === 'undefined') return;
  var view = document.getElementById('view'); if (!view) return;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function $(i) { return document.getElementById(i); }
  function svcHtml() {
    var s = Store.get('service', []);
    var now = new Date().toISOString().slice(0, 10), km = Store.get('odometer', 0);
    return '<div class="card"><b>Servis xatırlatmaları</b>' + s.map(function (r, i) {
      return '<p class="sm">' + esc(r.name) + ' — ' + esc([r.date, r.km ? r.km + ' km' : ''].filter(Boolean).join(' / ')) + (isDue(r, now, km) ? ' <span class="no">VAXTI ÇATIB</span>' : '') + ' <button class="btn del" data-ad="rm" data-i="' + i + '">Sil</button></p>';
    }).join('') + '<input id="ad-sn" placeholder="İş (məs. yağ dəyişimi)"><input id="ad-sd" type="date"><input id="ad-sk" type="number" inputmode="numeric" placeholder="Hansı km-də (istəyə görə)"><button class="btn alt" data-ad="add">Əlavə et</button><p class="sm">Tarix və km bu ekran açılanda yoxlanır (tarix gələndə telefon bildirişi göndərilir; km bildirişi yürüşü yadda saxlayanda çıxır).</p><input id="ad-odo" type="number" inputmode="numeric" placeholder="Hazırkı yürüş (km)" value="' + (km || '') + '"><button class="btn alt" data-ad="odo">Yürüşü yadda saxla</button></div>';
  }
  function html() {
    var h = '<div class="card"><h2>Avtomatik diaqnostika</h2><p class="sm">Mühərriki işə salıb isidin, maşın dayanmış olsun.</p><button class="btn" data-ad="run"' + (busy ? ' disabled' : '') + '>Maşını yoxla</button><p class="sm" id="ad-msg"></p>';
    if (last) {
      h += '<p><b>' + esc(last.result.verdict) + '</b></p>' + charts(last.live) + (last.o2 ? last.o2.map(function (t) { return '<p class="sm">' + esc(t) + '</p>'; }).join('') : '<p class="sm">O2 testi aparılmayıb.</p>') + '<p><a href="#o2diag">O2 diaqnostikasını aç</a></p>' + (last.prev ? '<p class="sm">Əvvəlki yoxlamadan sonra yeni kod: ' + esc(last.codes.filter(function (c) { return last.prev.indexOf(c) < 0; }).join(', ') || 'yoxdur') + '</p>' : '');
      h += '<pre class="log" style="white-space:pre-wrap">' + esc(text(last)) + '</pre><button class="btn alt" data-ad="txt">TXT saxla</button><button class="btn alt" data-ad="pdf">PDF saxla</button><button class="btn alt" data-ad="json">JSON saxla</button>';
    }
    return h + '<button class="btn alt" data-ad="abs">ABS kodlarını oxu (Kia, sınaq)</button><button class="btn alt" data-ad="test">Analiz mühərrikini yoxla</button></div>' + svcHtml();
  }
  function paint() {
    if ((location.hash || '#dashboard').slice(1) !== 'diag') return;
    var box = $('ad-box');
    if (!box) { box = document.createElement('div'); box.id = 'ad-box'; view.insertBefore(box, view.firstChild); }
    box.innerHTML = html() + tripHtml();
  }
  function msg(s) { var e = $('ad-msg'); if (e) e.textContent = s; }
  function save(name, t) {
    if (window.ACOBDFiles && ACOBDFiles.saveText) return ACOBDFiles.saveText(name, t).then(function () { msg('Saxlandı: ' + name); }, function (e) { msg('Saxlanmadı: ' + e.message); });
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t])); a.download = name; a.click(); msg('Yükləmə başladı.');
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-ad]'); if (!el) return;
    var a = el.getAttribute('data-ad'), s = Store.get('service', []);
    if (a === 'run' && !busy) {
      busy = true; el.disabled = true;
      run(msg).then(function (x) { busy = false; paint(); if (x.errors.length) msg('Bəzi addımlar alınmadı: ' + x.errors.join('; ')); }, function (er) { busy = false; paint(); msg(er.message); });
    } else if (a === 'txt') save('AC-OBD-diaqnoz-' + Date.now() + '.txt', text(last));
    else if (a === 'pdf') savePdf(text(last));
    else if (a === 'json') save('AC-OBD-diaqnoz-' + Date.now() + '.json', JSON.stringify(last, null, 2));
    else if (a === 'test') { var res = selfTest(), fail = res.filter(function (t) { return !t.ok; }); msg((res.length - fail.length) + '/' + res.length + ' keçdi' + (fail.length ? '. Xəta: ' + fail.map(function (t) { return t.name; }).join(', ') : '') + '. Real adapter və avtomobil testi bura daxil deyil.'); }
    else if (a === 'abs') { msg('ABS oxunur…'); readAbs().then(function (c) { msg(c.length ? 'ABS kodları: ' + c.map(function (x) { return x.code + ' (status ' + x.status + ')'; }).join(', ') : 'ABS bloku kod olmadığını bildirdi.'); }, function (e) { msg('ABS oxunmadı: ' + e.message); }); }
    else if (a === 'add') { var n = $('ad-sn').value.trim(), d = $('ad-sd').value, k = +$('ad-sk').value || 0; if (n && (d || k > 0)) { s.push({ name: n, date: d, km: k }); Store.set('service', s); paint(); syncNotify(); } }
    else if (a === 'odo') { Store.set('odometer', +$('ad-odo').value || 0); paint(); syncNotify(); }
    else if (a === 'tstart') { if (!window.OBD || OBD.state !== 'ecu') return msg('Əvvəl avtomobilə qoşulun.'); trip = tripNew(Date.now()); paint(); tripTick(trip); }
    else if (a === 'tstop') tripStop();
    else if (a === 'rm') { s.splice(+el.getAttribute('data-i'), 1); Store.set('service', s); paint(); syncNotify(); }
  });
  window.addEventListener('hashchange', function () { setTimeout(paint, 60); });
  new MutationObserver(function () { if (!$('ad-box')) paint(); }).observe(view, { childList: true });
  paint();
})();
