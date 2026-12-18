// Forecast tiles and official NIMH warnings distributed by EUMETNET–MeteoAlarm.
(function (root) {
  'use strict';
  var CAP = 'urn:oasis:names:tc:emergency:cap:1.2', ATOM = 'http://www.w3.org/2005/Atom';
  var ENDPOINT = '/.netlify/functions/weather-warnings';
  var types = {1:'Силен вятър',2:'Сняг / поледица',3:'Гръмотевици',4:'Мъгла',5:'Горещини',6:'Ниски температури',7:'Крайбрежна опасност',8:'Пожарна опасност',9:'Лавини',10:'Обилен дъжд',12:'Наводнение',13:'Дъжд и наводнение',14:'Морска опасност',15:'Суша'};
  var englishTypes = {1:"Strong winds",2:"Snow or ice",3:"Thunderstorms",4:"Fog",5:"Extreme heat",6:"Low temperatures",7:"Coastal hazard",8:"Fire danger",9:"Avalanche danger",10:"Heavy rain",12:"Flooding",13:"Rain and flooding",14:"Marine hazard",15:"Drought"};
  var colors = {2:'#d9a300',3:'#ec7900',4:'#d93025'};
  function hour(t) { return Math.floor(t / 3600000) * 3600000; }
  function tileURL(layer, t) {
    if (['precip','wind'].indexOf(layer) < 0 || !Number.isFinite(t)) throw new Error('Invalid forecast');
    return 'https://weathermaps.weatherapi.com/' + layer + '/tiles/' + new Date(hour(t)).toISOString().slice(0,13).replace(/[-T:]/g,'') + '/{z}/{x}/{y}.png';
  }
  function xml(s) {
    if (typeof s !== 'string' || s.length > 5000000 || /<!DOCTYPE|<!ENTITY/i.test(s)) throw new Error('Invalid XML');
    var doc = new DOMParser().parseFromString(s, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid XML');
    return doc;
  }
  function nodes(el, ns, name) { return Array.from(el.getElementsByTagNameNS(ns,name)); }
  function text(el, name, ns) { var a = nodes(el, ns || CAP, name)[0]; return a ? a.textContent.trim() : ''; }
  function parameter(el, name) {
    var p = nodes(el,CAP,'parameter').find(function (x) { return text(x,'valueName') === name; });
    return p ? parseInt(text(p,'value'),10) : NaN;
  }
  function feed(s, now, country) {
    var doc = xml(s), el = doc.documentElement;
    if (el.localName !== 'feed' || el.namespaceURI !== ATOM) throw new Error('Invalid feed');
    var updated = Date.parse(text(el,'updated',ATOM));
    if (!Number.isFinite(updated) || updated > now + 300000 || now - updated > 3600000) throw new Error('Stale feed');
    var ids = new Set(), codes = new Map();
    nodes(el,ATOM,'entry').forEach(function (entry) {
      // Fetch cancellations too, so their referenced alerts cannot remain visible.
      var links=nodes(entry,ATOM,'link').filter(function (x) { return x.getAttribute('type') === 'application/cap+xml'; });
      if(!links.length)throw new Error('Missing CAP link');
      links.forEach(function (link) {
        var m = /^https:\/\/feeds\.meteoalarm\.org\/api\/v1\/warnings\/feeds-([a-z-]+)\/([0-9a-f-]{36})$/i.exec(link.getAttribute('href') || '');
        if (!m || m[1] !== (country || 'bulgaria')) throw new Error('Unexpected warning link');
        ids.add(m[2]);
        if(country==='poland'||country==='spain'){
          var verified=codes.get(m[2])||new Set();
          nodes(entry,CAP,'geocode').forEach(function(g){
            var name=g.querySelector('valueName'),value=g.querySelector('value');
            if(name?.textContent.trim()==='EMMA_ID'&&value)verified.add(value.textContent.trim());
          });
          codes.set(m[2],verified);
        }
      });
    });
    if (nodes(el,ATOM,'entry').length && !ids.size) throw new Error('Missing CAP links');
    if (ids.size > 512) throw new Error('Too many warnings');
    return {updated:updated, ids:Array.from(ids),codes:codes};
  }
  function polygon(s) {
    var ring = s.trim().split(/\s+/).map(function (p) { var c = p.split(',').map(Number); return [c[1],c[0]]; });
    if (ring.length < 4 || ring.some(function (p) { return !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || Math.abs(p[0])>180 || Math.abs(p[1])>90; })) throw new Error('Invalid polygon');
    if (ring[0][0] !== ring[ring.length-1][0] || ring[0][1] !== ring[ring.length-1][1]) throw new Error('Unclosed polygon');
    return ring;
  }
  function parseAlert(s, regions, feedCodes) {
    var doc = xml(s), el = doc.documentElement;
    if (el.localName !== 'alert' || el.namespaceURI !== CAP) throw new Error('Invalid CAP');
    var id = text(el,'identifier'), refs = text(el,'references').split(/\s+/).filter(Boolean).map(function (r) { return r.split(',')[1]; });
    if (!id) throw new Error('Missing identifier');
    var result = {id:id, refs:refs, features:[], unmapped:[]};
    if (text(el,'status') !== 'Actual' || text(el,'scope') !== 'Public') { result.refs=[]; return result; }
    if (text(el,'msgType') === 'Cancel') return result;
    if (!['Alert','Update'].includes(text(el,'msgType'))) { result.refs=[]; return result; }
    var infos = nodes(el,CAP,'info'), language = infos.some(function (i) { return /^bg/i.test(text(i,'language')); }) ? 'bg' : 'en';
    var selected = infos.filter(function (i) { return text(i,'language').slice(0,2) === language; });
    if (!selected.length) selected = infos.filter(function (i) { return text(i,'language') === text(infos[0],'language'); });
    selected.forEach(function (info) {
      var level = parameter(info,'awareness_level') || {Moderate:2,Severe:3,Extreme:4}[text(info,'severity')];
      var start = Date.parse(text(info,'onset') || text(info,'effective')), end = Date.parse(text(info,'expires'));
      if (!colors[level] || !Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new Error('Invalid warning interval');
      nodes(info,CAP,'area').forEach(function (area) {
        var properties = {id:id, area:text(area,'areaDesc'), level:level, color:colors[level], start:start, end:end,
          english:englishTypes[parameter(info,'awareness_type')] || (text(info,'language').startsWith('en') ? text(info,'event') : 'Severe weather'),
          title:types[parameter(info,'awareness_type')] || text(info,'event'), description:text(info,'description'), instruction:text(info,'instruction')};
        var polygons = nodes(area,CAP,'polygon'), geometries = [];
        if (polygons.length) geometries = [{type:'MultiPolygon',coordinates:polygons.map(function (p) { return [polygon(p.textContent)]; })}];
        else {
          nodes(area,CAP,'geocode').forEach(function (g) {
            var scheme=text(g,'valueName'), code=text(g,'value');
            var areaName=properties.area.toLowerCase().replace(/^(област|обл\.)\s*/,'').trim();
            var match=regions.features.find(function (f) {
              // Polish county qualifiers and truncated Spanish names vary. Require
              // the same EMMA code in the current Atom entry and its CAP document.
              var nameMatches=[f.properties.name,f.properties.english].some(function(n){return n.toLowerCase()===areaName;});
              return (scheme==='EMMA_ID' && f.properties.code===code && (nameMatches||feedCodes?.has(code))) || (scheme==='NUTS3' && f.properties.nuts===code);
            });
            if (match) geometries.push(match.geometry);
          });
        }
        if (!geometries.length) result.unmapped.push(properties);
        geometries.forEach(function (geometry) { result.features.push({type:'Feature',properties:properties,geometry:geometry}); });
      });
    });
    if (!infos.length) throw new Error('Missing warning information');
    return result;
  }
  function combine(alerts, t) {
    var replaced = new Set(alerts.flatMap(function (a) { return a.refs; })), seen = new Set(), features=[], unmapped=[];
    alerts.forEach(function (a) {
      if (replaced.has(a.id) || seen.has(a.id)) return;
      seen.add(a.id);
      function active(p) { return p.start <= t && t < p.end; }
      features.push.apply(features,a.features.filter(function (f) { return active(f.properties); }));
      unmapped.push.apply(unmapped,a.unmapped.filter(active));
    });
    return {type:'FeatureCollection',features:features,unmapped:unmapped};
  }
  function warningZoneKey(p) {
    return JSON.stringify([p.area,p.title,p.level,p.start,p.end]);
  }
  function warningDisplayKey(p) { return JSON.stringify([p.title,p.level,p.start,p.end]); }
  function warningKey(p) {
    return JSON.stringify([p.area,p.title,p.level,p.start,p.end,p.description,p.instruction]);
  }
  function areaPoint(geometry) {
    var ring=geometry.type==='Polygon'?geometry.coordinates[0]:geometry.coordinates[0][0];
    var ys=ring.map(function(p){return p[1];}),y=(Math.min.apply(null,ys)+Math.max.apply(null,ys))/2,xs=[];
    for(var i=1;i<ring.length;i++){var a=ring[i-1],b=ring[i];if((a[1]>y)!==(b[1]>y))xs.push(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]));}
    xs.sort(function(a,b){return a-b;});var point=ring[0],width=0;
    for(var j=0;j+1<xs.length;j+=2)if(xs[j+1]-xs[j]>width){width=xs[j+1]-xs[j];point=[(xs[j]+xs[j+1])/2,y];}
    return point;
  }
  var api = {warningDisplayKey:warningDisplayKey,warningZoneKey:warningZoneKey,warningKey:warningKey,areaPoint:areaPoint,hour:hour,tileURL:tileURL,feed:feed,parseAlert:parseAlert,combine:combine};
  var countries={AL:'albania',AM:'armenia',AZ:'azerbaijan',BY:'belarus',GE:'georgia',KZ:'kazakhstan',XK:'kosovo',LI:'liechtenstein',MC:'monaco',RU:'russia',SM:'san-marino',TR:'turkey',VA:'vatican',
    DK:'denmark',PT:'portugal',RS:'serbia',SE:'sweden',CY:'cyprus'};
  var unsupported=new Set(['albania','armenia','azerbaijan','belarus','georgia','kazakhstan','kosovo','liechtenstein','monaco','russia','san-marino','turkey','vatican']);
  api.countryAt=function(lon,lat){
    var iso=root.SS_ROAD_AREAS&&root.SSRoadLim?.countryAt(lon,lat);
    if(countries[iso])return countries[iso];
    var area=(root.SS_FEED_AREAS||[]).find(function(row){
      var b=row[1];
      return lon>=b[0]&&lon<=b[2]&&lat>=b[1]&&lat<=b[3]&&root.SSWeatherZones.contains({type:'Polygon',coordinates:row[2]},[lon,lat]);
    });
    return area?area[0]:null;
  };
  api.warningFeed=function(country){return unsupported.has(country)?null:country;};
  if (typeof module !== 'undefined') module.exports=api;
  root.SSWeather=api;
  if (typeof document === 'undefined') return;

  var $=function(id){return document.getElementById(id);}, map, enabled=false, selected=hour(Date.now()), mode="overview";
  var warningCountry;
  function provider(){return warningCountry==='bulgaria'?'НИМХ':'MeteoAlarm';}
  function selectCountry(){
    var c=map.getCenter(),country=api.warningFeed(api.countryAt(c.lng,c.lat));
    if(country===warningCountry)return;
    warningCountry=country;seq++;alerts=[];fetched=0;warningFailed=false;
    updateWarnings();
    if(!country)$('warningStatus').textContent='Няма свързан официален канал за тази част от картата.';
  }
  var alerts=[], fetched=0, updated=0, regions, busy=false, seq=0, warningFailed=false, warningCount=0;
  function badge() {
    var failed=warningFailed||(root.SSWeatherZones&&SSWeatherZones.failed), b=$('weatherInfoBtn');
    b.textContent=failed?'!':warningCount?'⚠ '+warningCount:'ⓘ';
    b.style.color=failed||warningCount?'var(--warn)':'';
    b.setAttribute('aria-label',failed?'Част от метеорологичните данни са недостъпни':warningCount?provider()+': '+warningCount:'Подробности за времето и предупрежденията');
  }
  function label(t) { return new Date(t).toLocaleString('bg-BG',{timeZone:'Europe/Sofia',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}); }
  async function get(url, json) {
    var r=await fetch(url,{signal:AbortSignal.timeout(15000),cache:'no-cache'});
    if (!r.ok) throw new Error('Unavailable');
    return json ? r.json() : r.text();
  }
  function sourceData() { return fetched && Date.now()-fetched < 900000 ? combine(alerts,selected) : {type:'FeatureCollection',features:[],unmapped:[]}; }
  var shownWarnings=new Map(), warningFrame=0;
  function scheduleWarnings(){
    if(!warningFrame && (enabled || shownWarnings.size))
      warningFrame=requestAnimationFrame(function(){warningFrame=0;positionWarnings();});
  }
  api.refreshPosition=scheduleWarnings;
  function warningsAt(point,at){
    if(Date.now()-fetched>=900000)return [];
    return drivingWarnings.filter(function(f){
      var p=f.properties;
      return p.start<=at && at<p.end && SSWeatherZones.contains(f.geometry,point);
    });
  }
  api.zoneDetails=function(point){
    if(!enabled || (mode!=='overview' && mode!=='risk'))return [];
    var records=new Map();
    warningsAt(point,selected).forEach(function(f){
      var p=f.properties;
      if(!records.has(warningKey(p)))records.set(warningKey(p),p);
    });
    return Array.from(records.values());
  };
  function positionWarnings(){
    var dock=$('streetWarnings'), visible=new Set(),now=Date.now();
    var point=enabled && selected===hour(now) && root.SSApp?.weatherPosition?.();
    function show(key,text,color){
      visible.add(key);
      var row=shownWarnings.get(key);
      if(!row){
        row=document.createElement('div');row.className='weather-warning-label street-warning';
        var icon=document.createElement('span');icon.className='weather-warning-icon';icon.textContent='!';icon.setAttribute('aria-hidden','true');
        var title=document.createElement('strong');title.textContent=text;row.append(icon,title);
        row.style.setProperty('--warning-color',color);shownWarnings.set(key,row);dock.append(row);
      }
      if(row.getAttribute('aria-hidden')!=='false'){
        clearTimeout(row.fadeTimer);row.setAttribute('aria-hidden','false');
      }
    }
    if(point && root.SSWeatherZones){
      var fog=false;
      warningsAt(point,now).forEach(function(f){
        var p=f.properties;
        if(p.title==='Мъгла')fog=true;
        show(warningDisplayKey(p),p.title,p.color);
      });
      SSWeatherZones.drivingRisks(point,selected).forEach(function(f){
        var ice=f.properties.kind==='ice';
        if(ice||!fog)show('risk:'+f.properties.kind,ice?'Риск от заледяване':'Възможна мъгла',ice?'#62c6ff':'#e5af00');
      });
    }
    shownWarnings.forEach(function(row,key){
      if(visible.has(key)||row.getAttribute('aria-hidden')==='true')return;
      row.setAttribute('aria-hidden','true');
      row.fadeTimer=setTimeout(function(){row.remove();shownWarnings.delete(key);},200);
    });
  }
  var drivingWarnings = [], spokenWarnings = new Map(), lastDrivingCheck = 0;
  api.announceAt = function(point) {
    var now = Date.now();
    if (!enabled || document.hidden || !root.SSApp.cfg.voice || selected !== hour(now) || now-lastDrivingCheck < 5000) return;
    lastDrivingCheck=now;
    for (var [key,end] of spokenWarnings) if (end <= now) spokenWarnings.delete(key);
    root.SSWeatherZones.drivingRisks(point,selected).forEach(function(f){
      var ice=f.properties.kind==="ice", key="risk:"+f.properties.kind;
      if (spokenWarnings.has(key)) return;
      spokenWarnings.set(key,selected+3600000);
      root.SSApp.say(ice?"Риск от заледяване.":"Възможна мъгла.",false,ice?"Caution. Risk of ice on the road.":"Caution. Possible fog.");
    });
    if (now-fetched >= 900000) return;
    drivingWarnings.forEach(function(f){
      var p=f.properties, key=warningDisplayKey(p);
      if (p.start>now || p.end<=now || spokenWarnings.has(key) || !root.SSWeatherZones.contains(f.geometry,point)) return;
      spokenWarnings.set(key,p.end);
      root.SSApp.say("Внимание. "+p.title+".",false,"Caution. "+p.english+".");
    });
  };
  function warningDetails(p){
      var details=document.createElement('details'),summary=document.createElement('summary');summary.textContent=p.title+' · '+p.area+' · '+({2:'жълт',3:'оранжев',4:'червен'}[p.level])+' код';details.append(summary);
      [label(p.start)+' – '+label(p.end),p.description,p.instruction].filter(Boolean).forEach(function(s){var line=document.createElement('p');line.textContent=s;details.append(line);});
      var source=document.createElement('a');source.href=warningCountry==='bulgaria'?'https://weather.bg/obshtini/':'https://meteoalarm.org/';source.target='_blank';source.rel='noopener';source.textContent='Официален източник: '+provider();details.append(source);
      return details;
  }
  function updateWarnings() {
    if (!map || !map.getSource('weather-warnings')) return;
    var data=sourceData();drivingWarnings=data.features;map.getSource('weather-warnings').setData(data);
    scheduleWarnings();
    var list=$('weatherList');list.replaceChildren();var seen=new Set();
    data.features.map(function(f){return f.properties;}).concat(data.unmapped).forEach(function(p){
      var k=warningKey(p);if(seen.has(k))return;seen.add(k);
      var li=document.createElement('li'),details=warningDetails(p);li.append(details);list.append(li);
    });
    $('weatherDetails').hidden=!seen.size;
    warningCount=seen.size;badge();
    if (fetched && Date.now()-fetched < 900000) {
      // Empty feed is not a guarantee for future dates outside the issued warning horizon.
      $('warningStatus').textContent=seen.size ? provider()+': '+seen.size+' предупреждения за избрания час'+(data.unmapped.length?' · някои райони са без граници':'') : provider()+': няма публикувани предупреждения за този час.';
      $('warningStatus').title='Каналът е обновен на '+label(updated)+'. Липсата на предупреждение не е прогноза за безопасно време.';
    }
  }
  var labelPaint={};
  function labelContrast() {
    var strong=enabled&&root.SSApp&&SSApp.isDark();
    var contrast={'text-color':'#ffffff','text-halo-color':'#172238','text-halo-width':1.5,'text-halo-blur':0};
    (map.getStyle().layers||[]).filter(function(l){return l.type==='symbol'&&l['source-layer']==='transportation_name';}).forEach(function(l){
      if(strong&&!labelPaint[l.id]){
        labelPaint[l.id]={};Object.keys(contrast).forEach(function(k){labelPaint[l.id][k]=map.getPaintProperty(l.id,k);});
      }
      var values=strong?contrast:labelPaint[l.id];if(!values)return;
      Object.keys(values).forEach(function(k){map.setPaintProperty(l.id,k,values[k]===undefined?null:values[k]);});
      if(!strong)delete labelPaint[l.id];
    });
  }
  function style() {
    if (!map || !map.getLayer('route')) return;
    var before=(map.getStyle().layers||[]).find(function(l){return l['source-layer']==='building'||l.type==='fill-extrusion'||(l.type==='line'&&l['source-layer']==='transportation');}) || (map.getStyle().layers||[]).find(function(l){return l.id==='route-case';});
    before=before?before.id:undefined;
    if (!map.getSource('weather-warnings')) {
      map.addSource('weather-warnings',{type:'geojson',data:sourceData()});
      map.addLayer({id:'weather-warning-fill',type:'fill',source:'weather-warnings',paint:{'fill-color':['get','color'],'fill-opacity':0,'fill-outline-color':'rgba(0,0,0,0)'}},before);
    }
    map.setLayoutProperty('weather-warning-fill','visibility',enabled?'visible':'none');
    labelContrast();
    updateWarnings();
    if(root.SSWeatherZones)SSWeatherZones.show(enabled,selected,mode);
    // A theme reload can recreate the canvas before the warning layers exist.
    ['weather-zones','weather-risk-fill'].forEach(function(id){if(map.getLayer(id))map.moveLayer(id,'weather-warning-fill');});
  }
  function forecast() {
    badge();
    $('weatherTime').textContent=layerNames[mode]+' · '+label(selected);
    $('weatherHour').setAttribute('aria-valuetext',label(selected)+' българско време');
    $('weatherStatus').textContent='Прогнозен модел · обща картина, не точност по улици';
    $('weatherUnits').textContent=layerNames[mode]+' · '+layerUnits[mode];$('weatherLegend').hidden=mode!=='precip';$('weatherScale').textContent=mode==='overview'?'':layerUnits[mode];$('weatherScale').hidden=mode==='overview';$('weatherScale').dataset.mode=mode;
    style();
  }
  async function refreshWarnings() {
    if (!warningCountry || busy || !enabled || (fetched && Date.now()-fetched<300000)) return;
    busy=true;var generation=seq,country=warningCountry,endpoint=ENDPOINT+'?country='+country;
    $('warningStatus').textContent='Проверка на предупрежденията · '+provider()+'…';
    try {
      var f=feed(await get(endpoint),Date.now(),country);
      if (country==='bulgaria' && !regions && f.ids.length) regions=await get('weather-regions.geojson',true);
      var nationalRegions=country==='bulgaria'?regions:f.ids.length?await get('warning-areas/'+country+'.json',true):{features:[]};
      var out=[], cursor=0;
      // Bounded requests; the server/CDN shares cached CAP responses across visitors.
      await Promise.all(Array.from({length:Math.min(4,f.ids.length)},async function(){
        while(generation===seq&&cursor<f.ids.length){var id=f.ids[cursor++];out.push(parseAlert(await get(endpoint+'&id='+id),nationalRegions,f.codes.get(id)));}
      }));
      if(generation!==seq)return;
      alerts=out;fetched=Date.now();updated=f.updated;warningFailed=false;updateWarnings();
    } catch(e) {
      if(generation!==seq)return;
      alerts=[];fetched=0;warningFailed=true;updateWarnings();$('warningStatus').textContent=provider()+': данните не са достъпни. Провери официалната карта.';
    } finally {busy=false;if(generation!==seq && enabled)refreshWarnings();}
  }
  var layerNames={overview:'Времето',temperature:'Температура',precip:'Валежи',wind:'Вятър',cloud:'Облачност',risk:'Опасности'};
  var layerUnits={overview:'Състояние, температура и вятър · °C, км/ч',temperature:'Студено → Топло · °C',precip:'Слаб → Силен валеж · мм/ч',wind:'Слаб → Силен · км/ч',cloud:'Ясно → Облачно · %',risk:'Предупреждения и прогнозни рискове'};
  function menu(open){
    var el=$('weatherMenu');el.hidden=!open;$('weatherToggle').setAttribute('aria-expanded',String(open));
    if(open)el.querySelector('[data-layer="'+mode+'"]').focus({preventScroll:true});
  }
  var playback=null;
  function play(run){
    clearInterval(playback);playback=null;
    var button=$('weatherPlay'),slider=$('weatherHour');
    if(!button)return; // Cached maps from before playback can still call play(false).
    button.textContent=run?'Ⅱ':'▶';
    button.setAttribute('aria-label',run?'Пауза':'Пусни прогнозата');
    if(!run)return;
    function advance(){
      var offset=(Number(slider.value)+1)%(Number(slider.max)+1);
      slider.value=offset;selected=hour(Date.now())+offset*3600000;
      forecast();
      if(offset===Number(slider.max))play(false);
    }
    playback=setInterval(advance,1800);
    advance();
  }
  function choose(next){
    if(next==='off'){play(false);menu(false);if(enabled)toggle();}else{mode=next;if(!enabled)toggle();else forecast();}
    document.querySelectorAll('#weatherMenu [data-layer]').forEach(function(b){b.setAttribute('aria-checked',String(enabled&&b.dataset.layer===mode));});
    if(enabled)menu(true);else $('weatherToggle').focus();
  }
  function toggle() {
    enabled=!enabled;seq++;$('weatherPanel').hidden=!enabled;$('weatherToggle').setAttribute('aria-pressed',String(enabled));
    document.body.classList.toggle('weather-open',enabled);
    if(enabled){selectCountry();selected=hour(Date.now());$('weatherHour').value=0;forecast();refreshWarnings();}else{style();}
  }
  function syncCurrentHour(){
    var now=hour(Date.now());
    if(enabled && Number($('weatherHour').value)===0 && selected!==now){selected=now;forecast();}
  }
  api.mount=function(m){
    map=m;
    if(root.SSWeatherZones){SSWeatherZones.onRisksChange=scheduleWarnings;SSWeatherZones.onstatus=badge;SSWeatherZones.onForecastLoaded=syncCurrentHour;SSWeatherZones.mount(m);}
    map.on('style.load',function(){labelPaint={};if(enabled)style();});

    map.on('click',function(){if(playback)play(false);});
    setInterval(function(){if(shownWarnings.size)scheduleWarnings();},1000);
    map.on('moveend',function(){if(enabled){selectCountry();refreshWarnings();}});
    $('weatherToggle').onclick=function(){choose(enabled?'off':'overview');};$('weatherClose').onclick=function(){choose('off');};
    document.querySelectorAll('#weatherMenu [data-layer]').forEach(function(b){b.onclick=function(){choose(b.dataset.layer);};});

    document.addEventListener('keydown',function(e){if($('weatherMenu').hidden)return;if(e.key==='Escape'){choose('off');}else if($('weatherMenu').contains(e.target)&&['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();var items=Array.from($('weatherMenu').querySelectorAll('button')),i=items.indexOf(document.activeElement);items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+(['ArrowDown','ArrowRight'].includes(e.key)?1:-1)+items.length)%items.length].focus();}});

    var playButton=document.getElementById('weatherPlay');
    if(playButton)playButton.onclick=function(){play(!playback);};
    document.addEventListener('visibilitychange',function(){if(document.hidden)play(false);});
    $('weatherInfoBtn').onclick=function(){play(false);$('weatherInfo').showModal();};
    $('weatherHour').onpointerdown=function(){play(false);};
    $('weatherHour').oninput=function(){play(false);selected=hour(Date.now())+Number(this.value)*3600000;$('weatherTime').textContent=layerNames[mode]+' · '+label(selected);if(root.SSWeatherZones)SSWeatherZones.preview(selected);};
    $('weatherHour').onchange=forecast;
    $('weatherNow').onclick=function(){play(false);selected=hour(Date.now());$('weatherHour').value=0;forecast();refreshWarnings();};
    document.addEventListener('visibilitychange',function(){if(enabled&&!document.hidden)refreshWarnings();});
    setInterval(function(){if(enabled&&!document.hidden){syncCurrentHour();updateWarnings();refreshWarnings();if(root.SSWeatherZones)SSWeatherZones.show(enabled,selected,mode);}},60000);
  };
})(typeof window !== 'undefined' ? window : globalThis);
