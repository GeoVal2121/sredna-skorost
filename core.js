// Логика без UI: геометрия, модел на отсечките, проследяване на средната скорост.
(function (root) {
  "use strict";
  var R = 6371000;
  function rad(x) { return x * Math.PI / 180; }
  function dist(a, b) { // метри, a/b = [lat, lon]
    var dLa = rad(b[0] - a[0]), dLo = rad(b[1] - a[1]);
    var h = Math.sin(dLa / 2) * Math.sin(dLa / 2) +
      Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // Explicit published section length takes precedence over road chainage subtraction.
  function sectionLength(r) {
    if (r[8] == null) return Math.abs(r[4] - r[2]);
    if (!Number.isFinite(r[8]) || r[8] <= 0) throw new Error("Invalid section length");
    return r[8] / 1000;
  }

  // overrides: { "T:Чирпан": { p:[lat,lon], src:"osm"|"manual" } }
  function addEuropeanSections(data, rows, geometry) {
    rows.forEach(function (row) {
      var id = row[0], road = "eu-" + id, start = row[8] || "Вход", end = row[9] || "Изход";
      data.roads[road] = row[7] ? row[7] + " · Tutor · Италия" : row[6] + " · OSM " + id;
      data.points[road + ":" + start] = row[1];
      data.points[road + ":" + end] = row[2];
      data.exact.push(road + ":" + start, road + ":" + end);
      data.sections.push([road, start, row[10] ?? 0, end, row[11] ?? row[3] / 1000, row[4], "+", "-", row[3], 1000000000 + id]);
      geometry[(1000000000 + id) + "f"] = row[5];
    });
  }

  function buildModel(data, overrides) {
    var points = {}, sections = [], k;
    var exact = {}; (data.exact || []).forEach(function (x) { exact[x] = 1; });
    for (k in data.points) points[k] = { key: k, p: data.points[k], src: (data.official || []).indexOf(k) >= 0 ? "bgtoll" : exact[k] ? "osm" : "approx" };
    applyOverrides(points, overrides);
    data.sections.forEach(function (r, i) {
      if (r[9] != null) i = r[9];
      var road = r[0], a = road + ":" + r[1], b = road + ":" + r[3], L = sectionLength(r);
      points[a].km = r[2]; points[b].km = r[4];
      var base = { road: road, roadName: data.roads[road], L: L };
      if (r[6] !== "-") sections.push(Object.assign({ id: i + "f", from: r[1], to: r[3], fromKey: a, toKey: b, limit: Array.isArray(r[5]) ? r[5][0] : r[5], upcoming: r[6] === "u" }, base));
      if (r[7] !== "-") sections.push(Object.assign({ id: i + "r", from: r[3], to: r[1], fromKey: b, toKey: a, limit: Array.isArray(r[5]) ? r[5][1] : r[5], upcoming: r[7] === "u" }, base));
    });
    return { points: points, sections: sections };
  }

  // Sum certified coverage by road chainage; gaps and upcoming directions are excluded.
  function measureSections(model, keys) {
    var result = { sections: [], points: keys.length ? [keys[0]] : [], total: 0, gaps: 0, error: null };
    for (var i = 1; i < keys.length; i++) {
      var start = model.points[keys[i - 1]], end = model.points[keys[i]], road = keys[i - 1].split(":")[0];
      if (!start || !end || keys[i].split(":")[0] !== road || start.km === end.km) { result.error = result.sections.length ? "В момента измервате друго разстояние. Натиснете „Изчисти“ и изберете две сини точки в участъка, който искате да измерите." : "Между тези точки няма сертифицирана отсечка в избраната посока."; return result; }
      var sign = end.km > start.km ? 1 : -1;
      var legs = model.sections.filter(function (s) {
        var a = model.points[s.fromKey].km, b = model.points[s.toKey].km;
        return s.road === road && !s.upcoming && (b - a) * sign > 0 && (a - start.km) * sign >= 0 && (end.km - b) * sign >= 0;
      }).sort(function (a, b) { return (model.points[a.fromKey].km - model.points[b.fromKey].km) * sign; });
      if (!legs.length) { result.error = "Между тези точки няма сертифицирана отсечка в избраната посока."; return result; }
      var cursor = keys[i - 1];
      for (var j = 0; j < legs.length; j++) {
        var leg = legs[j];
        if (result.sections.some(function (s) { return parseInt(s.id, 10) === parseInt(leg.id, 10); })) { result.error = "В момента измервате друго разстояние. Натиснете „Изчисти“ и изберете две сини точки в участъка, който искате да измерите."; return result; }
        if (cursor !== leg.fromKey) { result.gaps++; result.points.push(leg.fromKey); }
        result.sections.push(leg); result.points.push(leg.toKey); result.total += leg.L; cursor = leg.toKey;
      }
      if (cursor !== keys[i]) { result.gaps++; result.points.push(keys[i]); }
    }
    return result;
  }

  function applyOverrides(points, overrides) {
    for (var k in overrides || {}) if (points[k]) { points[k].p = overrides[k].p; points[k].src = overrides[k].src; }
  }

  function Tracker(model, opts) {
    this.m = model;
    this.lineOf = opts && opts.lineOf;
    this.margin = (opts && opts.margin != null) ? opts.margin : 3;
    this.reset();
  }
  Tracker.prototype.reset = function () {
    this.speedAnchor = null; this.last = null; this.odo = 0; this.speed = 0; this.speedValid = false; this.speedEstimated = false;
    this.near = {}; this.prevD = {}; this.cands = []; this.active = null; this.announced = {};
    this.lastOver = -1e12;
  };
  Tracker.prototype.radius = function (pt) { return pt.src === "approx" ? 2500 : 250; };

  // fix: { lat, lon, t (ms), speed (m/s или null), acc (m) }
  Tracker.prototype.feed = function (fix) {
    var ev = [], p = [fix.lat, fix.lon], self = this;
    if (fix.acc != null && fix.acc > 100) return ev; // твърде неточна позиция
    var v = Number.isFinite(fix.speed) && fix.speed >= 0 && fix.speed < 90 ? fix.speed : null;
    var previous = this.last, previousOdo = this.odo;
    var nativeSpeed = v;
    var estimated = false;
    if (this.last) {
      var dt = (fix.t - this.last.t) / 1000;
      if (dt <= 0) return ev;
      var dd = dist(this.last.p, p);
      // For consecutive native speed samples, GPS position jitter is not distance travelled.
      if (dt <= 5 && this.last.nativeSpeed != null && nativeSpeed != null) {
        this.odo += (this.last.nativeSpeed + nativeSpeed) * 0.5 * dt;
      } else if (dd / dt < 90) {
        this.odo += dd;
      }
      if (v == null && Number.isFinite(fix.acc) && fix.acc <= 20 && Number.isFinite(this.last.acc) && this.last.acc <= 20) {
        var anchor = this.speedAnchor || this.last;
        var seconds = (fix.t - anchor.t) / 1000;
        if (seconds < 0.5) {
          this.speedAnchor = anchor;
          if (this.speedEstimated) { v = this.speed / 3.6; estimated = true; }
        } else {
          var metres = anchor === this.last ? dd : dist(anchor.p, p);
          if (seconds <= 5 && metres / seconds < 90) {
            v = metres <= Math.max(anchor.acc, fix.acc) ? 0 : metres / seconds;
            estimated = true;
          }
          this.speedAnchor = estimated && v === 0 && seconds < 4 ? anchor : null;
        }
      } else this.speedAnchor = null;
    }
    this.speedEstimated = estimated;
    this.speedValid = v != null;
    this.speed = (v || 0) * 3.6;
    this.last = { p: p, t: fix.t, acc: fix.acc, nativeSpeed: nativeSpeed };

    var pts = this.m.points, k;
    for (k in pts) {
      var pt = pts[k], d = dist(pt.p, p), r = this.radius(pt), n = this.near[k];
      // приближаване към начало на отсечка
      var prev = this.prevD[k];
      if (d < 8000) this.prevD[k] = d; else delete this.prevD[k];
      if (prev != null && d < prev && d < r + 1500 && !n && (!this.announced[k] || fix.t - this.announced[k] > 15 * 60000)) {
        var ahead = this.sectionAhead(k, p);
        if (ahead && !(this.active && this.active.sec.toKey === k)) {
          this.announced[k] = fix.t;
          ev.push({ type: "approach", sec: ahead, dist: d, approx: pt.src === "approx" });
        }
      }
      // преминаване през рамка: минимум на разстоянието в радиуса
      if (d < r) {
        if (!n) n = this.near[k] = { min: d, t: fix.t, odo: this.odo, p: p, passed: false };
        else if (d < n.min) { n.min = d; n.t = fix.t; n.odo = this.odo; n.p = p; }
        if (!n.passed && this.lineOf && pt.src !== "approx" && previous && dt <= 3 &&
            Number.isFinite(previous.acc) && Number.isFinite(fix.acc) &&
            previous.acc <= 20 && fix.acc <= 20 && dd >= Math.max(4, previous.acc, fix.acc) &&
            dd / dt < 90 && (v == null || v >= 2) && d <= dd + 46) {
          var crossing = this.crossing(pt, previous.p, p);
          if (crossing) {
            n.passed = true;
            n.t = previous.t + crossing.fraction * (fix.t - previous.t);
            n.odo = previousOdo + crossing.fraction * (this.odo - previousOdo);
            n.p = pt.p;
            this.pass(k, n, ev);
            if (crossing.sec && !this.active) {
              this.adopt(crossing.sec, n.t, (this.odo - n.odo) / 1000, false);
              ev.push({ type: "enter", sec: crossing.sec });
            }
          }
        }
        if (!n.passed && d > n.min + Math.max(80, r * 0.15)) { n.passed = true; this.pass(k, n, ev); }
      } else if (n) {
        if (!n.passed) this.pass(k, n, ev);
        delete this.near[k];
      }
    }

    // потвърждаване на посоката след навлизане
    if (this.cands.length) {
      var keep = [], best = null;
      this.cands.forEach(function (c) {
        var trav = self.odo - c.odo0, need = Math.min(1500, c.sec.L * 300);
        if (trav < need) { keep.push(c); return; }
        var prog = c.dEnd0 - dist(p, pts[c.sec.toKey].p);
        if (prog > 0.5 * trav && (!best || prog > best.prog)) { c.prog = prog; best = c; }
      });
      this.cands = keep;
      if (best && !this.active) {
        this.active = { sec: best.sec, t0: best.t0, odo0: best.odo0, minDEnd: Infinity };
        this.cands = [];
        ev.push({ type: "enter", sec: best.sec });
      }
    }

    if (this.active) {
      var a = this.active, s = a.sec, dEnd = dist(p, pts[s.toKey].p), travKm = (this.odo - a.odo0) / 1000;
      a.minDEnd = Math.min(a.minDEnd, dEnd);
      if (dEnd > a.minDEnd + 3000 || travKm > s.L * 1.3 + 3) {
        ev.push({ type: "abort", sec: s });
        this.active = null;
      } else {
        var st = this.activeState(fix.t);
        // предупреждение веднага при превишаване, после на всеки 60 сек.; съобщение при връщане под лимита
        var isOver = st.status === "over" && travKm > 0.5;
        if (isOver && (!a.over || fix.t - this.lastOver > 60000)) {
          this.lastOver = fix.t; a.over = true;
          ev.push({ type: "over", sec: s, avg: st.avg, rec: st.rec });
        } else if (!isOver && a.over && st.avg != null && st.avg <= s.limit) {
          a.over = false;
          ev.push({ type: "back", sec: s, avg: st.avg });
        }
      }
    }
    return ev;
  };

  // Пресичане на рамката между две измервания по посоката на местното платно.
  Tracker.prototype.crossing = function (pt, before, after) {
    var course = bearing(before, after), best = null;
    for (var i = 0; i < this.m.sections.length; i++) {
      var sec = this.m.sections[i], entering = sec.fromKey === pt.key;
      if (!entering && !(this.active && this.active.sec === sec && sec.toKey === pt.key)) continue;
      var line = this.lineOf(sec);
      if (!line || line.length < 2) continue;
      var step = entering ? 1 : -1, start = entering ? 0 : line.length - 1;
      var gate = line[start], j = start + step;
      while (line[j + step] && dist(gate, line[j]) < 30) j += step;
      if (dist(gate, pt.p) > 30) continue;
      var angle = entering ? bearing(gate, line[j]) : bearing(line[j], gate);
      var alignment = Math.cos(rad(course - angle));
      if (alignment < 0.85 || (best && (!entering || (best.sec && alignment <= best.alignment)))) continue;
      var a = dist(gate, before) * Math.cos(rad(bearing(gate, before) - angle));
      var b = dist(gate, after) * Math.cos(rad(bearing(gate, after) - angle));
      if (a > 0 || b < 0 || b <= a) continue;
      var fraction = -a / (b - a);
      var point = [before[0] + fraction * (after[0] - before[0]), before[1] + fraction * (after[1] - before[1])];
      if (dist(point, gate) > 16) continue;
      best = { fraction: fraction, alignment: alignment, sec: entering ? sec : null };
    }
    return best;
  };

  Tracker.prototype.sectionAhead = function (key, p) {
    var pts = this.m.points, best = null;
    this.m.sections.forEach(function (s) {
      if (s.fromKey !== key) return;
      var end = pts[s.toKey].p;
      if (dist(p, end) > dist(pts[key].p, end)) best = s; // краят е зад рамката → тази посока
    });
    return best;
  };

  Tracker.prototype.pass = function (key, n, ev) {
    var a = this.active, pts = this.m.points, self = this;
    if (a && a.sec.toKey === key) {
      var hours = (n.t - a.t0) / 3600000, avg = hours > 0 ? a.sec.L / hours : 0;
      ev.push({ type: "finish", sec: a.sec, avg: avg, over: a.sec.limit != null && avg > a.sec.limit, minutes: hours * 60 });
      this.active = null;
    }
    this.m.sections.forEach(function (s) {
      if (s.fromKey !== key) return;
      if (self.cands.some(function (c) { return c.sec === s; })) return;
      self.cands.push({ sec: s, t0: n.t, odo0: n.odo, dEnd0: dist(n.p, pts[s.toKey].p) });
    });
  };

  Tracker.prototype.activeState = function (t) {
    var a = this.active; if (!a) return null;
    var s = a.sec, h = Math.max((t - a.t0) / 3600000, 0), trav = Math.max((this.odo - a.odo0) / 1000, 0);
    var remaining = Math.max(s.L - trav, 0), target = s.limit - this.margin;
    var avg = h > 10 / 3600 ? trav / h : null;
    var remT = s.L / target - h, rec;
    if (s.limit == null || remaining < 0.05) rec = null;
    else if (remT <= 0) rec = s.limit;
    else rec = Math.min(s.limit, remaining / remT);
    var v = Math.max(this.speed, 1), predicted = s.L / (h + remaining / v);
    var status = s.limit == null || avg == null ? "ok" : avg > s.limit ? "over" : avg > target ? "warn" : "ok";
    return { sec: s, elapsedMin: h * 60, trav: trav, remaining: remaining, avg: avg, rec: rec, predicted: predicted, status: status };
  };

  // Включване на отсечка без засечена начална рамка (пропусната рамка или презареждане).
  // t0 = времето при началната рамка; trav = изминато от рамката, км.
  Tracker.prototype.adopt = function (sec, t0, trav, approx) {
    this.cands = [];
    this.active = { sec: sec, t0: t0, odo0: this.odo - trav * 1000, minDEnd: Infinity, approx: !!approx };
  };

  // Ако позицията е по линията на отсечка, по нейната посока, но рамката не е засечена:
  // време на влизане по интерполация от предишната позиция (approx при пауза над 10 с) или по скоростта.
  Tracker.prototype.recover = function (p, now, prev, lineOf) {
    if (this.active || this.cands.length || !prev || now - prev.t > 15 * 60e3) return null;
    var self = this, pts = this.m.points, found = null;
    this.m.sections.forEach(function (s) {
      if (found) return;
      var a = pts[s.fromKey].p, b = pts[s.toKey].p;
      if (dist(p, a) + dist(p, b) > s.L * 1300 + 500) return;
      var L = lineOf(s), q = project(L, p);
      if (q.d > 60 || q.s < 200 || q.s > q.len - 200) return;
      var q0 = project(L, prev.p), s0;
      if (q0.d <= 60 && q0.s > 0) s0 = q0.s;
      else if (dist(prev.p, a) < 5000) s0 = -dist(prev.p, a);
      else return;
      if (q.s - s0 < 20) return;
      var t0, approx;
      if (s0 <= 0) { t0 = prev.t + (now - prev.t) * (-s0) / (q.s - s0); approx = now - prev.t > 10000; }
      else {
        var v = (q.s - s0) / Math.max((now - prev.t) / 1000, 0.5);
        if (!(v > 3 && v < 70)) return;
        t0 = prev.t - s0 / v * 1000; approx = true;
      }
      self.adopt(s, t0, q.s / 1000, approx);
      found = s;
    });
    return found;
  };

  // Проекция на точка върху линия [[lat,lon],...]: s = метри от началото по линията, d = отклонение, len = обща дължина.
  function project(line, p) {
    var best = { s: 0, d: Infinity, len: 0 }, acc = 0, k = Math.cos(rad(p[0])) * 111320;
    for (var i = 1; i < line.length; i++) {
      var a = line[i - 1], b = line[i], seg = dist(a, b);
      var ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * 110540, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * 110540;
      var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
      var d = Math.sqrt(Math.pow(ax + t * dx, 2) + Math.pow(ay + t * dy, 2));
      if (d < best.d) { best.d = d; best.s = acc + t * seg; }
      acc += seg;
    }
    best.len = acc;
    return best;
  }

  // Най-близко начало на отсечка (за празния екран)
  Tracker.prototype.nearest = function () {
    if (!this.last) return null;
    var p = this.last.p, pts = this.m.points, best = null, bd = Infinity;
    this.m.sections.forEach(function (s) {
      var d = dist(p, pts[s.fromKey].p);
      if (d < bd) { bd = d; best = s; }
    });
    return best ? { sec: best, dist: bd } : null;
  };

  // ---------- стационарни камери: предупреждение само когато камерата е напред по посоката ----------
  function bearing(a, b) {
    var y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0])),
      x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function CamWatch(cams) { this.cams = cams || []; this.said = {}; this.last = null; this.heading = null; this.ahead = null; }
  // ahead: най-близката камера пред нас { cam, dist, id } или null, след всяко feed
  // fix: { p:[lat,lon], t (ms), speed (км/ч), heading (°|null) }
  CamWatch.prototype.feed = function (fix) {
    var ev = [], self = this, p = fix.p;
    if (fix.heading != null && !isNaN(fix.heading) && fix.speed > 5) this.heading = fix.heading;
    else if (this.last && dist(this.last, p) > 15) this.heading = bearing(this.last, p);
    if (!this.last || dist(this.last, p) > 15) this.last = p;
    var shown = this.ahead && this.ahead.id; this.ahead = null;
    if (this.heading == null) return ev;
    this.cams.forEach(function (c, i) {
      var d = dist(p, [c[0], c[1]]); if (d > 800) return;
      var diff = Math.abs(((bearing(p, [c[0], c[1]]) - self.heading + 540) % 360) - 180);
      if (c[5]) i = 'osm-' + c[5];
      // показаната остава и в завой, докато не я подминем
      if (diff < (d < 40 ? 90 : i === shown ? 70 : 40) && (!self.ahead || d < self.ahead.dist)) self.ahead = { cam: c, dist: d, id: i };
      if (diff > 40 && d > 40) return; // камерата не е пред нас
      var s = self.said[i] || (self.said[i] = { t: -1e12 });
      if (fix.t - s.t > 600000) { s.t = fix.t; s.over = false; ev.push({ type: "cam", cam: c, dist: d }); }
      if (c[2] && fix.speed > c[2] + 2 && d < 350 && !s.over) { s.over = true; ev.push({ type: "camOver", cam: c, dist: d, speed: fix.speed }); }
    });
    return ev;
  };

  function decodePolyline(s) { // Google polyline, 5 знака → [[lat, lon]]
    var i = 0, la = 0, lo = 0, out = [];
    while (i < s.length) {
      for (var k = 0; k < 2; k++) {
        var r = 0, sh = 0, c;
        do { c = s.charCodeAt(i++) - 63; r |= (c & 31) << sh; sh += 5; } while (c >= 32);
        var d = (r & 1) ? ~(r >> 1) : (r >> 1);
        if (k) lo += d; else la += d;
      }
      out.push([la / 1e5, lo / 1e5]);
    }
    return out;
  }

  // височина на слънцето в градуси (точност ~0,5°); под -0,833° = след залез / преди изгрев
  function sunAlt(lat, lon, t) {
    var d = t / 864e5 - 10957.5, g = rad(357.529 + 0.98560028 * d), q = 280.459 + 0.98564736 * d;
    var L = rad(q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)), e = rad(23.439 - 3.6e-7 * d);
    var dec = Math.asin(Math.sin(e) * Math.sin(L)), ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
    var H = rad(280.46061837 + 360.98564736629 * d + lon) - ra;
    return Math.asin(Math.sin(rad(lat)) * Math.sin(dec) + Math.cos(rad(lat)) * Math.cos(dec) * Math.cos(H)) * 180 / Math.PI;
  }

  // Where the arrow belongs, given fixes that scatter around the truth (a Kalman filter). Speed and course from GPS are far
  // steadier than its position, so they carry the point forward and each fix only pulls it, the harder the more accurate it is.
  // Measurements of average speed keep using the untouched fixes.
  function Steady() { this.p = null; }
  Steady.prototype.feed = function (fix) {
    var raw = [fix.lat, fix.lon], noise = Math.pow(Math.max(5, fix.acc), 2), dt = this.p ? (fix.t - this.t) / 1000 : 0;
    var known = Number.isFinite(fix.speed), course = known && fix.speed >= 1 && Number.isFinite(fix.heading) ? fix.heading : null;
    // A weak fix carries no speed. For a few seconds the last measured one still holds.
    if (!known && fix.acc > 30 && dt > 0 && fix.t - this.seen <= 3000) fix = Object.assign({}, fix, { speed: this.v, heading: this.course });
    else { this.v = known ? fix.speed : null; this.seen = fix.t; }
    if (!(dt > 0 && dt <= 10)) return this.start(raw, noise, fix, course);
    var v = Number.isFinite(fix.speed) ? fix.speed : null, way = course != null ? course : fix.acc > 30 && v >= 1 ? this.course : null, p = this.p;
    if (way != null && v != null) {
      // Halfway between the old and the new course, so bends are followed.
      var turn = this.course == null ? 0 : ((way - this.course + 540) % 360) - 180, r = (way - turn / 2) * Math.PI / 180, d = v * dt;
      p = [p[0] + d * Math.cos(r) / 111320, p[1] + d * Math.sin(r) / (111320 * Math.cos(p[0] * Math.PI / 180))];
    }
    // How far the truth may have strayed from the prediction meanwhile.
    this.var += Math.pow(v == null ? 3 : way != null ? 1 + 0.05 * v : Math.max(0.3, v), 2) * dt;
    // One impossible fix is ignored; the third in a row means that the prediction is wrong.
    if (dist(p, raw) > 3 * Math.sqrt(this.var + noise)) { if (++this.missed >= 3) return this.start(raw, noise, fix, course); }
    else {
      var pull = this.var / (this.var + noise);
      p = [p[0] + (raw[0] - p[0]) * pull, p[1] + (raw[1] - p[1]) * pull];
      this.var *= 1 - pull; this.missed = 0;
    }
    if (way != null) this.course = way;
    return this.show(p, fix);
  };
  Steady.prototype.start = function (raw, noise, fix, course) { this.var = noise; this.missed = 0; this.course = course; return this.show(raw, fix); };
  Steady.prototype.show = function (p, fix) {
    this.p = p; this.t = fix.t;
    return Object.assign({}, fix, { lat: p[0], lon: p[1], acc: Math.min(fix.acc, Math.max(5, Math.sqrt(this.var))) });
  };

  var api = { Steady: Steady, addEuropeanSections: addEuropeanSections, measureSections: measureSections, sunAlt: sunAlt, CamWatch: CamWatch, bearing: bearing, decodePolyline: decodePolyline, dist: dist, buildModel: buildModel, applyOverrides: applyOverrides, project: project, Tracker: Tracker };
  if (typeof module !== "undefined") module.exports = api; else root.SSCore = api;
})(this);
