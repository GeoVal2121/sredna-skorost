// Ограничение на скоростта на пътя, по който се движите.
// Данни: lim/*.json – ограниченията от OpenStreetMap за България, свалени предварително (плочки 0,5°).
// Общи правила само при разпозната държава и подходящ път.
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
    // Знак само за обратната посока: за тази няма записан, затова важи общото правило.
    var limit = best.fwd ? best.w.f : best.w.b, opposite = !best.w.one && (best.fwd ? best.w.b : best.w.f);
    return limit || (generalLimit && (best.w.roadClass || opposite) ? generalLimit(best.w.roadClass || "unclassified",best.w) : null);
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
    if (p[0]<30 || p[0]>=87 || p[1]<-36 || p[1]>=88) return null;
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
      .catch(function(){
        regionalTiles.set(key,{ways:[],retry:Date.now()+15000});
        if(onReady)onReady();
      });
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

  // Лек автомобил без ремарке, нормални условия. В града / извън / магистрала.
  // null: няма единна стойност или правилото изисква още данни.
  var rules = {
    AL:[40,80,130], AD:[50,null,null], AM:[60,90,110], AT:[50,100,130], AZ:[60,90,110],
    BY:[60,90,120], BE:[null,null,120], BA:[50,80,130], BG:[50,90,140], HR:[50,90,130],
    CY:[50,80,100], CZ:[50,90,130], DK:[50,80,130], EE:[50,90,null], FI:[50,80,null],
    FR:[50,80,130], GE:[60,90,110], DE:[50,100,null], GR:[30,90,130], HU:[50,90,130],
    IS:[50,null,null], IE:[50,null,120], IT:[50,90,130], KZ:[60,100,null], XK:[50,80,130],
    LV:[50,90,null], LI:[50,80,null], LT:[50,null,null], LU:[50,90,130], MT:[50,80,null],
    MD:[50,90,null], MC:[50,null,null], ME:[50,80,130], NL:[50,80,null], MK:[50,80,130],
    NO:[50,80,null], PL:[50,90,140], PT:[50,90,120], RO:[50,90,130], RU:[60,90,110],
    SM:[null,null,null], RS:[50,80,130], SK:[50,90,130], SI:[50,90,130], ES:[null,90,120],
    SE:[50,70,110], CH:[50,80,120], TR:[50,90,null], UA:[50,90,130], GB:[48.28,96.56,112.65],
    VA:[null,null,null]
  };
  function countryAt(x,y,strict) {
    var areas = root.SS_ROAD_AREAS;
    if (!areas) return root.SSWeather && root.SSWeather.countryAt(x,y)==='bulgaria' ? 'BG' : '';
    for (var a of areas) {
      if (x<a[1] || y<a[2] || x>a[3] || y>a[4]) continue;
      if (!a.rings) a.rings=a[5].map(decode);
      var inside=false;
      for (var ring of a.rings) {
        for (var i=0,j=ring.length-1;i<ring.length;j=i++) {
          var u=ring[i],v=ring[j];
          if ((u[1]>y)!==(v[1]>y) && x<(v[0]-u[0])*(y-u[1])/(v[1]-u[1])+u[0]) inside=!inside;
        }
      }
      if (inside) return a[0];
    }
    // Тесни проливи и пропуски в бреговата линия. Не пренасяме режим през граница.
    if (!strict && areas.some(a=>x>=a[1] && x<=a[3] && y>=a[2] && y<=a[4])) {
      var west=countryAt(x-.02,y,true);
      if (west && west===countryAt(x+.02,y,true)) return west;
    }
    return '';
  }

  function statutory(area,cls,urban,w) {
    var c=area.slice(0,2), rule=rules[c];
    if (!rule) return null;
    w=w||{};
    if (w.regime) {
      var parts=w.regime.split(':');
      if (parts[0]!==c) return null;
      if (parts[1]==='motorway') cls='motorway';
      else if (parts[1]==='urban'||parts[1]==='rural') {
        urban=parts[1]==='urban';
        if (cls==='trunk') cls='primary';
      } else if (parts[1]==='expressway') return ({BG:120,RO:120,GR:110})[c] || null;
      else return null;
    }
    if (cls==='motorway') {
      if (c==='LT') {
        var month=Number(new Intl.DateTimeFormat('en',{timeZone:'Europe/Vilnius',month:'numeric'}).format());
        return month>=4 && month<=10 ? 130 : 110;
      }
      if (c==='CZ'||c==='SK'||c==='ES') return urban===true ? (c==='SK'?90:80) : urban===false ? rule[2] : null;
      return rule[2];
    }
    if (cls==='living_street' && c==='BG') return 20;
    if (!/^(primary|secondary|tertiary|minor|residential|unclassified)$/.test(cls) || typeof urban!=='boolean') return null;
    if (c==='BE') {
      if (urban) return area==='BE-C'?30:area==='BE-F'||area==='BE-W'?50:null;
      return area==='BE-F'?70:area==='BE-W'?90:null;
    }
    if (urban) {
      if (area==='GB-W') return 32.19;
      if (c==='GR'||c==='ES') {
        if (c==='GR' && w.divided) return 50;
        if (!w.lanes) return null;
        if (w.one) return w.lanes>=2 ? 50 : 30;
        if (w.lanes===2) return 30;
        if (w.forward>=2 && w.backward>=2) return 50;
        return null;
      }
      return rule[0];
    }
    if (c==='RO' && w.european) return 100;
    if (c==='AD') return /^CG/.test(w.ref)?90:/^CS/.test(w.ref)?60:null;
    if (c==='IE') return /^N/.test(w.ref)?100:/^R/.test(w.ref)?80:/^L/.test(w.ref)?60:null;
    if (c==='IS'||c==='LT'||c==='LV') {
      if (/^(asphalt|concrete|paved)$/.test(w.surface)) return 90;
      if (/^(gravel|unpaved|dirt|ground|compacted|fine_gravel)$/.test(w.surface)) return c==='LT'?70:80;
      return null;
    }
    if (w.divided) return ({GB:112.65,TR:110,UA:110,KZ:110,FR:110})[c] || null;
    if (c==='DE' && (w.forward>=2 && w.backward>=2)) return null;
    if (c==='AL' && cls==='primary') return null;
    return rule[1];
  }
  var previousArea, shownGeneral=false;
  // roadAt(p) → { cls, urban } от картата (по желание)
  function feed(p, heading, kmh, roadAt, onReady) {
    var area=countryAt(p[1],p[0]), bg=area==='BG';
    if (previousArea!==area) { reset(); previousArea=area; }
    if (bg) ensure(p, onReady);
    var key = tileKey(p[0],p[1]);
    var local = bg && tiles[key] && tiles[key].cells;
    var bearing = kmh > 7 && Number.isFinite(heading) ? heading : null;
    var general=false;
    function generalLimit(cls,w) {
      general=true;
      var r = (!w?.regime || cls==='motorway') && roadAt && roadAt(p);
      return statutory(area,cls || r?.cls,r?.settlement,w);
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
      if (regional) {
        var localGeneral=general;
        general=false;
        var remote=match(regional,p,bearing,generalLimit);
        if (remote !== undefined) v=remote;
        else general=localGeneral;
      }
    }
    if (v === undefined && (local || (fallback && (bg || regional)))) v = generalLimit(null);
    v = v || null;
    // Уточнен знак заменя общата стойност веднага, включително при асинхронно зареждане.
    if (v === shown || (v !== null && (shown === null || (shownGeneral && !general)))) {
      shown = v; shownGeneral = general; candN = 0; return shown;
    }
    if (v === cand) candN++; else { cand = v; candN = 1; }
    if (candN >= 2) { shown = v; shownGeneral = general; candN = 0; }
    return shown;
  }

  function reset() { shown = cand = null; shownGeneral = false; candN = 0; }
  var api = { countryAt:countryAt, statutory:statutory, feed: feed, reset: reset, match: match, way: way, decode: decode };
  if (typeof module !== "undefined") module.exports = api; else root.SSRoadLim = api;
})(this);
