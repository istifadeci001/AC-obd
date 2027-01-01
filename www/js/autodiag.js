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

  // [regex, ciddilik, sistem, başlıq, əlaqəli PID, səbəblər]
  var FAMILIES = [
    [/^P010[0-4]$/, 2, 'Hava girişi', 'Hava sərfi (MAF) sensoru dövrəsi', '10', ['MAF çirklidir', 'Naqil / kontakt', 'Hava sorma']],
    [/^P010[5-9]$/, 2, 'Hava girişi', 'Manifold təzyiqi (MAP) sensoru dövrəsi', '0B', ['MAP sensoru', 'Vakuum şlanqı', 'Naqil']],
    [/^P011[0-4]$/, 1, 'Hava girişi', 'Giriş havasının temperatur sensoru', '0F', ['Sensor', 'Naqil / kontakt']],
    [/^P011[5-9]$/, 2, 'Soyutma', 'Soyutma mayesinin temperatur sensoru', '05', ['Sensor', 'Naqil', 'Termostat']],
    [/^P012[0-4]$/, 3, 'Drossel', 'Drossel mövqe sensoru', '11', ['Sensor', 'Drossel çirklidir', 'Naqil']],
    [/^P01[3-6]\d$/, 2, 'Oksigen sensoru', 'O2 sensoru və ya onun qızdırıcısı', '14', ['O2 sensoru', 'Qoruyucu / naqil', 'Egzoz sızması']],
    [/^P020\d$/, 3, 'Yanacaq sistemi', 'Forsunka dövrəsi', null, ['Forsunka', 'Naqil', 'İdarəetmə bloku']],
    [/^P03(2[5-9]|3[0-4])$/, 2, 'Alışdırma', 'Detonasiya sensoru', null, ['Sensor', 'Naqil']],
    [/^P03(3[5-9]|4\d)$/, 3, 'Alışdırma', 'Val mövqe sensoru (dirsəkli / paylayıcı)', '0C', ['Sensor', 'Naqil', 'Zəncir / kəmər fazası']],
    [/^P035\d$/, 3, 'Alışdırma', 'Alışdırma bobini dövrəsi', null, ['Bobin', 'Naqil']],
    [/^P040\d$/, 2, 'Egzoz qazı (EGR)', 'EGR sistemi', null, ['EGR klapanı tutulub', 'Kanal his ilə dolub']],
    [/^P050[0-3]$/, 2, 'Sürət sensoru', 'Avtomobil sürəti sensoru', '0D', ['Sensor', 'Naqil']],
    [/^P050[5-9]$/, 2, 'Boş gediş', 'Boş gediş idarəsi', '0C', ['Drossel çirklidir', 'Hava sorma']]
  ];

  // Yalnız marka/modeldən az asılı olan hədlər. Qalan sensorlar açıq şəkildə "qiymətləndirilmədi" qalır.
  function assess(live) {
    var m = function (id) { return avg(live[id]); }, rpm = m('0C'), run = rpm !== null && rpm > 400, off = rpm !== null && rpm < 100;
    var warm = live['05'] && live['05'].length && Math.max.apply(null, live['05']) >= 70, speed = m('0D');
    return Object.keys(live).filter(function (id) { return avg(live[id]) !== null; }).map(function (id) {
      var v = avg(live[id]), hi = Math.max.apply(null, live[id]), ok = null, why = 'norma marka/modelə görə dəyişir';
      if (id === '05') { if (hi > 110) { ok = false; why = 'qızma'; } else if (warm) { ok = true; why = 'iş temperaturu'; } else why = 'mühərrik isinməyib'; }
      else if (/^0[6-9]$/.test(id)) { if (run && warm) { ok = Math.abs(v) <= 10; why = 'norma ±10 %'; } else why = 'mühərrik isti və işlək deyil'; }
      else if (id === '0C') { if (run && warm && speed === 0) { ok = v >= 500 && v <= 1100; why = 'boş gediş 500–1100'; } else why = 'yalnız isti boş gedişdə qiymətləndirilir'; }
      else if (id === '42') { if (run) { ok = v >= 13.2 && v <= 15.1; why = 'işlək mühərrik 13.2–15.1 V'; } else if (off) { ok = v >= 12.2; why = 'sönülü mühərrik ≥12.2 V'; } else why = 'mühərrikin vəziyyəti bilinmir'; }
      else if (id === '0F') { ok = hi <= 80; why = 'üst hədd 80 °C'; }
      else if (id === '5C') { ok = hi <= 140; why = 'üst hədd 140 °C'; }
      else if (/^3[C-F]$/.test(id)) { ok = hi <= 900; why = 'üst hədd 900 °C'; }
      return { id: id, v: v, status: ok === null ? 'qiymətləndirilmədi' : ok ? 'normal' : 'ANORMAL', why: why };
    });
  }

  // Eyni VIN üzrə əvvəlki yoxlamalardakı ortalar.
  function trend(hist, vin) {
    if (!vin) return [];
    var old = (hist || []).filter(function (e) { return e.vin === vin && e.avg; }).slice(0, 5).reverse(), out = [];
    ['05', '06', '07', '0C', '42'].forEach(function (id) {
      var row = old.filter(function (e) { return e.avg[id] !== undefined; }).map(function (e) { return e.avg[id].toFixed(1); });
      if (row.length > 1) out.push({ id: id, values: row });
    });
    return out;
  }
  function adapterInfo(r) {
    var clean = function (s) { s = (s || []).join(' ').trim(); return s && s !== '?' && !/^OK$/i.test(s) ? s : ''; };
    var ati = clean(r.ati), sti = clean(r.sti), desc = clean(r.desc);
    return ['Bağlantı: Bluetooth LE', 'Çip cavabı (ATI): ' + (ati || 'yoxdur'), 'Təsvir (AT@1): ' + (desc || 'yoxdur'), /^STN/i.test(sti) ? 'STN çipi: ' + sti : 'STN çipi aşkarlanmadı (ELM327 və ya uyğun surət)']
      .concat(/v2\.1\b/i.test(ati) ? ['Qeyd: "v2.1" yazan ucuz adapterlər surət ola bilər və bəzi əmrləri dəstəkləməyə bilər.'] : []);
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
    FAMILIES.forEach(function (r) {
      var cs = has(codes, r[0]); if (!cs.length) return;
      var v = r[4] ? m(r[4]) : null;
      add(r[1], r[2], r[3], cs, !r[4] ? 'bu kod üçün əlaqəli universal sensor yoxdur' : v === null ? 'əlaqəli sensor (PID ' + r[4] + ') ölçülmədi' : 'əlaqəli sensor PID ' + r[4] + ': orta ' + v.toFixed(1) + ' (təkbaşına hökm vermək olmaz)', r[5], 'Sensorun naqilini və kontaktını yoxladın; hissəni yoxlamadan dəyişməyin.');
    });
    if (rpm !== null && rpm < 100 && volt !== null && volt < 12.2) add(2, 'Elektrik / akkumulyator', 'Akkumulyator gərginliyi aşağıdır (mühərrik sönülü)', [], 'ölçülən ' + volt.toFixed(1) + ' V', ['Akkumulyator boşalıb və ya köhnəlib'], 'Akkumulyatoru doldurun və ölçdürün.');
    codes.forEach(function (c) { if (!used[c]) { var g = window.EcuExtra ? window.EcuExtra.group(c) : { system: 'Digər (' + c.charAt(0) + ')', causes: ['Kodun izahına baxın'] }; add(2, g.system, 'Xəta kodu ' + c, [c], 'bu kod üçün ayrıca sensor qaydası yoxdur (qrup üzrə izah)', g.causes, 'Hesabatı ustaya göstərin.'); } });
    var abs = (d.abs && d.abs.codes) || [];
    if (abs.length) add(3, 'Əyləc (ABS)', 'ABS blokunda xəta kodu', [], abs.map(function (c) { return c.code + ' (status ' + c.status + ')'; }).join(', '), ['Kodun istehsalçı izahı bazada təsdiqlənməyib'], 'Əyləc sistemini ustaya yoxlatdırın.');
    var bad = outTests(d.mode06);
    if (bad.length) add(1, 'Bort testləri (Mode 06)', 'ECU testi öz hədlərindən kənardadır', [], bad.join(', '), ['Testin mənası istehsalçıdan asılıdır'], 'Nəticəni ustaya göstərin; təkcə buna görə hissə dəyişməyin.');
    // Qaydaya əsaslanan ehtimal səviyyəsi (statistik faiz deyil).
    var pend = d.pendingOnly || [], m06 = (d.mode06 || []).filter(function (r) { return r.mid === 0x21 || r.mid === 0x22; });
    out.forEach(function (f) {
      var pro = [], con = [], any = function (l) { return f.codes.some(function (c) { return l.indexOf(c) >= 0; }); };
      if (f.codes.length) { if (f.codes.every(function (c) { return pend.indexOf(c) >= 0; })) con.push('kod yalnız gözləyəndir, hələ təsdiqlənməyib'); else pro.push('kod yaddaşda təsdiqlənib'); }
      if (d.freezeDtc && any([d.freezeDtc])) pro.push('Freeze Frame bu koda aiddir');
      function check(v, yes, no) { if (v === true) pro.push(yes); else if (v === false) con.push(no); }
      if (any(ln)) check(lean, 'fuel trim kasıb qarışığı göstərir', 'fuel trim hazırda normaldır');
      if (any(rc)) check(rich, 'fuel trim zəngin qarışığı göstərir', 'fuel trim hazırda normaldır');
      if (any(cat) && m06.length) check(outTests(m06).length > 0, 'Mode 06 katalizator testi həddən kənardır', 'Mode 06 katalizator testində hədd pozuntusu yoxdur');
      if (any(vc) && volt !== null && running) check(low || high, 'gərginlik normadan kənardır', 'ölçülən gərginlik normaldır');
      f.pro = pro; f.con = con;
      f.level = con.length ? (pro.length > 1 ? 'Orta' : 'Aşağı') : pro.length > 1 ? 'Yüksək' : 'Orta';
    });
    var rank = { 'Yüksək': 3, 'Orta': 2, 'Aşağı': 1 };
    out.sort(function (a, b) { return b.sev - a.sev || rank[b.level] - rank[a.level]; });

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
      L.push('Ehtimal səviyyəsi: ' + f.level, 'Təsdiq edən: ' + (f.pro.join('; ') || 'əlavə sübut yoxdur'), 'Ziddiyyət: ' + (f.con.join('; ') || 'aşkarlanmayıb'), 'Sensor sübutu: ' + f.evidence, 'Ehtimal olunan səbəblər: ' + f.causes.join('; '), 'Növbəti addım: ' + f.next);
    });
    var ad = x.adapter || {};
    L.push('', 'ADAPTER: ' + ([ad.name, ad.elm].filter(Boolean).join(' · ') || 'məlumat yoxdur'));
    L.push('ABS: ' + absText(x.abs));
    L.push('', 'FREEZE FRAME: ' + (x.freeze && x.freeze.dtc ? x.freeze.dtc + ' ' + Object.keys(x.freeze.pids).map(function (p) { return p + '=' + x.freeze.pids[p].v.toFixed(1); }).join(', ') : (x.freeze && x.freeze.status) || 'oxunmadı'));
    L.push('', 'MONİTORLAR: ' + (x.monitors.length ? x.monitors.map(function (i) { return i.name + ' = ' + (!i.sup ? 'dəstəklənmir' : i.done ? 'hazır' : 'tamamlanmayıb'); }).join('; ') : 'oxunmadı'));
    var tests = (x.mode06 || []).reduce(function (n, r) { return n + r.tests.length; }, 0);
    L.push('', 'MODE 06 / O2 TESTLƏRİ: ' + (tests ? tests + ' test oxundu, hədlərdən kənar: ' + (outTests(x.mode06).join(', ') || 'yoxdur') : 'oxunmadı və ya dəstəklənmir'));
    L.push('', 'O2 / KATALİZATOR: ' + (x.o2 ? '\n- ' + x.o2.join('\n- ') : 'O2 testi aparılmayıb (O2 bölməsində testi edin, sonra yenidən yoxlayın)'));
    L.push('', 'CAVAB VERƏN ECU-LAR: ' + ((x.ecuList || []).map(ecuName).join(', ') || 'müəyyən edilmədi'));
    L.push('', 'SENSORLAR (orta / min / maks):');
    Object.keys(x.live).forEach(function (id) { var a = x.live[id], p = window.PIDS[id]; L.push(((p && (p.az || p.en)) || id) + ': ' + avg(a).toFixed(1) + ' / ' + Math.min.apply(null, a).toFixed(1) + ' / ' + Math.max.apply(null, a).toFixed(1) + ' ' + ((p && p.unit) || '')); });
    var pn = function (id) { var p = window.PIDS && window.PIDS[id]; return (p && (p.az || p.en)) || id; };
    if (x.assess && x.assess.length) { L.push('', 'SENSORLARIN QİYMƏTLƏNDİRİLMƏSİ (ümumi hədlər):'); x.assess.forEach(function (a) { L.push(pn(a.id) + ': ' + a.v.toFixed(1) + ' — ' + a.status + ' (' + a.why + ')'); }); }
    if (x.trend && x.trend.length) { L.push('', 'SENSOR TARİXÇƏSİ (eyni VIN, köhnədən yeniyə):'); x.trend.forEach(function (t) { L.push(pn(t.id) + ': ' + t.values.join(' → ')); }); }
    if (window.EcuExtra) { var more = window.EcuExtra.text(x); if (more) L.push(more); }
    if (x.adapterInfo) L.push('', 'ADAPTER İMKANLARI:', x.adapterInfo.join('\n'));
    L.push('', 'YOXLANILMAYIB (istehsalçı protokolu / xüsusi cihaz tələb edir):', NOT_CHECKED.filter(function (n) { return !(x.abs && x.abs.status === 'oxundu' && n.indexOf('ABS') === 0); }).join(', '), '', 'Bu, ehtimala əsaslanan analizdir, fiziki yoxlamanı əvəz etmir.');
    return L.join('\n');
  }

  async function run(progress) {
    if (!window.OBD || OBD.state !== 'ecu') throw new Error('Avtomobilə qoşulmayıb. Əvvəl "Qoşul" bölməsində adapteri qoşun.');
    var wasPolling = OBD.polling; if (wasPolling) OBD.stopPoll();
    var x = { t: new Date().toLocaleString(), dtc: {}, live: {}, monitors: [], mil: null, ecus: null, freeze: null, mode06: [], ecuList: [], vin: (window.Session && Session.ctx.vin) || '' };
    var errors = [];
    if (OBD.S) OBD.S.hold = true; // avto-jurnal yoxlama zamanı sorğunu yenidən başlatmasın
    async function step(name, fn) { progress(name); try { await fn(); } catch (e) { errors.push(name + ': ' + e.message); } }
    try {
      await step('Xəta kodları oxunur', async function () {
        x.dtc.stored = await OBD.readDtcs('03'); x.dtc.pending = await OBD.readDtcs('07'); x.dtc.permanent = await OBD.readDtcs('0A');
        x.dtc.t = new Date().toISOString(); if (window.Session) Session.ctx.dtc = x.dtc;
      });
      await step('Monitorlar oxunur', async function () { var r = await OBD.readReadiness(); if (r) { x.monitors = r.items; x.mil = r.mil; x.ecus = r.ecus; } });
      await step('Freeze Frame oxunur', async function () { x.freeze = await OBD.readFreeze(); if (window.Session) Session.ctx.freeze = x.freeze; });
      var ids = sampleIds(OBD.supported, window.PIDS), began = Date.now();
      // İlk 2 dövrdə bütün dəstəklənən PID-lər, sonra yalnız dinamik olanlar; 90 san-dən sonra dayanır.
      for (var n = 1; n <= 8 && (n <= 2 || Date.now() - began < 90000); n++) {
        await step('Sensorlar ölçülür ' + n + '/8', async function () {
          if (n === 3) ids = ids.filter(function (p) { return PIDLIST.indexOf(p) >= 0; });
          for (var i = 0; i < ids.length; i++) {
            var c = await OBD.readAll(ids[i], 1); if (!c.length) continue;
            var d = window.PIDS[ids[i]].dec(c[0].b);
            if (d && isFinite(d.v)) (x.live[ids[i]] = x.live[ids[i]] || []).push(d.v);
          }
        });
        if (OBD.state !== 'ecu') throw new Error('Əlaqə kəsildi, diaqnostika yarımçıq qaldı.');
      }
      await step('ABS yoxlanılır', async function () {
        if (!x.vin && OBD.readVehicleInfo) x.vin = (await OBD.readVehicleInfo()).vin;
        var why = absBlocked(x.vin, OBD.S.protocol);
        if (why) { x.abs = { status: 'yoxlanmadı', why: why }; return; }
        try { x.abs = { status: 'oxundu', codes: await readAbs() }; }
        catch (e) { x.abs = { status: 'oxunmadı', why: e.message }; }
      });
      await step('Mode 06 / O2 testləri oxunur', async function () {
        if (!OBD.mode06List) return;
        var mids = await OBD.mode06List();
        for (var i = 0; i < mids.length; i++) { progress('Mode 06 testi ' + (i + 1) + '/' + mids.length); x.mode06.push(await OBD.mode06Read(mids[i])); }
      });
      await step('O2 testinin nəticəsi yoxlanır', async function () { if (window.O2Diag && !O2Diag.state().on) x.o2 = o2Summary(O2Diag, connectedAt, Date.now()); });
      await step('Adapter yoxlanır', async function () {
        var r = {}, cmds = { ati: 'ATI', desc: 'AT@1', sti: 'STI' };
        for (var k in cmds) { try { r[k] = await ELM.send(cmds[k], 2000); } catch (e) { r[k] = []; } }
        x.adapterInfo = adapterInfo(r);
      });
      await step('ECU-lar axtarılır', async function () { if (window.ELM && ELM.exclusive) x.ecuList = await scanEcus(); });
      await step('Hər ECU-dan kodlar oxunur', async function () {
        if (window.EcuExtra && /11\s*\/|11 ?bit/i.test((OBD.S && OBD.S.protocol) || '')) x.ecuCodes = await window.EcuExtra.readEcus(x.ecuList);
      });
    } finally { OBD.S.hold = false; if (wasPolling) OBD.resumePoll(); }
    x.protocol = OBD.S.protocol; x.adapter = { name: OBD.S.deviceName, elm: OBD.S.elmVersion };
    var s = x.dtc, codes = [];
    ['stored', 'pending', 'permanent'].forEach(function (k) { ((s[k] && s[k].codes) || []).forEach(function (c) { if (codes.indexOf(c) < 0) codes.push(c); }); });
    x.codes = codes;
    var confirmed = [].concat((x.dtc.stored && x.dtc.stored.codes) || [], (x.dtc.permanent && x.dtc.permanent.codes) || []);
    x.result = analyze({ codes: codes, pendingOnly: ((x.dtc.pending && x.dtc.pending.codes) || []).filter(function (c) { return confirmed.indexOf(c) < 0; }), freezeDtc: x.freeze && x.freeze.dtc, abs: x.abs, mode06: x.mode06, live: x.live, read: { stored: s.stored && s.stored.ok, pending: s.pending && s.pending.ok, permanent: s.permanent && s.permanent.ok } });
    x.errors = errors; last = x;
    var h = Store.get('diaghist', []);
    var same = h.filter(function (e) { return (e.vin || '') === x.vin; })[0];
    x.prev = same ? same.codes : null;
    x.assess = assess(x.live);
    var means = {}; Object.keys(x.live).forEach(function (id) { means[id] = avg(x.live[id]); });
    h.unshift({ t: x.t, vin: x.vin, codes: codes, verdict: x.result.verdict, avg: means });
    x.trend = trend(h, x.vin);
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
    } finally { if (wasPolling) OBD.resumePoll(); }
  }

  function sampleIds(supported, pids) {
    return (supported || []).filter(function (p) { return p !== '01' && pids[p] && pids[p].dec; });
  }
  // ABS sorğusu yalnız Kia VIN-i və CAN 11-bit üçün göndərilir; başqa maşına naməlum əmr getmir.
  function absBlocked(vin, protocol) {
    if (!/^KN[ACD]/.test(vin || '')) return 'təsdiqlənmiş sorğu yalnız Kia üçündür (VIN ' + (vin ? 'uyğun deyil' : 'oxunmadı') + ')';
    if (!/11\s*\/|11 ?bit/i.test(protocol || '')) return 'protokol CAN 11-bit deyil';
    return '';
  }
  function absText(a) {
    if (!a) return 'yoxlanmadı';
    if (a.status !== 'oxundu') return a.status + ' — ' + a.why + ' (bu, blokun nasaz olduğu demək deyil)';
    return a.codes.length ? a.codes.map(function (c) { return c.code + ' (status ' + c.status + ')'; }).join(', ') : 'blok kod olmadığını bildirdi';
  }

  // Tam test: MOCK (avtomobilsiz) və REAL (cari qoşulma) nəticələri ayrıdır.
  async function fullTest() {
    var mock = selfTest();
    function add(name, fn) { try { mock.push({ name: name, ok: !!fn() }); } catch (e) { mock.push({ name: name, ok: false }); } }
    function throws(fn) { try { fn(); return false; } catch (e) { return true; } }
    add('DTC bazası', function () { var d = window.DTC_DB; return Object.keys(d).length >= 50 && !!(d.P0420 && (d.P0420.az || d.P0420.en)); });
    add('PID bazası', function () { var p = window.PIDS, k = Object.keys(p); return k.length >= 30 && k.every(function (i) { return !p[i].dec || !!p[i].dec([0, 0, 0, 0]); }); });
    add('Dövr/temperatur formulları', function () { return window.PIDS['0C'].dec([0x0F, 0xA0]).v === 1000 && window.PIDS['05'].dec([0x7B]).v === 83; });
    add('Xəta emalı', function () { return throws(function () { parseAbs(['NO DATA']); }) && throws(function () { parseAbs(['7F1811']); }); });
    add('Saxlama', function () { var v = String(Date.now()); Store.set('selftest', v); return Store.get('selftest', '') === v; });
    add('Hesabat', function () { var a = analyze({ codes: ['P0420'] }); return text({ t: 't', dtc: {}, live: {}, monitors: [], mil: null, ecus: null, result: a }).indexOf('P0420') > 0; });
    try { var n = 0, ok = await Transport.retryLoop({ tries: 3, sleep: async function () {}, alive: function () { return true; }, drop: async function () {}, attempt: async function () { return ++n === 2; } }); mock.push({ name: 'Yenidən qoşulma dövrü', ok: ok && n === 2 }); }
    catch (e) { mock.push({ name: 'Yenidən qoşulma dövrü', ok: false }); }
    var st = (window.OBD && OBD.state) || 'idle', real = { adapter: 'yoxlanmadı (qoşulmayıb)', ecu: 'yoxlanmadı (qoşulmayıb)' };
    if (st === 'ecu' || st === 'elm') real.adapter = 'qoşulub';
    if (st === 'elm') real.ecu = 'cavab vermir';
    if (st === 'ecu') {
      try { real.ecu = (await OBD.readAll('0C', 1)).length ? 'cavab verir' : 'cavab vermir'; } catch (e) { real.ecu = 'oxunmadı: ' + e.message; }
    }
    return { mock: mock, real: real };
  }
  function testText(r) {
    var fail = r.mock.filter(function (t) { return !t.ok; });
    return 'Avtomobilsiz testlər: ' + (r.mock.length - fail.length) + '/' + r.mock.length + (fail.length ? '. Xəta: ' + fail.map(function (t) { return t.name; }).join(', ') : '') + '. Real: adapter ' + r.real.adapter + ', ECU ' + r.real.ecu + '. Bluetooth radiosu və PDF/bildiriş ayrıca telefonda yoxlanmalıdır.';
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
      ['Sensor qiymətləndirməsi', function () { var a = assess({ '0C': [800], '42': [12.0] }); return a.some(function (r) { return r.id === '42' && r.status === 'ANORMAL'; }); }],
      ['Əlavə DTC qaydası', function () { return /MAF/.test(analyze({ codes: ['P0101'], read: ok }).findings[0].title); }],
      ['Servis vaxtı', function () { return isDue({ km: 5 }, '2000-01-01', 5); }]
    ];
    'I18N Store DTC_DB Log PIDS Transport ELM OBD Report Adapter Formula Compat AIRules Session LiveDiag O2Diag Fuel EngineState TransmissionDiagnostics SelfTest AppNav GLOSS'.split(' ').forEach(function (n) { tests.push(['Modul: ' + n, function () { return !!window[n]; }]); });
    return tests.map(function (t) { var r = false; try { r = t[1](); } catch (e) {} return { name: t[0], ok: r }; });
  }

  window.AutoDiag = { assess: assess, trend: trend, adapterInfo: adapterInfo, fullTest: fullTest, testText: testText, sampleIds: sampleIds, absBlocked: absBlocked, absText: absText, parseAbs: parseAbs, notifyPlan: notifyPlan, buildPdf: buildPdf, wrap: wrap, o2Summary: o2Summary, tripNew: tripNew, tripAdd: tripAdd, tripText: tripText, charts: charts, parseEcus: parseEcus, isDue: isDue, analyze: analyze, run: run, text: text, selfTest: selfTest };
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
    return h + '<button class="btn alt" data-ad="abs">ABS kodlarını oxu (Kia, sınaq)</button><button class="btn alt" data-ad="batt">Akkumulyator testi</button><button class="btn alt" data-ad="trim">Yanacaq (fuel trim) testi</button><button class="btn alt" data-ad="test">Analiz mühərrikini yoxla</button></div>' + svcHtml();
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
    else if (a === 'test') { msg('Test gedir…'); fullTest().then(function (r) { msg(testText(r)); }, function (e) { msg('Test alınmadı: ' + e.message); }); }
    else if (a === 'batt' && !busy) { busy = true; window.EcuExtra.batteryTest(msg).then(function (r) { busy = false; msg(r.join(' · ')); }, function (er) { busy = false; msg(er.message); }); }
    else if (a === 'trim' && !busy) { busy = true; window.EcuExtra.trimTest(msg).then(function (r) { busy = false; msg(r); }, function (er) { busy = false; msg(er.message); }); }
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
