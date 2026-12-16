// Навигация без UI: маршрут от OSRM, напредък по маршрута, указания на български.
(function (root) {
  "use strict";
  var dist = (typeof SSCore !== "undefined" ? SSCore : require("./core.js")).dist;
  var TOWNS = {}; ((typeof SS_TOWNS !== "undefined" ? SS_TOWNS : (typeof require !== "undefined" ? require("./towns.js") : [])) || []).forEach(function (n) { TOWNS[n] = 1; });
  // „гр.“ за градовете по ЕКАТТЕ, „с.“ за останалите населени места в България
  function townLabel(town, p) {
    if (!town) return "";
    if (p && p.countrycode && p.countrycode !== "BG") return town;
    return (TOWNS[town] ? "гр. " : "с. ") + town;
  }
  var rad = function (x) { return x * Math.PI / 180; };

  function cum(line) { var c = [0]; for (var i = 1; i < line.length; i++) c.push(c[i - 1] + dist(line[i - 1], line[i])); return c; }

  // проекция на точка върху отсечките [from, to) на линията
  function project(line, c, p, from, to) {
    var best = { d: 0, e: Infinity, q: line[0], i: 1 }, k = Math.cos(rad(p[0]));
    from = Math.max(1, from || 1); to = Math.min(line.length, to || line.length);
    for (var i = from; i < to; i++) {
      var a = line[i - 1], b = line[i];
      var ax = a[1] * k, ay = a[0], dx = b[1] * k - ax, dy = b[0] - ay, L2 = dx * dx + dy * dy;
      var t = L2 ? ((p[1] * k - ax) * dx + (p[0] - ay) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
      var q = [ay + t * dy, (ax + t * dx) / k], e = dist(q, p);
      if (e < best.e) best = { d: c[i - 1] + t * (c[i] - c[i - 1]), e: e, q: q, i: i };
    }
    return best;
  }

  var MOD = { left: "наляво", right: "надясно", "slight left": "леко наляво", "slight right": "леко надясно",
    "sharp left": "рязко наляво", "sharp right": "рязко надясно", straight: "направо", uturn: "обратно" };
  var ORD = ["", "първия", "втория", "третия", "четвъртия", "петия", "шестия", "седмия", "осмия"];

  function road(st) {
    var n = st.name || "", r = st.ref ? st.ref.split(";")[0] : "";
    if (n && r && n.indexOf(r) < 0) return n + " (" + r + ")";
    return n || r;
  }
  function toward(st) { return st.destinations ? " към " + st.destinations.split(",")[0].replace(/^[^:]*:\s*/, "") : ""; }

  function instruction(st) {
    var m = st.maneuver || {}, type = m.type, mod = m.modifier, nm = road(st), on = nm ? " по " + nm : "";
    switch (type) {
      case "depart": return "Тръгнете" + on;
      case "arrive": return "Пристигнахте";
      case "roundabout": case "rotary":
        return "На кръговото движение вземете " + (ORD[m.exit] ? ORD[m.exit] + " изход" : "изхода") + on;
      case "roundabout turn": return "На кръговото завийте " + (MOD[mod] || "") + on;
      case "exit roundabout": case "exit rotary": return "Излезте от кръговото" + on;
      case "on ramp": return "Качете се" + (nm ? " на " + nm : " на пътя") + toward(st);
      case "off ramp": return "Излезте " + (mod && mod.indexOf("left") >= 0 ? "вляво" : "вдясно") + toward(st) + (nm && !st.destinations ? " към " + nm : "");
      case "fork": return "Дръжте се " + (mod && mod.indexOf("left") >= 0 ? "вляво" : mod && mod.indexOf("right") >= 0 ? "вдясно" : "направо") + toward(st) + on;
      case "merge": return "Влейте се " + (mod && mod.indexOf("left") >= 0 ? "вляво" : "вдясно") + on;
      case "end of road": return "В края на пътя завийте " + (MOD[mod] || "") + on;
      case "new name": case "continue": case "notification":
        if (mod && mod !== "straight" && MOD[mod]) return "Завийте " + MOD[mod] + on;
        return "Продължете" + (nm ? " по " + nm : " направо");
      default:
        if (mod === "uturn") return "Обърнете" + on;
        if (mod === "straight") return "Продължете направо" + on;
        return "Завийте " + (MOD[mod] || "") + on;
    }
  }
  function englishInstruction(st) {
    var m = st.maneuver, mod = m.modifier || "", name = road(st);
    var onto = name ? " onto " + name : "";
    var side = mod.includes("left") ? "left" : mod.includes("right") ? "right" : "straight";
    var toward = st.destinations ? " toward " + st.destinations.split(",")[0].replace(/^[^:]*:\s*/, "") : "";
    var turn = mod === "uturn" ? "make a U-turn" : mod === "straight" ? "continue straight" :
      mod.startsWith("slight") ? "bear " + side : mod.startsWith("sharp") ? "turn sharply " + side : mod ? "turn " + side : "continue";
    switch (m.type) {
      case "depart": return "start driving" + onto;
      case "arrive": return "arrive at your destination";
      case "roundabout": case "rotary": return "at the roundabout, take " + (m.exit ? "exit " + m.exit : "the exit") + onto;
      case "roundabout turn": return "at the roundabout, " + turn + onto;
      case "exit rotary": case "exit roundabout": return "leave the roundabout" + onto;
      case "fork": return "keep " + side + toward + onto;
      case "merge": return "merge " + side + onto;
      case "on ramp": return "take the ramp" + onto + toward;
      case "off ramp": return "take the exit on the " + (side === "left" ? "left" : "right") + (toward || onto);
      case "end of road": return "at the end of the road, " + turn + onto;
      default: return turn + onto;
    }
  }
  // кои стъпки да се съобщават (без „продължете“ по същия път)
  function important(st) {
    var t = st.maneuver.type, mod = st.maneuver.modifier;
    if (t === "depart" || t === "exit roundabout" || t === "exit rotary") return false;
    if ((t === "new name" || t === "continue" || t === "notification") && (!mod || mod === "straight" || mod.indexOf("slight") === 0)) return false;
    return true;
  }

  // osrmRoute: routes[0] от OSRM (geometries=geojson, steps=true)
  function buildRoute(osrmRoute, dest) {
    var line = osrmRoute.geometry.coordinates.map(function (c) { return [c[1], c[0]]; }), c = cum(line);
    var steps = [], hint = 1;
    osrmRoute.legs.forEach(function (leg) {
      leg.steps.forEach(function (st) {
        var loc = [st.maneuver.location[1], st.maneuver.location[0]];
        var pr = project(line, c, loc, hint, Math.min(line.length, hint + 4000));
        hint = Math.max(1, pr.i);
        steps.push({ d: pr.d, text: instruction(st), english: englishInstruction(st), type: st.maneuver.type, mod: st.maneuver.modifier, exit: st.maneuver.exit,
          important: important(st), duration: st.duration, distance: st.distance, loc: loc });
      });
    });
    return { line: line, cum: c, total: c[c.length - 1], duration: osrmRoute.duration, steps: steps, dest: dest };
  }

  // напредък: търси около последната позиция, за да не „прескача“ на успоредни участъци
  function progress(route, p, hintIdx) {
    var from = hintIdx ? hintIdx - 30 : 1, to = hintIdx ? hintIdx + 300 : route.line.length;
    var pr = project(route.line, route.cum, p, from, to);
    if (hintIdx && pr.e > 60) { var all = project(route.line, route.cum, p); if (all.e < pr.e) pr = all; }
    var next = null;
    for (var i = 0; i < route.steps.length; i++) { var s = route.steps[i]; if (s.d > pr.d + 3 && s.type !== "depart" && (s.important || s.type === "arrive")) { next = s; next.idx = i; break; } }
    var remaining = Math.max(route.total - pr.d, 0);
    // оставащо време по стъпките на OSRM (различна скорост по различните пътища)
    var remDur = 0, st = route.steps;
    for (var j = 0; j < st.length; j++) {
      var s0 = st[j], s1 = st[j + 1], end = s1 ? s1.d : route.total;
      if (end <= pr.d) continue;
      var len = Math.max(end - s0.d, 1), part = Math.min(1, (end - Math.max(pr.d, s0.d)) / len);
      remDur += (s0.duration || 0) * part;
    }
    if (!remDur && route.total) remDur = route.duration * remaining / route.total;
    return { along: pr.d, off: pr.e, snapped: pr.q, idx: pr.i, next: next, toNext: next ? next.d - pr.d : remaining, remaining: remaining, remDur: remDur };
  }

  function distText(m) {
    if (m >= 950) { var k = Math.round(m / 100) / 10; return (k >= 10 ? Math.round(k) : String(k).replace(".", ",")) + " км"; }
    if (m >= 100) return Math.round(m / 50) * 50 + " м";
    return Math.max(10, Math.round(m / 10) * 10) + " м";
  }
  function distSpeech(m, english) {
    if (english) {
      if (m < 950) return (m >= 100 ? Math.round(m/50)*50 : Math.round(m/10)*10) + " meters";
      var km = m >= 10000 ? Math.round(m/1000) : Math.round(m/100)/10;
      return km + (km === 1 ? " kilometer" : " kilometers");
    }
    if (m >= 950) { var k = Math.round(m / 100) / 10; return k === 1 ? "1 километър" : String(k >= 10 ? Math.round(k) : k).replace(".", ",") + " километра"; }
    return (m >= 100 ? Math.round(m / 50) * 50 : Math.round(m / 10) * 10) + " метра";
  }

  // отсечки за средна скорост, през които минава маршрутът (по реда им)
  function sectionsOnRoute(route, model, geo, decode) {
    var out = [];
    model.sections.forEach(function (s) {
      var idx = parseInt(s.id, 10), pa = model.points[s.fromKey].p, pb = model.points[s.toKey].p;
      var a = project(route.line, route.cum, pa), b = project(route.line, route.cum, pb);
      if (a.e > 400 || b.e > 400 || b.d <= a.d) return;
      if (geo && geo[idx]) { // средата на отсечката също трябва да е по маршрута
        var g = decode(geo[idx]), mid = g[Math.floor(g.length / 2)];
        if (project(route.line, route.cum, mid).e > 150) return;
      }
      out.push({ sec: s, d: a.d });
    });
    return out.sort(function (x, y) { return x.d - y.d; });
  }

  // ---------- имена на места и адреси ----------
  var Q = function (s) { return s; };
  function street(name, kind) {
    if (!name) return "";
    var n = name.replace(/^улица\s+/i, "ул. ").replace(/^булевард\s+/i, "бул. ").replace(/^площад\s+/i, "пл. ").replace(/^ул\.(?=\S)/, "ул. ").replace(/^бул\.(?=\S)/, "бул. ");
    if (/^(ул|бул|пл|кв|ж\.к|жк)\.?\s/i.test(n)) return n;
    if (kind === "square") return "пл. " + n;
    if (/^(residential|living_street|tertiary|secondary|unclassified|service|pedestrian|road)$/.test(kind || "")) return "ул. " + n;
    return n;
  }
  function settlement(name, kind) {
    if (!name) return "";
    if (/^(гр|с|кв|ж\.к)\.\s/.test(name)) return name;
    var pre = { city: "гр. ", town: "гр. ", village: "с. ", hamlet: "с. ", suburb: "кв. ", quarter: "кв. ", neighbourhood: "кв. ", square: "пл. " }[kind];
    return (pre || "") + name;
  }
  function region(st) { return st ? (/^област/i.test(st) ? st.replace(/^област\s+/i, "обл. ") : "обл. " + st) : ""; }
  // Photon (lang=default → имената от OSM, на кирилица)
  // Град първо, после бул./ул./пл. и номер: „гр. Пловдив, бул. „България“ 12“
  function cityFirst(town, line) { return [town, line].filter(Boolean).join(", "); }
  function fmtPhoton(p) {
    if(p.countrycode&&p.countrycode.toUpperCase()!=="BG")return europeanLabel(p);
    var k = p.osm_key, v = p.osm_value, sofia = p.state === "София-град", town = p.city || p.town || p.village || (sofia ? "София" : "");
    var townL = townLabel(town, p), reg = sofia ? "" : region(p.state);
    var where = [p.district || "", reg].filter(Boolean);
    if (k === "place") {
      var typ = { city: "град", town: "град", village: "село", hamlet: "село", suburb: "квартал", quarter: "квартал", neighbourhood: "квартал", square: "площад" }[v] || "място";
      var nm = settlement(p.name, v);
      return { main: (v === "square" || typ === "квартал") && townL && town !== p.name ? cityFirst(townL, nm) : nm, sub: [typ].concat(reg ? [reg] : []).join(" · "),
        kind: v === "square" ? "street" : "place", rank: v === "city" || v === "town" ? 0 : v === "square" ? 3 : 0.5, town: townL, line: nm };
    }
    if (p.housenumber && p.street) {
      var ln = street(p.street, "residential") + " " + p.housenumber;
      return { main: cityFirst(townL, ln), sub: ["адрес"].concat(where).join(" · "), kind: "addr", rank: 4, town: townL, line: ln };
    }
    if (k === "highway" || v === "square") {
      var st = street(p.name, v === "square" ? "square" : v), t2 = /^пл\./.test(st) ? "площад" : /^бул\./.test(st) ? "булевард" : "улица";
      return { main: cityFirst(townL, st), sub: [t2].concat(where).join(" · "), kind: "street", rank: t2 === "булевард" ? 1 : t2 === "улица" ? 2 : 3, town: townL, line: st };
    }
    var addr = p.street ? street(p.street, "residential") + (p.housenumber ? " " + p.housenumber : "") : "";
    var cat = { peak: "връх", station: "гара", halt: "гара", aerodrome: "летище", bus_station: "автогара", fuel: "бензиностанция", hospital: "болница",
      parking: "паркинг", hotel: "хотел", restaurant: "ресторант", supermarket: "магазин", mall: "мол", school: "училище", university: "университет" }[v] || "обект";
    return { main: p.name || cityFirst(townL, addr) || townL || "Точка", sub: [cat, cityFirst(townL, addr)].filter(Boolean).concat(where).join(" · "), kind: "poi", rank: 5, town: townL, line: p.name || addr };
  }
  // ред в списъка: градове, села, булеварди, улици, площади, адреси с номер, обекти
  function sortResults(items) {
    return items.map(function (x, i) { return { x: x, i: i }; })
      .sort(function (a, b) { return (a.x.rank - b.x.rank) || (a.i - b.i); }).map(function (o) { return o.x; });
  }
  function findSettlements(rows, query) {
    var q = query.trim().toLowerCase().replace(/\s+/g, " ");
    var prefix = /^(?:(град|село)\s+|(гр\.|с\.|ман\.)\s*)/.exec(q);
    var type = prefix && (prefix[2] || (prefix[1] === "град" ? "гр." : "с."));
    if (prefix) q = q.slice(prefix[0].length);
    if (!q) return [];
    var matches = [];
    rows.forEach(function (r, index) {
      if (type && r[2] !== type) return;
      var names = [r[0].toLowerCase(), r[1].toLowerCase()];
      if (!names.some(function (n) { return n.includes(q); })) return;
      matches.push({ main: r[2] + " " + r[0], raw: r[0], sub: "общ. " + r[3] + " · обл. " + r[4] + (r[7] ? " · ЕКАТТЕ " + r[7] : ""),
        p: [r[5], r[6]], cityIndex:index, country: "bg", ico: "◉", kind: "place", rank: names.includes(q) ? -2 : r[2] === "гр." ? 0 : 0.5 });
    });
    return sortResults(matches);
  }
  function addressKey(s) {
    return s.toLowerCase().replace(/[„“”",.№]/g," ").trim().replace(/\s+/g," ");
  }
  function europeanKey(s){
    return s.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu,"").replace(/[ßłøıđς]/g,c=>({"ß":"ss","ł":"l","ø":"o","ı":"i","đ":"d","ς":"σ"})[c]).trim();
  }
  var countries=typeof Intl.DisplayNames==="function"?new Intl.DisplayNames(["bg"],{type:"region"}):null;
  function countryLabel(code){
    return countries&&/^[A-Z]{2}$/.test(code)?countries.of(code):code;
  }
  function europeanCities(rows,query,near){
    var q=europeanKey(query),hits=[];
    for(var [name,code,y,x,pop,aliases] of rows){
      if(!aliases.some(a=>a.startsWith(q)))continue;
      var p=[y,x], km=dist(p,near)/1000;
      hits.push({main:name,raw:name,sub:countryLabel(code),country:code,p:p,kind:"place",ico:"◉",rank:aliases.includes(q)?-2:0,km:km,pop:pop});
    }
    hits.sort((a,b)=>a.rank-b.rank||b.pop/(b.km+25)-a.pop/(a.km+25));
    var shown=hits.slice(0,30);
    for(var r of shown)if(shown.some(s=>s!==r&&r.main===s.main&&r.country===s.country))r.sub+=" · "+Math.round(r.km)+" км";
    return shown;
  }
  function splitEuropeanAddress(rows,query){
    var words=query.trim().replace(/^(?:гр\.?|град|с\.|село)\s+/i,"").split(/[,\s]+/);
    for(var i=Math.min(words.length-1,5);i>0;i--){
      var city=europeanKey(words.slice(0,i).join(" "));
      var row=rows.find(r=>r[5].includes(city));
      if(!row)continue;
      var rest=words.slice(i).join(" ").replace(/\s+№\s*/," ");
      var parts=/^(.+?)\s+(\d+(?:[-/]\d+)?\p{L}?)$/u.exec(rest);
      return {row:row,street:parts?parts[1]:rest,number:parts?parts[2]:""};
    }
    return null;
  }
  function europeanLabel(p){
    var town=p.city||p.town||p.village||p.hamlet||"",country=countryLabel(p.countrycode.toUpperCase());
    var where=[p.postcode,p.district,p.state,country].filter(Boolean).join(" · ");
    var house=p.housenumber&&p.street;
    var road=p.type==="street"||p.osm_key==="highway"||p.osm_value==="square";
    var line=house?p.street+" "+p.housenumber:p.name||p.street||town;
    var kind=house?"addr":road?"street":p.osm_key==="place"?"place":"poi";
    return {main:house||road?cityFirst(town,line):line,sub:where,kind:kind,rank:house?-3:road?2:kind==="place"?0:5,town:town,line:line};
  }
  function europeanMatches(features,city,st,num,partial){
    var hits=[],seen=new Set(),needle=europeanKey(st),number=europeanKey(num).replace(/\s/g,"");
    for(var f of features){
      var p=f.properties,xy=f.geometry?.coordinates;
      if(!p||p.countrycode?.toUpperCase()!==city.country.toUpperCase()||!Array.isArray(xy)||!xy.slice(0,2).every(Number.isFinite)||xy.length<2)continue;
      var point=[xy[1],xy[0]],l=europeanLabel(p),town=europeanKey(l.town);
      var same=town&&[city.name,city.native].some(s=>s&&europeanKey(s)===town);
      if(dist(city.p,point)>(same?40000:city.pop>=300000?18000:city.pop>=30000?9000:4000))continue;
      var value=europeanKey(String(p.housenumber||"")).replace(/\s/g,""),sub=l.sub;
      if(number){
        if(l.kind!=="addr"||europeanKey(p.street)!==needle)continue;
        var range=/^(\d+)[–-](\d+)$/.exec(value);
        var within=range&&/^\d+$/.test(number)&&+number>=+range[1]&&+number<=+range[2];
        if(value!==number&&!within&&!(partial&&value.startsWith(number)))continue;
        if(within)sub="Диапазон от номера · "+sub;
      }else if(l.kind!=="street"||!l.line)continue;
      var key=l.line+"|"+(l.town||city.name);
      if(seen.has(key))continue;
      seen.add(key);
      var main=cityFirst(l.town||city.name,l.line);
      hits.push({main:main,name:main,line:l.line,raw:l.line,sub:sub,p:point,native:l.town,ico:number?"№":"═",
        exact:!!number&&value===number&&same,rank:number?(value===number?-1:1):europeanKey(l.line)===needle?-1:0});
    }
    return sortResults(hits);
  }
  function streetKey(s) {
    return addressKey(s).replace(/^(?:булевард|бул|улица|ул|площад|пл) /,"");
  }
  function numberKey(s) {
    return addressKey(s).replace(/^номер /,"").replace(/\s/g,"").replace(/a/g,"а");
  }
  function addressCities(rows,query) {
    var q=addressKey(query).replace(/^(?:гр|град|село|с) /,""), best=0, matches=[];
    rows.forEach(function(r,i){
      for(var name of [r[0],r[1]]){
        var city=addressKey(name);
        if(city.length<best)continue;
        var rest=q.startsWith(city+" ")?q.slice(city.length+1):q.endsWith(" "+city)?q.slice(0,-city.length-1):"";
        if(!rest)continue;
        if(city.length>best){best=city.length;matches=[];}
        matches.push({cityIndex:i,label:r[2]+" "+r[0],sub:"общ. "+r[3]+" · обл. "+r[4],query:rest});
        break;
      }
    });
    return matches;
  }
  function addresses(rows,city,query,num,free,showNumbers){
    var q=streetKey(query), n=numberKey(num||""), hits=[], seen=new Map();
    var type=/^(булевард|бул|улица|ул|площад|пл) /.exec(addressKey(query));
    if(free&&/^\d+[а-яa-z]?$/.test(q)){n=numberKey(q);q="без име на улица";}
    var suffix=free&&/^(.*?) (?:номер )?(\d+(?:-\d+)?\s*[а-яa-z]?)$/.exec(q);
    for(var row of rows){
      var line=row[0], key=streetKey(line), number=n;
      if(type&&/^(ул|бул|пл)\./.test(line)&&!line.startsWith(type[1].slice(0,2)))continue;
      var part=q;
      if(suffix&&key!==q){part=suffix[1];number=numberKey(suffix[2]);}
      if(!part||!key.includes(part))continue;
      var numbered=number||showNumbers, list=numbered?row[4]:[row];
      for(var entry of list){
        var value=number?numberKey(entry[0]):"";
        if(number&&!value.startsWith(number))continue;
        var main=city.label+", "+line+(numbered?" № "+entry[0]:"");
        var hit={main:main,name:main,line:line,raw:line,p:[entry[1],entry[2]],kind:numbered?"addr":"street",ico:numbered?"№":"═",
          sub:[city.sub,entry[3]?"Населено място по близост":""].filter(Boolean).join(" · "),
          exact:!!number&&number===value,rank:(key===part?-4:key.startsWith(part)?-3:-2)+(number&&number!==value?1:0)};
        var prev=seen.get(main);
        if(prev){
          if(hits.some(r=>r.main===main&&Math.hypot(r.p[0]-entry[1],.74*(r.p[1]-entry[2]))<.0004))continue;
          if(!prev.variant)prev.sub+=" · "+prev.p.map(v=>v.toFixed(5)).join(", ");
          prev.variant=true;hit.sub+=" · "+hit.p.map(v=>v.toFixed(5)).join(", ");
        }else seen.set(main,hit);
        hits.push(hit);
      }
    }
    return sortResults(hits);
  }
  // Nominatim (addressdetails=1, accept-language=bg)
  function fmtNominatim(it) {
    var a = it.address || {}, town = a.city || a.town || a.village || a.hamlet || "", road = a.road || a.pedestrian || a.square || "";
    if(a.country_code&&a.country_code.toLowerCase()!=="bg"){
      var text=[road||it.name,a.house_number].filter(Boolean).join(" ");
      return {main:cityFirst(town,text)||it.display_name,sub:[a.postcode,a.state,a.country].filter(Boolean).join(" · "),exact:!!a.house_number,p:[+it.lat,+it.lon],town:town,line:text};
    }
    var townL = town ? settlement(town, a.city ? "city" : a.town ? "town" : "village") : "";
    var line = road ? street(road, a.square && !a.road ? "square" : "residential") + (a.house_number ? " " + a.house_number : "") : (it.name || "");
    var sub = [a.house_number ? "адрес" : road ? "улица" : "място", a.suburb || "", region(a.state)].filter(Boolean).join(" · ");
    return { main: cityFirst(townL, line) || townL, sub: sub, exact: !!a.house_number, p: [+it.lat, +it.lon], town: townL, line: line };
  }

  var api = { findSettlements: findSettlements, sortResults: sortResults, fmtPhoton: fmtPhoton, fmtNominatim: fmtNominatim, street: street, settlement: settlement, buildRoute: buildRoute, progress: progress, instruction: instruction, distText: distText, distSpeech: distSpeech, sectionsOnRoute: sectionsOnRoute, project: project, cum: cum };
  Object.assign(api,{addresses,addressCities,numberKey,streetKey,addressKey,europeanCities,europeanKey,europeanMatches,splitEuropeanAddress});
  if (typeof module !== "undefined") module.exports = api; else root.SSNavCore = api;
})(this);
