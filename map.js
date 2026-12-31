// Карта (MapLibre + OpenFreeMap): позиция, посока, рамки, отсечки, изминат път.
(function () {
  "use strict";
  var App = window.SSApp, $ = function (id) { return document.getElementById(id); };
  var map = null, ready = false, follow = true, car = null, carEl = null;
  var heading = 0, headingAnchor = null, hasHeading = false, lastActiveId = null, offline = false, handlers = false;
  var routeLine = null, destMarker = null, touching = false, userZoom = false, pressT = null, pressXY = null;
  var selectedPitch = null, drivingPitch = 60;
  function targetPitch() { return selectedPitch == null ? (App.cfg.headUp ? drivingPitch : 0) : selectedPitch; }
  function roadZoom() { return targetPitch() > 25 ? 16.8 : 15; }
  var geoCache = {}, isDark = !!App.isDark(), fallback = null;
  function styleUrl(d) { return "https://tiles.openfreemap.org/styles/" + (d ? "fiord" : "liberty"); }
  function addDarkBuildings() {
    if (!isDark || map.getLayer("building-3d")) return;
    var layers = map.getStyle().layers || [], i = layers.findIndex(function (l) { return l.id === "building"; });
    if (i < 0) return; // The offline fallback has no building data.
    var building = layers[i];
    map.addLayer({ id: "building-3d", type: "fill-extrusion", source: building.source,
      "source-layer": building["source-layer"], minzoom: 14, filter: ["!", ["has", "hide_3d"]],
      paint: { "fill-extrusion-base": ["get", "render_min_height"],
        "fill-extrusion-height": ["get", "render_height"], "fill-extrusion-color": "#657596", "fill-extrusion-opacity": 0.9 }
    }, layers[i + 1] && layers[i + 1].id);
  }
  // смяна светло/тъмно: новият стил минава пак през style.load и слоевете ни се добавят наново
  function setTheme(d) {
    if (d === isDark) return;
    isDark = d;
    if (!map) return;
    ready = false;
    // MapLibre cannot draw raised mountains while a new style loads; addRelief raises them again.
    if (map.getTerrain()) map.setTerrain(null);
    map.setStyle(offline ? fallback() : styleUrl(d), { diff: false });
  }
  var COL = { approx: "#f29900", osm: "#1a73e8", bgtoll: "#1a73e8", manual: "#188038" };

  function pointsGeo() {
    var m = App.model(), km = {}, f = [];
    SS_DATA.sections.forEach(function (r) { km[r[0] + ":" + r[1]] = r[2]; km[r[0] + ":" + r[3]] = r[4]; });
    for (var k in m.points) {
      var p = m.points[k], parts = k.split(":");
      f.push({ type: "Feature", geometry: { type: "Point", coordinates: [p.p[1], p.p[0]] },
        properties: { key: k, name: parts.slice(1).join(":"), road: SS_DATA.roads[parts[0]], km: km[k], src: p.src, col: COL[p.src] } });
    }
    return { type: "FeatureCollection", features: f };
  }
  // quick: the plain line while the map starts. From afar it looks the same, and smoothing all sections holds a slow phone.
  function sectionsGeo(activeId, quick) {
    var m = App.model(), f = [];
    m.sections.forEach(function (s) {
      var act = s.id === activeId, idx = parseInt(s.id, 10);
      var directional = window.SS_DIRECTION_GEO && SS_DIRECTION_GEO[s.id];
      var enc = directional || (window.SS_GEO && SS_GEO[idx]);
      var coords = geoCache[s.id];
      if (!coords) {
        coords = enc ? SSCore.decodePolyline(enc).map(function (q) { return [q[1], q[0]]; })
          : [[m.points[s.fromKey].p[1], m.points[s.fromKey].p[0]], [m.points[s.toKey].p[1], m.points[s.toKey].p[0]]];
        if (!quick) coords = smoothBends(coords);
        if (enc && !directional && s.id.endsWith("r")) coords.reverse();
        if (!quick) geoCache[s.id] = coords;
      }
      f.push({ type: "Feature", geometry: { type: "LineString", coordinates: coords },
        properties: { id: s.id, shared: directional ? 0 : 1, act: act ? 1 : 0, name: s.roadName + ": " + s.from + " → " + s.to, L: s.L, limit: s.limit, up: s.upcoming ? 1 : 0 } });
    });
    return { type: "FeatureCollection", features: f };
  }
  // Кубични преходи само за рисуване. Кривината плавно достига нула на правата.
  function smoothBends(points, before, after) {
    if (points.length < 2) return points;
    var out = [points[0]];
    function knot(a,b,c) {
      var sharp = {point:b, dx:0, dy:0, left:0, right:0};
      if (!a || !c) return sharp;
      var k = Math.cos(b[1]*Math.PI/180);
      var x = (b[0]-a[0])*k, y = b[1]-a[1], u = (c[0]-b[0])*k, v = c[1]-b[1];
      var prev = Math.hypot(x,y), next = Math.hypot(u,v);
      if (!prev || !next || x*u+y*v <= 0.87*prev*next) return sharp;
      // Широка дъга при плавна промяна на посоката. При по-рязък завой
      // ограничаваме отместването на възела постепенно от 3 м до 1 м.
      var angle = Math.hypot(x/prev-u/next,y/prev-v/next);
      var offset = Math.max(1, Math.min(3, 6-20*angle));
      if (angle < 1e-8) return sharp;
      var radius = Math.min(prev,next,6*offset/(112000*angle));
      var dx = (u/next-x/prev)*radius/(6*k), dy = (v/next-y/prev)*radius/6;
      return {point:[b[0]+dx,b[1]+dy], dx:dx, dy:dy, left:radius/prev, right:radius/next};
    }
    function mid(a,b) { return [(a[0]+b[0])/2, (a[1]+b[1])/2]; }
    // MapLibre приема LineString. Делим кривата по де Кастелжо до 3 см плоскост.
    function arc(a,b,c,d,depth) {
      var x = d[0]-a[0], y = d[1]-a[1];
      var error = Math.max(Math.abs(x*(b[1]-a[1])-y*(b[0]-a[0])),
                           Math.abs(x*(c[1]-a[1])-y*(c[0]-a[0])));
      if (depth >= 8 || error <= Math.hypot(x,y)*0.03/112000) { out.push(d); return; }
      var ab = mid(a,b), bc = mid(b,c), cd = mid(c,d);
      var left = mid(ab,bc), right = mid(bc,cd), center = mid(left,right);
      arc(a,ab,left,center,depth+1);
      arc(center,right,cd,d,depth+1);
    }
    // Всяко отместване затихва като (1 - s/R)^3. Разделяме при края на
    // преходите, за да останат непрекъснати и двете производни при различни дължини.
    function span(p,q,a,b) {
      if (!a.right && !b.left) { out.push(q); return; }
      var cuts = [0, a.right, 1-b.left, 1].sort(function (x,y) { return x-y; });
      function control(s,t) {
        var l = a.right ? Math.max(0,1-s/a.right) : 0;
        var r = b.left ? Math.max(0,1-(1-s)/b.left) : 0;
        var w = (2*s+t)/3;
        var u = l ? l*l*Math.max(0,1-t/a.right) : 0;
        var v = r ? r*r*Math.max(0,1-(1-t)/b.left) : 0;
        return [p[0]+w*(q[0]-p[0])+u*a.dx+v*b.dx, p[1]+w*(q[1]-p[1])+u*a.dy+v*b.dy];
      }
      for (var j=1; j<cuts.length; j++) {
        var s=cuts[j-1], t=cuts[j];
        if (t>s) arc(out[out.length-1],control(s,t),control(t,s),t===1 ? b.point : control(t,t),0);
      }
    }
    var a = knot(before,points[0],points[1]);
    out[0] = a.point;
    for (var i = 1; i < points.length; i++) {
      var b = knot(points[i-1],points[i],points[i+1] || after);
      span(points[i-1],points[i],a,b);
      a = b;
    }
    return out;
  }
  var measureKeys = [], infoPopup = null, measureMessage = null;
  function kmLabel(n) { return Number(n).toFixed(3).replace(".", ","); }
  function pointLabel(key) {
    var p = App.model().points[key], road = key.split(":")[0];
    return key.slice(key.indexOf(":") + 1) + " · " + SS_DATA.roads[road] + " · км " + kmLabel(p.km);
  }
  function updateMeasurement() {
    if (measureMessage && $("toast").textContent === measureMessage) App.toast("");
    measureMessage = null;
    var result = SSCore.measureSections(App.model(), measureKeys);
    $("measurement").hidden = !measureKeys.length;
    document.body.classList.toggle("measuring", !!measureKeys.length);
    if (measureKeys.length) {
      $("measureRoad").textContent = SS_DATA.roads[measureKeys[0].split(":")[0]];
      $("measureTotal").textContent = result.sections.length ? kmLabel(result.total) + " км" : "Начална точка";
      $("measurePath").textContent = measureKeys.map(pointLabel).join(" → ") + (result.sections.length ? " · общо със средна скорост за " + result.sections.length + (result.sections.length === 1 ? " отсечка" : " отсечки") : "");
      $("measureHint").textContent = result.sections.length ? (result.gaps ? "Прекъсванията не са включени." : "") : "Избери крайна синя точка на същия път. Междинните отсечки се сумират автоматично.";
      $("measureHint").hidden = !$("measureHint").textContent;
      $("measureUndo").disabled = measureKeys.length < 2;
    }
    if (!map || !map.getSource("measure")) return;
    var ids = result.sections.map(function (s) { return s.id; });
    map.getSource("measure").setData({ type: "FeatureCollection", features: ids.length ? sectionsGeo(null).features.filter(function (f) { return ids.indexOf(f.properties.id) >= 0; }) : [] });
    map.setPaintProperty("pts", "circle-stroke-color", ["case", ["in", ["get", "key"], ["literal", result.points]], "#7c3aed", "#fff"]);
    map.setPaintProperty("pts", "circle-stroke-width", ["case", ["in", ["get", "key"], ["literal", result.points]], 4, 2.5]);
  }
  function selectMeasurePoint(key) {
    if (infoPopup) infoPopup.remove();
    if (measureKeys[measureKeys.length - 1] === key) { updateMeasurement(); return; }
    var next = measureKeys.concat(key), result = SSCore.measureSections(App.model(), next);
    if (result.error) {
      measureMessage = result.error;
      App.toast(measureMessage);
      return;
    }
    measureKeys = next; updateMeasurement();
  }
  $("measureUndo").onclick = function () { measureKeys.pop(); updateMeasurement(); };
  $("measureClear").onclick = function () { measureKeys = []; updateMeasurement(); if (infoPopup) infoPopup.remove(); };
  function showInfo(e, title, road, detail) {
    if (infoPopup) infoPopup.remove();
    var box = document.createElement("div"), name = document.createElement("b"), badge = document.createElement("div"), text = document.createElement("div");
    name.textContent = title; badge.className = "road-badge"; badge.textContent = road; text.textContent = detail;
    box.append(name, document.createElement("br"), badge, text);
    infoPopup = new maplibregl.Popup({ offset: 14, maxWidth: "300px" }).setLngLat(e.lngLat).setDOMContent(box).addTo(map);
  }
  function clickedPoint(e) {
    var hits = map.queryRenderedFeatures(e.point, { layers: ["pts-hit"] });
    hits.sort(function (a, b) {
      var x = map.project(a.geometry.coordinates), y = map.project(b.geometry.coordinates);
      return Math.hypot(x.x - e.point.x, x.y - e.point.y) - Math.hypot(y.x - e.point.x, y.y - e.point.y);
    });
    return hits[0];
  }
  function camsGeo() {
    var on = App.cfg.cams !== false;
    var b=map.getBounds(),rows=window.SS_CAMS || [];
    if(on && map.getZoom()>=8) rows=rows.concat(window.euCamerasIn(b.getWest(),b.getSouth(),b.getEast(),b.getNorth()));
    return { type: "FeatureCollection", features: on ? rows.map(function (c) {
      return { type: "Feature", geometry: { type: "Point", coordinates: [c[1], c[0]] }, properties: { lim: c[2] ? String(c[2]) : "", town: c[3], loc: c[4] } };
    }) : [] };
  }
  var cameraSize = ["interpolate", ["linear"], ["zoom"], 5, 0.58, 8, 0.6, 14, 1];
  var endpointRadius = ["interpolate", ["linear"], ["zoom"], 6, 4, 12, 8, 16, 11];
  var europeSource, tutorSource, mapDrawn = false, abroad = false, names = [];
  // The letters take a slow phone longer than the roads. On start the roads come first, the names right after.
  function holdNames() {
    if (mapDrawn) return;
    map.getStyle().layers.forEach(function (l) {
      if (l.type !== "symbol" || (l.layout || {}).visibility === "none") return;
      names.push(l.id);
      map.setLayoutProperty(l.id, "visibility", "none");
    });
  }
  function mapIsDrawn() {
    if (mapDrawn) return;
    mapDrawn = true;
    names.forEach(function (id) { if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "visible"); });
    map.once("idle", showAbroad);
    setTimeout(showAbroad, 4000);
  }
  function smoothSections() {
    map.getSource("secs")?.setData(sectionsGeo(lastActiveId));
  }
  // Cameras and sections abroad weigh 0.7 MB. On start they wait for the map and its names.
  function showAbroad() {
    if (abroad) return;
    abroad = true;
    smoothSections();
    if (window.SSWeatherZones) SSWeatherZones.prepare();
    if (map.getSource("eu-camera-overview")) map.getSource("eu-camera-overview").setData("eu-cameras/overview.geojson");
    updateEuropeCameras();
    App.loadRoadCountries();
    if (App.cfg.city3d) setCity(true);
  }
  var city = null, cityOn = false;
  function setCity(on) {
    cityOn = on;
    if (city) { city.set(on); return; }
    if (!on || !map || document.querySelector("script[data-city]")) return;
    var script = document.createElement("script");
    script.src = $("realCity").href; script.dataset.city = "1";
    script.onload = function () {
      city = SSCity(map, function () { return isDark; }, function () { App.toast("Реалистичният 3D изглед е бавен на този телефон. Спрян е до следващото пускане."); });
      if (cityOn) city.set(true);
    };
    script.onerror = function () { script.remove(); App.toast("Реалистичният 3D изглед не се зареди. Провери интернета."); };
    document.head.append(script);
  }
  function updateEuropeCameras() {
    var source = map.getSource("eu-average");
    if (!source || !abroad) return;
    var visible = App.cfg.cams !== false;
    ["eu-average-road", "eu-average-endpoint", "eu-average-camera", "it-tutor-road", "eu-camera-overview", "eu-camera-border"].forEach(function (id) {
      if (map.getLayoutProperty(id, "visibility") !== (visible ? "visible" : "none"))
        map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    });
    var tutor = map.getSource("it-tutor");
    if (visible && tutor && tutor !== tutorSource && map.getZoom() >= 5 && map.getBounds().intersects([[6,36],[19,48]])) {
      tutorSource = tutor;
      tutor.setData("italy-tutor.geojson");
    }
    if (visible && map.getZoom() >= 5 && europeSource !== source) {
      europeSource = source;
      source.setData("average-europe.geojson");
    }
  }
  function addRoadNumbers() {
    var original = map.getLayer("highway-shield-non-us") || map.getLayer("highway_ref");
    if (!original) return;

    function addShield(id, color) {
      var canvas = document.createElement("canvas");
      canvas.width = canvas.height = 36;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = color;
      ctx.roundRect(0, 0, 36, 36, 5);
      ctx.fill();
      map.addImage(id, ctx.getImageData(0, 0, 36, 36), { pixelRatio: 2 });
    }
    addShield("motorway-number", "#09834a");
    addShield("road-number", "#0674cf");
    map.addLayer({
      id: "road-numbers", type: "symbol", source: original.source,
      "source-layer": "transportation_name", minzoom: 8,
      filter: ["all", ["==", ["geometry-type"], "LineString"],
        [">", ["get", "ref_length"], 0], ["<=", ["get", "ref_length"], 6],
        ["match", ["get", "network"], ["us-highway", "us-interstate", "us-state"], false, true]],
      layout: {
        "symbol-placement": "line", "symbol-spacing": 1100, "icon-padding": 38,
        "icon-image": ["match", ["get", "class"], "motorway", "motorway-number", "road-number"],
        "icon-text-fit": "both", "icon-text-fit-padding": [3, 5, 3, 5],
        "icon-rotation-alignment": "viewport", "text-rotation-alignment": "viewport",
        "text-field": ["to-string", ["get", "ref"]], "text-font": ["Noto Sans Bold"], "text-size": 12
      },
      paint: { "text-color": "#fff" }
    }, original.id);
    map.removeLayer(original.id);
  }

  function camIcon() { // Сиво-син фон с бяла камера, 2x
    var cv = document.createElement("canvas"); cv.width = cv.height = 52; var g = cv.getContext("2d");
    var slate = "#758597";
    g.fillStyle = "rgba(255,255,255,.72)"; g.beginPath(); g.roundRect(2, 2, 48, 48, 12); g.fill();
    g.fillStyle = slate; g.beginPath(); g.roundRect(6, 6, 40, 40, 9); g.fill();
    g.fillStyle = "#fff"; g.beginPath(); g.roundRect(12, 18, 22, 16, 3); g.fill();
    g.beginPath(); g.moveTo(34, 23); g.lineTo(42, 18); g.lineTo(42, 34); g.lineTo(34, 29); g.closePath(); g.fill();
    g.fillStyle = slate; g.beginPath(); g.arc(20, 26, 4, 0, 7); g.fill();
    var d = g.getImageData(0, 0, 52, 52); return { width: 52, height: 52, data: d.data };
  }

  // MapLibre проектира широката лента върху платното и я стеснява в далечината.
  // The ready-made styles draw roads as pale hairlines until about zoom 12.
  // Yellow and amber, so the orange average-speed sections still stand out. [zoom, width, ...], colour
  var ROAD_LOOK = {
    motorway: { edge: [[5, 1.8, 7, 3.8, 10, 5.4, 14, 8.2, 20, 22], "#8a5a12", "#141b2c"], fill: [[5, 0.9, 7, 2.2, 10, 3.4, 14, 6, 20, 18], "#f7b32b", "#d8cba0"] },
    trunk_primary: { edge: [[5, 1.2, 7, 2.6, 10, 4.2, 14, 7.6, 20, 22], "#9a7122"], fill: [[5, 0.5, 7, 1.4, 10, 2.6, 14, 5.5, 20, 18], "#ffdc5e"] },
    secondary_tertiary: { edge: [[7, 0.4, 8, 1.6, 11, 3.2, 14, 5.6, 20, 17], "#a98d5a"], fill: [[7, 0, 8, 0.8, 11, 1.9, 14, 4, 20, 13], "#fff0ae"] },
    major: { edge: [[10, 3.4, 14, 6.4, 20, 23], "", "#141b2c"], fill: [[10, 2, 14, 4.4, 20, 20], "", "#a9b5d6"] }
  };
  function strongRoads(layers) {
    layers.forEach(function (layer) {
      var match = /^(?:road|bridge|tunnel|highway)_(motorway|trunk_primary|secondary_tertiary|major)(_casing|_inner|_subtle)?$/.exec(layer.id);
      if (!match || layer.type !== "line") return;
      var paint, road = ROAD_LOOK[match[1]][match[2] === "_casing" ? "edge" : "fill"];
      if (match[2] === "_subtle") paint = { "line-color": road[2], "line-opacity": 0.75, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.8, 11, 2] };
      else paint = { "line-color": road[isDark ? 2 : 1], "line-width": ["interpolate", ["linear"], ["zoom"]].concat(road[0]) };
      Object.keys(paint).forEach(function (key) { layer.paint[key] = paint[key]; map.setPaintProperty(layer.id, key, paint[key]); });
    });
  }
  var wideRoute = false, roadWidths = [];
  function roadWidth3D(layer) {
    var match = /^(?:road|highway|bridge|tunnel)_(motorway|trunk_primary|major|secondary_tertiary|minor|street)(?:_inner|_casing)?$/.exec(layer.id);
    if (!match || layer["source-layer"] !== "transportation") return;
    var width = {motorway: 22, trunk_primary: 20, major: 20, secondary_tertiary: 17, minor: 14, street: 14}[match[1]];
    var edge = layer.id.endsWith("_casing") ? 2 : 0;
    var original = layer.paint && layer.paint["line-width"];
    if (!Array.isArray(original) || original[0] !== "interpolate") return;
    // Запазваме обзорните мащаби. Отблизо ширината расте заедно с пътя на картата.
    var stops = original.slice(0, 3);
    for (var i = 3; i < original.length && original[i] <= 14; i += 2) stops.push(original[i], original[i + 1]);
    return { id: layer.id, original: original, driving: stops.concat(15, width / 4 + edge, 16, width / 2 + edge, 17, width + edge, 18, width * 2 + edge) };
  }
  // Изглаждаме и самите платна от заредените плочки. Оригиналите остават за roadSnap.
  var bendLayers = [], bendSource, bendFrame, bendCenter, bendsVisible = false;
  function showBends(show) {
    if (show === bendsVisible) return;
    bendsVisible = show;
    bendLayers.forEach(function (layer) {
      map.setPaintProperty(layer.id, "line-opacity", show ? 0 : (layer.paint["line-opacity"] ?? 1));
      map.setPaintProperty("bend-" + layer.id, "line-opacity", show ? (layer.paint["line-opacity"] ?? 1) : 0);
    });
  }
  function refreshBends(e) {
    if (!bendSource || !wideRoute || map.getZoom() < 15) { bendCenter = null; showBends(false); return; }
    if (e && e.type === "moveend" && bendCenter && bendCenter.distanceTo(map.getCenter()) < 400) return;
    if (e && e.type === "sourcedata") {
      if (e.sourceId === "bend-roads" && bendCenter && e.isSourceLoaded && e.tile && e.tile.state === "loaded") {
        showBends(true);
        return;
      }
      if (e.sourceId !== bendSource || !e.tile || e.tile.state !== "loaded") return;
    }
    if (bendFrame) return;
    bendFrame = requestAnimationFrame(function () {
      bendFrame = null;
      if (!bendSource || !wideRoute || map.getZoom() < 15 || !map.getSource("bend-roads")) return;
      var roads = map.querySourceFeatures(bendSource, {sourceLayer: "transportation",
        filter: ["match", ["get", "class"], ["motorway","trunk","primary","secondary","tertiary"], true, false]});
      var features = [];
      roads.forEach(function (f) {
        var g = f.geometry;
        if (g.type !== "LineString" && g.type !== "MultiLineString") return;
        features.push({type: "Feature", properties: f.properties, geometry: {type: g.type,
          coordinates: g.type === "LineString" ? smoothBends(g.coordinates) : g.coordinates.map(function (line) { return smoothBends(line); })}});
      });
      if (!features.length) { bendCenter = null; showBends(false); return; }
      bendCenter = map.getCenter();
      map.getSource("bend-roads").setData({type:"FeatureCollection", features:features});
    });
  }
  function installBends(layers) {
    bendLayers = layers.filter(function (l) { return /_(motorway|trunk_primary|major|secondary_tertiary)(_|$)/.test(l.id) && roadWidth3D(l); });
    bendsVisible = false;
    bendCenter = null;
    bendSource = bendLayers.length && bendLayers[0].source;
    if (!bendSource) return;
    map.addSource("bend-roads", {type:"geojson", tolerance:0.03, maxzoom:18, data:{type:"FeatureCollection", features:[]}});
    bendLayers.forEach(function (layer) {
      var copy = Object.assign({}, layer, {id:"bend-" + layer.id, source:"bend-roads",
        paint: Object.assign({}, layer.paint, {"line-width":roadWidth3D(layer).driving, "line-opacity":0}),
        layout: Object.assign({}, layer.layout, {"line-join":"round"})});
      delete copy["source-layer"];
      map.addLayer(copy, layer.id);
    });
  }
  function updateRouteWidth() {
    var wide = map.getPitch() > 25;
    if (wide === wideRoute || !map.getLayer("route-front")) return;
    wideRoute = wide;
    if (bendSource) refreshBends();
    roadWidths.forEach(function (road) {
      map.setPaintProperty(road.id, "line-width", wide ? road.driving : road.original);
    });
    ["route", "route-front"].forEach(function (source) {
      map.setPaintProperty(source, "line-width", wide ?
        ["interpolate", ["linear"], ["zoom"], 14, 5, 16, 8, 17, 12, 18, 19] : 7);
      map.setPaintProperty(source + "-case", "line-width", wide ?
        ["interpolate", ["linear"], ["zoom"], 14, 7, 16, 10, 17, 14, 18, 22] : 11);
    });
  }

  // Relief drawn on the phone from open elevation data, after the map itself is ready.
  function addRelief() {
    var layers = map.getStyle().layers, river = layers.find(function (l) { return l["source-layer"] === "waterway"; });
    if (!river) return;
    // The ready-made shading is almost invisible from zoom 5 on, yet it weighs 0.7 MB.
    if (map.getLayer("natural_earth")) map.setLayerZoomRange("natural_earth", 0, 5);
    map.once("idle", function () {
      if (map.getSource("relief") || !map.getLayer(river.id)) return;
      // Shading and raising need separate sources: a shared one loads coarser tiles and blurs the shading.
      ["relief", "terrain"].forEach(function (id) {
        map.addSource(id, { type: "raster-dem", encoding: "terrarium", tileSize: 256, maxzoom: 11,
          tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
          attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Релеф: Tilezen</a>' });
      });
      // Far ground two levels coarser breaks the thin edges of the roads into dots; allow one level.
      map.setSourceTileLodParams(4, 3, "terrain");
      map.addLayer({ id: "relief", type: "hillshade", source: "relief", minzoom: 4, maxzoom: 15, paint: {
        "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 6, 0.6, 9, 0.45, 12, 0.3, 15, 0],
        "hillshade-shadow-color": isDark ? "#0b1020" : "#5b5340", "hillshade-highlight-color": isDark ? "#8d9bc4" : "#ffffff",
        "hillshade-accent-color": isDark ? "#0b1020" : "#6d6450" } }, river.id);
      // The elevation data continues under the sea; keep the water on top.
      if (map.getLayer("water")) map.moveLayer("water", river.id);
      syncTerrain();
    });
  }
  // Raised mountains reuse the drawn ground only while all of it lies below the names.
  // The borders lie above them, and MapLibre then draws the ground anew in every frame: 13 times slower.
  function layersUnderNames() {
    var layers = map.getStyle().layers, first = layers.findIndex(function (l) { return l.type === "symbol"; });
    layers.slice(first + 1).forEach(function (l) {
      if (first >= 0 && /^(line|fill|raster)$/.test(l.type)) map.moveLayer(l.id, layers[first].id);
    });
  }
  // A tilted map squashes flat shading, so 3D raises the mountains. Street level stays flat for driving.
  // Each map frame counts from its start to the next screen frame. A finger resting on the map draws nothing and counts nothing.
  var frameTimes = [], slowMoves = 0;
  function timeFrame() {
    var started = document.timeline.currentTime;
    requestAnimationFrame(function (next) { frameTimes.push(next - started); });
  }
  function syncTerrain() {
    var zoom = map.getZoom(), now = map.getTerrain(), typical = frameTimes.sort(function (a, b) { return a - b; })[frameTimes.length >> 1];
    // Two slow moves in a row (under 10 frames a second): this phone keeps the flat map until the next start.
    if (now && slowMoves < 2 && frameTimes.length > 2) slowMoves = typical > 100 ? slowMoves + 1 : 0;
    frameTimes = [];
    var height = slowMoves > 1 || !map.getSource("terrain") || map.getPitch() <= 25 || zoom >= 12 ? 0 : zoom < 9.5 ? 3 : zoom < 11 ? 2.2 : 1.8;
    if (height !== (now ? now.exaggeration : 0)) map.setTerrain(height ? { source: "terrain", exaggeration: height } : null);
  }

  function init() {
    if (!window.maplibregl) { App.toast("Картата не се зареди. Следенето работи и без нея."); return; }
    try {
      map = new maplibregl.Map({
        container: "map", style: styleUrl(App.isDark()),
        // The styles are ready-made; checking them for mistakes on every start holds a slow phone for half a second.
        validateStyle: false,
        center: [25.4, 42.7], zoom: 6.2, attributionControl: false, maxPitch: drivingPitch,
        // Phones with 3x screens would otherwise draw 2.25x more pixels on every frame of a pan.
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2)
      });
    } catch (e) { App.toast("Картата не се поддържа от този браузър."); return; }
    if (window.ResizeObserver) new ResizeObserver(function () { map.resize(); }).observe($("map"));
    // Frosted panels re-blur the map under them on every frame; drop the blur while it moves.
    map.on("movestart", function () { document.body.classList.add("map-moving"); });
    map.on("moveend", function () { document.body.classList.remove("map-moving"); });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), "top-right");
    // The existing compass also switches the view; following must respect this selection.
    var compass = map.getContainer().querySelector(".maplibregl-ctrl-compass");
    function updateViewLabel() {
      var next = map.getPitch() > 25 ? "2D" : "3D";
      compass.dataset.view = next;
      compass.title = "Превключи към " + next + ". Плъзни компаса за завъртане.";
      compass.setAttribute("aria-label", "Превключи към " + next + " изглед");
    }
    compass.addEventListener("click", function (e) {
      e.preventDefault(); e.stopImmediatePropagation();
      selectedPitch = map.getPitch() > 25 ? 0 : drivingPitch;
      map.easeTo({ pitch: selectedPitch, duration: 450 });
    }, true);
    map.on("pitch", updateViewLabel);
    updateViewLabel();
    // без интернет/плочки: празен тъмен фон, но рамките, отсечките и пътят пак се виждат
    map.on("pitch", updateRouteWidth);
    map.on("sourcedata", refreshBends);
    map.on("zoomend", refreshBends);
    map.on("moveend", refreshBends);
    map.on("movestart", function () { frameTimes = []; });
    map.on("render", timeFrame);
    map.on("moveend", syncTerrain);
    fallback = function () { return { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": isDark ? "#2b3550" : "#eef1f4" } }] }; };
    var fbTimer = setTimeout(function () { if (!ready) { offline = true; map.setStyle(fallback()); } }, 15000);
    map.on("error", function (e) { if (!ready && !offline && /styles\/(liberty|fiord)/.test(String(e && e.error && e.error.message))) { clearTimeout(fbTimer); offline = true; map.setStyle(fallback()); } });
    // When the last piece arrives between two frames, MapLibre draws no further one and never reports "load" or "idle":
    // the names, the relief and the forecast then sat waiting for the timers below. Ask for that frame until all have started.
    var wake = setInterval(function () { if (abroad) clearInterval(wake); else if (map.loaded()) map.triggerRepaint(); }, 100);
    map.once("load", mapIsDrawn);
    setTimeout(mapIsDrawn, 6000);
    map.on("style.load", function () {
      addDarkBuildings();
      // The phone draws the names with its own font. The ones of the style weigh 0.8 MB.
      map.setGlyphs(null);
      if (map.getSource("secs")) return;
      holdNames();
      addRelief();
      addRoadNumbers();
      map.addSource("secs", { type: "geojson", tolerance: 0.03, maxzoom: 18, data: sectionsGeo(null, !mapDrawn) });
      map.addSource("pts", { type: "geojson", data: pointsGeo() });
      map.addSource("route", { type: "geojson", tolerance: 0.03, maxzoom: 18, data: routeGeo(routeSplit) });
      map.addSource("route-front", { type: "geojson", tolerance: 0.03, maxzoom: 18, data: frontGeo() });
      // линиите под надписите и номерата на пътищата от картата
      // над пътищата, под надписите (в някои стилове има надписи и преди пътищата)
      var ls = map.getStyle().layers || [], lastRoad = -1;
      ls.forEach(function (l, i) { if (l.type === "line" && /highway|road|transportation|motorway/.test(l.id)) lastRoad = i; });
      var sym = ls.filter(function (l, i) { return l.type === "symbol" && i > lastRoad; })[0], below = sym ? sym.id : undefined;
      var addBelow = function (l) { map.addLayer(l, below); };
      // предстоящите (още непуснати) отсечки: сива прекъсната линия; работещите – ярко оранжеви
      addBelow({ id: "secs-up", type: "line", source: "secs", filter: ["all", ["==", ["get", "up"], 1], ["!=", ["get", "act"], 1]],
        paint: { "line-color": isDark ? "#a3abbd" : "#8a9099", "line-dasharray": [2, 1], "line-opacity": 1,
          "line-offset": ["interpolate", ["linear"], ["zoom"], 12, 0, 16, ["*", ["get", "shared"], 3]],
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 4, 14, 4, 17, 5] } });
      addBelow({ id: "secs", type: "line", source: "secs", layout: { "line-cap": "round" }, filter: ["any", ["!=", ["get", "up"], 1], ["==", ["get", "act"], 1]],
        // на тъмен фон – по-ярки и непрозрачни, иначе оранжевото изглежда кафяво
        paint: { "line-color": ["case", ["==", ["get", "act"], 1], isDark ? "#ff5a4f" : "#d93025", isDark ? "#ffa726" : "#ff6d00"],
          "line-offset": ["interpolate", ["linear"], ["zoom"], 12, 0, 16, ["*", ["get", "shared"], 3]],
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, ["case", ["==", ["get", "act"], 1], 6, 4],
            17, ["case", ["==", ["get", "act"], 1], 6, 5]], "line-opacity": isDark ? 0.95 : 0.9 } });
      // стационарни камери: икона + ограничение
      if (!map.hasImage("cam")) map.addImage("cam", camIcon(), { pixelRatio: 2 });
      map.addSource("eu-average", { type: "geojson", data: {type:"FeatureCollection",features:[]},
        attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors · ODbL</a> · Ministère de l’Intérieur (FR)' });
      addBelow({id:"eu-average-road",type:"line",source:"eu-average",minzoom:5,filter:["all",["==",["geometry-type"],"LineString"],["!",["in",["get","osm"],["literal",(window.SS_EU_TRACKS||[]).map(function(row){return "relation/"+row[0];}).concat(["relation/11264280","relation/21894274","relation/21894313"])]]]],
        paint:{"line-color":"#e98217","line-width":4,"line-opacity":0.85}});
      map.addLayer({id:"eu-average-camera",type:"symbol",source:"eu-average",minzoom:5,filter:["==",["get","role"],"device"],
        layout:{"icon-image":"cam","icon-size":cameraSize,"icon-allow-overlap":true}});
      map.addLayer({id:"eu-average-endpoint",type:"circle",source:"eu-average",minzoom:5,
        filter:["in",["get","role"],["literal",["from","to"]]],
        paint:{"circle-radius":endpointRadius,"circle-color":COL.osm,"circle-stroke-color":"#fff","circle-stroke-width":2.5}});
      map.addSource("it-tutor",{type:"geojson",data:{type:"FeatureCollection",features:[]},
        attribution:'<a href="https://poliziadistato.it/articolo/51">Polstrada</a> · <a href="https://tutor.dynv6.net/">Портали: nesgo.sn</a> · <a href="https://www.openstreetmap.org/copyright">Път: © OSM</a>'});
      addBelow({id:"it-tutor-road",type:"line",source:"it-tutor",minzoom:5,
        filter:["!",["has","tracking"]],paint:{"line-color":"#e98217","line-width":4,"line-opacity":0.85}});
      map.addSource("eu-camera-overview",{type:"geojson",data:abroad?"eu-cameras/overview.geojson":{type:"FeatureCollection",features:[]}});
      map.addLayer({id:"eu-camera-overview",type:"symbol",source:"eu-camera-overview",minzoom:5,maxzoom:8,filter:["!=",["get","border"],true],
        layout:{"icon-image":"cam","icon-size":cameraSize,"icon-padding":2}});
      map.addLayer({id:"eu-camera-border",type:"symbol",source:"eu-camera-overview",minzoom:5,maxzoom:8,
        filter:["==",["get","border"],true],layout:{"icon-image":"cam","icon-size":cameraSize,"icon-allow-overlap":true}});
      updateEuropeCameras();
      map.addSource("cams", { type: "geojson", data: camsGeo() });
      map.addLayer({ id: "cams", type: "symbol", source: "cams", minzoom: 8,
        layout: { "icon-image": "cam", "icon-size": cameraSize, "icon-allow-overlap": true,
          "text-field": offline ? "" : ["get", "lim"], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-offset": [0, 1.5], "text-anchor": "top", "text-allow-overlap": true },
        paint: { "text-color": isDark ? "#ff8a80" : "#d93025", "text-halo-color": isDark ? "#26314f" : "#fff", "text-halo-width": 1.8 } });
      map.addSource("measure", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "measure", type: "line", source: "measure", paint: { "line-color": "#7c3aed", "line-width": 6, "line-opacity": 0.85, "line-offset": ["interpolate", ["linear"], ["zoom"], 12, 0, 16, ["*", ["get", "shared"], 3]] } });
      // Draw opaque buildings over ground-level roads, routes and street lettering.
      map.moveLayer("measure", below);
      ["route", "route-front"].forEach(function (source) {
        addBelow({ id: source + "-case", type: "line", source: source, layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#1557b0", "line-width": 11, "line-opacity": 0.9 } });
      });
      ["route", "route-front"].forEach(function (source) {
        addBelow({ id: source, type: "line", source: source, layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#4b8ef5", "line-width": 7 } });
      });
      strongRoads(ls);
      roadWidths = ls.map(roadWidth3D).filter(Boolean);
      installBends(ls);
      wideRoute = false;
      updateRouteWidth();
      var layers = map.getStyle().layers;
      var lastStreet = layers.reduce(function(last, layer, index) {
        return layer.id === "measure" || layer["source-layer"] === "transportation_name" ? index : last;
      }, -1);
      var next = layers.slice(lastStreet + 1).find(function(layer) { return layer.type !== "fill-extrusion"; });
      layers.filter(function(layer) { return layer.type === "fill-extrusion" && layer["source-layer"] === "building"; }).forEach(function(layer) {
        map.setPaintProperty(layer.id, "fill-extrusion-opacity", 1);
        map.moveLayer(layer.id, next && next.id);
      });
      map.addLayer({ id: "pts-hit", type: "circle", source: "pts", paint: { "circle-radius": 22, "circle-opacity": 0 } });
      map.addLayer({ id: "pts", type: "circle", source: "pts",
        paint: { "circle-radius": endpointRadius, "circle-color": ["get", "col"],
          "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
      if (!offline) map.addLayer({ id: "pts-lbl", type: "symbol", source: "pts", minzoom: 9,
        layout: { "text-field": ["get", "name"], "text-size": 12, "text-offset": [0, 1.3], "text-anchor": "top", "text-font": ["Noto Sans Regular"] },
        paint: { "text-color": isDark ? "#e8eaed" : "#1f2933", "text-halo-color": isDark ? "#26314f" : "#fff", "text-halo-width": 1.8 } });
      updateMeasurement();
      layersUnderNames();
      if (handlers) { ready = true; refresh(); return; }
      handlers = true;
      map.on("click", "pts-hit", function (e) {
        var hit = clickedPoint(e); if (hit) selectMeasurePoint(hit.properties.key);
      });
      map.on("click", ["secs", "secs-up"], function (e) {
        if (clickedPoint(e)) return;
        var p = e.features[0].properties, section = App.model().sections.find(function (s) { return s.id === p.id; });
        showInfo(e, section.from + " → " + section.to, section.roadName,
          kmLabel(p.L) + " км" + (section.limit == null ? "" : " · ограничение " + section.limit + " км/ч") + " · " + (section.roadName.includes(" · Tutor · ") ? "Polstrada" : Number.parseInt(p.id, 10) >= 1000000000 ? "по данни на OpenStreetMap" : p.up == 1 ? "предстояща" : "сертифицирана"));
      });
      map.on("click", "cams", function (e) {
        if (clickedPoint(e)) return;
        var p = e.features[0].properties;
        showInfo(e, "Стационарна камера", p.town, p.loc + (p.lim ? " · " + p.lim + " км/ч" : ""));
      });
      ["pts-hit", "secs", "secs-up", "cams"].forEach(function (l) {
        map.on("mouseenter", l, function () { map.getCanvas().style.cursor = "pointer"; });
        map.on("mouseleave", l, function () { map.getCanvas().style.cursor = ""; });
      });
      ready = true;
    });
    // ръчно местене спира следването, докато не се натисне „Старт“ или ◎; мащабиране/въртене не го спират
    function refreshCameraView(){
      var source=map && map.getSource("cams");
      if(source)source.setData(camsGeo());
    }
    var lastCameraRefresh = -Infinity, cameraRefreshTimer;
    function refreshVisibleCameras(){
      clearTimeout(cameraRefreshTimer);
      cameraRefreshTimer = null;
      lastCameraRefresh = performance.now();
      refreshCameraView();
      if (ready) updateEuropeCameras();
    }
    map.on("moveend",function(e){
      var wait = 250 - (performance.now() - lastCameraRefresh);
      if (e.followFrame && wait > 0) {
        if (cameraRefreshTimer == null) cameraRefreshTimer = setTimeout(refreshVisibleCameras, wait);
      } else refreshVisibleCameras();
    });
    window.addEventListener('eu-cameras-loaded',refreshCameraView);
    map.on("zoomend", updateEuropeCameras);
    map.on("click",["eu-camera-overview","eu-camera-border"],function(e){
      setFollow(false);
      map.easeTo({center:e.features[0].geometry.coordinates,zoom:9,duration:450});
    });
    map.on("click", "it-tutor-road", function(e){
      if(clickedPoint(e))return;
      var p=e.features[0].properties, detail="Polstrada";
      if(p.kmFrom != null)detail+=" · км "+p.kmFrom+" → "+p.kmTo;
      if(p.lightLimit)detail+=" · "+p.lightLimit+" км/ч за МПС до 3,5 т (по данни на Tangenziale di Napoli, 2025)";
      if(p.tunnelLimit)detail+=" · в тунела "+p.tunnelLimit+" км/ч, при изхода "+p.exitLimit+" км/ч";
      if(p.approx)detail+=" · приблизителни позиции на порталите";
      showInfo(e,p.entry+" → "+p.exit,p.road+" · Tutor · Италия",detail);
    });
    map.on("click", ["eu-average-camera","eu-average-endpoint","eu-average-road"], function(e) {
      if (clickedPoint(e)) return;
      var p = e.features[0].properties;
      var title = p.role === "device" ? "Камера за средна скорост" : p.role === "from" ? "Начало на отсечка" :
        p.role === "to" ? "Край на отсечка" : "Отсечка за средна скорост";
      showInfo(e, title, p.country === "Unassigned" ? "" : p.country, (p.limitKmh ? p.limitKmh + " км/ч · " : "") + "По данни от OpenStreetMap");
    });
    map.on("dragstart", function () { setFollow(false); });
    map.on("zoomstart", function (e) { if (e.originalEvent) userZoom = true; });
    var cv = map.getCanvasContainer();
    cv.addEventListener("touchstart", function (e) {
      touching = true; clearTimeout(pressT);
      if (e.touches.length !== 1) return;
      var t = e.touches[0], rc = cv.getBoundingClientRect(); pressXY = [t.clientX - rc.left, t.clientY - rc.top];
      pressT = setTimeout(function () { longPress(pressXY); }, 650);
    }, { passive: true });
    cv.addEventListener("touchmove", function (e) {
      if (!pressXY || !e.touches[0]) return; var t = e.touches[0], rc = cv.getBoundingClientRect();
      if (Math.abs(t.clientX - rc.left - pressXY[0]) + Math.abs(t.clientY - rc.top - pressXY[1]) > 12) clearTimeout(pressT);
    }, { passive: true });
    function endTouch(e) { touching = !!(e.touches && e.touches.length); clearTimeout(pressT); }
    cv.addEventListener("touchend", endTouch, { passive: true });
    cv.addEventListener("touchcancel", endTouch, { passive: true });
    window.addEventListener("blur", endTouch);
    cv.addEventListener("mousedown", function () { touching = true; });
    window.addEventListener("mouseup", function () { touching = false; });
    map.on("contextmenu", function (e) { longPress([e.point.x, e.point.y]); });
    carEl = document.createElement("div");
    carEl.className = "car";
    carEl.innerHTML = '<svg viewBox="0 0 64 64" width="64" height="64"><defs><radialGradient id="carsh"><stop offset="0" stop-color="#000" stop-opacity=".45"/><stop offset=".55" stop-color="#000" stop-opacity=".18"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient><filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#000" flood-opacity=".5"/></filter></defs><circle cx="32" cy="34" r="24" fill="url(#carsh)"/><path d="M32 13 L47 48 L32 40 L17 48 Z" fill="#1a73e8" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" filter="url(#sh)"/></svg>';
    $("center").onclick = function () { setFollow(true); recenter(); };
  }

  function setFollow(on) {
    follow = on; if (on) touching = userZoom = false; $("center").classList.toggle("off", !on);
  }
  function longPress(xy) {
    if (!window.SSNav) return;
    clearTimeout(pressT);
    if (infoPopup) infoPopup.remove();
    setFollow(false); map.stop();
    var ll = map.unproject(xy);
    var pin = document.createElement("button"), menu = document.createElement("div");
    pin.type = "button"; pin.className = "place-pin"; pin.title = "Маршрут дотук";
    pin.setAttribute("aria-label", pin.title);
    var marker = new maplibregl.Marker({element:pin, anchor:"bottom"}).setLngLat(ll).addTo(map);
    [["Google Maps", "⌖", "view"], ["Виж улицата", "▧", "streetview"]].forEach(function(item){
      var button=document.createElement("button"), icon=document.createElement("span");
      button.type="button";icon.textContent=item[1];icon.setAttribute("aria-hidden","true");button.append(icon,item[0]);menu.append(button);
      button.onclick=function(){
        popup.remove();
        var last=App.tracker().last;
        var current=last && (SSNav.active() || Date.now()-last.t<=5000) && last.acc<=30 ? last.p : [ll.lat,ll.lng];
        SSGoogle.open(item[2],current,hasHeading?heading:0,routeLine);

      };
    });
    var popup = new maplibregl.Popup({className:"place-actions",offset:30,closeButton:false,closeOnClick:false})
      .setLngLat(ll).setDOMContent(menu).addTo(map);
    infoPopup = popup;
    function outside(e){if(!menu.contains(e.target) && !pin.contains(e.target)) popup.remove();}
    function escape(e){if(e.key==="Escape") popup.remove();}
    document.addEventListener("pointerdown",outside,true); document.addEventListener("keydown",escape);
    popup.on("close",function(){
      marker.remove();document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape);
      if(infoPopup===popup) infoPopup=null;
    });
    pin.addEventListener("touchstart",function(e){e.stopPropagation();},{passive:true});
    pin.onclick=function(e){e.stopPropagation();popup.remove();SSNav.onLongPress([ll.lat,ll.lng]);};
  }
  // показва се само оставащият път: от текущата позиция до края
  var routeFrom = 0, routeHead = null, routeSplit = 0;
  var frontFrom = 0, frontHead = null, frontTime = 0;
  function routeGeo(start, end, head) {
    function lngLat(q) { return q && [q[1], q[0]]; }
    var c = routeLine ? routeLine.slice(start, end).map(lngLat) : [];
    // Общата допирателна на двата слоя зависи от точките от двете страни на среза.
    var before = !head && routeLine && lngLat(routeLine[start-1]);
    var after = routeLine && lngLat(routeLine[end]);
    if (head) c.unshift([head[1], head[0]]);
    return { type: "Feature", geometry: { type: "LineString", coordinates: c.length > 1 ? smoothBends(c, before, after) : [] }, properties: {} };
  }
  function frontGeo() {
    return routeGeo(frontFrom + 1, routeSplit + 1, frontHead);
  }
  function nearestRoutePoint(p, start, end) {
    var best = null;
    for (var i = Math.max(0, start); i < Math.min(end, routeLine.length - 1); i++) {
      var hit = proj(p, routeLine[i], routeLine[i + 1]);
      if (!best || hit.d < best.d) { best = hit; best.index = i; }
    }
    return best;
  }
  function trimRoute(p) {
    if (!routeLine || routeLine.length < 2) return;
    var hit = nearestRoutePoint(p, routeFrom, routeFrom + 300);
    if (!hit || hit.d > 60) hit = nearestRoutePoint(p, 0, routeLine.length - 1);
    if (hit.d > 60) return;
    routeFrom = hit.index; routeHead = hit.q;
  }
  // Само късият участък до стрелката се прерисува между GPS измерванията.
  function moveRouteFront(p, now) {
    if (!ready || !routeHead || now - frontTime < 50) return;
    frontTime = now;
    var hit = nearestRoutePoint(p, routeFrom - 12, routeFrom + 12);
    if (!hit || hit.d > 35 || (frontHead && SSCore.dist(frontHead, hit.q) < 0.3)) return;
    frontHead = hit.q; frontFrom = hit.index;
    if (frontFrom >= routeSplit - 8 && routeSplit < routeLine.length - 1) {
      routeSplit = Math.min(frontFrom + 64, routeLine.length - 1);
      map.getSource("route").setData(routeGeo(routeSplit));
    }
    map.getSource("route-front").setData(frontGeo());
  }

  function bearingDeg(a, b) {
    var r = Math.PI / 180, y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r),
      x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r);
    return (Math.atan2(y, x) / r + 360) % 360;
  }

  function updateHeading(fix) {
    var p = [fix.lat, fix.lon], acc = fix.acc;
    if (!Number.isFinite(acc) || acc > 30) return;
    var anchor = { p: p, acc: acc, t: fix.t };
    if (Number.isFinite(fix.speed) && fix.speed < 0.7) { headingAnchor = anchor; return; }
    if (Number.isFinite(fix.heading) && fix.heading >= 0 && fix.heading < 360 && fix.speed > 2) {
      heading = fix.heading; hasHeading = true; headingAnchor = anchor; return;
    }
    if (!headingAnchor || fix.t - headingAnchor.t > 15000) { headingAnchor = anchor; return; }
    // Accumulate small movements; displacement must exceed the reported GPS uncertainty.
    if (SSCore.dist(headingAnchor.p, p) >= Math.max(8, headingAnchor.acc + acc)) {
      heading = bearingDeg(headingAnchor.p, p); hasHeading = true; headingAnchor = anchor;
    }
  }

  // ---------- плавно движение: стрелката и камерата се интерполират между GPS точките ----------
  // Interpolate to a measured point; only steady, fresh fixes permit short forward motion.
  var anim = { from: null, to: null, h0: 0, h1: 0, t0: 0, dur: 350, lastFix: 0, v: 0, vh: 0, age: 0, path: null, dr: false }, raf = null, camBearing = null;
  function ahead(p, h, d) {
    var r = h * Math.PI / 180;
    return [p[0] + d * Math.cos(r) / 111320, p[1] + d * Math.sin(r) / (111320 * Math.cos(p[0] * Math.PI / 180))];
  }
  function lerpAngle(a, b, t) { var d = ((b - a + 540) % 360) - 180; return (a + d * t + 360) % 360; }
  // точка на разстояние d по линия (и посоката там)
  function along(path, d) {
    for (var i = 1; i < path.length; i++) {
      var a = path[i - 1], b = path[i], l = SSCore.dist(a, b);
      if (l < 0.01) continue;
      if (d <= l || i === path.length - 1) { var f = l ? Math.min(1, d / l) : 0; return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], h: bearingDeg(a, b) }; }
      d -= l;
    }
    return { p: path[0], h: null };
  }
  // позиция на стрелката: плъзгане към новата точка + напред по скоростта, като се добавя и закъснението на точката (age);
  function animPos(now) {
    var t = Math.min(1, (now - anim.t0) / anim.dur), f = anim.from, g = anim.to, h1 = anim.h1;
    var dt = (now - anim.t0) / 1000 + anim.age;
    anim.dr = dt > 3;
    if (anim.path && anim.v > 0.7) {
      var predicted = anim.v * anim.horizon;
      var a = along(anim.path, anim.bridge != null ? (anim.bridge + predicted) * t : predicted);
      if (anim.bridge != null) return { p: a.p, h: lerpAngle(anim.h0, a.h == null ? h1 : a.h, t), t: t };
      g = a.p; if (a.h != null) h1 = a.h;
    }
    else if (anim.v > 0.7 && anim.v < 2) g = ahead(g, anim.vh, anim.v * Math.min(dt, anim.horizon));
    return { p: [f[0] + (g[0] - f[0]) * t, f[1] + (g[1] - f[1]) * t], h: lerpAngle(anim.h0, h1, t), t: t };
  }
  // The open weather bar covers the lower part of the map: keep the whole arrow above it.
  function pad() {
    var p = basePad(), menu = window.document && document.getElementById("weatherMenu"), box = menu && menu.getBoundingClientRect();
    if (!box || !box.height) return p;
    var canvas = map.getCanvas(), area = canvas.getBoundingClientRect(), middle = area.left + canvas.clientWidth / 2;
    if (box.left > middle + 32 || box.right < middle - 32) return p;
    var limit = 2 * (box.top - area.top - 44) - canvas.clientHeight + p.bottom;
    p.top = Math.max(0, Math.min(p.top, Math.round(limit)));
    return p;
  }
  function basePad() {
    var height = map.getCanvas().clientHeight;
    if (!targetPitch()) return { top: Math.round(height * 0.5), bottom: 100, left: 0, right: 0 };
    // При наклон 60° погледът към стрелката е 30° надолу.
    // Изместваме я така, че лъчът през центъра на екрана да е 20° надолу.
    var radians = Math.PI / 180;
    var offset = Math.tan((90 - drivingPitch - 20) * radians) / Math.tan(map.getVerticalFieldOfView() * radians / 2);
    return { top: Math.round(height * offset), bottom: 0, left: 0, right: 0 };
  }
  var inSettlement = null, settlementCandidate = null, settlementSamples = 0;
  var settlementStart = null;
  function updateSettlement(urban, position) {
    if (urban === null || urban === inSettlement) {
      settlementCandidate = null; settlementSamples = 0; settlementStart = null; return;
    }
    if (urban !== settlementCandidate) {
      settlementCandidate = urban; settlementSamples = 0; settlementStart = position;
    }
    // Repeated fixes on the same patch of road cannot confirm a departure.
    if (++settlementSamples >= 3 && (urban || SSCore.dist(settlementStart, position) >= 150)) inSettlement = urban;
  }
  function frame() {
    raf = null; if (!anim.to) return;
    var now = performance.now(), c = animPos(now);
    car.setLngLat([c.p[1], c.p[0]]).setRotation(c.h);
    if (anim.onRoute) moveRouteFront(c.p, now);
    carEl.style.opacity = anim.dr || anim.uncertain || !hasHeading ? "0.55" : "";
    // A jump would cancel the + and − buttons halfway.
    if (follow && !touching && !(userZoom && map.isZooming())) {
      var up = App.cfg.headUp;
      // The marker heading is already interpolated; use the same angle for the camera.
      camBearing = up ? (hasHeading ? c.h : map.getBearing()) : 0;
      var opt = { center: [c.p[1], c.p[0]], bearing: camBearing, pitch: map.getPitch() + (targetPitch() - map.getPitch()) * 0.1, padding: pad() };
      var z = map.getZoom();
      if (!userZoom) {
        var target = null;
        if (inSettlement !== null) target = inSettlement ? Math.max(z, 17) : roadZoom();
        else if (window.SSNav && SSNav.active()) {
          var speed = App.tracker().speed;
          target = speed > 90 ? roadZoom() : speed > 50 ? Math.max(16, roadZoom()) : Math.max(z, 17);
        }
        if (z < 12) opt.zoom = roadZoom();
        else if (target !== null && Math.abs(target - z) > 0.01) opt.zoom = z + (target - z) * 0.03;
      }
      var center = map.getCenter(), padding = map.getPadding();
      if (Math.abs(center.lng - opt.center[0]) > 1e-8 || Math.abs(center.lat - opt.center[1]) > 1e-8 ||
          Math.abs(((map.getBearing() - opt.bearing + 540) % 360) - 180) > 0.01 ||
          Math.abs(map.getPitch() - opt.pitch) > 0.01 || opt.zoom != null ||
          padding.top !== opt.padding.top || padding.bottom !== opt.padding.bottom) {
        map.jumpTo(opt, {followFrame:true});
      }
    }
    // анимира докато има движение; спира, ако GPS мълчи над 3 сек.
    if (c.t < 1 || now - anim.lastFix < 3000) raf = requestAnimationFrame(frame);
  }

  // без маршрут позицията се прилепва към пътя от картата: най-близкият път до 20 м в посоката на движение
  var ROADS = { motorway: 1, trunk: 1, primary: 1, secondary: 1, tertiary: 1, minor: 1, service: 1, busway: 1 };
  function proj(p, a, b) {
    var k = Math.cos(p[0] * Math.PI / 180), ax = a[1] * k, ay = a[0], dx = b[1] * k - ax, dy = b[0] - ay, l = dx * dx + dy * dy;
    var t = l ? Math.max(0, Math.min(1, ((p[1] * k - ax) * dx + (p[0] - ay) * dy) / l)) : 0, q = [ay + t * dy, (ax + t * dx) / k];
    return { q: q, t: t, d: SSCore.dist(p, q) };
  }
  // on: a point on the road travelled so far. Another road must be clearly nearer to take over.
  function roadSnap(p, h, limit, on) {
    if (!ready || offline) return null;
    var c = map.project([p[1], p[0]]), best = null;
    // Include the GPS tolerance even when 30 screen pixels cover only a few metres.
    var radius = 30;
    for (var angle = 0; angle < 360; angle += 90) {
      var edge = ahead(p, angle, limit || 20), pixel = map.project([edge[1], edge[0]]);
      radius = Math.max(radius, Math.hypot(pixel.x - c.x, pixel.y - c.y));
    }
    map.queryRenderedFeatures([[c.x - radius, c.y - radius], [c.x + radius, c.y + radius]]).forEach(function (f) {
      if (f.sourceLayer !== "transportation" || !ROADS[f.properties["class"]]) return;
      var g = f.geometry, lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
      lines.forEach(function (ll) {
        var line = ll.map(function (x) { return [x[1], x[0]]; }), stay = 0;
        for (var n = 1; on && !stay && n < line.length; n++) if (proj(on, line[n - 1], line[n]).d < 1) stay = 10;
        for (var i = 1; i < line.length; i++) {
          var r = proj(p, line[i - 1], line[i]), pen = 0;
          if (r.d > (limit || 20)) continue;
          if (h != null) { var diff = Math.abs(((bearingDeg(line[i - 1], line[i]) - h) % 360 + 540) % 360 - 180); if (diff > 50 && diff < 130) continue; pen = Math.min(diff, 180 - diff) / 5; }
          if (!best || r.d + pen - stay < best.s) best = { s: r.d + pen - stay, pt: r.q, line: line, i: i, t: r.t };
        }
      });
    });
    return best;
  }
  // път напред за движение без сигнал: маршрутът при навигация, иначе пътят от картата в посоката на движение
  function forwardPath(sn, h, onRoute) {
    if (onRoute && routeLine && routeHead) return [routeHead].concat(routeLine.slice(routeFrom + 1, routeFrom + 400));
    if (!sn) return null;
    var a = sn.line[sn.i - 1], b = sn.line[sn.i];
    var fwd = h == null || Math.abs(((bearingDeg(a, b) - h) % 360 + 540) % 360 - 180) < 90;
    var rest = fwd ? sn.line.slice(sn.i) : sn.line.slice(0, sn.i).reverse();
    return rest.length ? [sn.pt].concat(rest) : null;
  }
  // Between tall buildings GPS strays 10 m and more while still reporting ±3 m. A car stays on its road through that,
  // also at a traffic light. Three driving fixes tell a car from a walk; a minute of walking pace ends it.
  var driveFixes = 0, drivenAt = 0, onRoad = null;
  function driving(speed, t) {
    if (!(t - drivenAt < 60000)) driveFixes = 0;
    if (speed >= 4) driveFixes++;
    if (speed >= 4 || driveFixes && speed < 0.7) drivenAt = t;
    return driveFixes >= 3;
  }
  function onFix(fix, snap) {
    if (!map) return;
    var raw = [fix.lat, fix.lon], accurate = Number.isFinite(fix.acc) && fix.acc <= 30;
    var area = null;
    if (accurate && follow && !touching && ready && !offline && map.getZoom() >= 14 &&
        map.getBounds().contains([fix.lon, fix.lat]) && map.isSourceLoaded("openmaptiles")) {
      // Keep the search area comparable as the camera zooms in or out.
      area = roadAt(raw, 45 * Math.pow(2, map.getZoom() - 16));
    }
    updateSettlement(area ? area.settlement : null, raw);
    updateHeading(fix);
    var hh = hasHeading ? heading : null, path = null;
    // A walking or stationary fix can legitimately be beside the road.
    var tracker = App.tracker(), speed = fix.speed;
    if (speed == null && tracker.speedValid && tracker.speedEstimated) speed = tracker.speed / 3.6;
    var inCar = accurate && Number.isFinite(speed) && driving(speed, fix.t);
    var canSnap = accurate && hasHeading && Number.isFinite(speed) && (speed >= 2 || inCar);
    var snapLimit = inCar ? 20 : Math.min(20, Math.max(5, fix.acc));
    var sn = canSnap ? roadSnap(raw, hh, snapLimit, inCar ? onRoad : null) : null;
    if (sn && SSCore.dist(raw, sn.pt) > snapLimit) sn = null;
    // Far from the fix, the planned route counts only where the nearest road agrees with it.
    if (snap && sn && SSCore.dist(raw, snap) > Math.max(5, fix.acc) && SSCore.dist(sn.pt, snap) > 6) snap = null;
    anim.onRoute = !!snap && accurate;
    if (anim.onRoute) trimRoute(snap);
    if (snap && canSnap && SSCore.dist(raw, snap) <= snapLimit) {
      path = forwardPath(null, hh, true);
      // A planned route is not evidence that the vehicle follows it (or its direction).
      if (!path || path.length < 2 || along(path, 0).h == null || Math.abs(((along(path, 0).h - heading + 540) % 360) - 180) > 50) {
        snap = null; path = null;
      }
    } else snap = null;
    if (snap) sn = null;
    var p = snap || (sn ? sn.pt : raw);
    onRoad = snap || sn ? p : null;
    if (!path) path = forwardPath(sn, hh, false);
    var stopped = Number.isFinite(fix.speed) && fix.speed < 0.7;
    if (path && path.length > 1 && !stopped && along(path, 0).h != null) heading = along(path, 0).h;
    if (!car) car = new maplibregl.Marker({ element: carEl, subpixelPositioning: true, rotationAlignment: "map", pitchAlignment: "viewport" }).setLngLat([p[1], p[0]]).addTo(map);
    var now = performance.now(), cur = anim.to ? animPos(now) : { p: p, h: heading };
    if (anim.to && SSCore.dist(cur.p, p) > 2000) cur = { p: p, h: heading }; // голям скок (демо, нов маршрут) — без анимация
    // Join consecutive predictions along their shared road, including vertices inside a bend.
    anim.bridge = null;
    if (anim.to && anim.path && path && canSnap && now - anim.lastFix < 3000) {
      var prefix = [], distance = 0, started = false;
      for (var j = 1; j < anim.path.length; j++) {
        var start = anim.path[j - 1], end = anim.path[j];
        if (!started) {
          var from = proj(cur.p, start, end);
          if (from.d > 0.5) continue;
          start = from.q; prefix.push(start); started = true;
        }
        var target = proj(path[0], start, end);
        if (target.d < 0.5) {
          anim.bridge = distance + SSCore.dist(start, path[0]);
          path = prefix.concat(path); break;
        }
        distance += SSCore.dist(start, end);
        if (distance > 150) break;
        prefix.push(end);
      }
    }
    var interval = (fix.t - anim.sampleTime) / 1000;
    var age = Math.max(0, (Date.now() - fix.t) / 1000);
    var steady = anim.to && accurate && !anim.uncertain && hh != null && anim.course != null &&
      Number.isFinite(speed) && anim.v > 0.7 && Math.abs(speed - anim.v) <= 1.5 &&
      Math.abs(((hh - anim.course + 540) % 360) - 180) <= 12 && interval > 0 && interval <= 2;
    anim.horizon = steady && age < 0.35 ? Math.min(0.35, interval) : 0;
    anim.sampleTime = fix.t; anim.course = hh;
    var moving = anim.to && accurate && !anim.uncertain && speed >= 0.7 && interval > 0 && interval <= 2;
    anim.dur = stopped ? 400 : moving ? Math.min(1000, interval * 1000) : 100;
    anim.from = cur.p; anim.h0 = cur.h; anim.to = p; anim.h1 = heading; anim.t0 = now;
    anim.v = accurate && hasHeading && Number.isFinite(speed) && !stopped ? speed : 0; anim.vh = heading; anim.lastFix = now;
    anim.age = age;
    anim.path = path; anim.uncertain = !accurate;
    if (accurate && window.SSGoogle && SSGoogle.active()) SSGoogle.move(p,hasHeading?heading:0);
    if (!raf) raf = requestAnimationFrame(frame);
    if (ready) {
      var st = App.tracker().active, id = st ? st.sec.id : null;
      if (id !== lastActiveId) { lastActiveId = id; map.getSource("secs").setData(sectionsGeo(id)); }
    }
  }

  function recenter() {
    if (!map || !anim.to) return;
    var c = animPos(performance.now()), up = App.cfg.headUp;
    camBearing = up ? (hasHeading ? c.h : map.getBearing()) : 0;
    map.stop();
    map.jumpTo({ center: [c.p[1], c.p[0]], bearing: camBearing, pitch: targetPitch(), zoom: Math.max(map.getZoom(), roadZoom()), padding: pad() });
    if (!raf) raf = requestAnimationFrame(frame);
  }

  function refresh() {
    if (!ready) return;
    map.getSource("pts").setData(pointsGeo());
    if (map.getSource("cams")) map.getSource("cams").setData(camsGeo());
    updateEuropeCameras();
    map.getSource("secs").setData(sectionsGeo(lastActiveId));
    updateMeasurement();
  }
  function resetTrack() { inSettlement = null; updateSettlement(null); headingAnchor = null; hasHeading = false; heading = 0; anim.to = null; anim.lastFix = 0; setFollow(true); }

  // вид на пътя под точката и дали е в населено място (жилищна зона или сгради наоколо) – от картата
  function roadAt(p, radius) {
    if (radius === undefined) radius = 60;
    if (!map || !ready || offline) return null;
    var c = map.project([p[1], p[0]]), cls = null, urban = false, rural = false, bld = 0;
    map.queryRenderedFeatures([[c.x - 6, c.y - 6], [c.x + 6, c.y + 6]]).forEach(function (f) {
      if (f.sourceLayer === "transportation" && !cls) cls = f.properties["class"];
    });
    map.queryRenderedFeatures([[c.x - radius, c.y - radius], [c.x + radius, c.y + radius]]).forEach(function (f) {
      var kind = f.properties["class"];
      if (f.sourceLayer === "landuse" && /^(residential|commercial|industrial|retail)$/.test(kind)) urban = true;
      if ((f.sourceLayer === "landcover" || f.sourceLayer === "landuse") && /^(farmland|farm|orchard|vineyard|forest|wood)$/.test(kind)) rural = true;
      if (f.sourceLayer === "building") bld++;
    });
    urban = urban || bld >= 3;
    return { cls: cls, urban: urban, settlement: urban ? true : rural && cls ? false : null };
  }

  // Средата за общото ограничение: градска или извън града. Стилът не рисува жилищните зони при близък мащаб,
  // затова те се четат от данните на картата, а не от нарисуваното. Без зареден участък важи последната оценка до 500 м.
  var lastArea = null;
  function inside(rings, x, y) {
    var odd = false;
    rings.forEach(function (r) {
      for (var i = 0, j = r.length - 1; i < r.length; j = i++)
        if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) odd = !odd;
    });
    return odd;
  }
  function hectares(r) {
    var sum = 0;
    for (var i = 1; i < r.length; i++) sum += (r[i - 1][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[i - 1][1] - r[0][1]);
    return Math.abs(sum) / 2 * 1239214 * Math.cos(r[0][1] * Math.PI / 180);
  }
  function roadArea(p) {
    // Сградите не се броят: няколко къщи край шосето биха сменяли знака на всеки 100 м.
    var r = roadAt(p) || { cls: null };
    r.settlement = null;
    if (map && ready && !offline && map.getZoom() >= 13 && map.getBounds().contains([p[1], p[0]])) {
      var urban = map.querySourceFeatures("openmaptiles", { sourceLayer: "landuse",
        filter: ["in", "class", "residential", "commercial", "industrial", "retail"] }).some(function (f) {
        var g = f.geometry;
        return (g.type === "MultiPolygon" ? g.coordinates : g.type === "Polygon" ? [g.coordinates] : [])
          .some(function (rings) {
            // бензиностанция или склад край шосето (под 1 ха) не е населено място
            if (f.properties.class !== "residential" && hectares(rings[0]) < 1) return false;
            // улицата често върви по самия ръб на зоната: още четири точки на около 15 м
            return [[0, 0], [.00014, 0], [-.00014, 0], [0, .00018], [0, -.00018]].some(function (d) { return inside(rings, p[1] + d[1], p[0] + d[0]); });
          });
      });
      if (urban || r.cls || map.isSourceLoaded("openmaptiles")) {
        lastArea = { p: p, settlement: urban };
        return { cls: r.cls, settlement: urban };
      }
    }
    if (lastArea && SSCore.dist(lastArea.p, p) < 500) r.settlement = lastArea.settlement;
    return r;
  }
  function setRoute(line, fit) {
    if (window.SSGoogle && SSGoogle.active()) SSGoogle.route(line);
    routeLine = line; routeFrom = 0; routeHead = null;
    routeSplit = 0; frontFrom = 0; frontHead = null; frontTime = 0;
    if (ready) {
      map.getSource("route").setData(routeGeo(0));
      map.getSource("route-front").setData(frontGeo());
    }
    if (line && fit && map) {
      var b = new maplibregl.LngLatBounds(); line.forEach(function (q) { b.extend([q[1], q[0]]); });
      setFollow(false);
      map.fitBounds(b, { padding: { top: 90, bottom: 300, left: 40, right: 40 }, bearing: 0, pitch: 0, duration: 700 });
    }
  }
  function setDest(p) {
    if (destMarker) { destMarker.remove(); destMarker = null; }
    if (p && map) destMarker = new maplibregl.Marker({ color: "#d93025" }).setLngLat([p[1], p[0]]).addTo(map);
  }
  function center() { if (!map) return null; var c = map.getCenter(); return [c.lat, c.lng]; }

  window.SSMap = { onFix: onFix, refresh: refresh, recenter: function () { setFollow(true); recenter(); }, resetTrack: resetTrack,
    setRoute: setRoute, setDest: setDest, center: center, setTheme: setTheme, setCity: setCity, roadArea: roadArea, follow: function () { setFollow(true); recenter(); } };
  init();
  if (map) window.SSReports?.mount(map);
  if (window.SSWeather && map) SSWeather.mount(map);
})();
