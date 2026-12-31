// „Реалистичен 3D“: фасади, покриви и земя върху сградите от картата. Зарежда се само при включена настройка.
// Един файл за двете страни: във worker подготвя сградите, в страницата ги рисува.
(function () {
  "use strict";
  // Плочка от материала: етажи, прозоречни оси, ширина на ос и височина на етаж в метри. 0 витрини, 1–4 рисувани, 5–13 снимки.
  var MATERIAL = [[1,4,4,4],[4,4,3,3.3],[4,4,3.2,3],[4,4,3.1,2.8],[4,4,3.1,2.9],[11,1,24.8,3],[7,1,14.7,3.1],[8,1,22.2,3.5],[5,1,17.4,3.6],[5,1,16,3.2],[5,1,16.3,3.3],[8,1,32.1,2.9],[7,1,27.1,2.8],[6,1,19.6,3.3]];
  var ROOF = 201, FLAT = 202, PLAIN = 203, SHOP = 100, BYTES = 24, EARTH = 40075016.686;
  // Metres in one unit of the mercator square at the middle of a z14 tile.
  function tileMetres(y) { return EARTH / Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / 16384)); }

  // ---------- worker: плочка от картата → триъгълници ----------
  function readBuildings(bytes) {
    var at = 0, text = new TextDecoder(), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    function varint() { var n = 0, m = 1, b; do { b = bytes[at++]; n += (b & 127) * m; m *= 128; } while (b > 127); return n; }
    function fields(end, read) {
      while (at < end) {
        var tag = varint(), wire = tag & 7, size = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : 0, start = at;
        if (read(tag >> 3, start + size) !== true) { if (wire === 0) { at = start; varint(); } else at = start + size; }
      }
    }
    function zig(n) { return n % 2 ? -(n + 1) / 2 : n / 2; }
    function value(end) {
      var v = null;
      fields(end, function (f, stop) {
        if (f === 1) v = text.decode(bytes.subarray(at, stop));
        else if (f === 2) v = view.getFloat32(at, true);
        else if (f === 3) v = view.getFloat64(at, true);
        else { v = varint(); if (f === 6) v = zig(v); if (f === 7) v = !!v; return true; }
      });
      return v;
    }
    function rings(end) {
      var out = [], ring = null, x = 0, y = 0;
      while (at < end) {
        var c = varint(), n = c >> 3; c &= 7;
        if (c === 7) continue;
        while (n--) { x += zig(varint()); y += zig(varint()); if (c === 1) out.push(ring = []); ring.push([x, y]); }
      }
      return out;
    }
    var out = [];
    fields(bytes.length, function (f, end) {
      if (f !== 3) return;
      var name = "", keys = [], values = [], extent = 4096, features = [];
      fields(end, function (g, stop) {
        if (g === 1) name = text.decode(bytes.subarray(at, stop));
        else if (g === 2) features.push([at, stop]);
        else if (g === 3) keys.push(text.decode(bytes.subarray(at, stop)));
        else if (g === 4) values.push(value(stop));
        else if (g === 5) { extent = varint(); return true; }
      });
      if (name !== "building") return;
      features.forEach(function (s) {
        var tags = {}, type = 0, shape = [];
        at = s[0];
        fields(s[1], function (g, stop) {
          if (g === 2) while (at < stop) { var k = keys[varint()]; tags[k] = values[varint()]; }
          else if (g === 3) { type = varint(); return true; }
          else if (g === 4) shape = rings(stop);
        });
        if (type === 3 && !tags.hide_3d) out.push({ tags: tags, rings: shape, extent: extent });
      });
    });
    return out;
  }
  function area(r) { return r.reduce(function (s, p, i) { var q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2; }
  // Съседните плочки повтарят сградите по ръба си; всяка рисува само своята част.
  function cut(ring, size) {
    [[0, 0, 1], [0, size, -1], [1, 0, 1], [1, size, -1]].forEach(function (e) {
      var out = [], k = e[0];
      ring.forEach(function (p, i) {
        var q = ring[(i + 1) % ring.length], a = (p[k] - e[1]) * e[2], b = (q[k] - e[1]) * e[2];
        if (a >= 0) out.push(p);
        if (a * b < 0) { var t = a / (a - b), m = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; m[k] = e[1]; out.push(m); }
      });
      ring = out;
    });
    return ring;
  }
  function straighten(r) {
    for (var i = 0; i < r.length && r.length > 3;) {
      var a = r[(i + r.length - 1) % r.length], p = r[i], b = r[(i + 1) % r.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (Math.hypot(p[0] - a[0], p[1] - a[1]) < 0.3 || l > 0.3 && Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l < 0.35) r.splice(i, 1); else i++;
    }
    return r;
  }
  function inset(r, d) {
    return r.map(function (p, i) {
      var a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length];
      function side(s, t) { var l = Math.hypot(t[0] - s[0], t[1] - s[1]) || 1; return [(s[1] - t[1]) / l, (t[0] - s[0]) / l]; }
      var m = side(a, p), n = side(p, b), k = 1 + m[0] * n[0] + m[1] * n[1];
      return k < 0.25 ? null : [p[0] + (m[0] + n[0]) * d / k, p[1] + (m[1] + n[1]) * d / k];
    });
  }
  function buildTile(bytes, y, earcut) {
    var TINT = [[232,220,196],[226,204,164],[212,182,160],[206,204,198],[238,233,222],[198,186,166],[220,200,184],[190,196,190],[214,190,150],[186,176,168]];
    var PANEL = [[206,204,198],[214,206,190],[196,200,200],[222,212,192],[204,190,172]];
    var TILES = [[168,92,68],[152,80,60],[178,108,82],[134,76,62],[160,98,80]], TAR = [[138,136,132],[116,118,120],[156,150,142],[104,102,102]];
    var room = 1 << 16, buffer = new ArrayBuffer(room * BYTES), shorts = new Int16Array(buffer), small = new Int8Array(buffer), used = 0, base = [0, 0];
    function rnd(a, b) { var s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); }
    function pick(l, r) { return l[Math.floor(r * 9973) % l.length]; }
    function short(n) { return Math.max(-32767, Math.min(32767, Math.round(n))); }
    function put(x, y, z, n, u, w, c, layer, bays, floors, seed) {
      if (used === room) {
        var old = small; room *= 2; buffer = new ArrayBuffer(room * BYTES); shorts = new Int16Array(buffer); small = new Int8Array(buffer); small.set(old);
      }
      var s = used * BYTES / 2, b = used * BYTES; used++;
      shorts[s] = short(x * 20); shorts[s + 1] = short(y * 20); shorts[s + 2] = short(z * 20);
      small[b + 8] = n[0] * 127; small[b + 9] = n[1] * 127; small[b + 10] = n[2] * 127;
      shorts[s + 6] = short(u * 64); shorts[s + 7] = short(w * 64);
      small[b + 16] = c[0]; small[b + 17] = c[1]; small[b + 18] = c[2];
      small[b + 20] = layer; small[b + 21] = bays; small[b + 22] = floors; small[b + 23] = seed * 255;
    }
    function wall(a, b, lo, hi, mat, tint, seed, shop) {
      var len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 0.05) return;
      var n = [(b[1] - a[1]) / len, (a[0] - b[0]) / len, 0], m = MATERIAL[mat] || [1, 1, 3, 3], grid = m[1] > 1;
      var layer = mat < 0 || len < m[2] * (grid ? 0.75 : 0.12) ? PLAIN : mat + (shop ? SHOP : 0);
      var floors = Math.max(1, Math.round((hi - lo) / m[3])), cols = grid ? Math.max(1, Math.round(len / m[2])) : len / m[2];
      [[a, lo, 0, 0], [b, lo, cols, 0], [b, hi, cols, floors], [a, lo, 0, 0], [b, hi, cols, floors], [a, hi, 0, floors]].forEach(function (q) {
        put(q[0][0], q[0][1], q[1], n, q[2], q[3], tint, layer, m[1], m[0], seed);
      });
    }
    function face(p, q, r, tint, layer, seed) {
      var x = [q[0]-p[0], q[1]-p[1], q[2]-p[2]], y = [r[0]-p[0], r[1]-p[1], r[2]-p[2]];
      var n = [x[1]*y[2]-x[2]*y[1], x[2]*y[0]-x[0]*y[2], x[0]*y[1]-x[1]*y[0]], l = Math.hypot(n[0], n[1], n[2]); if (l < 1e-4) return;
      n = n.map(function (k) { return k / l; });
      if (n[2] < 0) n = n.map(function (k) { return -k; });
      var flat = Math.hypot(n[0], n[1]), tilted = flat > 0.02, d = tilted ? [-n[1] / flat, n[0] / flat] : [1, 0], slope = Math.max(0.22, flat);
      [p, q, r].forEach(function (k) {
        var i = k[0] - base[0], j = k[1] - base[1];
        put(k[0], k[1], k[2], n, i * d[0] + j * d[1], tilted ? k[2] / slope : i * d[1] - j * d[0], tint, layer, 1, 1, seed);
      });
    }
    function box(x, y, z, w, d, h, angle, tint, seed) {
      var c = Math.cos(angle), s = Math.sin(angle), p = [[-w, -d], [w, -d], [w, d], [-w, d]].map(function (q) { return [x + (q[0] * c - q[1] * s) / 2, y + (q[0] * s + q[1] * c) / 2]; });
      p.forEach(function (a, i) { wall(a, p[(i + 1) % 4], z, z + h, -1, tint, seed); });
      var t = p.map(function (q) { return [q[0], q[1], z + h]; });
      face(t[0], t[1], t[2], tint, PLAIN, seed); face(t[0], t[2], t[3], tint, PLAIN, seed);
    }
    function own(tags) {
      var m = /^#([0-9a-f]{6})$/i.exec(tags.colour || ""), n = m && parseInt(m[1], 16);
      return m ? [n >> 16, n >> 8 & 255, n & 255] : null;
    }
    function raise(rings, low, h, tags, whole) {
      var all = [].concat.apply([], rings), holes = [], count = 0, size = 0;
      rings.forEach(function (r, i) { if (i) holes.push(count); count += r.length; size += area(r); });
      if (size < 14) return;
      base = all[0];
      var tri = earcut([].concat.apply([], all), holes), s, s2, s3;
      // Частите от двете страни на ръба на плочката трябва да изглеждат еднакво.
      if (whole) { s = rnd(all[0][0], all[0][1]); s2 = rnd(all[0][1], h + 3); s3 = rnd(h, all[0][0]); }
      else { s = rnd(h, low); s2 = rnd(low, h + 3); s3 = 0.95; }
      var mat = whole && size < 45 || h - low < 3 ? -1 : size > 2600 && h > 11 ? pick([5, 8, 9, 10, 13], s) : h > 38 ? pick([7, 5, 6, 9, 13], s) :
        h > 23 ? pick([3, 3, 3, 12, 11, 6], s) : h > 16 ? pick([2, 3, 2, 4, 1, 6], s) : h > 8 ? pick([1, 2, 1, 4, 2], s) : pick([1, 4], s);
      var drawn = mat < 5, tint = drawn ? own(tags) || pick(mat === 3 ? PANEL : TINT, s2) : [255, 253, 250], tar = pick(TAR, s3), tile = pick(TILES, s2);
      var one = whole && rings.length === 1 && !low, first = rings[0], edge = null, up = 0;
      var quad = one && first.length === 4 && size < 560 && h < 21 && mat !== 3 && inset(first, -0.45).every(Boolean);
      if (!quad && one && h < 23 && size > 60 && size < 1500 && (mat === 1 || mat === 2) && s3 < 0.85) {
        var d = Math.min(3.4, Math.sqrt(size) * 0.2), r = inset(first, d);
        if (inset(first, -0.4).every(Boolean) && r.every(Boolean) && area(r) > size * 0.25 && r.every(function (p, i) {
          var j = (i + 1) % r.length; return (r[j][0] - p[0]) * (first[j][0] - first[i][0]) + (r[j][1] - p[1]) * (first[j][1] - first[i][1]) > 0;
        })) { edge = r; up = d * 0.62; }
      }
      var top = quad || edge ? h : h + (size > 120 && h > 6 ? 0.7 : 0), dim = function (k) { return tint.map(function (c) { return c * k; }); };
      rings.forEach(function (ring) {
        ring.forEach(function (a, i) {
          var b = ring[(i + 1) % ring.length];
          if (a.rim && b.rim && (a.rim & b.rim)) return;
          wall(a, b, low, h, mat, tint, s, drawn && mat > 0 && !low && h > 9 && s3 < 0.4);
          if (top > h) { wall(a, b, h, top, -1, dim(0.93), s); wall(b, a, h, top, -1, dim(0.8), s); }
        });
      });
      function corner(k, n) { var q = [0, 1, 2].map(function (i) { return n[tri[k + i]]; }); return [(q[0][0] + q[1][0] + q[2][0]) / 3, (q[0][1] + q[1][1] + q[2][1]) / 3, Math.abs((q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]))]; }
      function lid(n, z) { for (var i = 0; i < tri.length; i += 3) face.apply(null, [0, 1, 2].map(function (k) { return [n[tri[i + k]][0], n[tri[i + k]][1], z]; }).concat([tar, FLAT, s])); }
      var j, t, c;
      if (quad) {
        var o = inset(first, -0.45), len = function (p, q) { return Math.hypot(p[0] - q[0], p[1] - q[1]); };
        if (len(o[0], o[1]) < len(o[1], o[2])) o.push(o.shift());
        var w = len(o[1], o[2]), z = h + Math.min(4.2, w * 0.34), e = [(o[1][0] + o[2][0]) / 2, (o[1][1] + o[2][1]) / 2], f = [(o[3][0] + o[0][0]) / 2, (o[3][1] + o[0][1]) / 2];
        t = s3 < 0.5 ? 0.02 : Math.min(0.46, w * 0.42 / len(o[0], o[1]));
        var E = [e[0] + (f[0] - e[0]) * t, e[1] + (f[1] - e[1]) * t, z], F = [f[0] + (e[0] - f[0]) * t, f[1] + (e[1] - f[1]) * t, z];
        var g = o.map(function (p) { return [p[0], p[1], h - 0.2]; });
        [[g[0], g[1], E], [g[0], E, F], [g[1], g[2], E], [g[2], g[3], F], [g[2], F, E], [g[3], g[0], F]].forEach(function (k) { face(k[0], k[1], k[2], tile, ROOF, s); });
        t = 0.3 + s2 * 0.4;
        if (size > 45) box(E[0] * t + F[0] * (1 - t) + 0.3, E[1] * t + F[1] * (1 - t), z - 1, 0.9, 0.7, 2, s * 6, [150, 112, 96], s);
      } else if (edge) {
        var out = inset(first, -0.4);
        first.forEach(function (p, i) {
          var j = (i + 1) % first.length, a = [out[i][0], out[i][1], h - 0.15], b = [out[j][0], out[j][1], h - 0.15], c = [edge[j][0], edge[j][1], h + up], d = [edge[i][0], edge[i][1], h + up];
          face(a, b, c, tile, ROOF, s); face(a, c, d, tile, ROOF, s);
        });
        lid(edge, h + up);
        for (j = 0; j < Math.min(4, size / 120); j++) { c = corner(3 * Math.floor(rnd(s, j) * tri.length / 3), edge); box(c[0], c[1], h + up, 0.8, 1.5, 1.4, s * 6, [158, 122, 104], s); }
      } else {
        lid(all, h);
        if (whole && size > 140 && h > 8) for (j = 0; j < Math.min(9, 1 + size / 160); j++) {
          c = corner(3 * Math.floor(rnd(s, j + 0.5) * tri.length / 3), all); t = rnd(s2, j);
          var big = !j && h > 14, angle = Math.atan2(first[1][1] - first[0][1], first[1][0] - first[0][0]);
          if (c[2] > 40) box(c[0], c[1], h, big ? 4.5 : 1 + t * 1.6, big ? 3.4 : 1 + t, big ? 2.8 : 0.7 + t, angle, big ? dim(0.9) : t < 0.5 ? [196, 198, 198] : [128, 130, 132], s);
        }
      }
    }
    readBuildings(bytes).forEach(function (b) {
      var k = tileMetres(y) / 16384 / b.extent, half = b.extent / 2, group = null, groups = [];
      b.rings.forEach(function (ring) {
        var outer = area(ring) > 0, rim = ring.some(function (p) { return Math.min(p[0], p[1]) < 0 || Math.max(p[0], p[1]) > b.extent; });
        if (outer) groups.push(group = { rings: [], whole: true });
        if (!group) return;
        if (rim) { group.whole = false; ring = cut(ring, b.extent); }
        // y расте на север, затова обхождането се обръща: външният контур остава обратно на часовника.
        ring = straighten(ring.map(function (p) {
          var q = [(p[0] - half) * k, (half - p[1]) * k];
          if (rim) q.rim = (p[0] === 0 ? 1 : 0) | (p[0] === b.extent ? 2 : 0) | (p[1] === 0 ? 4 : 0) | (p[1] === b.extent ? 8 : 0);
          return q;
        }).reverse());
        if (ring.length > 2 && Math.abs(area(ring)) > 1) group.rings.push(ring); else if (outer) group = groups.pop() && null;
      });
      var h = Math.min(1000, +b.tags.render_height || 5), low = +b.tags.render_min_height || 0;
      if (h > low) groups.forEach(function (g) { raise(g.rings, low, h, b.tags, g.whole); });
    });
    return { buffer: buffer.slice(0, used * BYTES), count: used };
  }

  if (typeof document === "undefined") {
    if (typeof module !== "undefined") { module.exports = { buildTile: buildTile, readBuildings: readBuildings, tileMetres: tileMetres }; return; }
    self.importScripts("lib/earcut-3.0.2.min.js");
    self.onmessage = function (e) {
      fetch(e.data.url).then(function (r) { if (!r.ok) throw Error(r.status); return r.arrayBuffer(); }).then(function (b) {
        var made = buildTile(new Uint8Array(b), e.data.y, self.earcut.default);
        self.postMessage({ key: e.data.key, buffer: made.buffer, count: made.count }, [made.buffer]);
      }).catch(function () { self.postMessage({ key: e.data.key, failed: true }); });
    };
    return;
  }

  // ---------- страница: рисуване ----------
  var HEAD = "#version 300 es\nprecision highp float;precision highp sampler2DArray;\n";
  var VERTEX = HEAD + "in vec3 p;in vec3 n;in vec2 uv;in vec3 tint;in vec4 k;uniform mat4 uM;out vec3 vP,vN,vC;out vec2 vU;flat out vec4 vK;" +
    "void main(){vP=p*.05;vN=n;vC=tint;vU=uv/64.;vK=vec4(k.xyz,k.w/255.);gl_Position=uM*vec4(vP,1.);}";
  var FRAGMENT = HEAD + `in vec3 vP,vN,vC;in vec2 vU;flat in vec4 vK;uniform sampler2DArray uTex;uniform vec3 uSun,uSunCol,uSky,uFog,uEye;uniform float uNight;out vec4 o;
    float hash(vec2 a){return fract(sin(dot(a,vec2(12.9898,78.233)))*43758.5453);}
    float soft(vec2 a){vec2 i=floor(a),f=fract(a);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
    void main(){vec3 n=normalize(vN),v=normalize(vP-uEye),c=pow(vC,vec3(2.2)),glow=vec3(0.);float glass=0.,ao=1.;
      vec2 g=vU/vK.yz,dx=dFdx(g),dy=dFdy(g);float wide=max(fwidth(vU.x/.34),fwidth(vU.y/.42));
      if(vK.x<200.){float L=vK.x;bool shop=L>99.;if(shop)L-=100.;vec2 q=vec2(g.x+(vK.y>1.5?floor(vK.w*4.)/4.:0.),-g.y);
        if(shop&&vU.y<1.){L=0.;q=vec2(vU.x/3.,-vU.y);dx=vec2(dx.x*vK.y/3.,dx.y*vK.z);dy=vec2(dy.x*vK.y/3.,dy.y*vK.z);}
        vec4 t=textureGrad(uTex,vec3(q,L),dx,dy);vec3 a=pow(t.rgb,vec3(2.2));glass=clamp(t.a*2.-1.,0.,1.);
        c=L<4.5&&L>.5?mix(a*c*1.12,a,glass):a;
        vec2 cell=floor(vec2(vU.x*(vK.y>1.5?1.:6.),vU.y));float on=step(shop&&vU.y<1.?.35:.66,hash(cell+vK.w*57.))*uNight;
        glow=mix(vec3(1.,.62,.26),vec3(1.,.82,.58),hash(cell.yx+vK.w))*on*glass*(.35+.5*t.g);
        ao=mix(.62,1.,smoothstep(0.,6.,vP.z));c*=.9+.16*soft(vec2(vU.x*.4,vP.z*.13)+vK.w*40.);
      }else if(vK.x<201.5){vec2 r=vU/vec2(.34,.42),f=fract(vec2(r.x+.5*mod(floor(r.y),2.),r.y));float near=1.-smoothstep(.3,.9,wide);
        c*=mix(1.,.62+.5*smoothstep(0.,.35,f.y)*(1.-.35*pow(abs(f.x*2.-1.),4.)),near)*(.8+.4*mix(.5,hash(floor(r)),near*.6))*(.78+.4*soft(vU*.45));
      }else if(vK.x<202.5)c*=.72+.5*soft(vP.xy*.22)*(.7+.6*soft(vP.xy*1.7));
      vec3 l=c*(uSky*(.62+.38*n.z)*ao+uSunCol*max(dot(n,uSun),0.)+uSky*vec3(1.1,1.,.85)*.18*(1.-abs(n.z))*(1.-smoothstep(0.,14.,vP.z)));
      vec3 r=reflect(v,n);float f=.05+.5*pow(1.-abs(dot(v,n)),3.);l=mix(l,mix(uSky*.5,uFog,clamp(1.-r.z*1.4,0.,1.)),glass*f*(1.-uNight*.6));
      l+=uSunCol*glass*pow(max(dot(r,uSun),0.),60.)*.8+glow*1.5;l=l/(l+.72)*1.66;
      float d=distance(vP,uEye);o=vec4(mix(pow(l,vec3(1.18/2.2)),uFog,(1.-exp(-pow(d/2600.,2.)))*.8),1.);}`;
  var SUN = [-0.585, -0.519, 0.623];
  var DAY = { sunCol: [1.5, 1.32, 1.05], sky: [0.66, 0.74, 0.88], fog: [0.88, 0.89, 0.88], night: 0 };
  var NIGHT = { sunCol: [0.10, 0.13, 0.22], sky: [0.10, 0.13, 0.23], fog: [0.22, 0.26, 0.38], night: 1 };
  var NEAR = 16, TILE = 16384;

  window.SSCity = function (map, isDark, tooSlow) {
    var on = false, active = false, worker = null, tiles = {}, gl = null, program = null, uniforms = {}, texture = null, pictures = null, grass = null;
    var look = DAY, paints = [], grounds = [], checked = 0, times = [], slow = 0, here = "city3d.js";
    try { here = document.getElementById("realCity").href; } catch (e) { }

    function load(name) {
      return fetch("lib/city/" + name + ".webp").then(function (r) { if (!r.ok) throw Error(r.status); return r.blob(); })
        .then(function (b) { return createImageBitmap(b, { premultiplyAlpha: "none", colorSpaceConversion: "none" }); });
    }
    function loadPictures() {
      if (pictures) return;
      pictures = [];
      Promise.all(MATERIAL.map(function (m, i) { return load(i); }).concat(load("grass"))).then(function (list) {
        grass = list.pop(); pictures = list; ground(); update();
      }).catch(function () { pictures = null; });
    }
    function build() {
      if (program) return;
      var p = gl.createProgram();
      [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]].forEach(function (s) {
        var o = gl.createShader(s[0]); gl.shaderSource(o, s[1]); gl.compileShader(o); gl.attachShader(p, o);
      });
      ["p", "n", "uv", "tint", "k"].forEach(function (name, i) { gl.bindAttribLocation(p, i, name); });
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error("city3d: " + gl.getProgramInfoLog(p));
      ["uM", "uTex", "uSun", "uSunCol", "uSky", "uFog", "uEye", "uNight"].forEach(function (u) { uniforms[u] = gl.getUniformLocation(p, u); });
      texture = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 10, gl.RGBA8, 512, 512, pictures.length);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      pictures.forEach(function (b, i) { gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, 512, 512, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); });
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      var ext = gl.getExtension("EXT_texture_filter_anisotropic");
      if (ext) gl.texParameterf(gl.TEXTURE_2D_ARRAY, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      program = p;
    }
    function upload(t) {
      t.array = gl.createVertexArray(); t.vertices = gl.createBuffer();
      gl.bindVertexArray(t.array); gl.bindBuffer(gl.ARRAY_BUFFER, t.vertices); gl.bufferData(gl.ARRAY_BUFFER, t.buffer, gl.STATIC_DRAW);
      [[3, gl.SHORT, false, 0], [3, gl.BYTE, true, 8], [2, gl.SHORT, false, 12], [3, gl.UNSIGNED_BYTE, true, 16], [4, gl.UNSIGNED_BYTE, false, 20]].forEach(function (a, i) {
        gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, a[0], a[1], a[2], BYTES, a[3]);
      });
      gl.bindVertexArray(null);
      t.buffer = null;
    }
    function drop(key) {
      var t = tiles[key]; delete tiles[key];
      if (t.array && gl) { gl.deleteVertexArray(t.array); gl.deleteBuffer(t.vertices); }
    }
    // Where the camera stands, in metres from the middle of the map (east, north, up).
    function camera(metres) {
      var d = 1.5 * map.getContainer().clientHeight / (512 * Math.pow(2, map.getZoom())) * metres, p = map.getPitch() * Math.PI / 180, b = map.getBearing() * Math.PI / 180;
      return { ahead: [Math.sin(b), Math.cos(b)], back: d * Math.sin(p), up: d * Math.cos(p) };
    }
    var layer = {
      id: "city3d", type: "custom", renderingMode: "3d",
      onAdd: function (m, context) { gl = context; },
      render: function (context, args) {
        if (gl !== context) return;
        build();
        var m = args.defaultProjectionData.mainMatrix, c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter());
        gl.useProgram(program); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
        gl.uniform1i(uniforms.uTex, 0); gl.uniform3fv(uniforms.uSun, SUN); gl.uniform3fv(uniforms.uSunCol, look.sunCol);
        gl.uniform3fv(uniforms.uSky, look.sky); gl.uniform3fv(uniforms.uFog, look.fog); gl.uniform1f(uniforms.uNight, look.night);
        gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
        Object.keys(tiles).forEach(function (key) {
          var t = tiles[key]; if (!t.count) return;
          var x = (t.x + 0.5) / TILE, y = (t.y + 0.5) / TILE, metres = tileMetres(t.y), k = 1 / metres, e = camera(metres), out = new Float32Array(16);
          var east = (c.x - x) * metres - e.ahead[0] * e.back, north = (y - c.y) * metres - e.ahead[1] * e.back;
          // The whole tile lies behind the camera.
          if (-east * e.ahead[0] - north * e.ahead[1] < -metres / TILE * 0.72) return;
          if (t.buffer) upload(t);
          for (var r = 0; r < 4; r++) { out[r] = m[r] * k; out[4 + r] = -m[4 + r] * k; out[8 + r] = m[8 + r] * k; out[12 + r] = m[r] * x + m[4 + r] * y + m[12 + r]; }
          gl.uniformMatrix4fv(uniforms.uM, false, out); gl.uniform3f(uniforms.uEye, east, north, e.up);
          gl.bindVertexArray(t.array); gl.drawArrays(gl.TRIANGLES, 0, t.count);
        });
        gl.bindVertexArray(null);
      }
    };

    // Трева, алеи и сиви малки улици. Големите пътища, маршрутът и отсечките остават с цветовете на приложението.
    function ground() {
      paints = []; grounds = [];
      if (!grass || !map.getLayer("building-3d")) return;
      var dark = isDark(), layers = map.getStyle().layers;
      function tone(id, k, b) {
        if (map.hasImage(id)) return;
        var c = document.createElement("canvas"), g = c.getContext("2d"); c.width = c.height = 256; g.drawImage(grass, 0, 0);
        var d = g.getImageData(0, 0, 256, 256);
        for (var i = 0; i < d.data.length; i += 4) for (var j = 0; j < 3; j++) d.data[i + j] = d.data[i + j] * k[j] + b[j];
        map.addImage(id, d, { pixelRatio: 2 });
      }
      tone("city-grass", dark ? [0.2, 0.27, 0.36] : [1, 1, 1], dark ? [10, 18, 30] : [4, 8, 2]);
      tone("city-wood", dark ? [0.15, 0.22, 0.3] : [0.72, 0.8, 0.66], dark ? [8, 15, 24] : [0, 0, 0]);
      tone("city-paving", dark ? [0.05, 0.05, 0.06] : [0.12, 0.1, 0.12], dark ? [58, 63, 84] : [196, 180, 158]);
      layers.forEach(function (l, i) {
        var source = l["source-layer"], id = l.id, colour = null, pattern = null;
        if (l.type === "background") colour = dark ? "#303a55" : "#dcd7cc";
        else if (l.type === "fill") {
          if (source === "water") colour = dark ? "#1b2f52" : "#6f9fc0";
          else if (/wood/.test(id)) pattern = "city-wood";
          else if (/grass|cemetery/.test(id) || id === "park") pattern = "city-grass";
          else if (source === "transportation") pattern = "city-paving";
          else if (/pitch|track/.test(id)) colour = dark ? "#4a4744" : "#c29a78";
          else if (/^landuse_/.test(id)) colour = dark ? "#343e5a" : "#d7d2c6";
        } else if (l.type === "line" && source === "transportation" && !/rail|pier|motorway_link|bend-|motorway|trunk|secondary|major/.test(id)) {
          if (/path/.test(id)) colour = dark ? "#5a6078" : "#e6dcc8";
          else colour = /casing/.test(id) ? (dark ? "#5b6278" : "#c4c0b6") : dark ? "#4a5168" : "#a3a4a6";
        }
        if (colour) paints.push([id, l.type + "-color", map.getPaintProperty(id, l.type + "-color"), colour]);
        if (pattern && !map.getLayer("city-" + id)) {
          var copy = { id: "city-" + id, type: "fill", source: l.source, "source-layer": source, minzoom: NEAR - 1, layout: { visibility: "none" }, paint: { "fill-pattern": pattern, "fill-antialias": false } };
          if (l.filter) copy.filter = l.filter;
          map.addLayer(copy, layers[i + 1] && layers[i + 1].id);
        }
        if (pattern) grounds.push("city-" + id);
      });
    }
    function show(next) {
      if (next === active || !map.getLayer("building-3d")) return;
      active = next; times = [];
      // Прозрачни, а не скрити: по сградите приложението познава населеното място.
      map.setPaintProperty("building-3d", "fill-extrusion-opacity", next ? 0 : 1);
      paints.forEach(function (p) { map.setPaintProperty(p[0], p[1], next ? p[3] : p[2]); });
      grounds.forEach(function (id) { map.setLayoutProperty(id, "visibility", next ? "visible" : "none"); });
      if (next) {
        var list = map.getStyle().layers, i = list.findIndex(function (l) { return l.id === "building-3d"; });
        map.addLayer(layer, list[i + 1] && list[i + 1].id);
      } else if (map.getLayer("city3d")) map.removeLayer("city3d");
    }
    function update() {
      checked = performance.now();
      var plain = map.getLayer("building-3d");
      if (!on || !plain || !grass || !paints.length || map.getZoom() < NEAR || map.getPitch() <= 25) { show(false); return; }
      var source = map.getSource(plain.source), url = source && source.tiles && source.tiles[0];
      if (!url) return;
      var c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter()), metres = EARTH * Math.cos(map.getCenter().lat * Math.PI / 180), e = camera(metres);
      var x = c.x + e.ahead[0] * 600 / metres, y = c.y - e.ahead[1] * 600 / metres, reach = 1700 / metres * TILE, now = Date.now(), ready = true, some = false;
      for (var i = Math.floor(x * TILE - reach); i <= x * TILE + reach; i++) for (var j = Math.max(0, Math.floor(y * TILE - reach)); j <= y * TILE + reach && j < TILE; j++) {
        var dx = Math.max(i - x * TILE, x * TILE - i - 1, 0), dy = Math.max(j - y * TILE, y * TILE - j - 1, 0), key = i + "/" + j, t = tiles[key];
        if (Math.hypot(dx, dy) > reach) continue;
        if (!t || t.failed && now - t.failed > 15000) {
          t = tiles[key] = { x: i, y: j };
          worker.postMessage({ key: key, y: j, url: url.replace("{z}", 14).replace("{x}", i).replace("{y}", j) });
        }
        if (t.count === undefined) ready = false; else some = true;
      }
      Object.keys(tiles).forEach(function (key) {
        if (Math.hypot(tiles[key].x + 0.5 - x * TILE, tiles[key].y + 0.5 - y * TILE) > reach + 2.5) drop(key);
      });
      var under = tiles[Math.floor(c.x * TILE) + "/" + Math.floor(c.y * TILE)];
      show(active ? !!under && under.count !== undefined : ready && some);
    }
    function start() {
      if (!worker) {
        worker = new Worker(here);
        worker.onmessage = function (e) {
          var t = tiles[e.data.key]; if (!t) return;
          if (e.data.failed) t.failed = Date.now(); else { t.buffer = e.data.buffer; t.count = e.data.count; }
          update(); if (active) map.triggerRepaint();
        };
      }
      loadPictures();
    }
    function clear() { Object.keys(tiles).forEach(drop); }
    map.on("style.load", function () { active = false; look = isDark() ? NIGHT : DAY; if (on) { ground(); update(); } });
    map.on("move", function () { if (on && performance.now() - checked > 250) update(); });
    map.on("moveend", function () { if (on) update(); });
    map.on("idle", function () { if (on && !active) update(); });
    // iOS отнема паметта на картата, когато приложението е на заден план.
    map.getCanvas().addEventListener("webglcontextlost", function () { gl = program = texture = null; tiles = {}; active = false; });
    // Ако телефонът не смогва (под 22 кадъра в секунда два пъти по 6 секунди движение), връща обикновения изглед до следващото пускане.
    map.on("render", function () {
      if (!active) return;
      var began = document.timeline.currentTime;
      requestAnimationFrame(function (next) {
        if (!active || document.hidden) return;
        times.push(next - began);
        if (times.reduce(function (a, b) { return a + b; }) < 6000) return;
        var typical = times.sort(function (a, b) { return a - b; })[times.length >> 1];
        times = []; slow = typical > 45 ? slow + 1 : 0;
        if (slow > 1) { set(false); tooSlow(); }
      });
    });
    function set(next) {
      on = next;
      if (on) { slow = 0; look = isDark() ? NIGHT : DAY; start(); ground(); update(); }
      else { show(false); clear(); if (worker) { worker.terminate(); worker = null; } }
    }
    return { set: set, active: function () { return active; } };
  };
})();
