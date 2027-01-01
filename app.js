(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  // ---------- нова версия: ако телефонът е запазил стара, презарежда се автоматично ----------
  var APP_VERSION = "2026.12.30-13";
  try {
    fetch("version.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.v && j.v !== APP_VERSION && sessionStorage.getItem("ss_reload") !== j.v) {
        sessionStorage.setItem("ss_reload", j.v);
        location.replace(location.pathname + "?v=" + encodeURIComponent(j.v) + location.hash);
      }
    }).catch(function () { });
  } catch (e) { }
  if (navigator.serviceWorker) addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () { }); });
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem("ss_" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem("ss_" + k, JSON.stringify(v)); } catch (e) { } }
  };
  var cfg = Object.assign({ margin: 3, voice: true, beep: true, silentSound: false, headUp: true, cams: true, roadLim: true, sofia3d: false, theme: "auto" }, store.get("cfg", {}));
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
      tracker = new SSCore.Tracker(model, { margin: +cfg.margin, lineOf: lineOf });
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
  var previousAudioType = null;
  // iPhone заглушава сигналите в безшумен режим, освен ако ги обявим за възпроизвеждане (тогава музиката от друго приложение спира)
  function applySilentSound() {
    if (!cfg.silentSound) { restoreAudioSession(); return; }
    try {
      var session = navigator.audioSession;
      if (!session) return;
      var previous = session.type || "auto";
      if (previous === "playback") return;
      session.type = "playback";
      previousAudioType = previous;
    } catch (e) { }
  }
  function restoreAudioSession() {
    if (!previousAudioType) return;
    try {
      var session = navigator.audioSession;
      if (session && session.type === "playback") session.type = previousAudioType;
      previousAudioType = null;
    } catch (e) { }
  }
  function unlockAudio() {
    applySilentSound();
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch (e) { }
    // iOS/Android пускат гласа само ако първото изговаряне е при докосване
    try { if (!primed && window.speechSynthesis) { primed = true; var u = new SpeechSynthesisUtterance(" "); u.volume = 0; u.lang = "bg-BG"; speechSynthesis.speak(u); } } catch (e) { }
    loadVoices();
    var en = englishVoice();
    if (!en && useBuiltin() && window.SSTTS) SSTTS.preload().catch(function () { });
  }
  // ---------- гласове ----------
  // „builtin“ = вграденият български глас; използва се и когато телефонът няма български глас
  function hasBg() { return voices.some(function (v) { return /^bg/i.test(v.lang); }); }
  function isEnglish(lang) { return /^en(?:[-_]|$)/i.test(lang || ""); }
  function useBuiltin() { return !!window.SSTTS && (cfg.voiceName === "builtin" || (!cfg.voiceName && !hasBg()) || !window.speechSynthesis); }
  var voices = [];
  function loadVoices() {
    if (!window.speechSynthesis) return;
    try { voices = speechSynthesis.getVoices() || []; } catch (e) { voices = []; }
    var sel = $("voiceSel"); if (!sel) return;
    var bg = voices.filter(function (v) { return /^bg/i.test(v.lang); }), others = voices.filter(function (v) { return !/^bg/i.test(v.lang); });
    sel.innerHTML = (window.SSTTS ? "<option value='builtin'>Вграден български глас</option>" : bg.length ? "" : "<option value=''>Няма български глас</option>") +
      "<option value='english'>English · английски глас</option>" + bg.concat(others).map(function (v) { return "<option value='" + v.name.replace(/'/g, "&#39;") + "'>" + v.name + " (" + v.lang + ")</option>"; }).join("");
    var cur = pickVoice(); sel.value = cfg.voiceName === "english" ? "english" : useBuiltin() ? "builtin" : cur ? cur.name : "";
    $("voiceNote").hidden = bg.length > 0 || englishVoice();
  }
  function pickVoice() {
    var bg = voices.filter(function (v) { return /^bg/i.test(v.lang); });
    var chosen = cfg.voiceName && cfg.voiceName !== "builtin" && voices.filter(function (v) { return v.name === cfg.voiceName; })[0];
    if (cfg.voiceName === "english" || (!chosen && (isEnglish(cfg.voiceLang) || (!bg.length && !useBuiltin())))) {
      var english = voices.filter(function(v){ return isEnglish(v.lang); });
      return english.find(function(v){ return /zira/i.test(v.name); }) || english[0] || null;
    }
    return chosen || bg.filter(function (v) { return v.localService; })[0] || bg[0] || null;
  }
  if (window.speechSynthesis) try { speechSynthesis.onvoiceschanged = loadVoices; } catch (e) { }
  // iOS спира звука при обаждане или Siri и го пуска пак само след докосване или изрично искане
  function resumeAudio() { return ac && ac.state !== "running" ? ac.resume().catch(function () { }) : null; }
  function beep(n, retried) {
    if (!cfg.beep || !ac) return;
    if (ac.state !== "running") {
      var asked = Date.now();
      if (!retried) resumeAudio().then(function () { if (Date.now() - asked < 1000) beep(n, true); });
      return;
    }
    for (var i = 0; i < (n || 2); i++) {
      var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * 0.28;
      o.frequency.value = 1150; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2); o.start(t); o.stop(t + 0.22);
    }
  }
  function englishVoice() {
    var v = pickVoice();
    return cfg.voiceName !== "builtin" && (cfg.voiceName === "english" || isEnglish(v ? v.lang : cfg.voiceLang) || (!v && !useBuiltin()));
  }
  function say(text, urgent, english) {
    if (!cfg.voice || document.hidden) return;
    if (!voices.length) loadVoices();
    var en = englishVoice();
    if (!en && useBuiltin() && window.SSTTS) {
      SSTTS.speak(text, urgent, ac).catch(function () { toast("Вграденият глас не се зареди."); });
      return;
    }
    if (!window.speechSynthesis || (en && !english)) return;
    try {
      if (urgent) speechSynthesis.cancel();
      if (!voices.length) loadVoices();
      var u = new SpeechSynthesisUtterance(en ? english.replace(/(?:km|км)\s*\/\s*(?:h|ч)(?![a-zа-я])/gi, " kilometers per hour").replace(/\s*\/\s*/g, ", ").replace(/[А-Яа-я]/g, latinLetter) : text), v = pickVoice();
      u.lang = v ? v.lang.replace(/_/g,"-") : en ? "en-US" : "bg-BG"; u.rate = 1.0;
      if (v) u.voice = v;
      if (speechSynthesis.paused) speechSynthesis.resume();
      speechSynthesis.speak(u);
    } catch (e) { }
  }
  function latinLetter(ch) {
    var letters = "a b v g d e zh z i y k l m n o p r s t u f h ts ch sh sht a y yu ya".split(" ");
    var value = letters["абвгдежзийклмнопрстуфхцчшщъьюя".indexOf(ch.toLowerCase())];
    return value == null ? ch : ch === ch.toUpperCase() ? value[0].toUpperCase()+value.slice(1) : value;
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
    var sectionLimit = s && s.limit != null ? " The average speed limit is " + s.limit + " kilometers per hour." : "";
    if (e.type === "approach") {
      say("Внимание, " + (e.approx ? "наближавате" : "след " + kmText(e.dist) + " навлизате в") + " зона за средна скорост " + nm + (s.limit == null ? "" : ". Лимит за средната скорост " + s.limit) + (s.upcoming ? ". Зоната още не е въведена." : "."), false, (e.approx ? "Approaching" : "In " + SSNavCore.distSpeech(e.dist,true) + ", entering") + " an average speed zone. " + nm + "." + sectionLimit + (s.upcoming ? " This zone is not yet active." : ""));
    } else if (e.type === "enter") {
      say("Навлизате в зона за средна скорост " + nm + ". Дължина " + String(Math.round(s.L * 10) / 10).replace(".", ",") + " километра" + (s.limit == null ? "" : ", лимит за средната скорост " + s.limit) + ".", true, "Entering an average speed zone. " + nm + ". Section length " + (Math.round(s.L*10)/10) + " kilometers." + sectionLimit);
    } else if (e.type === "over") {
      beep(3);
      say("Превишавате средната скорост. Средна " + r0(e.avg) + " при лимит за средната скорост " + s.limit + "." +
        (e.rec != null && e.rec >= 50 ? " Препоръчителна средна скорост до края " + r0(e.rec) + " километра в час." : ""), true, "Your average speed is " + (r0(e.avg-s.limit) > 0 ? r0(e.avg-s.limit) + " kilometers per hour over the limit." : "above the limit.") + " Please slow down." + (e.rec >= 50 ? " Recommended average for the remaining distance: " + r0(e.rec) + " kilometers per hour." : ""));
    } else if (e.type === "back") {
      say("Средната скорост вече е под ограничението.", false, "Your average speed is back within the limit.");
    } else if (e.type === "finish") {
      if (e.over) beep(2);
      say("Напускате зоната за средна скорост. Вашата средна скорост е " + r0(e.avg) + (e.over ? ", над ограничението " + s.limit + "." : s.limit == null ? "." : ", в рамките на ограничението."), true, "Leaving the average speed zone. Your average speed was " + r0(e.avg) + " kilometers per hour." + (e.over ? " Above the section limit of " + s.limit + "." : s.limit == null ? "" : " Within the limit."));
    } else if (e.type === "abort") {
      say("Напускате зоната за средна скорост " + nm + ".", false, "Leaving the average speed zone. " + nm + ".");
      toast("Излязохте от отсечката " + nm);
    }
  }

  // ---------- стационарни камери ----------
  function onCam(e) {
    var lim = e.cam[2];
    if (e.type === "cam") {
      say("Камера за скорост след " + kmText(Math.max(100, e.dist)) + "." + (lim ? " Ограничение " + lim + "." : ""), false, "Speed camera in " + SSNavCore.distSpeech(Math.max(100,e.dist),true) + "." + (lim ? " Speed limit " + lim + " kilometers per hour." : ""));
    } else if (e.type === "camOver") {
      beep(2); say("Намалете. Ограничение " + lim + ".", true, "Slow down. Speed camera limit " + lim + " kilometers per hour.");
    }
  }

  // Камерата пред нас: иконка и разстояние над скоростомера, докато я подминем.
  function showCam() {
    var a = cfg.cams && camWatch.ahead;
    $("camNear").hidden = !a; if (!a) return;
    $("camDist").textContent = Math.max(10, Math.round(a.dist / 10) * 10) + " м";
    $("camNear").style.setProperty("--left", a.dist / 8 + "%"); // пръстенът е пълен на 800 м
  }

  // ---------- ограничение на пътя ----------
  // Едно известие при навлизане над текущия лимит; цветът следва всяко валидно показание.
  var warnedRoadLimit = null;
  function clearRoadWarning() {
    warnedRoadLimit = null;
    $("roadLim").hidden = $("camNear").hidden = true;
    if (window.SSRoadLim) SSRoadLim.reset();
    $("spdBox").classList.remove("limover");
  }
  function roadLimit(fix) {
    var box = $("roadLim"), lim = cfg.roadLim && window.SSRoadLim ? SSRoadLim.feed([fix.lat, fix.lon], fix.heading, tracker.speed, window.SSMap && SSMap.roadArea, function () {
      if (lastFix && (demoTimer || (watchId != null && Date.now() - lastFix.t <= 3000))) roadLimit(lastFix);
    }) : null;
    box.hidden = !lim; if (lim) box.textContent = lim;
    var speed = r0(tracker.speed);
    var over = !!lim && tracker.speedValid && (demoTimer || Date.now() - fix.t <= 3000) && speed > lim;
    $("spdBox").classList.toggle("limover", !!over);
    if (!over) { warnedRoadLimit = null; return; }
    if (warnedRoadLimit === lim) return;
    warnedRoadLimit = lim;
    var message = "Скорост " + speed + " км/ч при ограничение " + lim + " км/ч. Намалете.";
    beep(1);
    say(message, true, "Please slow down. The road speed limit is " + lim + " kilometers per hour. Your speed is " + speed + " kilometers per hour.");
  }

  // ---------- позиция ----------
  // без нов сигнал над 3 с – знак „няма сигнал“; стрелката не продължава с измислена скорост
  setInterval(function () {
    if (watchId != null && lastFix && Date.now() - lastFix.t > 3000) { var g = $("gps"); g.textContent = "GPS: няма сигнал"; g.className = "chip bad"; $("spd").textContent = "–"; clearRoadWarning();
      // iOS понякога спира да подава позиция: след 15 с без сигнал я искаме наново
      if (Date.now() - Math.max(lastFix.t, watchedAt) > 15000) { navigator.geolocation.clearWatch(watchId); watchGps(); } }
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
        if (sp.d < 100 && sp.s > 0 && sp.s < sp.len - 50) { tracker.adopt(ss, savedAct.t0, sp.s / 1000, savedAct.approx); savedAct = null; return; }
      }
    }
    savedAct = null;
    var s = tracker.recover(p, now, prev, lineOf);
    if (s) {
      say("Навлизате в зона за средна скорост " + s.from + " – " + s.to + (s.limit == null ? "" : ". Лимит за средната скорост " + s.limit) + ".", true, "Entering an average speed zone. " + s.from + " to " + s.to + "." + (s.limit == null ? "" : " Average speed limit " + s.limit + " kilometers per hour."));
    }
  }
  function saveAct(t) {
    var a = tracker.active;
    if (a) store.set("act", { id: a.sec.id, t0: a.t0, approx: !!a.approx, seen: t });
    else if (savedId) store.set("act", null);
    savedId = a ? a.sec.id : null;
  }

  var steady = new SSCore.Steady();
  function onFix(fix) {
    var g = $("gps"), previous = tracker.last;
    if (!Number.isFinite(fix.lat) || Math.abs(fix.lat) > 90 || !Number.isFinite(fix.lon) || Math.abs(fix.lon) > 180 ||
        !Number.isFinite(fix.t) || !Number.isFinite(fix.acc) || fix.acc < 0 || fix.acc > 100) {
      g.textContent = Number.isFinite(fix.acc) && fix.acc > 100 ? "GPS ±" + r0(fix.acc) + " м · неточен" : "GPS: невалидна позиция";
      g.className = "chip bad"; return;
    }
    if (previous && fix.t <= previous.t) return;
    if (!demoTimer && Date.now() - fix.t > 3000) { g.textContent = "GPS: остаряла позиция"; g.className = "chip bad"; return; }
    if (previous && !demoTimer && SSCore.dist(previous.p, [fix.lat, fix.lon]) > 90 * ((fix.t - previous.t) / 1000) + fix.acc + (lastFix ? lastFix.acc : 0)) {
      g.textContent = "GPS: скок в позицията"; g.className = "chip bad"; return;
    }
    if (!Number.isFinite(fix.speed) || fix.speed < 0) fix.speed = null;
    // Anchor repeated slow fixes to one GPS reading so jitter cannot accumulate as travel.
    if (fix.speed === null || fix.speed < 0.4) {
      var recent = lastFix && fix.t > lastFix.t && fix.t - lastFix.t <= 5000;
      var anchor = recent && lastFix.restAnchor;
      if (!anchor && recent && fix.t - lastFix.t >= 500 && lastFix.speed === null && lastFix.acc <= 20) anchor = lastFix;
      var offset = anchor && SSCore.dist([fix.lat, fix.lon], [anchor.lat, anchor.lon]);
      var within = anchor && offset <= Math.max(2, Math.min(20, Math.max(anchor.acc, fix.acc)));
      if (within || fix.speed !== null) {
        // Не задържаме завинаги първата точка при еднаква отчетена точност.
        var hold = anchor && fix.acc >= anchor.acc && (within || (fix.acc > anchor.acc && offset <= fix.acc));
        if (hold && offset > 2 && fix.acc <= 20 && fix.acc <= anchor.acc + 2) {
          var candidate = lastFix.restCandidate;
          if (!candidate || SSCore.dist(candidate.p, [fix.lat, fix.lon]) > 2) {
            candidate = {p:[fix.lat, fix.lon], t:fix.t, count:1};
          } else candidate.count++;
          if (candidate.count >= 3 && fix.t - candidate.t >= 2000) hold = false;
          else fix.restCandidate = candidate;
        }
        if (hold) { fix.lat = anchor.lat; fix.lon = anchor.lon; }
        fix.speed = 0;
        fix.restAnchor = hold ? anchor :
          {lat:fix.lat, lon:fix.lon, acc:fix.acc};
      }
    }
    lastFix = fix;
    window.SSWeather?.refreshPosition?.();
    if (window.SSReports && !demoTimer && watchId != null) window.SSReports.update(fix);
    var evs = tracker.feed(fix);
    evs.forEach(onEvent);
    if (!tracker.active && !demoTimer) recover(fix, previous);
    if (!demoTimer) saveAct(fix.t);
    if (!demoTimer && store.get("run", 0) && Date.now() - store.get("run", 0) > 60e3) store.set("run", Date.now());
    if (cfg.cams) camWatch.cams = (window.SS_CAMS||[]).concat(window.euCamerasIn(fix.lon-.06,fix.lat-.015,fix.lon+.06,fix.lat+.015));
    if (cfg.cams) camWatch.feed({ p: [fix.lat, fix.lon], t: fix.t, speed: tracker.speed, heading: fix.heading }).forEach(onCam);
    showCam();
    render(fix.t);
    roadLimit(fix);
    if (!demoTimer && cfg.voice && englishVoice() && window.SSWeather && SSWeather.announceAt) SSWeather.announceAt([fix.lon,fix.lat]);
    var shown = demoTimer ? fix : steady.feed(fix), snap = window.SSNav ? SSNav.onFix(shown) : null;
    if (window.SSMap) SSMap.onFix(shown, snap);
    var g = $("gps");
    g.textContent = "GPS ±" + r0(fix.acc || 0) + " м";
    g.className = "chip " + ((fix.acc || 0) <= 30 ? "ok" : (fix.acc || 0) > 100 ? "bad" : "");
  }
  function followTravel() {
    cfg.headUp = true; $("headUp").checked = true; store.set("cfg", cfg);
    if (window.SSMap) SSMap.follow();
  }
  // След връщане в приложението картата остава там, където е била оставена.
  function start(resumed) {
    unlockAudio();
    loadRoadCountries();
    if (resumed !== true) followTravel();
    if (!("geolocation" in navigator)) { toast("Устройството няма GPS достъп."); return; }
    if (!window.isSecureContext) toast("GPS изисква HTTPS адрес.");
    watchGps();
    keepAwake();
    $("go").textContent = "Стоп"; $("go").classList.add("on");
    $("idle").hidden = !!tracker.active; $("nearest").textContent = "Търся GPS сигнал…";
  }
  var watchedAt = 0;
  function watchGps(again) {
    watchedAt = Date.now();
    var id = watchId = navigator.geolocation.watchPosition(function (pos) {
      var c = pos.coords;
      onFix({ lat: c.latitude, lon: c.longitude, t: pos.timestamp, speed: c.speed, acc: c.accuracy, heading: c.heading,
        altitude: Number.isFinite(c.altitudeAccuracy) && c.altitudeAccuracy <= 50 ? c.altitude : null });
    }, function (err) {
      if (id !== watchId) return;
      var g = $("gps");
      if (err.code === 1) {
        // iPhone понякога отказва веднага, въпреки че достъпът е разрешен: втори опит, после упътване
        navigator.geolocation.clearWatch(id);
        if (!again) { setTimeout(function () { if (watchId === id) watchGps(true); }, 1000); return; }
        stop(); store.set("run", null);
        $("nearest").textContent = "Натисни „Старт“, за да започне следенето.";
        var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        $("gpsHelpIos").hidden = !ios; $("gpsHelpOther").hidden = ios;
        if (!$("gpsHelp").open) $("gpsHelp").showModal();
      }
      g.className = "chip bad";
      g.textContent = err.code === 1 ? "GPS: отказан" : "GPS: няма сигнал";
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  }
  function stop() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null; window.SSWeather?.refreshPosition?.(); window.SSReports?.stop(); clearRoadWarning(); stopDemo(); hush();
    if (wake) { var held = wake; wake = null; try { held.release(); } catch (e) { } }
    $("go").textContent = "Старт"; $("go").classList.remove("on");
    $("gps").textContent = "GPS: изкл."; $("gps").className = "chip";
  }
  function keepAwake() {
    if (!("wakeLock" in navigator)) return;
    navigator.wakeLock.request("screen").then(function (w) {
      if (watchId == null && !demoTimer) { w.release(); return; }
      wake = w;
      // телефонът може сам да отнеме будния екран по време на път
      w.addEventListener("release", function () { if (wake === w && !document.hidden) keepAwake(); });
    }).catch(function () { });
  }
  // без фонов режим: извън екрана гласът млъква и GPS спира; при връщане следенето продължава
  var resumeGps = false;
  function hush() {
    try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { }
    try { if (ac && ac.state === "running") ac.suspend(); } catch (e) { }
    restoreAudioSession();
  }
  function toBackground() {
    resumeGps = resumeGps || watchId != null;
    if (watchId != null || demoTimer) stop();
    hush(); wake = null;
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") { toBackground(); return; }
    applyTheme();
    if (resumeGps) { resumeGps = false; start(true); }
  });
  window.addEventListener("pagehide", toBackground);
  document.addEventListener("touchend", function () { if (watchId != null) resumeAudio(); }, { capture: true, passive: true });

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
  function render(t) {
    $("spd").textContent = tracker.last && tracker.speedValid && (demoTimer || Date.now() - tracker.last.t <= 3000) ? (tracker.speedEstimated ? "≈" : "") + r0(tracker.speed) : "–";
    var st = tracker.activeState(t);
    $("act").hidden = !st; $("idle").hidden = !!st || (!!tracker.last && !tracker.cands.length);
    if (st) {
      var s = st.sec;
      $("aName").textContent = s.roadName + " · " + s.from + " → " + s.to + (s.upcoming ? " · предстояща" : "");
      $("aBar").style.width = Math.min(100, st.trav / s.L * 100) + "%";
      $("aAvg").textContent = st.avg == null ? "–" : r0(st.avg);
      $("aAvgCell").className = "cell big " + st.status;
      $("act").className = "card" + (st.status === "over" ? " over" : "");
      var recommend = s.limit != null && r0(st.avg) > s.limit && st.rec >= 50;
      $("aRecCell").className = recommend ? "cell slow" : "cell";
      $("aRec").textContent = recommend ? r0(st.rec) : "–";
      $("aRem").textContent = st.remaining.toFixed(1).replace(".", ",");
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
    if (demoTimer) { clearInterval(demoTimer); demoTimer = null; clearRoadWarning(); tracker.reset(); lastFix = null;
      if (window.SSMap) SSMap.resetTrack();
      render(Date.now()); $("go").textContent = "Старт"; $("go").classList.remove("on"); }
  }

  // ---------- връзки ----------
  $("go").onclick = function () {
    if (watchId != null || demoTimer) { stop(); store.set("run", null); } else { start(); store.set("run", Date.now()); }
  };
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
  $("roadLimOn").onchange = function () { cfg.roadLim = this.checked; store.set("cfg", cfg); if (!cfg.roadLim) { $("roadLim").hidden = true; clearRoadWarning(); } };
  $("camsOn").onchange = function () { cfg.cams = this.checked; store.set("cfg", cfg); showCam(); if (window.SSMap) SSMap.refresh(); };
  $("sofia3d").checked = cfg.sofia3d;
  $("sofia3d").onchange = function () { cfg.sofia3d = this.checked; store.set("cfg", cfg); if (window.SSMap) SSMap.setSofia(cfg.sofia3d); };
  $("headUp").onchange = function () { cfg.headUp = this.checked; store.set("cfg", cfg); if (window.SSMap) SSMap.recenter(); };
  $("margin").onchange = function () { cfg.margin = +this.value; tracker.margin = cfg.margin; store.set("cfg", cfg); };
  $("voice").onchange = function () { cfg.voice = this.checked; store.set("cfg", cfg); };
  // На Android сигналите са на силата за мултимедия и безшумният режим не ги спира: няма какво да се превключва
  var android = /Android/.test(navigator.userAgent), canSilent = !android && "audioSession" in navigator;
  $("silentSound").checked = cfg.silentSound; $("silentSound").hidden = !canSilent;
  $("silentState").hidden = canSilent; $("silentState").textContent = canSilent ? "" : android ? "включено" : "не се поддържа";
  $("silentNote").textContent = android ? "На Android сигналите се чуват и в безшумен режим. Силата им е тази за мултимедия. Режим „Не безпокойте“ може да ги спре."
    : canSilent ? "Когато е включено, музиката от друго приложение може да спре, докато следенето работи."
      : "Браузърът не позволява тази настройка. На iPhone е нужна iOS 16.4 или по-нова.";
  $("silentSound").onchange = function () { cfg.silentSound = this.checked; store.set("cfg", cfg); applySilentSound(); };
  $("beep").onchange = function () { cfg.beep = this.checked; store.set("cfg", cfg); };
  $("clrBtn").onclick = function () { dialog("Изтриване на калибрациите", "Ще бъдат изтрити " + Object.keys(manual).length + " ръчно записани рамки.", function () { manual = {}; store.set("manual", manual); rebuild(); }); };
  $("demoBtn").onclick = function () { $("sheet").classList.remove("show"); demo(); };
  $("testVoice").onclick = function () { unlockAudio(); beep(1); say("След 500 метра завийте надясно. Начало на отсечка Чирпан – Памукчии, ограничение 140.", true, "In five hundred meters, turn right. Entering an average speed zone. Average speed limit one hundred and forty kilometers per hour."); };
  $("voiceSel").onchange = function () { cfg.voiceName = this.value || null; cfg.voiceLang = this.value === "english" ? "en-US" : (voices.find(v=>v.name===this.value)||{}).lang || ""; store.set("cfg", cfg); loadVoices(); say("Здравейте. Това е гласът за навигация.", true, "Hello. This is your navigation voice."); };
  loadVoices();
  $("helpBtn").onclick = function () { $("sheet").classList.remove("show"); $("intro").classList.add("show"); };
  if (!store.get("intro", 0)) { $("intro").classList.add("show"); }

  // Country borders for the speed limits abroad: after the map, with GPS, or 8 s after the start.
  function loadRoadCountries() {
    var link = $("roadCountries"), script = document.createElement("script");
    if (!link || link.dataset.asked) return;
    link.dataset.asked = "1";
    script.src = link.href;
    script.onerror = function () { delete link.dataset.asked; setTimeout(loadRoadCountries, 15000); };
    document.head.append(script);
  }
  setTimeout(loadRoadCountries, 8000);

  window.SSApp = { model: function () { return model; }, tracker: function () { return tracker; }, cfg: cfg, toast: toast, say: say,
    weatherPosition: function () { return watchId != null && !demoTimer && lastFix && Date.now()-lastFix.t < 30000 ? [lastFix.lon,lastFix.lat] : null; },
    weatherAltitude: function () { return lastFix?.altitude ?? null; },
    mapCenter: function () { return window.SSMap ? SSMap.center() : null; },
    isDark: function () { return !!dark; },
    ensureRunning: function () { if (watchId == null && !demoTimer) start(); },
    loadRoadCountries: loadRoadCountries,
    render: function () { render(Date.now()); } };
  rebuild();
  if (/demo/.test(location.hash)) demo();
  else if (Date.now() - (store.get("run", 0) || 0) < 30 * 60e3) {
    // следенето беше включено преди презареждането: продължава само, ако GPS вече е разрешен
    try {
      navigator.permissions.query({ name: "geolocation" }).then(function (r) { if (r.state === "granted" && watchId == null) start(); }).catch(function () { });
    } catch (e) { }
  }
})();
