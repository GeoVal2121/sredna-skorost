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
  function way(r) { return { f: r[0] || null, b: r[1] || null, roadClass: r[4] || (r[2] & 2 ? "motorway" : null), one: !!(r[2] & 1), g: decode(r[3]) }; }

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
  var revision = "", retryIndex = 0, retryTile = {}, tileOrder = [];
  function timeout(ms) {
    return typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
  }
  function tileKey(la, lo) { return Math.floor(la * 2) + "_" + Math.floor(lo * 2); }
  function ensure(p, onReady) {
    if (index === null && Date.now() >= retryIndex) {
      index = false;
      fetch(BASE + "index.json",{cache:"no-cache",signal:timeout(8000)}).then(function (r) { return r.json(); })
        .then(function (j) {
          revision = j.schema === 2 ? "?v=" + j.md5 : "";
          index = {}; j.tiles.forEach(function (k) { index[k] = 1; }); ensure(p, onReady);
        })
        .catch(function () { index = null; retryIndex = Date.now()+15000; if(onReady)onReady(); });
      return;
    }
    if (!index) return;
    for (var di = -1; di <= 1; di++) for (var dj = -1; dj <= 1; dj++) {
      var k = tileKey(p[0] + di * 0.05, p[1] + dj * 0.07);
      if (!index[k] || tiles[k] !== undefined || Date.now()<retryTile[k]) continue;
      tiles[k] = null;
      (function (k) {
        fetch(BASE + k + ".json" + revision,{signal:timeout(15000)}).then(function (r) { return r.json(); })
          .then(function (a) {
            if (Array.isArray(a)) tiles[k] = a.map(way);
            else if (a.cells && Array.isArray(a.rows)) tiles[k] = a;
            else throw Error("Invalid road tile");
            tileOrder.push(k);
            if (tileOrder.length>8) delete tiles[tileOrder.shift()];
            if (onReady) onReady();
          })
          .catch(function () { delete tiles[k]; retryTile[k]=Date.now()+15000; if(onReady)onReady(); });
      })(k);
    }
  }
  var regionalTiles = new Map();
  function regionalKey(p) { return Math.floor(p[0]*20)+','+Math.floor(p[1]*20); }
  function regionalWays(p, onReady) {
    if (p[0]<30 || p[0]>=87 || p[1]<-36 || p[1]>=78) return null;
    var key=regionalKey(p), cached=regionalTiles.get(key);
    if (cached && Date.now()<cached.retry) return cached.ways || null;
    if (regionalTiles.size>=24) regionalTiles.delete(regionalTiles.keys().next().value);
    regionalTiles.set(key,{retry:Date.now()+25000});
    fetch('/.netlify/functions/europe-road-limits?tile='+key,{signal:timeout(22000)})
      .then(function(r){if(!r.ok)throw Error();return r.json();})
      .then(function(ways){
        if(!Array.isArray(ways))throw Error();
        regionalTiles.set(key,{ways:ways,retry:Date.now()+(ways.length?86400000:60000)});
        if(onReady)onReady();
      })
      .catch(function(){regionalTiles.set(key,{retry:Date.now()+15000});});
    return null;
  }
  function waysAt(p) {
    var tile = tiles[tileKey(p[0],p[1])];
    if (tile && tile.cells) {
      // Клетките включват съседните платна в радиуса на търсене и през граница на плочка.
      var cell = Math.floor(p[0]*100)*10000 + Math.floor(p[1]*100);
      return (tile.cells[cell] || []).map(function (i) {
        if (Array.isArray(tile.rows[i])) tile.rows[i] = way(tile.rows[i]);
        return tile.rows[i];
      });
    }
    var keys = {}, ways = [];
    for (var di = -1; di <= 1; di++) for (var dj = -1; dj <= 1; dj++) {
      var k = tileKey(p[0] + di * 0.05, p[1] + dj * 0.07);
      if (!keys[k] && Array.isArray(tiles[k])) { keys[k] = true; ways = ways.concat(tiles[k]); }
    }
    return ways;
  }

  // roadAt(p) → { cls, urban } от картата (по желание)
  function feed(p, heading, kmh, roadAt, onReady) {
    var bg = root.SSWeather && root.SSWeather.countryAt(p[1],p[0]) === 'bulgaria';
    if (bg) ensure(p, onReady);
    var key = tileKey(p[0],p[1]);
    var local = bg && tiles[key] && tiles[key].cells;
    var bearing = kmh > 7 && Number.isFinite(heading) ? heading : null;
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
    // undefined = няма съвпадение; null = намерен е път, но лимитът е неясен.
    var v = bg ? match(waysAt(p),p,bearing,generalLimit) : undefined;
    var fallback = !bg || (index && (!revision || !index[key])) || Date.now()<retryIndex || Date.now()<retryTile[key];
    if (fallback) {
      var regional = regionalWays(p,onReady);
      if (!bg && bearing != null) {
        // Зареждаме следващата клетка приблизително 20 секунди преди границата.
        var distance = Math.min(800,kmh*20/3.6)/111320, angle = bearing*Math.PI/180;
        var ahead = [p[0]+distance*Math.cos(angle),p[1]+distance*Math.sin(angle)/Math.cos(p[0]*Math.PI/180)];
        if (regionalKey(ahead)!==regionalKey(p)) regionalWays(ahead,onReady);
      }
      var remote = regional && match(regional,p,bearing,generalLimit);
      if (regional && remote !== undefined) v = remote;
    }
    if (bg && v === undefined && !local && fallback) v = generalLimit(null);
    v = v || null;
    if (shown === null && v !== null) { shown = v; candN = 0; return shown; }
    if (v === shown) { candN = 0; return shown; }
    if (v === cand) candN++; else { cand = v; candN = 1; }
    if (candN >= 2) { shown = v; candN = 0; }
    return shown;
  }

  function reset() { shown = cand = null; candN = 0; }
  var api = { feed: feed, reset: reset, match: match, way: way, decode: decode };
  if (typeof module !== "undefined") module.exports = api; else root.SSRoadLim = api;
})(this);
