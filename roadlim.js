// Ограничение на скоростта на пътя, по който се движите.
// Данни: lim/*.json – ограниченията от OpenStreetMap за България, свалени предварително (плочки 0,5°).
// Без данни: магистрала 140; обикновен път в/извън населено място 50/90; иначе без знак.
(function (root) {
  function dist(a, b) {
    var k = Math.cos((a[0] + b[0]) * Math.PI / 360), dy = (b[0] - a[0]) * 111320, dx = (b[1] - a[1]) * 111320 * k;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function brg(a, b) {
    return (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360;
  }
  function segDist(p, a, b) {
    var k = Math.cos(p[0] * Math.PI / 180), ax = a[1] * k, ay = a[0], dx = b[1] * k - ax, dy = b[0] - ay, l = dx * dx + dy * dy;
    var t = l ? Math.max(0, Math.min(1, ((p[1] * k - ax) * dx + (p[0] - ay) * dy) / l)) : 0;
    return dist(p, [ay + t * dy, (ax + t * dx) / k]);
  }
  function decode(s) {
    var i = 0, la = 0, lo = 0, out = [];
    function nx() { var r = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20); return r & 1 ? ~(r >> 1) : r >> 1; }
    while (i < s.length) { la += nx(); lo += nx(); out.push([la / 1e5, lo / 1e5]); }
    return out;
  }
  // запис [напред, назад, флагове (1 еднопосочен, 2 магистрала), полилиния] → път
  function way(r) { return { f: r[0] || (r[2] & 2 ? 140 : 0), b: r[1] || (r[2] & 2 ? 140 : 0), one: !!(r[2] & 1), g: decode(r[3]) }; }

  // най-близкият път до 25 м; посоката на движение избира между близки пътища и посоката на пътя
  function match(ways, p, heading, generalLimit) {
    var best = null, bs = Infinity;
    ways.forEach(function (w) {
      for (var i = 1; i < w.g.length; i++) {
        var d = segDist(p, w.g[i - 1], w.g[i]);
        if (d > 25) continue;
        var fwd = true, pen = 0;
        if (heading != null) {
          var diff = Math.abs(((brg(w.g[i - 1], w.g[i]) - heading) % 360 + 540) % 360 - 180);
          if (diff > 120) { fwd = false; if (w.one) continue; }
          else if (diff > 60) pen = 15;
        }
        if (d + pen < bs) { bs = d + pen; best = { w: w, fwd: fwd }; }
      }
    });
    if (!best) return undefined;
    if (heading == null && !best.w.one && best.w.f !== best.w.b) return null;
    return (best.fwd ? best.w.f : best.w.b) || (generalLimit && best.w.roadClass ? generalLimit(best.w.roadClass) : null);
  }

  // плочката под позицията (и съседната, ако сте на по-малко от ~5 км от ръба) се зарежда при нужда и остава в паметта
  var BASE = "lim/", index = null, tiles = {}, shown = null, cand = null, candN = 0;
  function tileKey(la, lo) { return Math.floor(la * 2) + "_" + Math.floor(lo * 2); }
  function ensure(p, onReady) {
    if (index === null) {
      index = false;
      fetch(BASE + "index.json").then(function (r) { return r.json(); })
        .then(function (j) { index = {}; j.tiles.forEach(function (k) { index[k] = 1; }); ensure(p, onReady); })
        .catch(function () { index = null; });
      return;
    }
    if (!index) return;
    for (var di = -1; di <= 1; di++) for (var dj = -1; dj <= 1; dj++) {
      var k = tileKey(p[0] + di * 0.05, p[1] + dj * 0.07);
      if (!index[k] || tiles[k] !== undefined) continue;
      tiles[k] = null;
      (function (k) {
        fetch(BASE + k + ".json").then(function (r) { return r.json(); })
          .then(function (a) { tiles[k] = a.map(way); if (onReady) onReady(); })
          .catch(function () { delete tiles[k]; });
      })(k);
    }
  }
  var regionalTiles = new Map();
  function regionalWays(p, onReady) {
    if (p[0]<30 || p[0]>=87 || p[1]<-36 || p[1]>=78) return null;
    var key=Math.floor(p[0]*20)+','+Math.floor(p[1]*20), cached=regionalTiles.get(key);
    if (cached && (cached.ways || Date.now()<cached.retry)) return cached.ways || null;
    if (regionalTiles.size>=24) regionalTiles.delete(regionalTiles.keys().next().value);
    regionalTiles.set(key,{retry:Date.now()+60000});
    fetch('/.netlify/functions/europe-road-limits?tile='+key,{signal:AbortSignal.timeout(20000)})
      .then(function(r){if(!r.ok)throw Error();return r.json();})
      .then(function(ways){if(Array.isArray(ways)){regionalTiles.set(key,{ways:ways});if(onReady)onReady();}})
      .catch(function(){});
    return null;
  }
  function waysAt(p) {
    var keys = {}, ways = [];
    for (var di = -1; di <= 1; di++) for (var dj = -1; dj <= 1; dj++) {
      var k = tileKey(p[0] + di * 0.05, p[1] + dj * 0.07);
      if (!keys[k] && tiles[k]) { keys[k] = true; ways = ways.concat(tiles[k]); }
    }
    return ways;
  }

  // roadAt(p) → { cls, urban } от картата (по желание)
  function feed(p, heading, kmh, roadAt, onReady) {
    var bg = root.SSWeather && root.SSWeather.countryAt(p[1],p[0]) === 'bulgaria';
    if (bg) ensure(p, onReady);
    var regional = regionalWays(p,onReady);
    var bearing = kmh > 7 ? heading : null;
    function generalLimit(cls) {
      if (!bg) return null;
      if (cls === "motorway") return 140;
      var r = roadAt && roadAt(p);
      if (!r) return null;
      cls = cls || r.cls;
      if (cls === "motorway") return 140;
      if (/^(primary|secondary|tertiary|minor|residential|unclassified)$/.test(cls)) {
        if (r.settlement === true) return 50;
        if (r.settlement === false) return 90;
      }
      return null;
    }
    var v = regional ? match(regional,p,bearing,generalLimit) : undefined;
    if (bg && regional === null) {
      v = match(waysAt(p),p,bearing);
      if (v === undefined) v = generalLimit(null);
    }
    v = v || null;
    if (shown === null && v !== null) { shown = v; candN = 0; return shown; }
    if (v === shown) { candN = 0; return shown; }
    if (v === cand) candN++; else { cand = v; candN = 1; }
    if (candN >= 2) { shown = v; candN = 0; }
    return shown;
  }

  var api = { feed: feed, match: match, way: way, decode: decode };
  if (typeof module !== "undefined") module.exports = api; else root.SSRoadLim = api;
})(this);
