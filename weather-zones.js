(function(root){
  'use strict';
  // Bilinear forecast fields; null remains unknown, never dry/clear/zero degrees.
  var defaultFields=[0,1,2,3];
  function sample(data, hour, lon, lat, fields, out) {
    var g=data.grid,x=(lon-g.west)/g.step,y=(lat-g.south)/(g.stepY||g.step);
    if(x<0||y<0||x>g.cols-1||y>g.rows-1)return null;
    var a=Math.min(Math.floor(x),g.cols-2),b=Math.min(Math.floor(y),g.rows-2),dx=x-a,dy=y-b;
    var i=b*g.cols+a,c0=data.cells[i],c1=data.cells[i+1],c2=data.cells[i+g.cols],c3=data.cells[i+g.cols+1];
    var w0=(1-dx)*(1-dy),w1=dx*(1-dy),w2=(1-dx)*dy,w3=dx*dy;
    fields=fields||defaultFields;out=out||[];
    for(var f=0;f<fields.length;f++){
      var n=fields[f],v0=c0[n][hour],v1=c1[n][hour],v2=c2[n][hour],v3=c3[n][hour];
      out[f]=v0===null||v1===null||v2===null||v3===null?null:v0*w0+v1*w1+v2*w2+v3*w3;
    }
    return out;
  }
  function windAt(data,h,lon,lat) {
    if(data.windComponents!=='towards-east-north-kmh')return null;
    var v=sample(data,h,lon,lat,[4,5]);if(!v||v.some(function(n){return n===null;}))return null;
    return {speed:Math.hypot(v[0],v[1]),towards:(Math.atan2(v[0],v[1])*180/Math.PI+360)%360};
  }
  function thermometer(t){return t===null?null:{level:Math.max(.08,Math.min(1,(t+20)/60)),color:t<0?'#21b8ff':t<20?'#28dcf0':t<30?'#ffb32c':'#ff652b'};}
  function fogSignal(code,visibility,humidity){
    if(!Number.isFinite(code)||!Number.isFinite(visibility)||!Number.isFinite(humidity))return null;
    return [45,48].includes(code)&&visibility<1000&&humidity>=90;
  }
  function hazardSignal(m,h,kind){
    if(!m||h<0)return null;
    var code=m.weather_code[h],t=m.temperature_2m[h];
    if(kind==='fog')return fogSignal(code,m.visibility[h],m.relative_humidity_2m[h]);
    if([56,57,66,67].includes(code))return 'freezing-rain';
    if(code===48&&Number.isFinite(t)&&t<=0&&fogSignal(code,m.visibility[h],m.relative_humidity_2m[h]))return 'freezing-fog';
    // Screening risk only: air temperature and recent liquid precipitation do not measure road ice.
    if(Number.isFinite(t)&&t<=0)for(var i=Math.max(0,h-3);i<h;i++)if(Number.isFinite(m.temperature_2m[i])&&m.temperature_2m[i]>0&&Number.isFinite(m.precipitation[i])&&m.precipitation[i]>=.2)return 'refreezing';
    return Number.isFinite(code)&&Number.isFinite(t)?false:null;
  }
  function nearestCell(data,lon,lat){
    var g=data.grid;
    return data.cells[Math.round((lat-g.south)/(g.stepY||g.step))*g.cols+Math.round((lon-g.west)/g.step)];
  }
  function snowy(code,amount){return amount>=.1||[71,73,75,77,85,86].includes(code);}
  function precipitationKind(data,h,lon,lat,v){
    var code=nearestCell(data,lon,lat)[6]?.[h];
    // Light snow below 0.1 still has a snow weather code, and the forecast card shows it as snow.
    if(!(v[2]>=.1||v[3]>=.1))return (v[2]>0||v[3]>0)&&snowy(code,0)?'snow':null;
    // At a dry grid corner use the strongest contributing wet sample, not a default rain symbol.
    if(data.model==='met_no'&&code==null){
      var g=data.grid,x=(lon-g.west)/g.step,y=(lat-g.south)/(g.stepY||g.step);
      var best=0;
      for(var j=Math.floor(y);j<=Math.ceil(y);j++)for(var i=Math.floor(x);i<=Math.ceil(x);i++){
        var cell=data.cells[j*g.cols+i],weight=(1-Math.abs(x-i))*(1-Math.abs(y-j))*cell[2][h];
        if(weight>best&&cell[6][h]!=null){best=weight;code=cell[6][h];}
      }
    }
    return snowy(code,v[3])?'snow':'rain';
  }
  function conditions(data,h,lon,lat){
    var v=sample(data,h,lon,lat);if(!v)return [];
    // WMO categories use the nearest model cell, never interpolation.
    var cell=nearestCell(data,lon,lat),code=cell[6]?cell[6][h]:null,result=[];
    var fog=(data.model==='icon_eu'||data.model==='best_match')&&fogSignal(code,cell[7]&&cell[7][h],cell[8]&&cell[8][h]);
    if([56,57,66,67].includes(code)||(code===48&&fog&&Number.isFinite(cell[0][h])&&cell[0][h]<=0))result.push({kind:'ice',icon:'ice',text:'Риск от заледяване'});
    if(fog)result.push({kind:'fog',icon:'mist',text:'Възможна мъгла'});
    // A snow code with no precipitation at all draws no snowflakes on the map, so the card does not claim snow either.
    if((v[2]>0||v[3]>0)&&snowy(code,v[3]))result.push({kind:'snow',icon:'snowflake',text:'Сняг'});
    else if(v[2]>=.1&&!result.some(function(c){return c.kind==='ice';}))result.push({kind:'rain',icon:'cloud-rain',text:'Дъжд'});
    var w=windAt(data,h,lon,lat);if(w&&w.speed>=10)result.push({kind:'wind',icon:'wind',text:Math.round(w.speed)+' км/ч',towards:w.towards});
    return result;
  }
  function radarCell(tile,point,selected,now){
    if(!tile || selected!==Math.floor(now/3600000)*3600000 || !Number.isFinite(tile.time) || tile.time>now || now-tile.time>=1800000)return null;
    var x=Math.floor(point[0]*100)-tile.west*100,y=Math.floor(point[1]*100)-tile.south*100;
    if(x<0||x>=100||y<0||y>=100)return null;
    var cell=tile.cells[y*100+x];return cell==='1'?true:cell==='0'?false:null;
  }
  // Only the current GPS point may use a nearby airport observation.
  function stationAt(rows,p,altitude,selected,now){
    if(!p||selected!==Math.floor(now/3600000)*3600000)return null;
    var best=null,scale=Math.cos(p[1]*Math.PI/180);
    for(var s of rows){
      if(!Number.isFinite(s.t)||s.t>now||now-s.t>=3600000||!Number.isFinite(s.lat)||!Number.isFinite(s.lon)||Math.abs(s.lat-p[1])>.11)continue;
      var km=111.32*Math.hypot((s.lon-p[0])*scale,s.lat-p[1]);
      var dz=Number.isFinite(altitude)&&Number.isFinite(s.elevation)?Math.abs(altitude-s.elevation):null;
      if(km>(dz===null?8:12)||dz>150)continue;
      var score=km+(now-s.t)/600000+(dz===null?1:dz/50);
      if(!best||score<best.score)best={s:s,score:score,km:km};
    }
    if(!best)return null;
    var local=best.km<=4&&now-best.s.t<1800000;
    return {station:best.s,local:local};
  }
  function condition(d,h,point,wet,station){
    var v=sample(d,h,point[0],point[1]);
    var signals=conditions(d,h,point[0],point[1]);
    if(station && wet!==false && station.precip){
      if(station.precip==='ice')return {kind:'ice',icon:'ice',text:'Риск от заледяване'};
      if(station.precip==='snow')return {kind:'snow',icon:'snowflake',text:'Сняг'};
      return {kind:'rain',icon:'cloud-rain',text:'Валеж'};
    }
    // Radar confirms precipitation here, so a snow code alone is enough for snow.
    if(wet===true)return signals.find(function(c){return c.kind==='snow'||c.kind==='ice';})||(snowy(nearestCell(d,point[0],point[1])[6]?.[h],0)?{kind:'snow',icon:'snowflake',text:'Сняг'}:{kind:'rain',icon:'cloud-rain',text:'Валеж'});
    if(station?.fog)return {kind:'fog',icon:'mist',text:'Възможна мъгла'};
    var cloud=station?.cloud;
    var sky=cloud===0?0:cloud===1?50:cloud===2?100:v?.[1];
    return signals.find(function(c){return c.kind!=='wind' && (wet!==false || c.kind==='fog');})||(sky==null?{icon:'cloud',text:'Няма данни за облачността'}:sky>=75?{icon:'cloud',text:'Облачно'}:sky>=25?{icon:'partly-cloudy',text:'Променлива облачност'}:{icon:'sun',text:'Ясно'});
  }
  function dayAhead(d,h){
    return (d.model==='icon_eu'||d.model==='best_match')&&d.times?.[h]===Math.floor(d.generated/3600000)*3600+86400;
  }
  function reading(d,h,p,wet,near,profiles){
    var v=sample(d,h,p[0],p[1]);if(!v)return null;
    var s=near?.station,local=near?.local?s:null;
    if(Number.isFinite(s?.temp))v[0]=s.temp;
    if(wet==null && local)wet=local.precip?true:local.dry?false:null;
    var w=s?.wind??windAt(d,h,p[0],p[1]);
    if(!s&&profiles?.length&&dayAhead(d,h)){
      var best=null,km=3,now=Date.now();
      for(var row of profiles){
        if(row?.model!==d.model||!Number.isFinite(row.day)||row.day>now-5*86400000||now-row.day>=7*86400000||
          !Number.isFinite(row.lat)||!Number.isFinite(row.lon)||!Number.isFinite(row.temp)||!Number.isFinite(row.wind)||Math.abs(row.temp)>2||Math.abs(row.wind)>4)continue;
        var dist=111.32*Math.hypot((row.lon-p[0])*Math.cos(p[1]*Math.PI/180),row.lat-p[1]);
        if(dist<km){best=row;km=dist;}
      }
      if(best){
        if(v[0]!==null)v[0]+=best.temp;
        if(w&&w.speed>=.5)w.speed=Math.max(0,w.speed+best.wind);
      }
    }
    return {v:v,w:w,wet:wet,c:condition(d,h,p,wet,local),local:local};
  }
  function contains(geometry,p){
    function ring(r){var inside=false;for(var i=0,j=r.length-1;i<r.length;j=i++)if((r[i][1]>p[1])!==(r[j][1]>p[1])&&p[0]<(r[j][0]-r[i][0])*(p[1]-r[i][1])/(r[j][1]-r[i][1])+r[i][0])inside=!inside;return inside;}
    return (geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates).some(function(poly){return ring(poly[0])&&!poly.slice(1).some(ring);});
  }
  // The coarse grid only selects candidates; it must never paint a hazard itself.
  function riskCandidates(d,h,municipalities){
    if(!municipalities||!d||h<0)return [];
    return municipalities.features.filter(function(f){return f.properties.cells.some(function(i){var c=d.cells[i];if(!c||!c[6])return false;
      if([45,48,56,57,66,67].includes(c[6][h]))return true;
      if(Number.isFinite(c[0][h])&&c[0][h]<=0)for(var j=Math.max(0,h-3);j<h;j++)if(Number.isFinite(c[0][j])&&c[0][j]>0&&Number.isFinite(c[2][j])&&c[2][j]>=.2)return true;
      return false;
    });});
  }
  function riskZones(d,h,municipalities,evidence){
    var features=[];
    if(!municipalities||!evidence||h<0||!['west','south','step','cols','rows'].every(function(k){return municipalities.grid[k]===d.grid[k];}))return {type:'FeatureCollection',features:features};
    riskCandidates(d,h,municipalities).forEach(function(f){
      var entry=evidence[f.properties.id];if(!entry||Date.now()-entry.generated>7200000||!entry.points||entry.points.length!==3)return;
      var hour=entry.times.indexOf(d.times[h]);if(hour<0)return;
      ['fog','ice'].forEach(function(kind){
        var models=['icon_eu','gfs_global'],votes=models.map(function(model){return entry.points.map(function(p){return hazardSignal(p.models[model],hour,kind);});});
        var counts=votes.map(function(v){return v.filter(Boolean).length;}),winner=counts[0]>=2?0:counts[1]>=2?1:-1;
        if(winner<0)return;
        var at=votes[winner].findIndex(Boolean),m=entry.points[at].models[models[winner]];
        features.push({type:'Feature',properties:{kind:kind,id:f.properties.id,municipality:f.properties.name,bbox:f.properties.bbox,model:models[winner],supported:counts[winner],disagreement:votes[0].some(function(v,i){return v!==null&&votes[1][i]!==null&&!!v!==!!votes[1][i];}),incomplete:votes.some(function(v){return v.includes(null);}),reason:kind==='fog'?'fog':votes[winner][at],visibility:m.visibility[hour],temperature:m.temperature_2m[hour],generated:entry.generated},geometry:f.geometry});
      });
    });
    return {type:'FeatureCollection',features:features};
  }
  var api={radarCell:radarCell,streetZoom:14,sample:sample,windAt:windAt,thermometer:thermometer,conditions:conditions,condition:condition,contains:contains,riskZones:riskZones,riskCandidates:riskCandidates,fogSignal:fogSignal,hazardSignal:hazardSignal};root.SSWeatherZones=api;if(typeof module!=='undefined')module.exports=api;
  api.stationAt=stationAt;api.reading=reading;
  api.precipitationKind=precipitationKind;
  api.coarseGrid=function(g){
    return {west:g.west,south:g.south,step:g.step*(g.cols-1)/3,stepY:g.step*(g.rows-1)/3,cols:4,rows:4};
  };
  // The emergency grid has 16 points. Over a wide view one snowy point would paint a whole region, so its precipitation is unknown there.
  api.dropSparsePrecipitation=function(d){
    if(d.model!=='met_no'||d.grid.step<=3)return false;
    d.cells.forEach(function(c){[2,3,6].forEach(function(f){c[f]=c[f].map(function(){return null;});});});
    return true;
  };
  // Shared fixed grids for animation only. Never use overview samples for local alerts.
  api.animationGrid=function(key){
    var match=/^([0-5]),(0|[1-9]\d?),(0|[1-9]\d?)$/.exec(key);
    if(!match)return null;
    var step=[.3,.6,1.2,2.4,4.8,6.4][+match[1]];
    var x=+match[2]*6*step,y=+match[3]*4*step;
    if(x>=114||y>=57)return null;
    var rows=Math.min(15,Math.ceil(57/step)+1);
    // Snap the last views to the same lattice, so that every view of a step shares its points.
    var last=function(size,count){return Math.max(0,Math.ceil(+((size-(count-1)*step)/step).toFixed(6)))*step;};
    return {west:-36+Math.min(x,last(114,19)),south:30+Math.min(y,last(57,rows)),step:step,cols:19,rows:rows};
  };
  api.animationKey=function(bounds){
    var west=Math.max(-36,bounds.getWest()),east=Math.min(78,bounds.getEast());
    var south=Math.max(30,bounds.getSouth()),north=Math.min(87,bounds.getNorth());
    if(west>=east||south>=north)return '';
    // Start at 1.2 degrees: these views are prepared ahead. Closer ones take 5-8 s, and the detailed local grid is drawn on top anyway.
    for(var i=2;i<6;i++){
      var step=api.animationGrid(i+',0,0').step;
      var key=[i,Math.floor((west+36)/(6*step)),Math.floor((south-30)/(4*step))].join(',');
      var g=api.animationGrid(key);
      if(g&&east<=g.west+18*step&&north<=g.south+14*step)return key;
    }
    return '';
  };
  if(typeof document==='undefined')return;
  var gridKey, map,data,pending,active=false,time=0,mode="overview";
  var $=function(id){return document.getElementById(id);};
  var markers=[],municipalities,municipalitiesPending,municipalityFailed=false;
  var evidence={},evidenceBusy=0,evidencePending=new Set(),evidenceRetry={},evidenceFailed=false;
  var europeanAreas, europeanView, tileIndex, riskTiles=new Map();
  function localAreas(){return data?.model==='met_no'?null:data?.model==='best_match'?europeanAreas:municipalities;}
  function fetchRiskJSON(file){
    return fetch('risk-areas/'+file+'.json',{signal:AbortSignal.timeout(15000)}).then(function(r){
      if(!r.ok)throw Error('Missing municipal boundaries');return r.json();
    });
  }
  function updateEuropeanAreas(){
    if(!active||!data||data.model!=='best_match')return;
    var b=map.getBounds(),c=map.getCenter(),keys=[];
    if(map.getZoom()>=9){
      for(var y=Math.max(Math.floor(b.getSouth()),Math.floor(c.lat)-1);y<=Math.min(Math.floor(b.getNorth()),Math.floor(c.lat)+1);y++)
        for(var x=Math.max(Math.floor(b.getWest()),Math.floor(c.lng)-1);x<=Math.min(Math.floor(b.getEast()),Math.floor(c.lng)+1);x++)
          keys.push(y+'_'+x);
    }
    var token=gridKey+':'+keys.join(',');
    if(token===europeanView)return;
    europeanView=token;europeanAreas=null;riskData=null;
    drawRisks(data.times.indexOf(time/1000));
    if(!keys.length)return;
    if(!tileIndex)tileIndex=fetchRiskJSON('index').then(function(v){return new Set(v);}).catch(function(e){tileIndex=null;throw e;});
    tileIndex.then(function(index){
      return Promise.all(keys.filter(function(k){return index.has(k);}).map(function(k){
        if(!riskTiles.has(k)){
          if(riskTiles.size>=24)riskTiles.delete(riskTiles.keys().next().value);
          riskTiles.set(k,fetchRiskJSON(k).catch(function(e){riskTiles.delete(k);throw e;}));
        }
        return riskTiles.get(k);
      }));
    }).then(function(tiles){
      if(token!==europeanView||!data||data.model!=='best_match')return;
      var g=data.grid,features=new Map();
      tiles.forEach(function(tile){tile.forEach(function(f){
        if(features.has(f.properties.id))return;
        var cells=f.properties.samples.map(function(p){
          var x=Math.round((p[0]-g.west)/g.step),y=Math.round((p[1]-g.south)/g.step);
          return x>=0&&y>=0&&x<g.cols&&y<g.rows?y*g.cols+x:-1;
        }).filter(function(i){return i>=0;});
        features.set(f.properties.id,Object.assign({},f,{properties:Object.assign({},f.properties,{cells:cells})}));
      });});
      europeanAreas={grid:g,features:Array.from(features.values())};
      municipalityFailed=false;riskData=null;render();
    }).catch(function(){if(token===europeanView){municipalityFailed=true;status('Общинските граници са недостъпни.',true);}});
  }
  function loadRiskEvidence(){
    if(!active||!data||!map.getStyle())return;
    updateEuropeanAreas();
    var areas=localAreas();if(!areas)return;
    var h=data.times.indexOf(time/1000),bounds=map.getBounds(),now=Date.now();
    var candidates=riskCandidates(data,h,areas).filter(function(f){
      var b=f.properties.bbox;
      return b[2]>=bounds.getWest()&&b[0]<=bounds.getEast()&&b[3]>=bounds.getSouth()&&b[1]<=bounds.getNorth();
    });
    if(data.model==='best_match'){
      var center=map.getCenter();
      function distance(f){var p=f.properties.samples[0];return Math.hypot((p[0]-center.lng)*Math.cos(center.lat*Math.PI/180),p[1]-center.lat);}
      candidates.sort(function(a,b){return distance(a)-distance(b);});
      candidates=candidates.slice(0,16);
    }
    var needed=candidates.map(function(f){return f.properties.id;}).filter(function(id){
      return (!evidence[id]||now-evidence[id].generated>3600000)&&!evidencePending.has(id)&&(!evidenceRetry[id]||now-evidenceRetry[id]>60000);
    });
    while(needed.length&&evidenceBusy<2){
      (function(ids){
        evidenceBusy++;ids.forEach(function(id){evidencePending.add(id);});
        fetch('/.netlify/functions/weather-risks?ids='+encodeURIComponent(ids.join(',')),{signal:AbortSignal.timeout(18000)}).then(function(r){if(!r.ok)throw Error('Unavailable');return r.json();}).then(function(d){
          if(d.schema!==1||!Array.isArray(d.municipalities)||d.municipalities.length!==ids.length||new Set(d.municipalities.map(function(e){return e.id;})).size!==ids.length)throw Error('Invalid evidence');
          d.municipalities.forEach(function(e){
            if(!ids.includes(e.id)||!Number.isFinite(e.generated)||e.generated>Date.now()+60000||Date.now()-e.generated>7200000||!Array.isArray(e.times)||e.times.length!==63||e.times.some(function(t,i){return !Number.isInteger(t)||(i&&t-e.times[i-1]!==3600);})||!Array.isArray(e.points)||e.points.length!==3)throw Error('Invalid local forecast');
            e.points.forEach(function(p){['icon_eu','gfs_global'].forEach(function(model){['weather_code','visibility','relative_humidity_2m','temperature_2m','precipitation'].forEach(function(k){var a=p.models&&p.models[model]&&p.models[model][k];if(!Array.isArray(a)||a.length!==e.times.length||a.some(function(v){return v!==null&&!Number.isFinite(v);}))throw Error('Invalid fields');});});});
          });
          d.municipalities.forEach(function(e){evidence[e.id]=e;delete evidenceRetry[e.id];});
        }).catch(function(){ids.forEach(function(id){evidenceRetry[id]=Date.now();delete evidence[id];});}).finally(function(){
          ids.forEach(function(id){evidencePending.delete(id);});evidenceBusy--;riskData=null;evidenceFailed=Object.keys(evidenceRetry).length>0;
          if(active){render();loadRiskEvidence();}
        });
      })(needed.splice(0,8));
    }
  }
  function icon(name){var img=document.createElement('img');img.src='lib/weather-icons/'+name+'.svg';img.alt='';return img;}
  function showZoneDetails(point){
    if(!$('weatherZone'))return false;
    var warnings=root.SSWeather.zoneDetails(point),risks=api.drivingRisks(point,time);
    if(!warnings.length&&!risks.length)return false;
    var content=$('weatherZoneContent');
    content.replaceChildren();
    function add(title,area,info,color,level){
      var box=document.createElement('div'),heading=document.createElement('strong');
      var icon=document.createElement('span');icon.className='weather-warning-icon';icon.textContent='!';
      icon.style.setProperty('--warning-color',color);
      if(level){icon.setAttribute('role','img');icon.setAttribute('aria-label',level+' код');}
      else icon.setAttribute('aria-hidden','true');
      heading.append(icon,[title,area].filter(Boolean).join(' - '));
      var line=document.createElement('p');line.textContent=info;box.append(heading,line);
      content.append(box);
    }
    function stamp(t){return new Date(t).toLocaleString('bg-BG',{timeZone:'Europe/Sofia',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});}
    warnings.forEach(function(p){
      var level={2:'жълт',3:'оранжев',4:'червен'}[p.level];
      add(p.title,p.area,'До '+stamp(p.end),p.level===2?'#ffca08':p.color,level);
    });
    risks.forEach(function(f){
      var p=f.properties,fog=p.kind==='fog';
      if(fog&&warnings.some(function(w){return w.title==='Мъгла';}))return;
      var value=fog?p.visibility:p.temperature;
      add(fog?'Възможна мъгла':'Риск от заледяване',p.municipality,stamp(time)+
        (Number.isFinite(value)?(fog?' · '+Math.round(value)+' м видимост':' · '+value.toFixed(1)+'°C'):''),fog?'#ffca08':'#62c6ff');
    });
    $('weatherZone').showModal();
    return true;
  }
  function details(place,h,button){
    var dialog=$('weatherZone');
    if(!dialog)return;
    var {v,w,wet,c,local}=place.reading;
    if(!v)return;
    var box=document.createElement('div');box.className='weather-place-details';
    var title=document.createElement('strong');title.textContent=place.name+' · '+new Date(data.times[h]*1000).toLocaleTimeString('bg-BG',{timeZone:'Europe/Sofia',hour:'2-digit',minute:'2-digit'});box.append(title);
    function row(img,text){var p=document.createElement('p');p.append(icon(img),document.createTextNode(text));box.append(p);return p;}
    row('temperature',v[0]===null?'Температура: няма данни':Math.round(v[0])+'°C');
    var wind=row('wind',w?('Вятър '+Math.round(w.speed)+' км/ч'):'Вятър: няма данни');
    if(w&&w.speed>=.5&&Number.isFinite(w.towards)){var arrow=icon('arrow-up');arrow.className='weather-place-arrow';arrow.style.transform='rotate('+(w.towards-map.getBearing())+'deg)';wind.append(arrow);wind.title='Към '+['север','североизток','изток','югоизток','юг','югозапад','запад','северозапад'][Math.round(w.towards/45)%8];}
    row('cloud-rain',wet===true?'Има валеж':wet===false?'Без валеж':v[2]===null?'Валежи: няма данни':'Валежи '+v[2].toLocaleString('bg-BG',{minimumFractionDigits:1,maximumFractionDigits:1})+' мм/ч');
    row(c.icon,c.text);
    if(Number.isFinite(local?.visibility))row('mist','Видимост при станцията '+(local.minimum?'≥ ':'')+(local.visibility/1000).toLocaleString('bg-BG',{maximumFractionDigits:2})+' км');
    $('weatherZoneContent').replaceChildren(box);
    dialog.setAttribute('aria-label',title.textContent);
    button?.setAttribute('aria-expanded','true');
    dialog.addEventListener('close',function(){
      button?.setAttribute('aria-expanded','false');
      dialog.setAttribute('aria-label','Подробности за зоната');
    },{once:true});
    dialog.showModal();
  }
  // One fixed geographic texture per forecast frame. MapLibre handles zoom, rotation and pitch.
  var fieldData,fieldFrame,fieldSource,fieldLocal;
  function compactMap(){
    var canvas=map.getCanvas();
    return Math.min(canvas.clientWidth,canvas.clientHeight)<=600;
  }
  function drawField(localHour,wideHour){
    // Keep the previous wide field after a pan until the next one arrives.
    var wide=wideHour>=0&&!!requestedView&&(wideKey===requestedView||wideCoversCenter());
    var gridData=wide?wideData:data,h=wide?wideHour:localHour;
    var compact=compactMap(),id='weather-zones',source=map.getSource(id),frame=mode+':'+h+':'+localHour+':'+compact;
    if(!active||h<0||mode==='risk'){
      if(map.getLayer(id))map.setLayoutProperty(id,'visibility','none');
      fieldFrame=null;return;
    }
    if(source&&source===fieldSource&&gridData===fieldData&&data===fieldLocal&&frame===fieldFrame)return;
    var g=gridData.grid,east=g.west+(g.cols-1)*g.step,north=g.south+(g.rows-1)*(g.stepY||g.step);
    var corners=[[g.west,north],[east,north],[east,g.south],[g.west,g.south]];
    var canvas=source?source.getCanvas():document.createElement('canvas');
    var width=canvas.width=wide?240:(g.cols-1)*8,height=canvas.height=wide?192:(g.rows-1)*8;
    var ctx=canvas.getContext('2d'),image=ctx.createImageData(width,height),pixels=image.data,v=[],outer=[];
    var fields=mode==='wind'?[4,5]:defaultFields;
    function mercator(lat){return Math.asinh(Math.tan(lat*Math.PI/180));}
    var top=mercator(north),span=top-mercator(g.south);
    for(var y=0;y<height;y++){
      var lat=Math.atan(Math.sinh(top-span*(y+.5)/height))*180/Math.PI;
      for(var x=0;x<width;x++){
        var lon=g.west+(east-g.west)*(x+.5)/width;
        var local=wide&&localHour>=0&&sample(data,localHour,lon,lat,fields,v);
        if(!local&&!sample(gridData,h,lon,lat,fields,v))continue;
        if(local){
          // Fade the detailed forecast into the surrounding field over two grid cells.
          var lg=data.grid,lx=(lon-lg.west)/lg.step,ly=(lat-lg.south)/(lg.stepY||lg.step);
          var weight=Math.min(1,Math.min(lx,ly,lg.cols-1-lx,lg.rows-1-ly)/Math.min(2,(lg.rows-1)/2));
          if(weight<1&&sample(gridData,h,lon,lat,fields,outer)){
            for(var k=0;k<fields.length;k++)if(outer[k]!==null)v[k]=v[k]===null?outer[k]:outer[k]+weight*(v[k]-outer[k]);
            if(weight<.5)local=false;
          }
        }
        var i=4*(y*width+x),rain=v[2],snow=v[3],cloud=v[1];
        if(mode==='wind'){
          if(v[0]===null||v[1]===null)continue;
          var strength=Math.sqrt(Math.min(1,Math.hypot(v[0],v[1])/60));
          pixels.set([28,202-115*strength,215,165*strength],i);
        }else if(mode==='temperature'){
          if(v[0]===null)continue;
          var t=Math.max(-1,Math.min(1,(v[0]-10)/20));
          // Keep neighbouring temperatures continuous through the 10°C midpoint.
          var warm=Math.max(0,Math.min(1,2*t));
          pixels.set([30+225*warm,211+132*Math.min(t,0)-260*Math.max(0,t-.5),255-220*warm,67+58*Math.abs(t)],i);
        }else if(mode!=='cloud'&&(rain>=.1||snow>=.1)){
          var f=Math.min(1,Math.sqrt(Math.max(rain||0,snow||0)/5));
          pixels.set(precipitationKind(local?data:gridData,local?localHour:h,lon,lat,v)==='snow'?[131,178,255,95+68*f]:[12,216-155*f,180+72*f,82+100*f],i);
        }else if(mode!=='precip'&&cloud>0){
          pixels.set([132,155,190,cloud*(mode==='cloud'?1.35:.82)],i);
        }
        // Lift faint mobile colours while preserving clear cells and strong precipitation.
        if(compact && pixels[i+3])pixels[i+3]+=Math.round(.32*pixels[i+3]*(1-pixels[i+3]/182));
      }
    }
    ctx.putImageData(image,0,0);
    if(!source){
      map.addSource(id,{type:'canvas',canvas:canvas,animate:false,coordinates:corners});
      source=map.getSource(id);
      var before=map.getStyle().layers.find(function(l){return l.id==='weather-risk-fill'||l.id==='weather-warning-fill'||l['source-layer']==='building'||l['source-layer']==='transportation'||l.id==='route';});
      map.addLayer({id:id,type:'raster',source:id,paint:{'raster-fade-duration':0,'raster-opacity':.72}},before?.id);
    }else{
      if(fieldData!==gridData)source.setCoordinates(corners);
      source.play();source.pause();
      map.setLayoutProperty(id,'visibility','visible');
    }
    fieldFrame=frame;fieldSource=source;fieldData=gridData;fieldLocal=data;
  }
  var windMarkers=new Map(),wideData,wideKey='',requestedView='',wideTask,wideRetry=new Map(),preparing=false;
  function wideCoversCenter(){
    var c=map.getCenter(),g=wideData&&wideData.grid;
    return !!g&&c.lng>=g.west&&c.lng<=g.west+(g.cols-1)*g.step&&c.lat>=g.south&&c.lat<=g.south+(g.rows-1)*(g.stepY||g.step);
  }
  function syncAnimationGrid(){
    var b=map.getBounds(),g=data?.grid;
    var covered=g&&b.getWest()>=g.west&&b.getEast()<=g.west+(g.cols-1)*g.step&&
      b.getSouth()>=g.south&&b.getNorth()<=g.south+(g.rows-1)*g.step;
    var key=requestedView=(active||preparing)&&!covered?api.animationKey(b):'';
    if(wideTask&&wideTask.key!==key){wideTask.controller.abort();wideTask=null;}
    wideRetry.forEach(function(until,k){if(until<=Date.now())wideRetry.delete(k);});
    if(!key||wideTask||wideRetry.has(key)||(wideKey===key&&wideData.model!=='met_no'&&Date.now()-wideData.generated<3600000))return;
    var task=wideTask={key:key,controller:new AbortController()};
    var timeout=setTimeout(function(){task.controller.abort();},24000);
    fetch('/.netlify/functions/weather-zones?view='+key,{signal:task.controller.signal})
      .then(function(r){if(!r.ok)throw Error();return r.json();})
      .then(function(d){
        if(wideTask!==task)return;
        var grid=api.animationGrid(key);
        if(d.model==='met_no')grid=api.coarseGrid(grid);
        else if(d.model!=='best_match'&&d.model!=='ecmwf_ifs')throw Error();
        if(!d.grid||Object.keys(grid).some(k=>grid[k]!==d.grid[k])||
          !validForecast(d))throw Error();
        if(d.model==='met_no'){
          wideRetry.set(key,Date.now()+300000);
          // A slightly older full grid is better than 16 fresh points.
          if(wideData&&wideData.model!=='met_no'&&Date.now()-wideData.generated<7200000&&wideCoversCenter())return;
          if(api.dropSparsePrecipitation(d)&&wideKey!==key)root.SSApp?.toast('Валежите за този изглед временно липсват. Ще се появят, щом прогнозата се обнови.');
        }
        wideData=d;wideKey=key;
        // Redrawing the field mid-pan stalls the gesture; moveend draws it straight away.
        if(active&&!map.isMoving())drawWind(data?data.times.indexOf(markerTime/1000):-1);
      }).catch(function(){if(wideTask===task)wideRetry.set(key,Date.now()+60000);})
      .finally(function(){clearTimeout(timeout);if(wideTask===task)wideTask=null;});
  }
  function syncFieldContrast(){
    var compact=compactMap();
    function opacity(id,property,value){
      if(map.getLayer(id)&&map.getPaintProperty(id,property)!==value)map.setPaintProperty(id,property,value);
    }
    // The texture already carries per-pixel transparency. Keep roads and buildings above it.
    opacity('weather-zones','raster-opacity',compact?1:.72);
    opacity('weather-risk-fill','fill-opacity',compact?.36:.16);
    opacity('weather-warning-fill','fill-opacity',(mode==='overview'||mode==='risk')?(compact?.23:.11):0);
  }
  function drawWind(h){
    var next=new Map();
    var wideHour=wideData&&Date.now()-wideData.generated<7200000?wideData.times.indexOf(markerTime/1000):-1;
    if(map.getStyle()){
      drawField(h,wideHour);
      if(active)syncFieldContrast();
    }
    var visible=active&&(h>=0||wideHour>=0);
    var box=map.getContainer().getBoundingClientRect(),gap=Math.max(mode==='wind'?105:144,Math.sqrt(box.width*box.height/36));
    var mobile=box.width<=600;
    if(mobile)gap=Math.min(gap,Math.max(92,box.width/3));
    // Sample half a screen beyond each edge, so panning shows particles that are already there.
    var mx=Math.round(box.width/2),my=Math.round(box.height/2);
    var startX=(mobile?(box.width-Math.floor((box.width-90)/gap)*gap)/2:55)-Math.ceil(mx/gap)*gap;
    function at(x,y){
      // map.unproject reads the GPU for every point once 3D raises the mountains: thousands of stalls per pan.
      return forecastAt(map.transform.screenPointToLocation(new maplibregl.Point(x,y)));
    }
    function forecastAt(point){
      var lon=point.lng,lat=point.lat;
      if(lon< -36||lon>=78||lat<30||lat>=87)return;
      var d=data,index=h,v=h>=0?sample(data,h,lon,lat):null;
      if(!v&&wideHour>=0){d=wideData;index=wideHour;v=sample(d,index,lon,lat);}
      if(v)return {point,d,index,mm:Math.max(v[2]||0,v[3]||0),kind:mode!=='wind'&&precipitationKind(d,index,lon,lat,v)};
    }
    // From afar arrows tell the direction at a glance; close up the wind blows as soft wisps. In between they melt into each other.
    var arrows=map.getZoom()<15,parts=[],spatial=drawWind3D(visible&&function(lng,lat){
      var cell=forecastAt({lng:lng,lat:lat});
      return cell&&{wind:windAt(cell.d,cell.index,lng,lat),gusts:mode!=='precip',kind:cell.kind,mm:cell.mm};
    });
    var y0=150-Math.ceil((150+my)/gap)*gap;
    for(var row=0,y=y0;visible&&(arrows||!spatial)&&mode!=='precip'&&y<box.height+my;row++,y+=gap)for(var col=0,x=startX;x<box.width+mx;col++,x+=gap){
      var phase=(col*.618+row*.414+.17)%1;
      var cell=at(x,y),w=cell&&windAt(cell.d,cell.index,cell.point.lng,cell.point.lat);
      if(w&&w.speed>=.5)parts.push({k:'w',lng:cell.point.lng,lat:cell.point.lat,dir:w.towards,dur:Math.max(.85,3.8-w.speed*.065),ph:phase});
    }
    // Denser precipitation, independent of wind arrow spacing.
    gap=Math.max(60,gap/2);
    y0=150-Math.ceil((150+my)/gap)*gap;
    for(row=0,y=y0;visible&&!spatial&&mode!=='wind'&&y<box.height+my;row++,y+=gap)for(col=0,x=gap/2-Math.ceil(mx/gap)*gap;x<box.width+mx;col++,x+=gap){
      phase=(col*.618+row*.414+.17)%1;
      cell=at(x,y);
      // Narrow wet bands can pass between sample points. Keep the particles over the wet sample.
      for(var sy=y-gap/3;sy<=y+gap/3&&!cell?.kind;sy+=gap/3)for(var sx=x-gap/3;sx<=x+gap/3&&!cell?.kind;sx+=gap/3)cell=at(sx,sy);
      if(!cell?.kind)continue;
      var tilt=20,tw=null;
      if(cell.kind==='rain'){w=windAt(cell.d,cell.index,cell.point.lng,cell.point.lat);if(w)tw={dir:w.towards,amp:-Math.min(32,w.speed*2)};}
      parts.push({k:cell.kind,lng:cell.point.lng,lat:cell.point.lat,ph:phase,tilt:tilt,tw:tw});
    }
    windMarkers.forEach(function(m){m.remove();});windMarkers=new Map();
    if(!fx.parts.length)fx.since=performance.now();
    fx.parts=parts;fx.spatial=!!spatial;fxStart();
    // Particle counts by kind, for checks that cannot see into the canvas.
    var count=spatial||{w:0,rain:0,snow:0};parts.forEach(function(q){count[q.k]++;});
    var c=fxCanvas();c.dataset.w=count.w;c.dataset.rain=count.rain;c.dataset.snow=count.snow;
  }
  // Wind, rain and snow are drawn in space by wind3d.js. Returns null only on phones without WebGL2, which get the flat particles.
  var wind3d;
  function drawWind3D(read){
    if(!root.SSWind3D||!map.getStyle())return null;
    wind3d=wind3d||new root.SSWind3D(map);
    if(!read||!wind3d.usable()){wind3d.update(null);return null;}
    if(!map.getLayer(wind3d.id))map.addLayer(wind3d.layer());
    return wind3d.update(read);
  }
  // Wind arrows, and all particles for phones without WebGL2, share one canvas above the map. It follows the map every frame,
  // which costs far less on phones than hundreds of animated markers.
  var fx={parts:[],canvas:null,raf:0};
  function fxCanvas(){
    if(fx.canvas&&fx.canvas.isConnected)return fx.canvas;
    var c=document.createElement('canvas');c.className='weather-fx';c.setAttribute('aria-hidden','true');
    c.style.cssText='position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:1';
    map.getCanvasContainer().appendChild(c);
    return fx.canvas=c;
  }
  function fxStart(){
    if(!fx.parts.length){if(fx.canvas){var c=fx.canvas.getContext('2d');c.clearRect(0,0,fx.canvas.width,fx.canvas.height);}cancelAnimationFrame(fx.raf);fx.raf=0;return;}
    if(!fx.raf)fx.raf=requestAnimationFrame(fxFrame);
  }
  // Same snowflake as the forecast icons (Tabler, MIT) and a slim droplet, drawn in a 24-unit box.
  var FLAKE=typeof Path2D!=='undefined'&&new Path2D('M10 4l2 1l2 -1M12 2v6.5l3 1.72M17.928 6.268l.134 2.232l1.866 1.232M20.66 7l-5.629 3.25l.01 3.458M19.928 14.268l-1.866 1.232l-.134 2.232M20.66 17l-5.629 -3.25l-2.99 1.738M14 20l-2 -1l-2 1M12 22v-6.5l-3 -1.72M6.072 17.732l-.134 -2.232l-1.866 -1.232M3.34 17l5.629 -3.25l-.01 -3.458M4.072 9.732l1.866 -1.232l.134 -2.232M3.34 7l5.629 3.25l2.99 -1.738');
  var DROP=typeof Path2D!=='undefined'&&new Path2D('M12 1.5C11 4.5 8.5 10.5 8.5 14.5a3.5 3.5 0 0 0 7 0C15.5 10.5 13 4.5 12 1.5z');
  // Three particles in a small triangle, like the forecast snow icon.
  var CLUSTER=[[-8,-4],[8,-7],[0,8]];
  var still=root.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  function fxFrame(now){
    fx.raf=0;
    if(!active||!fx.parts.length)return fxStart();
    if(document.hidden){fx.raf=requestAnimationFrame(fxFrame);return;}
    var c=fxCanvas(),r=Math.min(2,root.devicePixelRatio||1),W=map.getCanvas().clientWidth,H=map.getCanvas().clientHeight;
    if(c.width!==Math.round(W*r)||c.height!==Math.round(H*r)){c.width=Math.round(W*r);c.height=Math.round(H*r);}
    var g=c.getContext('2d'),t=still?0:now/1000,bearing=map.getBearing(),dark=document.documentElement.classList.contains('dark'),mobile=W<=600;
    g.setTransform(r,0,0,r,0,0);g.clearRect(0,0,W,H);g.lineCap='round';
    var windCol=dark?'#dafaff':'#116e96',halo=dark?'rgba(16,48,76,.55)':'rgba(255,255,255,.75)';
    var rainCol=dark?'#a9cdf7':'#0b6fd6',rainFill=dark?'rgba(169,205,247,.22)':'rgba(40,140,245,.3)',snowCol=dark?'#a9cdf7':'#1289db';
    var arrow=(fx.spatial?1-root.SSWind3D.closeness(map.getZoom()):1)*Math.min(1,Math.max(0,(now-fx.since)/500));
    function fade(p,a,b,peak){return p<a?peak*p/a:p>b?peak*(1-p)/(1-b):peak;}
    for(var i=0;i<fx.parts.length;i++){
      var q=fx.parts[i],s=map.project([q.lng,q.lat]);
      if(s.x<-40||s.y<-40||s.x>W+40||s.y>H+40)continue;
      if(q.k==='w'){
        var p=still?.5:(((t+3*q.ph)/q.dur)%1+1)%1,ang=(q.dir-bearing)*Math.PI/180,off=25-50*p;
        var a=arrow*(mobile?fade(p,.15,.85,.94):fade(p,.25,.75,.8));
        g.save();g.translate(s.x,s.y);g.rotate(ang);g.translate(0,off);g.globalAlpha=a;
        for(var pass=0;pass<2;pass++){
          g.strokeStyle=pass?windCol:halo;g.lineWidth=pass?(mobile?2:1.6):(mobile?4:3.6);
          g.beginPath();g.moveTo(0,-24);g.lineTo(0,10);g.moveTo(-3.5,-20.5);g.lineTo(0,-24);g.lineTo(3.5,-20.5);g.stroke();
        }
        g.restore();
      }else{
        var snow=q.k==='snow',dur=snow?3.3:1.5;
        var tilt=q.tw?q.tw.amp*Math.sin((q.tw.dir-bearing)*Math.PI/180):q.tilt;
        for(var j=0;j<3;j++){
          var pj=still?.5:((t/dur+q.ph+j/3)%1+1)%1;
          g.save();g.translate(s.x+CLUSTER[j][0],s.y+CLUSTER[j][1]);
          if(snow){
            g.translate(-4+8*Math.sin(Math.PI*pj),-24+48*pj);g.rotate((-35+80*pj)*Math.PI/180);
            g.globalAlpha=fade(pj,.18,.82,.85);g.scale(.55,.55);g.translate(-12,-12);
            g.strokeStyle=snowCol;g.lineWidth=2.2;g.lineJoin='round';g.stroke(FLAKE);
          }else{
            g.rotate(tilt*Math.PI/180);g.translate(0,-28+56*pj);
            g.globalAlpha=fade(pj,.2,.75,dark?.7:.9);g.scale(.45,.45);g.translate(-12,-12);
            g.fillStyle=rainFill;g.fill(DROP);g.strokeStyle=rainCol;g.lineWidth=dark?1.5:1.8;g.lineJoin='miter';g.stroke(DROP);
          }
          g.restore();
        }
      }
    }
    if(!still)fx.raf=requestAnimationFrame(fxFrame);
  }
  var placesDirty=false,markerTime;
  function settlePlaceLabels(){
    if(!active||!markers.length||map.isMoving())return;
    var box=map.getContainer().getBoundingClientRect(),layers=map.getStyle().layers.filter(function(l){return l.type==='symbol'&&l['source-layer']==='place';}).map(function(l){return l.id;});
    if(!layers.length)return;
    var kept=markers.filter(function(marker){
      var el=marker.getElement(),r=el.getBoundingClientRect();
      var collision=map.queryRenderedFeatures([[r.left-box.left-4,r.top-box.top-4],[r.right-box.left+4,r.bottom-box.top+4]],{layers:layers}).some(function(f){var n=f.properties['name:bg']||f.properties.name;return !!n;});
      if(collision)marker.remove();return !collision;
    });
    markers=kept;
  }
  var radarTile=null,radarKey='',radarRetry=0,radarTask=null,lastGpsCell='';
  var stations=[],stationRetry=0,stationTask=null,lastStation='';
  var profiles=[],profileRetry=0;
  function nearby(p,t){
    return stationAt(stations,p,root.SSApp?.weatherAltitude?.(),t,Date.now());
  }
  function syncStations(p,t){
    var match=nearby(p,t);
    var key=match?match.station.id+':'+match.station.t+':'+match.local:'';
    if(lastStation!==key){lastStation=key;zoneMarkers(t);}
    if(!p||stationTask||Date.now()<stationRetry)return;
    stationRetry=Date.now()+300000;
    stationTask=fetch('/.netlify/functions/weather-stations',{signal:AbortSignal.timeout(14000)})
      .then(function(r){if(!r.ok)throw Error();return r.json();})
      .then(function(rows){
        if(!Array.isArray(rows))throw Error();
        stations=rows.filter(s=>s && Number.isFinite(s.t));
        if(active)syncStations(localPoint(markerTime??time),markerTime??time);
      }).catch(function(){stationRetry=Date.now()+60000;}).finally(function(){stationTask=null;});
  }
  function localPoint(t){
    if(!active || t!==Math.floor(Date.now()/3600000)*3600000)return null;
    var p=root.SSApp?.weatherPosition?.();
    return p && map.getBounds().contains(p) && p[0]>=-36 && p[0]<78 && p[1]>=30 && p[1]<87 ? p : null;
  }
  function syncRadar(){
    if(!map || !active || document.hidden)return;
    var selected=markerTime??time,p=localPoint(selected);
    syncStations(p,selected);
    var gpsCell=p?Math.floor(p[0]*100)+','+Math.floor(p[1]*100):'';
    var key=p?Math.floor(p[0])+','+Math.floor(p[1]):'';
    if(key!==radarKey){radarKey=key;radarTile=null;radarRetry=0;radarTask=null;}
    if(lastGpsCell!==gpsCell || (radarTile && Date.now()-radarTile.time>=1800000)){
      lastGpsCell=gpsCell;
      if(radarTile && Date.now()-radarTile.time>=1800000)radarTile=null;
      zoneMarkers(selected);
    }
    if(!p || (mode!=='overview'&&mode!=='precip') || radarTask || Date.now()<radarRetry)return;
    radarRetry=Date.now()+120000;
    var task=fetch('/.netlify/functions/weather-radar?tile='+key,{signal:AbortSignal.timeout(20000)})
      .then(function(r){return r.status===200?r.json():null;}).then(function(d){
        if(radarTask!==task || !d || d.west!==Math.floor(p[0]) || d.south!==Math.floor(p[1]) || typeof d.cells!=='string' || d.cells.length!==10000 || !Number.isFinite(d.time) || Date.now()-d.time>=1800000)return;
        radarTile=d;
        if(active && localPoint(markerTime??time))zoneMarkers(markerTime??time);
      }).catch(function(){}).finally(function(){if(radarTask===task)radarTask=null;});
    radarTask=task;
  }
  function zoneMarkers(t){
    markerTime=typeof t==='number'?t:time;
    var dock=document.getElementById("streetForecast"),showRegional=false;
    placesDirty=false;markers.forEach(function(m){m.remove();});markers=[];
    var h=data?data.times.indexOf(markerTime/1000):-1;if(!map.getStyle()||!active||h<0){
      dock.replaceChildren();
      var point=localPoint(markerTime);
      if(point && radarCell(radarTile,point,markerTime,Date.now())===true){
        var observed=icon('color/cloud-rain');observed.className='radar-observation';observed.alt='Валеж';dock.append(observed);
      }
      if(map.getStyle())drawWind(h);return;
    }
    if(dayAhead(data,h)&&Date.now()>=profileRetry){
      profileRetry=Date.now()+3600000;
      fetch('/.netlify/functions/weather-quality',{signal:AbortSignal.timeout(6000)})
        .then(function(r){if(!r.ok)throw Error();return r.json();})
        .then(function(rows){
          if(!Array.isArray(rows)||rows.length>100)throw Error();
          profiles=rows;
          if(active&&data&&dayAhead(data,data.times.indexOf(markerTime/1000)))zoneMarkers(markerTime);
        }).catch(function(){profileRetry=Date.now()+300000;});
    }
    drawWind(h);
    var box=map.getContainer().getBoundingClientRect(),occupied=[],seen=new Set(),center=map.getCenter(),bounds=map.getBounds();
    var obstacles=Array.from(document.querySelectorAll('.top,.chips,.side,#shareBtn,.spdw,.maplibregl-ctrl,#weatherPanel,#bottomBar,.weather-warning-label,.weather-risk-label')).map(function(e){return e.getBoundingClientRect();}).filter(function(r){return r.width&&r.height;});
    var places=[];
    // Only attach weather to settlements whose native map labels are currently displayed.
    var placeLayers=map.getStyle().layers.filter(function(l){return l.type==='symbol'&&l['source-layer']==='place';}).map(function(l){return l.id;});
    var placeFeatures=mode!=='overview'&&mode!=='risk'&&!api.streetView&&placeLayers.length?map.queryRenderedFeatures({layers:placeLayers}):[];
    placeFeatures.forEach(function(f){
      var p=f.properties,name=p['name:bg']||p.name;
      if(name&&f.geometry.type==='Point'&&map.getZoom()>=({city:0,town:9,village:12,suburb:13,neighbourhood:13,hamlet:14}[p.class]??Infinity))places.push({name:name,point:f.geometry.coordinates,rank:p.class==='city'?0:p.class==='town'?1:2});
    });
    places.sort(function(a,b){return a.rank-b.rank||map.project(a.point).dist(map.project(center))-map.project(b.point).dist(map.project(center));});
    var gps=localPoint(markerTime),near=nearby(gps,markerTime);
    places.push({name:gps?'Моето място':'Прогноза за района',point:gps||[center.lng,center.lat],regional:true,own:!!gps});
    // ponytail: at most 3 phone / 5 desktop forecasts; minor places appear only at local zoom.
    places.forEach(function(place){

      if((!place.regional && markers.length>=(box.width<600?3:5))||seen.has(place.name)||!bounds.contains(place.point))return;
      var radar=place.own?radarCell(radarTile,place.point,markerTime,Date.now()):null;
      place.reading=reading(data,h,place.point,radar,place.own?near:null,profiles);
      if(!place.reading)return;
      var {v,c,w}=place.reading,temp=v[0]===null?'— °C':Math.round(v[0])+'°C';
      var el=(place.regional&&dock.querySelector('button'))||document.createElement('button');el.type='button';el.className='weather-place-label';el.setAttribute('aria-expanded','false');el.setAttribute('aria-label',place.name+': '+c.text+', '+temp+'. Подробности за прогнозата');
      el.dataset.placeName=place.name;var value=document.createElement('span');value.textContent=temp;
      var dry=place.reading.wet===false||(!place.reading.wet&&!(v[2]>=.1||v[3]>=.1));
      var displayMode=place.regional&&(mode==='risk'||(mode==='precip'&&dry))?'overview':mode;
      var symbol=icon(displayMode==='temperature'?'temperature':displayMode==='wind'?'wind':displayMode==='cloud'?'cloud':c.icon);
      if(displayMode==='overview'){symbol.src='lib/weather-icons/color/'+c.icon+'.svg';symbol.classList.add('weather-condition-icon');}
      var directed=w&&w.speed>=.5&&Number.isFinite(w.towards);
      if(displayMode==='wind'){value.textContent=w?Math.round(w.speed)+' км/ч':'— км/ч';if(directed){symbol=icon('arrow-up');symbol.style.transform='rotate('+(w.towards-map.getBearing())+'deg)';}}
      if(displayMode==='cloud')value.textContent=v[1]===null?'— %':Math.round(v[1])+'%';
      if(displayMode==='precip'){
        if(dry)return;
        symbol=icon(c.icon==='snowflake'||v[3]>=.1?'snowflake':'cloud-rain');
        value.textContent=(v[2]===null?'—':v[2].toLocaleString('bg-BG',{maximumFractionDigits:1}))+' мм/ч';
        if(place.reading.wet===true)value.textContent='Валеж';
        else if(v[3]>=.1)value.textContent=v[3].toLocaleString('bg-BG',{maximumFractionDigits:1})+' см/ч';
      }
      var label=place.name+': '+(displayMode==='overview'?c.text+', ':'')+value.textContent;
      if(displayMode==='overview'&&w){
        var wind=document.createElement('small');
        if(directed){
          var arrow=document.createElementNS('http://www.w3.org/2000/svg','svg');
          arrow.setAttribute('viewBox','0 0 16 16');arrow.setAttribute('aria-hidden','true');
          var path=document.createElementNS(arrow.namespaceURI,'path');
          path.setAttribute('d','M8 14V2.5 M3.5 7L8 2.5 12.5 7');arrow.append(path);
          arrow.style.transform='rotate(calc('+w.towards+'deg - var(--weather-bearing,0deg)))';wind.append(arrow);
        }
        var speed=Math.round(w.speed)+' км/ч';
        wind.prepend(speed);label+=', вятър '+speed;
        if(directed)label+=' към '+['север','североизток','изток','югоизток','юг','югозапад','запад','северозапад'][Math.round(w.towards/45)%8];
        value.append(wind);
      }
      el.setAttribute('aria-label',label+'. Подробности за прогнозата');
      if(!el.firstChild||!el.firstChild.isEqualNode(symbol))el.replaceChildren(symbol,value);
      else if(!el.lastChild.isEqualNode(value))el.lastChild.replaceWith(value);
      el.onclick=function(e){e.stopPropagation();details(place,h,el);};
      if(place.regional){
        showRegional=true;
        if(!el.parentNode)dock.replaceChildren(el);
        return;
      }
      var marker=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(place.point).addTo(map),r=el.getBoundingClientRect(),anchor=map.project(place.point),width=r.width,height=r.height;
      var offsets=[[0,40],[0,-32],[64,0],[-64,0],[0,56],[0,-56]],fits=false;
      for(var i=0;i<offsets.length;i++){
        // Marker transforms update on the next frame; measure candidates from their projected anchor.
        r={left:box.left+anchor.x+offsets[i][0]-width/2,right:box.left+anchor.x+offsets[i][0]+width/2,top:box.top+anchor.y+offsets[i][1]-height/2,bottom:box.top+anchor.y+offsets[i][1]+height/2};
        var nearby=placeLayers.length?map.queryRenderedFeatures([[r.left-box.left-8,r.top-box.top-8],[r.right-box.left+8,r.bottom-box.top+8]],{layers:placeLayers}):[];
        var coversName=nearby.some(function(f){var n=f.properties['name:bg']||f.properties.name;return !!n;});
        var overlaps=obstacles.concat(occupied).some(function(o){return r.left<o.right+8&&r.right>o.left-8&&r.top<o.bottom+8&&r.bottom>o.top-8;});
        if(!coversName&&!overlaps&&r.left>=box.left+8&&r.right<=box.right-8&&r.top>=box.top+8&&r.bottom<=box.bottom-8){fits=true;break;}
      }
      if(!fits){marker.remove();return;}
      marker.setOffset(offsets[i]);occupied.push({left:r.left-24,right:r.right+24,top:r.top-24,bottom:r.bottom+24});markers.push(marker);seen.add(place.name);
    });
    if(!showRegional)dock.replaceChildren();

  }
  var riskData,riskTime,riskFeatures,riskRenderedSource,riskRenderedFeatures;
  api.drivingRisks = function(point, selectedHour) {
    if (!active || riskTime !== selectedHour || riskData !== data || !riskRenderedFeatures) return [];
    return riskRenderedFeatures.features.filter(function(f){
      var b = f.properties.bbox;
      return (!b || (point[0]>=b[0] && point[0]<=b[2] && point[1]>=b[1] && point[1]<=b[3])) && contains(f.geometry,point);
    });
  };
  function drawRisks(h){
    if(!map.getStyle())return;
    if(active&&h>=0&&(riskData!==data||riskTime!==time)){riskFeatures=riskZones(data,h,localAreas(),evidence);riskData=data;riskTime=time;}
    var fc=active&&h>=0?riskFeatures:{type:'FeatureCollection',features:[]};
    if(riskRenderedFeatures===fc&&riskRenderedSource===map.getSource('weather-risks'))return;
    var before=map.getStyle().layers.find(function(l){return l['source-layer']==='building'||l.type==='fill-extrusion'||(l.type==='line'&&l['source-layer']==='transportation');});
    if(!map.getSource('weather-risks')&&active&&h>=0){
      map.addSource('weather-risks',{type:'geojson',data:fc,attribution:'Municipal boundaries: <a href="https://www.geoboundaries.org/">geoBoundaries</a> · <a href="risk-areas/sources.json">национални източници</a>'});
      map.addLayer({id:'weather-risk-fill',type:'fill',source:'weather-risks',paint:{'fill-color':['match',['get','kind'],'ice','#9edafa','#fff1a3'],'fill-opacity':.16,'fill-outline-color':'rgba(0,0,0,0)'}},before?before.id:'route');
    }else if(map.getSource('weather-risks')&&riskRenderedFeatures!==fc)map.getSource('weather-risks').setData(fc);
    riskRenderedSource=map.getSource('weather-risks');riskRenderedFeatures=fc;
    if(api.onRisksChange)api.onRisksChange();
  }
  function render(){
    var h=data?data.times.indexOf(time/1000):-1;
    syncAnimationGrid();
    drawRisks(h);
    zoneMarkers();
    if(!active||h<0){if(active&&data)status('Няма данни за този час.',true);return;}
    loadRiskEvidence();
    if(active&&data&&data.model==='met_no'){status('MET Norway · местна прогноза',false);return;}
    if(active&&data&&data.model==='best_match'){status('Open-Meteo · регионална прогноза. При увеличение се проверяват до 16 близки общини с моделни признаци на мъгла или поледица.',false);return;}
    if(active&&data)status(h>=0?'Open-Meteo · ICON-EU за общия слой (~25 км). Рисковете се проверяват отделно в 3 вътрешни точки с ICON-EU и GFS. Оцветяването на общината не е точната граница на явлението. Липсата на зона не изключва локална мъгла или поледица.':'Няма данни за зоните за този час.',h<0);
  }
  function status(message,failed){document.getElementById('weatherZoneStatus').textContent=message+(municipalityFailed?' Общинските граници са недостъпни; рисковите зони не се показват.':'')+(evidenceBusy?' Проверка на местните рискове…':'')+(evidenceFailed?' Част от местните проверки са недостъпни; липсата на зона не означава безопасни условия.':'');api.failed=failed||municipalityFailed||evidenceFailed;if(api.onstatus)api.onstatus();}
  var zoomStyle=[];
  function syncForecastZoom(){
    var zoom=map.getZoom(),threshold=api.streetZoom;
    var wasStreet=!!api.streetView;
    api.streetView=active && zoom >= threshold-(wasStreet ? .2 : 0);
    // Rounded, so pinch zoom does not restyle the whole page on every frame.
    var size=Math.round(Math.max(22,Math.min(42,22+(zoom-10)*10/3)))+'px',fade=String(Math.round(Math.max(0,Math.min(1,(threshold-zoom)/.6))*10)/10);
    if(size!==zoomStyle[0])document.body.style.setProperty('--forecast-icon-size',zoomStyle[0]=size);
    if(fade!==zoomStyle[1])document.body.style.setProperty('--place-opacity',zoomStyle[1]=fade);
    if(wasStreet!==api.streetView){
      document.body.classList.toggle('street-view',api.streetView);
      zoneMarkers();
      drawRisks(data?data.times.indexOf(time/1000):-1);
    }
  }
  api.mount=function(m){map=m;
    $('weatherZone')?.addEventListener('click',function(e){if(e.target===this)this.close();});
    setInterval(function(){syncRadar();if(active&&!document.hidden&&!map.isMoving())syncAnimationGrid();},5000);
    function syncBearing(){document.body.style.setProperty('--weather-bearing',map.getBearing()+'deg');}
    syncBearing();map.on('rotate',syncBearing);map.on('zoom',syncForecastZoom);
    map.on('idle',function(){if(placesDirty)zoneMarkers(markerTime);else settlePlaceLabels();});
    function updateView(){
      if(!active)return;
      if(forecastKey()!==gridKey){api.show(true,time,mode);return;}
      drawRisks(data?data.times.indexOf(time/1000):-1);
      syncAnimationGrid();zoneMarkers(markerTime);
      loadRiskEvidence();
    }
    map.on('moveend',updateView);map.on('resize',updateView);
    map.on('move',function(){
      if(active&&fx.parts.length&&!fx.raf)fx.raf=requestAnimationFrame(fxFrame);
    });
    map.on('style.load',function(){if(active)render();});
    map.on('click',function(e){
      if(!active||e.originalEvent&&e.originalEvent.target.closest('.weather-risk-label,.weather-place-label,.weather-warning-label'))return;
      var priority=['pts-hit','secs','secs-up','cams','eu-camera-overview','eu-camera-border','it-tutor-road','eu-average-camera','eu-average-endpoint','eu-average-road'].filter(function(id){return !!map.getLayer(id);});if(priority.length&&map.queryRenderedFeatures(e.point,{layers:priority}).length)return;
      var point=[e.lngLat.lng,e.lngLat.lat];
      if(showZoneDetails(point)||mode==='risk'||!data)return;
      var h=data.times.indexOf(time/1000);
      if(h<0)return;
      var info=reading(data,h,point,null,null,profiles);
      if(!info)return;
      var wet=info.v[2]>=.1||info.v[3]>=.1;
      if(mode==='precip'&&!wet||mode==='overview'&&!wet&&!(info.v[1]>=50))return;
      details({name:'Прогноза за точката',point:point,reading:info},h);

    });
    map.on('sourcedata',function(e){if(active&&e.sourceId==='openmaptiles'&&e.sourceDataType==='content')placesDirty=true;});};
  api.preview=function(t){zoneMarkers(t);};
  function validForecast(d){
    return !(!Array.isArray(d.cells)||d.cells.length!==d.grid.cols*d.grid.rows||!Array.isArray(d.times)||!Number.isFinite(d.generated)||Date.now()-d.generated>7200000||d.windComponents!=='towards-east-north-kmh'||d.cells.some(function(c){return !Array.isArray(c)||c.length!==9||c.some(function(a){return !Array.isArray(a)||a.length!==d.times.length||a.some(function(v){return v!==null&&!Number.isFinite(v);});});}));
  }
  function forecastKey(){
    var c=map.getCenter(),lon=((c.lng+180)%360+360)%360-180;

    if(lon< -36||lon>=78||c.lat<30||c.lat>=87)return '';
    var bg=lon>=22&&lon<=28.9&&c.lat>=41.1&&c.lat<=44.4&&root.SSWeather.countryAt(lon,c.lat)==='bulgaria';
    var region=bg?'v=5':'tile='+6*Math.floor(lon/6)+','+3*Math.floor(c.lat/3);
    if(data && data.model!=='met_no' && Date.now()-data.generated<7200000 && gridKey?.split('&')[0]===region)return gridKey;
    return region+'&area='+Math.floor(lon*4)+','+Math.floor(c.lat*4);
  }
  api.show=function(enabled,t,nextMode){
    active=enabled;time=t;if(nextMode)mode=nextMode;syncForecastZoom();
    if(active && map)syncStations(localPoint(t),t);
    var key=forecastKey();
    if(gridKey!==key){gridKey=key;data=null;pending=null;europeanView=null;europeanAreas=null;}
    if(active&&!key){render();status('Извън покритието на европейската прогноза.',true);return;}
    if(data&&Date.now()-data.generated>7200000){data=null;europeanView=null;}
    if(active&&key.startsWith('v=5&')&&!municipalities&&!municipalitiesPending)municipalitiesPending=fetch('weather-municipalities.geojson',{signal:AbortSignal.timeout(15000)}).then(function(r){if(!r.ok)throw new Error('Municipalities unavailable');return r.json();}).then(function(d){
      if(d.type!=='FeatureCollection'||!d.grid||!Array.isArray(d.features)||d.features.length!==265||d.features.some(function(f){return !f.properties||!Array.isArray(f.properties.cells)||!f.properties.cells.length||f.properties.cells.some(function(i){return !Number.isInteger(i)||i<0||i>=288;})||!f.geometry||!['Polygon','MultiPolygon'].includes(f.geometry.type);}))throw new Error('Invalid municipalities');
      municipalities=d;municipalityFailed=false;riskData=null;render();
    }).catch(function(){municipalityFailed=true;render();status('Прогнозата е налична само без общински рискови зони.',false);}).finally(function(){municipalitiesPending=null;});
    render();if(!active||data)return;
    status('Зареждане на метеорологичните зони…',false);
    load(key);
  };
  // Fetch the forecast for the opening view once the map is drawn, so that the button shows it at once.
  api.prepare=function(){
    var key=forecastKey();
    if(active||data||pending||!key||navigator.connection?.saveData)return;
    gridKey=key;load(key);
    preparing=true;syncAnimationGrid();preparing=false;
  };
  function load(key){
    if(pending)return;
    function get(query,limit){return fetch('/.netlify/functions/weather-zones?'+query,{signal:AbortSignal.timeout(limit)}).then(function(r){if(!r.ok)throw new Error('Unavailable');return r.json();});}
    // Everyone in a region shares one ready forecast. The place on the map matters only to the reserve, a local forecast.
    pending=get(key.split('&')[0],9000).catch(function(){return get(key,25000);}).then(function(d){
      if(gridKey!==key)return;
      var bg=key.startsWith('v=5&'),region=key.split('&')[0],local=d.model==='met_no';
      var origin=local?key.split('area=')[1].split(',').map(n=>Number(n)/4):bg?[22,41.1]:region.slice(5).split(',').map(n=>Number(n)-.3);
      if(!d.grid||d.grid.west!==origin[0]||d.grid.south!==origin[1]||d.grid.step!==(local ? .25 : .3)||d.grid.cols!==(local?2:bg?24:23)||d.grid.rows!==(local?2:bg?12:13)||(!local&&d.model!==(bg?'icon_eu':'best_match'))||!validForecast(d))throw new Error('Invalid grid');
      data=d;api.failed=false;if(!active)return;if(api.onForecastLoaded)api.onForecastLoaded();render();
    }).catch(function(){if(gridKey!==key)return;data=null;if(!active)return;syncAnimationGrid();render();status('Метеорологичните зони са недостъпни.',true);}).finally(function(){if(gridKey===key)pending=null;});
  }
})(typeof window!=='undefined'?window:globalThis);
