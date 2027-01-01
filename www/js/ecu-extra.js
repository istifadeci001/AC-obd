// Standart OBD (yalnız oxuma): ECU üzrə kodlar, Mode 06 misfire sayğacları, akkumulyator testi, kod qrupları.
(function () {
  'use strict';
  var GROUPS = [
    [/^P0[0-2]/, 'Yanacaq və hava sistemi', ['Sensor / naqil', 'Hava sorma', 'Yanacaq sistemi']],
    [/^P03/, 'Alışdırma', ['Şam / bobin', 'Sensor / naqil']],
    [/^P04/, 'Emissiya sistemi', ['Klapan / şlanq', 'Sensor']],
    [/^P05/, 'Sürət, boş gediş və köməkçi girişlər', ['Sensor / naqil']],
    [/^P06/, 'İdarəetmə bloku', ['Qidalanma / kütlə', 'Blokun proqramı']],
    [/^P0[7-9]/, 'Transmissiya', ['Yağ', 'Solenoid / sensor']],
    [/^P0[A-F]/, 'Hibrid sistem', ['Yüksək gərginlik sistemi: özünüz toxunmayın']],
    [/^P2/, 'Güc aqreqatı (əlavə standart kodlar)', ['Kodun izahına baxın']],
    [/^P[13]/, 'Güc aqreqatı (istehsalçı kodu ola bilər)', ['İzah markadan asılıdır']],
    [/^C/, 'Şassi', ['Sensor / naqil', 'Əyləc və ya asqı bloku']],
    [/^B/, 'Kuzov', ['Naqil', 'Kuzov bloku']],
    [/^U/, 'Bloklararası rabitə', ['Akkumulyator', 'Naqil', 'Blok']]
  ];
  function group(code) {
    var g = GROUPS.filter(function (r) { return r[0].test(code); })[0];
    return g ? { system: g[1], causes: g[2] } : { system: 'Naməlum qrup', causes: ['Kodun izahına baxın'] };
  }
  // ISO-TP mesajından CAN kod cavabını açır: 43/47/4A, say, sonra hər kod 2 bayt.
  function parseCodes(lines, mode) {
    var pre = '4' + mode.charAt(1), found = null;
    window.Mode06.reassemble(lines).forEach(function (m) {
      if (m.hex.indexOf(pre) !== 0 || !m.complete) return;
      var n = parseInt(m.hex.substr(2, 2), 16);
      if (isNaN(n) || m.hex.length < 4 + n * 4) return;
      found = found || [];
      for (var i = 0; i < n; i++) {
        var v = parseInt(m.hex.substr(4 + i * 4, 4), 16);
        if (v) found.push('PCBU'[v >> 14] + ('000' + (v & 0x3FFF).toString(16).toUpperCase()).slice(-4));
      }
    });
    return found; // null = cavab yoxdur və ya anlaşılmır
  }
  async function readEcus(addrs) {
    var out = [];
    for (var a of (addrs || []).filter(function (x) { return /^7E[89A-F]$/.test(x); })) {
      var req = (parseInt(a, 16) - 8).toString(16).toUpperCase(), rec = { addr: a };
      await window.ELM.exclusive(async function (tx) {
        try {
          await tx.send('ATSH' + req, 2000); await tx.send('ATCRA' + a, 2000);
          for (var mode of ['03', '07', '0A']) {
            try { rec[mode] = parseCodes(await tx.send(mode, 6000), mode); } catch (e) { rec[mode] = null; }
          }
        } finally { try { await tx.send('ATSH7DF', 2000); } finally { await tx.send('ATAR', 2000); } }
      });
      out.push(rec);
    }
    return out;
  }
  // J1979: MID A2–AD = 1–12-ci silindr; TID 0B = son 10 dövrün ortası, 0C = cari/son dövr.
  function misfire(mode06) {
    var out = [];
    (mode06 || []).forEach(function (r) {
      if (r.mid < 0xA2 || r.mid > 0xAD) return;
      var o = { cyl: r.mid - 0xA1, avg: null, now: null };
      r.tests.forEach(function (t) { if (t.tid === 0x0B) o.avg = t.v; if (t.tid === 0x0C) o.now = t.v; });
      if (o.avg !== null || o.now !== null) out.push(o);
    });
    return out;
  }
  function battery(rest, crank, run) {
    var L = [], f = function (v) { return v.toFixed(1) + ' V'; };
    if (rest !== null) L.push('Sakit vəziyyət ' + f(rest) + ': ' + (rest >= 12.4 ? 'normal' : rest >= 12.2 ? 'zəif doldurulub' : 'boşalıb'));
    if (crank !== null) L.push('Startda ölçülən minimum ' + f(crank) + ': ' + (crank < 9.6 ? 'aşağıdır, akkumulyatoru yoxlatdırın' : 'aşağı düşmə görünmədi (qısa düşmə ölçülməmiş qala bilər)'));
    L.push(run === null ? 'Şarj: oxunmadı' : 'Mühərrik işləyərkən ' + f(run) + ': ' + (run >= 13.2 && run <= 15.1 ? 'şarj normaldır' : 'şarj normadan kənardır və ya mühərrik işə düşməyib'));
    return L;
  }
  async function volt() {
    var m = /([\d.]+)\s*V/i.exec((await window.ELM.send('ATRV', 2000)).join(' '));
    return m ? +m[1] : null;
  }
  async function batteryTest(say, ms) {
    var O = window.OBD, was = O.polling, t = ms || 12000;
    if (O.state !== 'ecu' && O.state !== 'elm') throw new Error('Əvvəl adapteri qoşun.');
    O.stopPoll(); O.S.hold = true;
    try {
      say('Mühərrik sönülü olsun. Sakit gərginlik ölçülür…');
      var rest = await volt();
      say('İNDİ mühərriki işə salın!');
      var all = [], end = Date.now() + t;
      do { var v = await volt(); if (v !== null) all.push(v); await new Promise(function (r) { setTimeout(r, 50); }); } while (Date.now() < end);
      return battery(rest, all.length ? Math.min.apply(null, all) : null, await volt());
    } finally { O.S.hold = false; if (was) O.resumePoll(); }
  }
  function text(x) {
    var L = [], show = function (c) { return c === null ? 'cavab yoxdur' : c.join(', ') || 'kod yoxdur'; };
    if (x.ecuCodes && x.ecuCodes.length) {
      L.push('', 'ECU ÜZRƏ KODLAR (standart OBD; istehsalçıya məxsus kodlar daxil deyil):');
      x.ecuCodes.forEach(function (e) { L.push(e.addr + (e.addr === '7E9' ? ' (çox vaxt TCM)' : '') + ': saxlanmış ' + show(e['03']) + '; gözləyən ' + show(e['07']) + '; daimi ' + show(e['0A'])); });
    }
    var mf = misfire(x.mode06);
    if (mf.length) { L.push('', 'SİLİNDR ÜZRƏ BURAXMA SAYĞACI (Mode 06):'); mf.forEach(function (c) { L.push('Silindr ' + c.cyl + ': son dövr ' + (c.now === null ? '—' : c.now) + ', 10 dövr ortası ' + (c.avg === null ? '—' : c.avg)); }); }
    return L.join('\n');
  }
  // Fuel trim (qısa+uzun müddətli, %) boş gedişdə və ~2500 dövrdə müqayisə edilir.
  function trimVerdict(idle, high) {
    if (idle === null || high === null) return 'Nəticə yoxdur: fuel trim oxunmadı.';
    var s = function (v) { return v > 10 ? 1 : v < -10 ? -1 : 0; }, a = s(idle), b = s(high);
    var head = 'Boş gediş ' + idle.toFixed(1) + ' %, 2500 dövr ' + high.toFixed(1) + ' %. ';
    if (!a && !b) return head + 'Korreksiya normaldır.';
    if (a === 1 && !b) return head + 'Yalnız boş gedişdə kasıb: ehtimalla hava (vakuum) sızması.';
    if (!a && b === 1) return head + 'Yalnız yüklənəndə kasıb: yanacaq nasosu/filtri və ya MAF yoxlanmalıdır.';
    if (a === 1 && b === 1) return head + 'Hər iki rejimdə kasıb: yanacaq təzyiqi, MAF və ya böyük hava sızması.';
    if (a === -1 || b === -1) return head + 'Zəngin qarışıq: forsunka, hava filtri və ya temperatur sensoru.';
    return head + 'Qeyri-müəyyən: testi təkrarlayın.';
  }
  async function num(pid) {
    var c = await window.OBD.readAll(pid, 1);
    return c.length ? window.PIDS[pid].dec(c[0].b).v : null;
  }
  async function trimTest(say, ms) {
    var O = window.OBD, was = O.polling, t = ms || 10000, wait = ms || 8000;
    if (O.state !== 'ecu') throw new Error('Əvvəl avtomobilə qoşulun.');
    var sleep = function (n) { return new Promise(function (r) { setTimeout(r, n); }); };
    O.stopPoll(); O.S.hold = true;
    try {
      var temp = await num('05');
      if (temp === null || temp < 70) throw new Error('Mühərrik isti deyil (≥70 °C lazımdır).');
      // PID 03: 02 = qapalı dövrə (O2 sensoru ilə tənzimləmə). Başqa halda trim etibarlı deyil.
      var st = await window.OBD.readAll('03', 1);
      if (st.length && st[0].b[0] !== 2) throw new Error('Yanacaq sistemi qapalı dövrədə deyil, test etibarsız olardı.');
      async function phase(msg, lo, hi) {
        say(msg); await sleep(wait);
        var end = Date.now() + t, a = [];
        do {
          var rpm = await num('0C'), s = await num('06'), l = await num('07');
          if (rpm >= lo && rpm <= hi && s !== null && l !== null) a.push(s + l);
          await sleep(50);
        } while (Date.now() < end);
        if (!a.length) throw new Error('Tələb olunan dövr (' + lo + '–' + hi + ') saxlanmadı və ya fuel trim oxunmadı.');
        return a.reduce(function (x, y) { return x + y; }, 0) / a.length;
      }
      var idle = await phase('Maşın dayansın, qaza toxunmayın (boş gediş)…', 500, 1100);
      var high = await phase('İndi dövrü 2500-də sabit saxlayın…', 2200, 2800);
      return trimVerdict(idle, high);
    } finally { O.S.hold = false; if (was) O.resumePoll(); }
  }
  window.EcuExtra = { trimVerdict: trimVerdict, trimTest: trimTest, group: group, parseCodes: parseCodes, readEcus: readEcus, misfire: misfire, battery: battery, batteryTest: batteryTest, text: text };
})();
