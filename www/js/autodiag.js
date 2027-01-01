// AC OBD: bir düyməli Avtomatik Diaqnostika. Yalnız real oxunan məlumatdan nəticə çıxarır.
(function () {
  'use strict';
  var PIDLIST = ['04', '05', '06', '07', '08', '09', '0B', '0C', '0D', '0F', '10', '11', '42'];
  var SEV = ['MƏLUMAT', 'AŞAĞI', 'ORTA', 'YÜKSƏK', 'TƏCİLİ'];
  var NOT_CHECKED = ['ABS (əyləc)', 'SRS (airbag)', 'BCM (kuzov)', 'EPS (sükan)', 'TPMS (təkər təzyiqi)', 'HVAC (kondisioner)', 'ESP (sabitlik)', 'TCM-in istehsalçıya məxsus kodları'];
  var last = null, busy = false;

  function avg(a) { return a && a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; }
  function has(codes, re) { return codes.filter(function (c) { return re.test(c); }); }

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
    L.push('', 'SENSORLAR (orta / min / maks):');
    Object.keys(x.live).forEach(function (id) { var a = x.live[id], p = window.PIDS[id]; L.push(((p && (p.az || p.en)) || id) + ': ' + avg(a).toFixed(1) + ' / ' + Math.min.apply(null, a).toFixed(1) + ' / ' + Math.max.apply(null, a).toFixed(1) + ' ' + ((p && p.unit) || '')); });
    L.push('', 'YOXLANILMAYIB (istehsalçı protokolu / xüsusi cihaz tələb edir):', NOT_CHECKED.join(', '), '', 'Bu, ehtimala əsaslanan analizdir, fiziki yoxlamanı əvəz etmir.');
    return L.join('\n');
  }

  async function run(progress) {
    if (!window.OBD || OBD.state !== 'ecu') throw new Error('Avtomobilə qoşulmayıb. Əvvəl "Qoşul" bölməsində adapteri qoşun.');
    var wasPolling = OBD.polling; if (wasPolling) OBD.stopPoll();
    var x = { t: new Date().toLocaleString(), dtc: {}, live: {}, monitors: [], mil: null, ecus: null, freeze: null, vin: (window.Session && Session.ctx.vin) || '' };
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
    } finally { if (wasPolling && OBD.state === 'ecu') OBD.startPoll(); }
    x.protocol = OBD.S.protocol;
    var s = x.dtc, codes = [];
    ['stored', 'pending', 'permanent'].forEach(function (k) { ((s[k] && s[k].codes) || []).forEach(function (c) { if (codes.indexOf(c) < 0) codes.push(c); }); });
    x.codes = codes;
    x.result = analyze({ codes: codes, live: x.live, read: { stored: s.stored && s.stored.ok, pending: s.pending && s.pending.ok, permanent: s.permanent && s.permanent.ok } });
    x.errors = errors; last = x;
    var h = Store.get('diaghist', []);
    x.prev = h[0] ? h[0].codes : null;
    h.unshift({ t: x.t, vin: x.vin, codes: codes, verdict: x.result.verdict });
    Store.set('diaghist', h.slice(0, 30));
    return x;
  }

  function selfTest() {
    var live = { '0C': [800], '05': [90], '06': [10], '07': [8], '42': [14.1] }, ok = { stored: true, pending: true, permanent: true };
    var tests = [
      ['Kasıb qarışıq sübutu', function () { return /DƏSTƏKLƏYİR/.test(analyze({ codes: ['P0171'], live: live, read: ok }).findings[0].evidence); }],
      ['Oxunmayan kod "sağlam" sayılmır', function () { return /Nəticə yoxdur/.test(analyze({ codes: [], live: {}, read: {} }).verdict); }],
      ['Misfire katalizatordan əvvəl gəlir', function () { return analyze({ codes: ['P0420', 'P0301'], live: live, read: ok }).findings[0].codes[0] === 'P0301'; }],
      ['Qızma təcili sayılır', function () { return analyze({ codes: [], live: { '05': [118], '0C': [900] }, read: ok }).findings[0].sev === 4; }]
    ];
    return tests.map(function (t) { var r = false; try { r = t[1](); } catch (e) {} return { name: t[0], ok: r }; });
  }

  window.AutoDiag = { analyze: analyze, run: run, text: text, selfTest: selfTest };
  if (window.Report) Report.addSection('AVTOMATİK DİAQNOSTİKA', function () { return last ? text(last) : ''; });

  if (typeof document === 'undefined') return;
  var view = document.getElementById('view'); if (!view) return;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function $(i) { return document.getElementById(i); }
  function svcHtml() {
    var s = Store.get('service', []);
    var now = new Date().toISOString().slice(0, 10);
    return '<div class="card"><b>Servis xatırlatmaları</b>' + s.map(function (r, i) {
      return '<p class="sm">' + esc(r.name) + ' — ' + esc(r.date) + (r.date <= now ? ' <span class="no">VAXTI ÇATIB</span>' : '') + ' <button class="btn del" data-ad="rm" data-i="' + i + '">Sil</button></p>';
    }).join('') + '<input id="ad-sn" placeholder="İş (məs. yağ dəyişimi)"><input id="ad-sd" type="date"><button class="btn alt" data-ad="add">Əlavə et</button><p class="sm">Tarix bu ekran açılanda yoxlanır (bildiriş göndərilmir).</p></div>';
  }
  function html() {
    var h = '<div class="card"><h2>Avtomatik diaqnostika</h2><p class="sm">Mühərriki işə salıb isidin, maşın dayanmış olsun.</p><button class="btn" data-ad="run"' + (busy ? ' disabled' : '') + '>Maşını yoxla</button><p class="sm" id="ad-msg"></p>';
    if (last) {
      h += '<p><b>' + esc(last.result.verdict) + '</b></p>' + (last.prev ? '<p class="sm">Əvvəlki yoxlamadan sonra yeni kod: ' + esc(last.codes.filter(function (c) { return last.prev.indexOf(c) < 0; }).join(', ') || 'yoxdur') + '</p>' : '');
      h += '<pre class="log" style="white-space:pre-wrap">' + esc(text(last)) + '</pre><button class="btn alt" data-ad="txt">TXT saxla</button><button class="btn alt" data-ad="json">JSON saxla</button>';
    }
    return h + '<button class="btn alt" data-ad="test">Analiz mühərrikini yoxla</button></div>' + svcHtml();
  }
  function paint() {
    if ((location.hash || '#dashboard').slice(1) !== 'diag') return;
    var box = $('ad-box');
    if (!box) { box = document.createElement('div'); box.id = 'ad-box'; view.insertBefore(box, view.firstChild); }
    box.innerHTML = html();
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
    else if (a === 'json') save('AC-OBD-diaqnoz-' + Date.now() + '.json', JSON.stringify(last, null, 2));
    else if (a === 'test') msg(selfTest().map(function (t) { return (t.ok ? '✓ ' : '✗ ') + t.name; }).join(' | ') + ' | Real adapter və avtomobil testi bura daxil deyil.');
    else if (a === 'add') { var n = $('ad-sn').value.trim(), d = $('ad-sd').value; if (n && d) { s.push({ name: n, date: d }); Store.set('service', s); paint(); } }
    else if (a === 'rm') { s.splice(+el.getAttribute('data-i'), 1); Store.set('service', s); paint(); }
  });
  window.addEventListener('hashchange', function () { setTimeout(paint, 60); });
  new MutationObserver(function () { if (!$('ad-box')) paint(); }).observe(view, { childList: true });
  paint();
})();
