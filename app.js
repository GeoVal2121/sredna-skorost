(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  // ---------- нова версия: ако телефонът е запазил стара, презарежда се автоматично ----------
  var APP_VERSION = "2026.12.07-1";
  try {
    fetch("version.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.v && j.v !== APP_VERSION && sessionStorage.getItem("ss_reload") !== j.v) {
        sessionStorage.setItem("ss_reload", j.v);
        location.replace(location.pathname + "?v=" + encodeURIComponent(j.v) + location.hash);
      }
    }).catch(function () { });
  } catch (e) { }
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem("ss_" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem("ss_" + k, JSON.stringify(v)); } catch (e) { } }
  };
  var cfg = Object.assign({ margin: 3, voice: true, beep: true, headUp: true, cams: true, roadLim: true, theme: "auto" }, store.get("cfg", {}));
  var camWatch = new SSCore.CamWatch(window.SS_CAMS || []);
  var manual = store.get("manual", {});           // ръчни калибрации
  var model, tracker, watchId = null, wake = null, demoTimer = null, lastFix = null;

  function overrides() {
    var o = {};
    for (var k in manual) o[k] = { p: manual[k], src: "manual" };
    return o;
  }
  SSCore.addEuropeanSections(SS_DATA, window.SS_EU_TRACKS || [], SS_DIRECTION_GEO);
  function rebuild() {
    if (!model) {
      model = SSCore.buildModel(SS_DATA, overrides());
      tracker = new SSCore.Tracker(model, { margin: +cfg.margin });
    } else { // обновява точките на място, без да прекъсва текущата отсечка
      for (var k in model.points) { model.points[k].p = SS_DATA.points[k]; model.points[k].src = (SS_DATA.official || []).indexOf(k) >= 0 ? "bgtoll" : (SS_DATA.exact || []).indexOf(k) >= 0 ? "osm" : "approx"; }
      SSCore.applyOverrides(model.points, overrides());
    }
    osmChip(); renderList();
    if (window.SSMap) SSMap.refresh();
  }

  // ---------- звук и глас ----------
  var ac = null;
  var primed = false;
  function unlockAudio() {
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch (e) { }
    // iOS/Android пускат гласа само ако първото изговаряне е при докосване
    try { if (!primed && window.speechSynthesis) { primed = true; var u = new SpeechSynthesisUtterance(" "); u.volume = 0; u.lang = "bg-BG"; speechSynthesis.speak(u); } } catch (e) { }
    loadVoices();
    if (useBuiltin() && window.SSTTS) SSTTS.preload().catch(function () { });
  }
  // ---------- гласове ----------
  // „builtin“ = вграденият български глас; използва се и когато телефонът няма български глас
  function hasBg() { return voices.some(function (v) { return /^bg/i.test(v.lang); }); }
  function useBuiltin() { return !!window.SSTTS && (cfg.voiceName === "builtin" || (!cfg.voiceName && !hasBg()) || !window.speechSynthesis); }
  var voices = [];
  function loadVoices() {
    if (!window.speechSynthesis) return;
    try { voices = speechSynthesis.getVoices() || []; } catch (e) { voices = []; }
    var sel = $("voiceSel"); if (!sel) return;
    var bg = voices.filter(function (v) { return /^bg/i.test(v.lang); }), others = voices.filter(function (v) { return !/^bg/i.test(v.lang); });
    sel.innerHTML = (window.SSTTS ? "<option value='builtin'>Вграден български глас</option>" : bg.length ? "" : "<option value=''>Няма български глас</option>") +
      bg.concat(others.slice(0, 40)).map(function (v) { return "<option value='" + v.name.replace(/'/g, "&#39;") + "'>" + v.name + " (" + v.lang + ")</option>"; }).join("");
    var cur = pickVoice(); sel.value = useBuiltin() ? "builtin" : cur ? cur.name : "";
    $("voiceNote").hidden = bg.length > 0;
  }
  function pickVoice() {
    var bg = voices.filter(function (v) { return /^bg/i.test(v.lang); });
    var chosen = cfg.voiceName && cfg.voiceName !== "builtin" && voices.filter(function (v) { return v.name === cfg.voiceName; })[0];
    return chosen || bg.filter(function (v) { return v.localService; })[0] || bg[0] || null;
  }
  if (window.speechSynthesis) try { speechSynthesis.onvoiceschanged = loadVoices; } catch (e) { }
  function beep(n) {
    if (!cfg.beep || !ac) return;
    for (var i = 0; i < (n || 2); i++) {
      var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * 0.28;
      o.frequency.value = 1150; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2); o.start(t); o.stop(t + 0.22);
    }
  }
  function say(text, urgent) {
    if (!cfg.voice || document.hidden) return;
    if (!voices.length) loadVoices();
    if (useBuiltin() && window.SSTTS) {
      SSTTS.speak(text, urgent, ac).catch(function () { toast("Вграденият глас не се зареди."); });
      return;
    }
    if (!window.speechSynthesis) return;
    try {
      if (urgent) speechSynthesis.cancel();
      if (!voices.length) loadVoices();
      var u = new SpeechSynthesisUtterance(text), v = pickVoice();
      u.lang = v ? v.lang : "bg-BG"; u.rate = 1.0;
      if (v) u.voice = v;
      if (speechSynthesis.paused) speechSynthesis.resume();
      speechSynthesis.speak(u);
    } catch (e) { }
  }
  function kmText(m) {
    if (m < 950) return Math.round(m / 100) * 100 + " метра";
    var k = Math.round(m / 100) / 10;
    return (k === 1 ? "1 километър" : String(k).replace(".", ",") + " километра");
  }
  function r0(x) { return Math.round(x); }

  // ---------- събития от тракера ----------
  function onEvent(e) {
    var s = e.sec, nm = s ? s.from + " – " + s.to : "";
    if (e.type === "approach") {
      say("Внимание, " + (e.approx ? "наближавате" : "след " + kmText(e.dist) + " навлизате в") + " зона за средна скорост " + nm + (s.limit == null ? "" : ". Ограничение " + s.limit) + (s.upcoming ? ". Зоната още не е въведена." : "."));
    } else if (e.type === "enter") {
      $("res").hidden = true;
      say("Навлизате в зона за средна скорост " + nm + ". Дължина " + String(Math.round(s.L * 10) / 10).replace(".", ",") + " километра" + (s.limit == null ? "" : ", ограничение " + s.limit) + ".", true);
    } else if (e.type === "over") {
      beep(3);
      say("Превишавате средната скорост. Средна " + r0(e.avg) + " при ограничение " + s.limit + "." +
        (e.rec != null && e.rec >= 50 ? " Намалете до " + r0(e.rec) + "." : " До края на зоната вече не може да се компенсира."), true);
    } else if (e.type === "back") {
      say("Средната скорост вече е под ограничението.");
    } else if (e.type === "finish") {
      if (e.over) beep(2);
      say("Напускате зоната за средна скорост. Вашата средна скорост е " + r0(e.avg) + (e.over ? ", над ограничението " + s.limit + "." : s.limit == null ? "." : ", в рамките на ограничението."), true);
      var res = $("res");
      res.hidden = false; res.className = "card result" + (e.over ? " over" : "");
      res.innerHTML = "<h2>Последна отсечка</h2><div class='sec-name'><div><small>" + s.roadName + "</small>" + nm +
        "</div></div><p style='margin-top:6px;font-size:20px'>Средна: <b style='color:" + (e.over ? "var(--bad)" : "var(--ok)") + "'>" +
        r0(e.avg) + " км/ч</b> <span class='mut'>(" + (s.limit == null ? "" : "ограничение " + s.limit + ", ") + r0(e.minutes) + " мин.)</span></p>";
      store.set("last", { name: nm, road: s.roadName, avg: e.avg, limit: s.limit, t: Date.now() });
    } else if (e.type === "abort") {
      say("Напускате зоната за средна скорост " + nm + ".");
      toast("Излязохте от отсечката " + nm);
    }
  }

  // ---------- стационарни камери ----------
  function onCam(e) {
    var lim = e.cam[2];
    if (e.type === "cam") {
      say("Камера за скорост след " + kmText(Math.max(100, e.dist)) + "." + (lim ? " Ограничение " + lim + "." : ""));
      toast("Камера за скорост" + (lim ? " · " + lim + " км/ч" : "") + " · " + e.cam[3]);
    } else if (e.type === "camOver") {
      beep(2); say("Намалете. Ограничение " + lim + ".", true);
    }
  }

  // ---------- ограничение на пътя ----------
  // знак до километража; при превишаване с 5+ км/ч – червен километраж, сигнал и глас (повтор след 30 с)
  var rlOver = 0, rlSaid = 0, rlSaidLim = null;
  function roadLimit(fix, dataLoaded) {
    var box = $("roadLim"), lim = cfg.roadLim && window.SSRoadLim ? SSRoadLim.feed([fix.lat, fix.lon], fix.heading, tracker.speed, window.SSMap && SSMap.roadAt, function () {
      if (lastFix && (demoTimer || (watchId != null && Date.now() - lastFix.t <= 5000))) roadLimit(lastFix, true);
    }) : null;
    box.hidden = !lim; if (lim) box.textContent = lim;
    var over = !!lim && tracker.speed >= lim + 5;
    $("spdBox").classList.toggle("limover", over);
    if (dataLoaded) return;
    rlOver = over ? rlOver + 1 : 0;
    if (rlOver >= 2 && (lim !== rlSaidLim || fix.t - rlSaid > 30000)) {
      rlSaid = fix.t; rlSaidLim = lim;
      beep(1); say("Ограничение " + lim + ". Намалете.", false);
    }
    if (!over && rlOver === 0 && fix.t - rlSaid > 30000) rlSaidLim = null;
  }

  // ---------- позиция ----------
  // без нов сигнал над 3 с – знак „няма сигнал“; стрелката не продължава с измислена скорост
  var lastRecv = 0;
  setInterval(function () {
    if (watchId != null && lastRecv && Date.now() - lastRecv > 3000) { var g = $("gps"); g.textContent = "GPS: няма сигнал"; g.className = "chip bad"; $("spd").textContent = "–"; }
  }, 1000);
  // ---------- отсечка без засечена начална рамка (пропусната рамка, пауза на GPS, презареждане) ----------
  var lines = {}, savedAct = store.get("act", null), savedId = null;
  function lineOf(s) {
    if (lines[s.id]) return lines[s.id];
    var dir = window.SS_DIRECTION_GEO && SS_DIRECTION_GEO[s.id], enc = dir || (window.SS_GEO && SS_GEO[parseInt(s.id, 10)]);
    var L = enc ? SSCore.decodePolyline(enc) : [model.points[s.fromKey].p, model.points[s.toKey].p];
    if (enc && !dir && /r$/.test(s.id)) L = L.slice().reverse();
    return (lines[s.id] = L);
  }
  function recover(fix, prev) {
    var p = [fix.lat, fix.lon], now = fix.t;
    // 1) запазена отсечка след презареждане: известно е точното време на влизане
    if (savedAct && now - savedAct.seen < 3 * 3600e3) {
      var ss = model.sections.filter(function (x) { return x.id === savedAct.id; })[0];
      if (ss) {
        var sp = SSCore.project(lineOf(ss), p);
        if (sp.d < 100 && sp.s > 0 && sp.s < sp.len - 50) { tracker.adopt(ss, savedAct.t0, sp.s / 1000, savedAct.approx); savedAct = null; $("res").hidden = true; return; }
      }
    }
    savedAct = null;
    var s = tracker.recover(p, now, prev, lineOf);
    if (s) {
      $("res").hidden = true;
      say("Навлизате в зона за средна скорост " + s.from + " – " + s.to + (s.limit == null ? "" : ". Ограничение " + s.limit) + ".", true);
    }
  }
  function saveAct(t) {
    var a = tracker.active;
    if (a) store.set("act", { id: a.sec.id, t0: a.t0, approx: !!a.approx, seen: t });
    else if (savedId) store.set("act", null);
    savedId = a ? a.sec.id : null;
  }

  function onFix(fix) {
    var g = $("gps"), previous = tracker.last;
    if (!Number.isFinite(fix.lat) || Math.abs(fix.lat) > 90 || !Number.isFinite(fix.lon) || Math.abs(fix.lon) > 180 ||
        !Number.isFinite(fix.t) || !Number.isFinite(fix.acc) || fix.acc < 0 || fix.acc > 100) {
      g.textContent = Number.isFinite(fix.acc) && fix.acc > 100 ? "GPS ±" + r0(fix.acc) + " м · неточен" : "GPS: невалидна позиция";
      g.className = "chip bad"; return;
    }
    if (previous && fix.t <= previous.t) return;
    if (!demoTimer && Date.now() - fix.t > 5000) { g.textContent = "GPS: остаряла позиция"; g.className = "chip bad"; return; }
    if (previous && !demoTimer && SSCore.dist(previous.p, [fix.lat, fix.lon]) > 90 * ((fix.t - previous.t) / 1000) + fix.acc + (lastFix ? lastFix.acc : 0)) {
      g.textContent = "GPS: скок в позицията"; g.className = "chip bad"; return;
    }
    if (!Number.isFinite(fix.speed) || fix.speed < 0) fix.speed = null;
    // Anchor repeated slow fixes to one GPS reading so jitter cannot accumulate as travel.
    if (fix.speed === null || fix.speed < 0.4) {
      var recent = lastFix && fix.t > lastFix.t && fix.t - lastFix.t <= 5000;
      var anchor = recent && lastFix.restAnchor;
      if (!anchor && recent && lastFix.speed === null && lastFix.acc <= 20) anchor = lastFix;
      var within = anchor && SSCore.dist([fix.lat, fix.lon], [anchor.lat, anchor.lon]) <=
        Math.max(2, Math.min(20, Math.max(anchor.acc, fix.acc)));
      if (within && fix.acc >= anchor.acc) {
        fix.lat = anchor.lat; fix.lon = anchor.lon;
      }
      if (within || fix.speed !== null) {
        fix.speed = 0;
        fix.restAnchor = within && fix.acc >= anchor.acc ? anchor :
          {lat:fix.lat, lon:fix.lon, acc:fix.acc};
      }
    }
    lastFix = fix; lastRecv = Date.now();
    var evs = tracker.feed(fix);
    evs.forEach(onEvent);
    if (!tracker.active && !demoTimer) recover(fix, previous);
    if (!demoTimer) saveAct(fix.t);
    if (!demoTimer && store.get("run", 0) && Date.now() - store.get("run", 0) > 60e3) store.set("run", Date.now());
    if (cfg.cams) camWatch.cams = (window.SS_CAMS||[]).concat(window.euCamerasIn(fix.lon-.06,fix.lat-.015,fix.lon+.06,fix.lat+.015));
    if (cfg.cams) camWatch.feed({ p: [fix.lat, fix.lon], t: fix.t, speed: tracker.speed, heading: fix.heading }).forEach(onCam);
    render(fix.t);
    roadLimit(fix);
    var snap = window.SSNav ? SSNav.onFix(fix) : null;
    if (window.SSMap) SSMap.onFix(fix, snap);
    var g = $("gps");
    g.textContent = "GPS ±" + r0(fix.acc || 0) + " м";
    g.className = "chip " + ((fix.acc || 0) <= 30 ? "ok" : (fix.acc || 0) > 100 ? "bad" : "");
  }
  function followTravel() {
    cfg.headUp = true; $("headUp").checked = true; store.set("cfg", cfg);
    if (window.SSMap) SSMap.follow();
  }
  function start() {
    unlockAudio();
    followTravel();
    if (!("geolocation" in navigator)) { toast("Устройството няма GPS достъп."); return; }
    if (!window.isSecureContext) toast("GPS изисква HTTPS адрес.");
    watchId = navigator.geolocation.watchPosition(function (pos) {
      var c = pos.coords;
      onFix({ lat: c.latitude, lon: c.longitude, t: pos.timestamp || Date.now(), speed: c.speed, acc: c.accuracy, heading: c.heading });
    }, function (err) {
      var g = $("gps"); g.className = "chip bad";
      g.textContent = err.code === 1 ? "GPS: отказан" : "GPS: няма сигнал";
      if (err.code === 1) toast("Разреши достъп до местоположението в настройките на браузъра.");
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    keepAwake();
    $("go").textContent = "Стоп"; $("go").classList.add("on");
    $("idle").hidden = !!tracker.active; $("nearest").textContent = "Търся GPS сигнал…";
  }
  function stop() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null; stopDemo(); hush();
    if (wake) { try { wake.release(); } catch (e) { } wake = null; }
    $("go").textContent = "Старт"; $("go").classList.remove("on");
    $("gps").textContent = "GPS: изкл."; $("gps").className = "chip";
  }
  function keepAwake() {
    if (!("wakeLock" in navigator)) return;
    navigator.wakeLock.request("screen").then(function (w) { wake = w; }).catch(function () { });
  }
  // без фонов режим: извън екрана гласът млъква и GPS спира; при връщане следенето продължава
  var resumeGps = false;
  function hush() {
    try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { }
    try { if (ac && ac.state === "running") ac.suspend(); } catch (e) { }
  }
  function toBackground() {
    resumeGps = resumeGps || watchId != null;
    if (watchId != null || demoTimer) stop();
    hush(); wake = null;
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") { toBackground(); return; }
    applyTheme();
    if (resumeGps) { resumeGps = false; start(); }
  });
  window.addEventListener("pagehide", toBackground);

  // тъмен режим след залез и до изгрев (по последната позиция или центъра на картата)
  var dark = null;
  // фон: автоматично по залез/изгрев, или ръчно светъл/тъмен (от отметката слънце/луна или от настройките)
  var THEMES = { auto: "автоматичен (по залез и изгрев)", light: "светъл", dark: "тъмен" };
  function applyTheme() {
    var p = lastFix ? [lastFix.lat, lastFix.lon] : (window.SSMap && SSMap.center()) || [42.7, 23.32];
    var d = cfg.theme === "dark" ? true : cfg.theme === "light" ? false : SSCore.sunAlt(p[0], p[1], Date.now()) < -0.833;
    if (d === dark) return;
    dark = d;
    var toggle = $("themeToggle");
    toggle.title = d ? "Светла тема" : "Тъмна тема";
    toggle.setAttribute("aria-label", toggle.title);
    document.documentElement.classList.toggle("dark", d);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = d ? "#1e2740" : "#ffffff";
    if (window.SSMap && SSMap.setTheme) SSMap.setTheme(d);
  }
  applyTheme();
  setInterval(applyTheme, 60000);
  function setTheme(t) { cfg.theme = t; store.set("cfg", cfg); $("themeSel").value = t; applyTheme(); toast("Фон: " + THEMES[t]); }
  $("themeSel").value = cfg.theme;
  $("themeSel").onchange = function () { setTheme(this.value); };
  $("themeToggle").onclick = function () { setTheme(dark ? "light" : "dark"); };

  // ---------- точни рамки ----------
  function osmChip() {
    var n = 0, total = 0, k;
    for (k in model.points) { total++; if (model.points[k].src !== "approx") n++; }
    var c = $("osm"); c.textContent = "Точни " + n + "/" + total;
    c.className = "chip" + (n === total ? " ok" : "");
  }

  // ---------- изглед ----------
  function fmtMin(m) { var mm = Math.floor(m), ss = Math.round((m - mm) * 60); if (ss === 60) { mm++; ss = 0; } return mm + ":" + (ss < 10 ? "0" : "") + ss; }
  function render(t) {
    $("spd").textContent = tracker.last && tracker.speedValid && (demoTimer || Date.now() - tracker.last.t <= 3000) ? (tracker.speedEstimated ? "≈" : "") + r0(tracker.speed) : "–";
    var st = tracker.activeState(t);
    $("act").hidden = !st; $("idle").hidden = !!st || (!!tracker.last && !tracker.cands.length);
    // километражът свети в червено, когато средната в зоната е над лимита; оранжев кант при текуща скорост над лимита
    $("spdBox").classList.toggle("over", !!st && st.status === "over");
    $("spdBox").classList.toggle("fast", !!st && st.status !== "over" && st.sec.limit != null && tracker.speed > st.sec.limit);
    if (st) {
      var s = st.sec;
      $("aRoad").textContent = s.roadName + (s.upcoming ? " · предстояща" : "");
      $("aName").textContent = s.from + " → " + s.to;
      $("aLim").textContent = s.limit ?? "–";
      $("aBar").style.width = Math.min(100, st.trav / s.L * 100) + "%";
      $("aAvg").textContent = st.avg == null ? "–" : r0(st.avg);
      $("aAvgCell").className = "cell big " + st.status;
      $("act").className = "card" + (st.status === "over" ? " over" : "");
      var slow = st.status === "over" || (st.rec != null && r0(st.rec) < s.limit);
      $("aRecL").textContent = slow ? "Намали до" : "Изравняване";
      $("aRecCell").className = "cell" + (slow ? " slow" : "");
      $("aRec").textContent = st.rec == null || st.rec < 50 ? "–" : r0(st.rec);
      $("aRem").textContent = st.remaining.toFixed(1).replace(".", ",");
      $("aPred").textContent = r0(st.predicted);
      $("aTime").textContent = fmtMin(st.elapsedMin);
      var pa = model.points[s.fromKey].src, pb = model.points[s.toKey].src;
      $("aNote").textContent = tracker.active.approx ? "Началната рамка е пропусната: средната е изчислена приблизително." :
        (pa === "approx" || pb === "approx") ? "Приблизителни рамки: началото и краят може да се отчетат с 1–2 км разлика." : "";
    } else {
      if (tracker.cands.length) $("nearest").textContent = "Мина под рамка — определям посоката…";
    }
  }
  function renderList() {
    $("cnt").textContent = model.sections.length + " направления";
    $("upd").textContent = SS_DATA.updated.split("-").reverse().join(".");
    var tag = function (k) { var s = model.points[k].src; return "<span class='tag " + s + "'>" + (s === "approx" ? "≈" : s === "osm" ? "OSM" : s === "bgtoll" ? "НТУ" : "✓") + "</span>"; };
    $("list").innerHTML = model.sections.map(function (s) {
      return "<div><span>" + s.roadName + ": " + tag(s.fromKey) + " " + s.from + " → " + s.to + " " + tag(s.toKey) +
        (s.upcoming ? " <span class='tag u'>предстояща</span>" : "") + "</span><span class='mut'>" + s.L.toFixed(1).replace(".", ",") + " км" + (s.limit == null ? "" : " · " + s.limit) + "</span></div>";
    }).join("");
  }
  var tt;
  function toast(m) { var t = $("toast"); t.textContent = m; t.style.display = m ? "block" : "none"; clearTimeout(tt); if (!m) return; tt = setTimeout(function () { t.style.display = "none"; }, 3500); }
  function dialog(title, body, yes) {
    $("dlgT").textContent = title; $("dlgB").textContent = body; $("dlg").classList.add("show");
    $("dlgYes").onclick = function () { $("dlg").classList.remove("show"); yes(); };
    $("dlgNo").onclick = function () { $("dlg").classList.remove("show"); };
  }

  // ---------- демо: Трилистник → Опълченец → Чирпан, 20× ускорено ----------
  function demo() {
    stop(); unlockAudio(); keepAwake();
    tracker.reset();
    if (window.SSMap) SSMap.resetTrack();
    followTravel();
    var P = model.points, A = P["T:Трилистник"].p, B = P["T:Опълченец"].p, Cc = P["T:Чирпан"].p;
    var pre = [A[0] + (A[0] - B[0]) * 0.25, A[1] + (A[1] - B[1]) * 0.25], post = [Cc[0] + (Cc[0] - B[0]) * 0.25, Cc[1] + (Cc[1] - B[1]) * 0.25];
    // междинна точка встрани, така че дължината на пътя = официалната дължина на отсечката
    function bend(a, b, Lkm) {
      var s = SSCore.dist(a, b) / 1000, h = Math.sqrt(Math.max(Lkm * Lkm - s * s, 0)) / 2;
      var mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dy = b[0] - a[0], dx = (b[1] - a[1]) * Math.cos(mid[0] * Math.PI / 180), n = Math.hypot(dx, dy);
      return [mid[0] + (dx / n) * h / 111.2, mid[1] - (dy / n) * h / (111.2 * Math.cos(mid[0] * Math.PI / 180))];
    }
    var legs;
    if (window.SS_GEO && SS_GEO[6] && SS_GEO[7]) { // по реалния път: Трилистник → Опълченец → Чирпан
      legs = [[pre, A, 135]];
      [[6, 152], [7, 128]].forEach(function (x) {
        var pts = SSCore.decodePolyline(SS_GEO[x[0]]);
        for (var i = 1; i < pts.length; i++) legs.push([pts[i - 1], pts[i], x[1]]);
      });
      legs.push([Cc, post, 130]);
    } else {
      var m1 = bend(A, B, 22.021), m2 = bend(B, Cc, 13.419);
      legs = [[pre, A, 135], [A, m1, 152], [m1, B, 152], [B, m2, 128], [m2, Cc, 128], [Cc, post, 130]];
    }
    var li = 0, f = 0, t = Date.now();
    $("go").textContent = "Стоп"; $("go").classList.add("on");
    toast("Демо: симулирано пътуване по АМ „Тракия“");
    demoTimer = setInterval(function () {
      var L = legs[li]; if (!L) { stopDemo(); toast("Демото приключи."); return; }
      var rest = L[2] / 3.6, v = L[2]; // метри за 1 секунда; продължава през късите участъци
      while (L) {
        var m = SSCore.dist(L[0], L[1]) || 0.01, left = (1 - f) * m;
        if (rest < left) { f += rest / m; break; }
        rest -= left; f = 0; li++; L = legs[li];
      }
      t += 1000;
      if (!L) { L = legs[legs.length - 1]; f = 1; }
      onFix({ lat: L[0][0] + (L[1][0] - L[0][0]) * f, lon: L[0][1] + (L[1][1] - L[0][1]) * f, t: t, speed: v / 3.6 + (Math.random() - 0.5), acc: 5 });
    }, 50);
  }
  function stopDemo() {
    if (demoTimer) { clearInterval(demoTimer); demoTimer = null; tracker.reset(); lastFix = null;
      if (window.SSMap) SSMap.resetTrack();
      render(Date.now()); $("go").textContent = "Старт"; $("go").classList.remove("on"); }
  }

  // ---------- връзки ----------
  $("go").onclick = function () {
    if (watchId != null || demoTimer) { stop(); store.set("run", null); } else { start(); store.set("run", Date.now()); }
  };
  // UI trial only: no reporting requests, GPS access or persistent storage.
  $("reportBtn").onclick = function () { $("reportNotice").hidden = true; $("reportPanel").showModal(); };
  $("reportClose").onclick = function () { $("reportPanel").close(); };
  $("reportPanel").onclick = function (e) { if (e.target === this) this.close(); };
  document.querySelectorAll("[data-report]").forEach(function (button) {
    button.onclick = function () {
      $("reportPanel").close();
      $("reportMessage").textContent = "Тест: " + button.dataset.report + " — не се изпраща.";
      $("reportNotice").hidden = false;
    };
  });
  $("reportUndo").onclick = function () { $("reportNotice").hidden = true; toast("Тестовият сигнал е отменен."); };
  $("shareBtn").onclick = async function () {
    var url = "https://sredna-skorost.netlify.app/";
    if (navigator.share) {
      try { await navigator.share({ title: "Средна скорост", url: url }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); toast("Връзката е копирана."); }
    catch (e) { window.prompt("Копирай връзката към приложението:", url); }
  };
  $("setBtn").onclick = function () { $("sheet").classList.add("show"); };
  $("closeSet").onclick = function () { $("sheet").classList.remove("show"); };
  $("introOk").onclick = function () { $("intro").classList.remove("show"); store.set("intro", 1); unlockAudio(); };
  $("margin").value = String(cfg.margin); $("voice").checked = cfg.voice; $("beep").checked = cfg.beep; $("headUp").checked = cfg.headUp; $("camsOn").checked = cfg.cams;
  $("roadLimOn").checked = cfg.roadLim;
  $("roadLimOn").onchange = function () { cfg.roadLim = this.checked; store.set("cfg", cfg); if (!cfg.roadLim) { $("roadLim").hidden = true; $("spdBox").classList.remove("limover"); } };
  $("camsOn").onchange = function () { cfg.cams = this.checked; store.set("cfg", cfg); if (window.SSMap) SSMap.refresh(); };
  $("headUp").onchange = function () { cfg.headUp = this.checked; store.set("cfg", cfg); if (window.SSMap) SSMap.recenter(); };
  $("margin").onchange = function () { cfg.margin = +this.value; tracker.margin = cfg.margin; store.set("cfg", cfg); };
  $("voice").onchange = function () { cfg.voice = this.checked; store.set("cfg", cfg); };
  $("beep").onchange = function () { cfg.beep = this.checked; store.set("cfg", cfg); };
  $("clrBtn").onclick = function () { dialog("Изтриване на калибрациите", "Ще бъдат изтрити " + Object.keys(manual).length + " ръчно записани рамки.", function () { manual = {}; store.set("manual", manual); rebuild(); }); };
  $("demoBtn").onclick = function () { $("sheet").classList.remove("show"); demo(); };
  $("testVoice").onclick = function () { unlockAudio(); beep(1); say("След 500 метра завийте надясно. Начало на отсечка Чирпан – Памукчии, ограничение 140.", true); };
  $("voiceSel").onchange = function () { cfg.voiceName = this.value || null; store.set("cfg", cfg); say("Здравейте. Това е гласът за навигация.", true); };
  loadVoices();
  $("helpBtn").onclick = function () { $("sheet").classList.remove("show"); $("intro").classList.add("show"); };
  if (!store.get("intro", 0)) { $("intro").classList.add("show"); }

  window.SSApp = { model: function () { return model; }, tracker: function () { return tracker; }, cfg: cfg, toast: toast, say: say,
    weatherPosition: function () { return watchId != null && !demoTimer && lastFix && Date.now()-lastFix.t < 30000 ? [lastFix.lon,lastFix.lat] : null; },
    mapCenter: function () { return window.SSMap ? SSMap.center() : null; },
    isDark: function () { return !!dark; },
    ensureRunning: function () { if (watchId == null && !demoTimer) start(); },
    render: function () { render(Date.now()); } };
  rebuild();
  var last = store.get("last", null);
  if (last && Date.now() - last.t < 6 * 3600e3) {
    var res = $("res"); res.hidden = false; res.className = "card result" + (last.limit != null && last.avg > last.limit ? " over" : "");
    res.innerHTML = "<h2>Последна отсечка</h2>" + last.road + " · " + last.name + ": <b>" + r0(last.avg) + " км/ч</b>";
  }
  if (/demo/.test(location.hash)) demo();
  else if (Date.now() - (store.get("run", 0) || 0) < 30 * 60e3) {
    // следенето беше включено преди презареждането: продължава само, ако GPS вече е разрешен
    try {
      navigator.permissions.query({ name: "geolocation" }).then(function (r) { if (r.state === "granted" && watchId == null) start(); }).catch(function () { });
    } catch (e) { }
  }
})();
