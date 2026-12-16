// Навигация: търсене, запазени места, маршрут (OSRM), гласови указания, преизчисляване.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); }, App = window.SSApp, NC = window.SSNavCore;
  var OSRM = "https://router.project-osrm.org/route/v1/driving/", PHOTON = "https://photon.komoot.io/";
  var route = null, dest = null, active = false, lastIdx = 0, offCount = 0, lastReroute = 0, said = {}, routing = false;
  var places = load();

  function load() { try { return Object.assign({ home: null, work: null, recent: [] }, JSON.parse(localStorage.getItem("ss_places") || "{}")); } catch (e) { return { home: null, work: null, recent: [] }; } }
  function save() { try { localStorage.setItem("ss_places", JSON.stringify(places)); } catch (e) { } }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function here() { var t = App.tracker(); return t.last ? t.last.p : null; }
  function fmtDur(s) { var m = Math.round(s / 60); return m < 60 ? m + " мин" : Math.floor(m / 60) + " ч " + (m % 60) + " мин"; }
  function durSpeech(s) { var m = Math.max(1, Math.round(s / 60)), h = Math.floor(m / 60), r = m % 60;
    var mins = function (x) { return x === 1 ? "1 минута" : x + " минути"; };
    return h ? (h === 1 ? "1 час" : h + " часа") + (r ? " и " + mins(r) : "") : mins(m); }
  function clock(s) { var d = new Date(Date.now() + s * 1000); return d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0"); }

  // ---------- търсене ----------
  var qTimer = null, qSeq = 0;
  var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  var listening = null, mic;
  function openSearch(voice) {
    $("srch").classList.add("show"); $("q").value = ""; setMode("free", voice);
  }
  function stopVoice(message) {
    $("voiceStatus").textContent = message || "";
    if (!listening) return;
    var session = listening;
    listening = null;
    mic.setAttribute("aria-pressed", "false");
    session.abort();
  }
  function toggleVoice() {
    if (listening) return stopVoice();
    var field = $("q").hidden ? $("fCity") : $("q");
    mic.focus();
    try {
      var session = new Recognition();
      listening = session;
      session.lang = "bg-BG";
      mic.setAttribute("aria-pressed", "true");
      $("voiceStatus").textContent = "Включвам микрофона…";
      session.onstart = function () {
        if (listening === session) $("voiceStatus").textContent = "Кажи град или село…";
      };
      session.onresult = function (event) {
        if (listening !== session) return;
        var name = event.results[0][0].transcript.trim().replace(/[.,!?]+$/, "").trim();
        if (!name) return stopVoice("Кажи името отново.");
        stopVoice();
        field.value = name;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      };
      session.onerror = function (event) {
        if (listening !== session) return;
        var messages = {
          "not-allowed": "Разреши достъпа до микрофона в браузъра.",
          "audio-capture": "Микрофонът е недостъпен.",
          "network": "Провери връзката и опитай отново.",
          "no-speech": "Кажи името отново."
        };
        stopVoice(messages[event.error] || "Гласовото търсене е недостъпно. Въведи името с клавиатурата.");
      };
      session.onend = function () {
        if (listening === session) stopVoice("Кажи името отново.");
      };
      session.start();
    } catch (error) {
      stopVoice("Гласовото търсене е недостъпно. Въведи името с клавиатурата.");
    }
  }
  function closeSearch() {
    cancelSuggestions();
    if ($("srch").contains(document.activeElement)) document.activeElement.blur();
    $("srch").classList.remove("show");
  }
  function label(f) { return NC.fmtPhoton(f.properties); }
  var ICO = { place: "◉", street: "═", addr: "№", poi: "●" };
  function townOf(p) { return p.city || p.town || p.village || (p.state === "София-град" ? "София" : ""); }
  function renderRows(rows) {
    $("sug").innerHTML = rows.map(function (r, i) {
      return "<div class='sg" + (r.none ? " none" : "") + "' data-i='" + i + "'><span class='ico'>" + (r.ico || "") + "</span><div><b>" + esc(r.main) + "</b><small>" + esc(r.sub || "") + "</small></div></div>";
    }).join("");
    Array.prototype.forEach.call($("sug").querySelectorAll(".sg:not(.none)"), function (el) {
      el.onclick = function () { var r = rows[+el.dataset.i]; if (r.pick) return r.pick(); closeSearch(); preview({ p: r.p, name: r.name }); };
    });
  }
  function renderSuggestions(feats, settlements, unavailable) {
    var rows = [];
    if (!$("q").value.trim()) {
      if (places.home) rows.push({ main: "Вкъщи", sub: places.home.name, p: places.home.p, name: places.home.name, ico: "⌂" });
      if (places.work) rows.push({ main: "Работа", sub: places.work.name, p: places.work.p, name: places.work.name, ico: "▣" });
      places.recent.forEach(function (r) { rows.push({ main: r.name, sub: "скорошна", p: r.p, name: r.name, ico: "↺" }); });
      if (!rows.length) rows.push({ main: "Напиши адрес, град или обект", sub: "или задръж пръст върху картата", none: 1 });
    }
    var seen = {};
    var found = feats.filter(function (f) { return f.properties.osm_key !== "boundary"; }).map(function (f) {
      var l = label(f); l.p = [f.geometry.coordinates[1], f.geometry.coordinates[0]]; return l; });
    found = mergePlaces(settlements || [], found);
    NC.sortResults(found).forEach(function (l) {
      var key = l.main + "|" + l.sub; if (seen[key]) return; seen[key] = 1;
      rows.push({ main: l.main, sub: l.sub, p: l.p, name: l.main, ico: ICO[l.kind] }); });
    if ($("q").value.trim() && !rows.length) rows.push({ main: unavailable ? "Онлайн търсенето не отговаря" : "Няма резултати", sub: "Опитай с „Град, улица, номер“", none: 1 });
    renderRows(rows);
  }

  // ---------- адрес: град, улица, номер ----------
  var aCity = null, aStreet = null, aTimer = null, aSeq = 0;
  function cancelSuggestions() {
    stopVoice();
    ++aSeq; ++qSeq; clearTimeout(aTimer); clearTimeout(qTimer);
  }
  // НСИ, ЕКАТТЕ: Naseleni_mesta, версия 2025.1, https://nrnm.nsi.bg/spatial-data-files
  var settlementFile;
  var addressFiles=new Map();
  async function streets(city){
    if(!Number.isInteger(city.cityIndex))return [];
    var bucket=city.cityIndex%256;
    if(!addressFiles.has(bucket)){
      if(addressFiles.size>=6)addressFiles.delete(addressFiles.keys().next().value);
      addressFiles.set(bucket,fetch("bg-addresses/"+bucket+".json",{signal:AbortSignal.timeout(6000)})
        .then(function(r){if(!r.ok)throw Error();return r.json();})
        .catch(function(){addressFiles.delete(bucket);return {};}));
    }
    return (await addressFiles.get(bucket))[city.cityIndex]||[];
  }
  function mergePlaces(local, remote) {
    return local.concat(remote.filter(function (r) {
      return !local.some(function (s) {
        return s.main === r.main && (!s.country||!r.country||s.country.toUpperCase()===r.country.toUpperCase()) && SSCore.dist(s.p, r.p) < 3000;
      });
    }));
  }
  var placeFiles=new Map();
  function lookupPlaces(query, tags, current, render) {
    var local = [], europe=[], remote = [], localDone = false, remoteDone = false, failed = false;
    function update() {
      if (current() && (local.length || europe.length || remote.length || (localDone && remoteDone))) render(local.concat(europe), remote, failed);
    }
    if (!settlementFile) settlementFile = fetch("bg-settlements.json").then(function (r) {
      if (!r.ok) throw Error(); return r.json();
    }).catch(function () { settlementFile = null; return []; });
    settlementFile.then(function (rows) {
      local = NC.findSettlements(rows, query);
      if(!tags.length&&current()){
        var cities=NC.addressCities(rows,query);
        if(cities.length)Promise.all(cities.map(async function(city){
          return NC.addresses(await streets(city),city,city.query,"",true);
        })).then(function(parts){local=local.concat(parts.flat());update();});
      }
      localDone = true; update();
    });
    var c = here() || App.mapCenter() || [42.7, 25.3];
    var term=NC.europeanKey(query).replace(/^(?:гр\.?|град|с\.|село)\s+/,"");
    if(/^\p{L}/u.test(term)){
      var first=term.codePointAt(0);
      if(!placeFiles.has(first)){
        if(placeFiles.size>=4)placeFiles.delete(placeFiles.keys().next().value);
        placeFiles.set(first,fetch("eu-places/"+first+".json",{signal:AbortSignal.timeout(8000)})
          .then(r=>r.ok?r.json():[]).catch(function(){placeFiles.delete(first);return [];}));
      }
      placeFiles.get(first).then(function(rows){
        if(!current())return;
        europe=NC.europeanCities(rows,term,c);update();
        if(tags.length||europe.length||!term.includes(" "))return;
        var parsed=NC.splitEuropeanAddress(rows,query);
        if(!parsed)return;
        var city={name:parsed.row[0],country:parsed.row[1],p:parsed.row.slice(2,4),pop:parsed.row[4]};
        europeanAddress(city,parsed.street,parsed.number,true).then(function(hits){
          if(!current())return;
          europe=hits.map(r=>Object.assign(r,{kind:parsed.number?"addr":"street",rank:r.rank-4}));
          update();
        }).catch(function(){});
      });
    }
    fetch(PHOTON + "api/?limit=12&q=" + encodeURIComponent(query) + tags.map(function (t) { return "&osm_tag=" + t; }).join("") + "&lat=" + c[0] + "&lon=" + c[1], {signal: AbortSignal.timeout(10000)})
      .then(function (r) { if (!r.ok) throw Error(); return r.json(); })
      .then(function (j) { remote = j.features || []; }, function () { failed = true; })
      .then(function () { remoteDone = true; update(); });
  }
  function setMode(m, voice) {
    cancelSuggestions();
    $("tabFree").classList.toggle("on", m === "free"); $("tabAddr").classList.toggle("on", m === "addr");
    $("q").hidden = m !== "free"; $("addrForm").hidden = m !== "addr";
    if (m === "free") { renderSuggestions([]); if (!voice) $("q").focus(); } else { renderRows([]); $("fCity").focus(); }
  }
  function european(city){return city?.country&&city.country.toUpperCase()!=="BG";}
  async function europeanAddress(city,st,num,partial){
    var query=new URLSearchParams({countrycode:city.country.toUpperCase(),city:city.name,street:st,limit:24,lat:city.p[0],lon:city.p[1]});
    if(num)query.set("housenumber",num);
    var response=await fetch(PHOTON+"structured?"+query,{signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error();
    return NC.europeanMatches((await response.json()).features,city,st,num,partial);
  }
  function photon(q, tags, near, cb) {
    var seq = ++aSeq, c = near || here() || App.mapCenter() || [42.7, 25.3];
    fetch(PHOTON + "api/?lang=default&limit=12&q=" + encodeURIComponent(q) + tags.map(function (t) { return "&osm_tag=" + t; }).join("") + "&lat=" + c[0] + "&lon=" + c[1], { signal: AbortSignal.timeout(10000) })
      .then(function (r) { return r.json(); }).then(function (j) { if (seq === aSeq) cb(j.features || []); })
      .catch(function () { if (seq === aSeq) renderRows([{ main: "Търсенето не отговаря", sub: "Провери връзката", none: 1 }]); });
  }
  function cityInput() {
    var seq = ++aSeq;
    renderRows([]);
    $("fStreet").value=$("fNum").value="";
    aCity = null; aStreet = null; var q = $("fCity").value.trim(); clearTimeout(aTimer);
    if (q.length < 2) { renderRows([]); return; }
    aTimer = setTimeout(function () {
      lookupPlaces(q, ["place:city", "place:town", "place:village", "place:hamlet"], function () { return seq === aSeq; }, function (local, fs, unavailable) {
        var seen = {};
        var matches = NC.sortResults(mergePlaces(local, fs.map(function (f) { var l = label(f); return { main: l.main, sub: l.sub, p: [f.geometry.coordinates[1], f.geometry.coordinates[0]], ico: "◉",
          raw: f.properties.name, country: f.properties.countrycode, rank: l.rank }; }))).filter(function (r) { var key = r.main + "|" + r.sub; if (seen[key]) return false; seen[key] = 1; return true; });
        matches.forEach(function (r) { r.pick = function () { ++aSeq; aCity = { cityIndex:r.cityIndex, sub:r.sub, pop:r.pop, name: r.raw, label: r.main, p: r.p, country: r.country }; $("fCity").value = r.main; renderRows([{ main: r.main, sub: "Сега въведи улица", none: 1 }]); $("fStreet").focus(); }; });
        renderRows(matches.length ? matches : [{main: unavailable ? "Онлайн търсенето не отговаря" : "Няма резултати", none: 1}]);
      });
    }, 300);
  }
  function streetInput() {
    var seq=++aSeq;
    renderRows([]);
    $("fNum").value="";
    aStreet = null; var q = $("fStreet").value.trim(); clearTimeout(aTimer);
    if (!q) { renderRows([]); return; }
    if (!aCity) { renderRows([{ main: "Първо избери населено място от списъка", none: 1 }]); return; }
    aTimer = setTimeout(async function () {
      var city=aCity, local=NC.addresses(await streets(city),city,q);
      if(seq!==aSeq)return;
      if(european(city)){
        if(q.length<2)return;
        try{local=await europeanAddress(city,q,"",true);}catch{}
        if(seq!==aSeq)return;
      }
      if(local.length){
        local.forEach(function(r){r.pick=function(){
          ++aSeq;city.native=r.native;aStreet={name:r.line,label:r.line,p:r.p};
          $("fStreet").value=r.line;$("fNum").focus();numberInput();
        };});
        renderRows(local);return;
      }
      photon(q + " " + aCity.name, ["highway", "place:square"], aCity.p, function (fs) {
        var seen = {};
        var rows = fs.filter(function (f) {
          var t = townOf(f.properties), c = [f.geometry.coordinates[1], f.geometry.coordinates[0]];
          var pr = f.properties, isSq = pr.osm_value === "square";
          return (!european(city)||pr.countrycode?.toUpperCase()===city.country.toUpperCase()) && (pr.osm_key === "highway" || isSq) && SSCore.dist(c,aCity.p)<(t?18000:3000) && (!t||NC.addressKey(t)===NC.addressKey(aCity.name));
        }).map(function (f) { var l = label(f); return { main: aCity.label + ", " + l.line, sub: l.sub, p: [f.geometry.coordinates[1], f.geometry.coordinates[0]], ico: "═", raw: f.properties.name, line: l.line, rank: l.rank }; })
          .filter(function (r) { if (seen[r.main]) return false; seen[r.main] = 1; return true; })
          .map(function (r) { r.pick = function () { aStreet = { name: r.raw, label: r.line, p: r.p }; $("fStreet").value = r.line; renderRows([{ main: aCity.label + ", " + r.line, sub: "Въведи номер или натисни „Намери адреса“", none: 1 }]); $("fNum").focus(); }; return r; });
        rows = NC.sortResults(rows);
        renderRows(rows.length ? rows : [{ main: "Няма такава улица в " + aCity.label, sub: "Провери изписването", none: 1 }]);
      });
    }, 300);
  }
  async function numberInput(){
    var seq=++aSeq,city=aCity,num=$("fNum").value.trim(),st=$("fStreet").value.trim();
    renderRows([]);
    clearTimeout(aTimer);
    if(!city)return;
    if(european(city)){
      if(!num||!st){renderRows([{main:"Въведи номер или натисни „Намери адреса“",none:1}]);return;}
      aTimer=setTimeout(async function(){
        var matches=[];
        try{matches=await europeanAddress(city,st,num,true);}catch{}
        if(seq===aSeq)renderRows(matches.length?matches:[{main:"Натисни „Намери адреса“ за допълнителна проверка",none:1}]);
      },450);
      return;
    }
    if(!st)st="Без име на улица";
    var data=await streets(city);
    if(seq!==aSeq)return;
    var hits=NC.addresses(data.filter(r=>r[0]===st),city,st,num,false,true);
    hits.sort((a,b)=>a.rank-b.rank||a.main.localeCompare(b.main,"bg",{numeric:true}));
    renderRows(hits.length?hits:[{main:"Въведи номер или натисни „Намери адреса“",none:1}]);
  }
  async function findAddress() {
    var seq=++aSeq,city=aCity;
    clearTimeout(aTimer);
    var num = $("fNum").value.trim(), st = aStreet ? aStreet.name : $("fStreet").value.trim();
    if (!aCity) { renderRows([{ main: "Избери град от списъка", none: 1 }]); return; }
    if(!st&&num)st="Без име на улица";
    if (!st) { closeSearch(); preview({ p: aCity.p, name: aCity.label }); return; }
    renderRows([{ main: "Търся адреса…", none: 1 }]);
    if(european(city)){
      if(!num&&aStreet){closeSearch();preview({p:aStreet.p,name:city.label+", "+aStreet.label});return;}
      var matches=[];
      try{matches=await europeanAddress(city,st,num,false);}catch{}
      if(seq!==aSeq)return;
      if(matches.length){
        if(matches.length===1&&matches[0].exact){closeSearch();preview({p:matches[0].p,name:matches[0].name});return;}
        renderRows(matches);return;
      }
    }
    var local=NC.addresses(await streets(city),city,st,num).filter(r=>(!num||r.exact)&&(aStreet?r.line===aStreet.label:NC.streetKey(r.line)===NC.streetKey(st)));
    if(seq!==aSeq)return;
    if(local.length){
      if(local.length===1&&!local[0].sub.includes("по близост")&&local[0].line!=="Без име на улица"){
        closeSearch();preview({p:local[0].p,name:local[0].main});return;
      }
      renderRows(local);return;
    }
    if(st==="Без име на улица"){renderRows([{main:"Няма такъв номер без улица",none:1}]);return;}
    var u = "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language="+(european(city)?"en":"bg") +
      (/^[a-z]{2}$/i.test(aCity.country || "") ? "&countrycodes=" + aCity.country.toLowerCase() : "") +
      "&street=" + encodeURIComponent((num ? num + " " : "") + st) + "&city=" + encodeURIComponent(aCity.name);
    fetch(u, { signal: AbortSignal.timeout(12000) }).then(function (r) { return r.json(); }).then(function (list) {
      if(seq!==aSeq)return;
      var seen = {};
      list=(list||[]).filter(function(it){
        var a=it.address||{},town=a.city||a.town||a.village||a.hamlet;
        if(SSCore.dist([+it.lat,+it.lon],city.p)>18000||town&&NC.addressKey(town)!==NC.addressKey(city.name))return false;
        return !num||!!NC.numberKey(num)&&NC.numberKey(a.house_number||"")===NC.numberKey(num)&&NC.streetKey(a.road||a.square||a.pedestrian||"")===NC.streetKey(st);
      });
      var rows = (list || []).map(function (it) { var f = NC.fmtNominatim(it); return { main: f.main, sub: f.sub, p: f.p, name: f.main, ico: f.exact ? "№" : "═", exact: f.exact }; })
        .filter(function (r) { var k = r.main + "|" + r.sub; if (seen[k]) return false; seen[k] = 1; return true; });
      var exact = rows.filter(function (r) { return r.exact; });
      if (num && exact.length === 1) { closeSearch(); preview({ p: exact[0].p, name: exact[0].name }); return; }
      if (num && !exact.length) {
        // номерът го няма в картата — предлага улицата
        var fall = aStreet ? [{ main: aCity.label + ", " + aStreet.label, sub: "№ " + num + " не е отбелязан в картата · води до улицата", p: aStreet.p, name: aCity.label + ", " + aStreet.label, ico: "═" }] : [];
        var others = rows.filter(function (r) { return !aStreet || r.main.indexOf(aStreet.label) < 0; });
        renderRows(fall.concat(others).length ? fall.concat(others) : [{ main: "Не намерих адреса", sub: "Опитай без номер", none: 1 }]); return;
      }
      if (!rows.length && aStreet) rows = [{ main: aCity.label + ", " + aStreet.label, sub: "улица", p: aStreet.p, name: aCity.label + ", " + aStreet.label, ico: "═" }];
      renderRows(rows.length ? rows : [{ main: "Не намерих адреса", sub: "Провери улицата", none: 1 }]);
    }).catch(function () { if(seq===aSeq)renderRows([{ main: "Търсенето на адрес не отговаря", sub: "Опитай пак след малко", none: 1 }]); });
  }
  function search(q) {
    var seq = ++qSeq;
    if (q.length < 2) { renderSuggestions([]); return; }
    lookupPlaces(q, [], function () { return seq === qSeq; }, function (local, remote, failed) { renderSuggestions(remote, local, failed); });
  }

  // ---------- маршрут ----------
  function fetchRoute(from, to) {
    return fetch(OSRM + from[1] + "," + from[0] + ";" + to[1] + "," + to[0] + "?overview=full&geometries=geojson&steps=true", { signal: AbortSignal.timeout(15000) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j.routes || !j.routes[0]) throw new Error(j.code || "no route"); return NC.buildRoute(j.routes[0], to); });
  }
  function preview(d) {
    var from = here(), fromCenter = false;
    if (!from) { from = App.mapCenter(); fromCenter = true; }
    if (!from) { App.toast("Няма начална позиция."); return; }
    dest = d; showPrev("<b>" + esc(d.name) + "</b><p class='mut'>Изчислявам маршрута…</p>", false);
    SSMap.setDest(d.p);
    fetchRoute(from, d.p).then(function (r) {
      route = r; SSMap.setRoute(r.line, true);
      var secs = NC.sectionsOnRoute(r, App.model(), window.SS_GEO, SSCore.decodePolyline);
      var secHtml = secs.length ? "<p class='secs'>По маршрута: " + secs.length + " отсечки за средна скорост<br><small>" +
        secs.map(function (x) { return esc(x.sec.roadName + " " + x.sec.from + " → " + x.sec.to + (x.sec.limit == null ? "" : " (" + x.sec.limit + ")")); }).join("<br>") + "</small></p>" : "<p class='mut'>По маршрута няма отсечки за средна скорост.</p>";
      showPrev("<b>" + esc(d.name) + "</b><p class='sum'><span>" + fmtDur(r.duration) + "</span> · " + NC.distText(r.total) + " · пристигане " + clock(r.duration) + "</p>" +
        (fromCenter ? "<p class='mut'>Без GPS: маршрутът е от центъра на картата.</p>" : "") + secHtml, true);
    }).catch(function () { showPrev("<b>" + esc(d.name) + "</b><p class='mut'>Не намерих маршрут. Провери връзката.</p>", false); });
  }
  function showPrev(html, ok) {
    $("prevBody").innerHTML = html; $("prev").hidden = false; $("goNav").disabled = !ok;
    $("bottomBar").hidden = true;
  }
  function closePrev() { $("prev").hidden = true; $("bottomBar").hidden = false; }
  function cancel() {
    hideFire();
    closePrev(); active = false; route = null; dest = null; said = {};
    SSMap.setRoute(null); SSMap.setDest(null); $("navb").hidden = true; document.body.classList.remove("navigating"); App.render();
  }
  function start() {
    if (!route) return;
    closePrev(); active = true; lastIdx = 0; offCount = 0; said = {};
    places.recent = [dest].concat(places.recent.filter(function (r) { return r.name !== dest.name; })).slice(0, 8); save();
    $("navb").hidden = false; document.body.classList.add("navigating");
    App.ensureRunning();
    SSMap.setRoute(route.line, false); SSMap.follow();
    var first = route.steps.filter(function (s) { return s.important; })[0];
    if (first) said[route.steps.indexOf(first)] = { cont: 1 };
    App.say("Тръгваме. " + durSpeech(route.duration) + " до " + dest.name + ".", true, "Starting navigation. " + Math.max(1,Math.round(route.duration/60)) + " minutes to " + dest.name + ".");
    if (first) App.say("След " + NC.distSpeech(first.d) + " " + first.text.charAt(0).toLowerCase() + first.text.slice(1) + ".", false, "In " + NC.distSpeech(first.d,true) + ", " + first.english + ".");
    update(null);
  }
  function reroute(p) {
    if (routing) return; routing = true; lastReroute = Date.now();
    App.say("Преизчислявам маршрута.", true, "Recalculating the route.");
    fetchRoute(p, dest.p).then(function (r) { hideFire(); route = r; lastIdx = 0; said = {}; offCount = 0; SSMap.setRoute(r.line, false); })
      .catch(function () { App.toast("Няма връзка за нов маршрут."); })
      .then(function () { routing = false; });
  }

  // ---------- по време на движение ----------
  var lastPr = null;
  var fires=[], nextFireCheck=0, fireTimer, fireProgress=null;
  function hideFire() {
    clearTimeout(fireTimer);
    fireProgress=null;
    $("navFire").hidden=true;
  }
  function showFire(pr) {
    var now=Date.now(), end=pr.idx, best=null;
    while (end<route.line.length && route.cum[end-1]<=pr.along+10000) end++;
    for (var point of fires) {
      if (point[2]>now || now-point[2]>=21600000 ||
          Math.abs(point[0]-pr.snapped[0])>0.11) continue;
      var hit=NC.project(route.line,route.cum,point,pr.idx,end);
      var ahead=hit.d-pr.along;
      if (hit.e<=1000 && ahead>=0 && ahead<=10000 && (!best || ahead<best.ahead))
        best={ahead:ahead,time:point[2]};
    }
    var label=$("navFire");
    label.hidden=!best;
    if (best) {
      var time=new Date(best.time).toLocaleTimeString("bg-BG",{hour:"2-digit",minute:"2-digit"});
      var text="⚠ Възможен пожар · "+NC.distText(best.ahead)+" · засечен "+time;
      if (label.textContent!==text) label.textContent=text;
    }
  }
  function checkFires(pr) {
    if (pr.off>60) return hideFire();
    fireProgress=pr;
    clearTimeout(fireTimer);
    fireTimer=setTimeout(hideFire,5000);
    showFire(pr);
    if (Date.now()<nextFireCheck) return;
    nextFireCheck=Date.now()+900000;
    fetch("/.netlify/functions/route-fires",{signal:AbortSignal.timeout?.(16000)})
      .then(function(res){if (!res.ok) throw Error(); return res.json();})
      .then(function(rows){
        fires=rows.filter(function(row){return Array.isArray(row) && row.length===3 && row.every(Number.isFinite);});
        if (active && route && fireProgress) showFire(fireProgress);
      }).catch(function(){nextFireCheck=Date.now()+300000;});
  }
  function onFix(fix) {
    if (!route || !active || !Number.isFinite(fix.acc) || fix.acc > 30) return null;
    var p = [fix.lat, fix.lon], pr = NC.progress(route, p, lastIdx);
    lastIdx = pr.idx;
    var acc = fix.acc || 0, speed = App.tracker().speed;
    if (pr.off > 60 && acc < 40) offCount++; else if (pr.off < 35) offCount = 0;
    if (offCount >= 3 && Date.now() - lastReroute > 12000) { reroute(p); return null; }
    if (pr.remaining < 30 || (pr.next && pr.next.type === "arrive" && pr.toNext < 30)) {
      App.say("Пристигнахте. " + dest.name + ".", true, "You have arrived at " + dest.name + "."); cancel(); return null;
    }
    // гласови указания: далечно и близко
    var n = pr.next;
    // гласови указания: рано, подготовка, сега; след завой — колко да продължи
    var lc = function (t) { return t.charAt(0).toLowerCase() + t.slice(1); };
    if (n) {
      var k = n.idx, s = said[k] || (said[k] = {});
      var early = speed > 90 ? 2000 : speed > 50 ? 1000 : 400, prep = speed > 90 ? 800 : speed > 50 ? 400 : 150, now = speed > 90 ? 350 : speed > 50 ? 150 : 40;
      if (n.type === "arrive") {
        if (!s.prep && pr.toNext < prep && pr.toNext > 60) { s.prep = 1; App.say("След " + NC.distSpeech(pr.toNext) + " ще пристигнете.", false, "In " + NC.distSpeech(pr.toNext,true) + ", you will arrive at your destination."); }
      } else {
        if (!s.cont && !s.early && pr.toNext > early * 1.5 && pr.toNext > 3000 && n.idx > 0) {
          s.cont = 1; App.say("Продължете " + NC.distSpeech(pr.toNext) + " до следващия завой.", false, "Continue for " + NC.distSpeech(pr.toNext,true) + " until the next turn.");
        }
        if (!s.early && pr.toNext < early && pr.toNext > prep * 1.3) { s.early = 1; App.say("След " + NC.distSpeech(pr.toNext) + " " + lc(n.text) + ".", false, "In " + NC.distSpeech(pr.toNext,true) + ", " + n.english + "."); }
        if (!s.prep && pr.toNext < prep && pr.toNext > now * 1.3) { s.prep = s.early = 1; App.say("След " + NC.distSpeech(pr.toNext) + " " + lc(n.text) + ".", false, "In " + NC.distSpeech(pr.toNext,true) + ", " + n.english + "."); }
        if (!s.now && pr.toNext <= now) { s.now = s.prep = s.early = 1; App.say("Сега " + lc(n.text) + ".", true, "Now " + n.english + "."); }
      }
    }
    lastPr = pr; update(pr); checkFires(pr);
    return pr.off < 35 ? pr.snapped : null;
  }
  function icon(n) {
    if (!n) return "";
    if (n.type === "arrive") return "<svg viewBox='0 0 40 40'><circle cx='20' cy='17' r='9' fill='none' stroke='#fff' stroke-width='4'/><path d='M20 26 L20 37' stroke='#fff' stroke-width='4'/></svg>";
    if (n.type === "roundabout" || n.type === "rotary") return "<svg viewBox='0 0 40 40'><circle cx='20' cy='22' r='9' fill='none' stroke='#fff' stroke-width='4'/><text x='20' y='27' font-size='12' font-weight='700' fill='#fff' text-anchor='middle'>" + (n.exit || "") + "</text><path d='M20 13 L20 3 M14 8 L20 2 L26 8' stroke='#fff' stroke-width='4' fill='none' stroke-linecap='round'/></svg>";
    var a = { straight: 0, "slight right": 40, right: 90, "sharp right": 135, uturn: 180, "slight left": -40, left: -90, "sharp left": -135 }[n.mod] || 0;
    if ((n.type === "off ramp" || n.type === "fork" || n.type === "merge") && Math.abs(a) > 45) a = a > 0 ? 40 : -40;
    return "<svg viewBox='0 0 40 40'><path d='M20 37 L20 22' stroke='#fff' stroke-width='5' stroke-linecap='round'/><g transform='rotate(" + a + " 20 22)'><path d='M20 22 L20 6 M12 13 L20 5 L28 13' stroke='#fff' stroke-width='5' fill='none' stroke-linecap='round' stroke-linejoin='round'/></g></svg>";
  }
  function update(pr) {
    if (!active || !route) return;
    pr = pr || NC.progress(route, here() || route.line[0], lastIdx);
    var n = pr.next;
    $("navIco").innerHTML = icon(n);
    $("navDist").textContent = n ? NC.distText(pr.toNext) : "";
    $("navTxt").textContent = !n ? "Следвайте маршрута" : n.type === "arrive" ? "Към " + dest.name : n.text;
    $("navLeft").textContent = fmtDur(pr.remDur);
    $("navEta").textContent = NC.distText(pr.remaining) + " · пристигане " + clock(pr.remDur);
  }

  // ---------- задържане върху картата ----------
  function onLongPress(p) {
    var nm = p[0].toFixed(5) + ", " + p[1].toFixed(5);
    preview({ p: p, name: nm });
    fetch(PHOTON + "reverse?lang=default&lat=" + p[0] + "&lon=" + p[1], { signal: AbortSignal.timeout(8000) }).then(function (r) { return r.json(); }).then(function (j) {
      var f = j.features && j.features[0]; if (!f || !dest || dest.p !== p) return;
      var l = label(f); dest.name = l.main;
      var b = $("prevBody").querySelector("b"); if (b) b.textContent = dest.name;
    }).catch(function () { });
  }
  function savePlace(kind) {
    if (!dest) return;
    places[kind] = { p: dest.p, name: dest.name }; save();
    App.toast((kind === "home" ? "Вкъщи" : "Работа") + ": " + dest.name);
  }

  // ---------- връзки ----------
  $("searchBtn").onclick = function () { openSearch(false); };
  if (Recognition && window.isSecureContext) {
    $("mapMic").hidden = false;
    mic = $("mapMic").cloneNode(true);
    mic.id = "searchMic";
    mic.setAttribute("aria-pressed", "false");
    $("q").parentNode.appendChild(mic);
    $("mapMic").onclick = function () { openSearch(true); toggleVoice(); };
    mic.onclick = toggleVoice;
    $("srch").addEventListener("input", function () { stopVoice(); });
    $("srch").addEventListener("focusin", function (event) {
      if (event.target !== mic) stopVoice();
    });
    window.addEventListener("pagehide", function () { stopVoice(); });
  }
  $("srchClose").onclick = closeSearch;
  $("q").oninput = function () {
    ++qSeq;
    renderRows([]);
    var q = this.value.trim(); clearTimeout(qTimer);
    if (q.length < 2) { renderSuggestions([]); return; }
    qTimer = setTimeout(function () { search(q); }, 350);
  };
  $("q").onkeydown = function (e) { if (e.key === "Enter") { clearTimeout(qTimer); search(this.value.trim()); } };
  $("tabFree").onclick = function () { setMode("free"); };
  $("tabAddr").onclick = function () { setMode("addr"); };
  $("fCity").oninput = cityInput; $("fStreet").oninput = streetInput;
  $("fNum").oninput=numberInput;
  $("fNum").onkeydown = function (e) { if (e.key === "Enter") findAddress(); };
  $("fGo").onclick = findAddress;
  $("goNav").onclick = start;
  $("cancelNav").onclick = cancel;
  $("endNav").onclick = function () { cancel(); App.say("Навигацията е спряна.", false, "Navigation stopped."); };
  $("saveHome").onclick = function () { savePlace("home"); };
  $("saveWork").onclick = function () { savePlace("work"); };

  window.SSNav = { state: function () { return { active: active, lastPr: lastPr && { remaining: lastPr.remaining, off: lastPr.off, along: lastPr.along }, total: route && route.total, offCount: offCount }; }, onFix: onFix, onLongPress: onLongPress, active: function () { return active; }, hasRoute: function () { return !!route; } };
})();
