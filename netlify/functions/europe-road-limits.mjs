const endpoint = 'https://ovp.dresel.systems/api/interpreter';
export const highways = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$|^(unclassified|residential|living_street|service|road|track|busway|bus_guideway|escape|raceway|pedestrian)$/;

const bg = new Map([['BG:urban',50],['BG:rural',90],['BG:motorway',140],['BG:expressway',120],['BG:living_street',20]]);
function limit(value) {
  if (bg.has(value)) return bg.get(value);
  const match = /^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh|kph)?$/.exec(String(value ?? '').trim().toLowerCase());
  const speed = match && Number(match[1]) * (match[2] === 'mph' ? 1.609344 : 1);
  return speed > 0 && speed <= 160 ? Math.round(speed * 100) / 100 : null;
}

// Keep untagged and conditional roads as geometry: an adjacent fast road must not lend them its sign.
function carLimit(tags, direction) {
  const values = ['maxspeed:motorcar', 'maxspeed:motor_vehicle', 'maxspeed:vehicle', 'maxspeed'];
  if (tags['maxspeed:variable'] && tags['maxspeed:variable'] !== 'no') return null;
  if (Object.keys(tags).some(k => k.startsWith('maxspeed:') && k.split(':').includes('conditional') &&
      k.split(':').every(t => ['maxspeed','conditional','motorcar','motor_vehicle','vehicle',direction].includes(t)))) return null;
  for (const key of values) {
    const reversed = key === 'maxspeed' ? undefined : tags[key.replace('maxspeed:', 'maxspeed:' + direction + ':')];
    const value = tags[key + ':' + direction] ?? reversed ?? tags[key];
    if (value != null) return limit(value);
  }
  // Numeric signed zones, for example DE:30. Never convert a named regime into a guessed speed.
  const zone = tags['zone:maxspeed:' + direction] ?? tags['maxspeed:zone:' + direction] ?? tags['zone:maxspeed'] ?? tags['maxspeed:zone'];
  const signed = /^(?:[A-Z]{2}:)?(\d+(?:\.\d+)?(?:\s*(?:mph|km\/h))?)$/.exec(zone || '');
  if (zone != null) return signed ? limit(signed[1]) : limit(zone);
  const regime = tags['maxspeed:type:'+direction] ?? tags['maxspeed:type'] ?? tags['source:maxspeed:'+direction] ?? tags['source:maxspeed'] ??
    (!Object.keys(tags).some(k=>k.startsWith('maxspeed:')) ? tags['zone:traffic'] : undefined);
  return /^BG:/.test(regime) ? limit(regime) : null;
}

export function roadLimits(t) {
  const reverse = t.oneway === '-1';
  const one = reverse || ['yes','true','1'].includes(t.oneway) ||
    (t.oneway == null && (t.highway === 'motorway' || t.junction === 'roundabout'));
  const f = carLimit(t,reverse ? 'backward' : 'forward');
  const b = carLimit(t,reverse ? 'forward' : 'backward');
  const roadClass = Object.keys(t).some(k => /^(maxspeed|zone:maxspeed|source:maxspeed)(:|$)/.test(k)) || t['zone:traffic'] ? undefined : t.highway;
  return {f,b,one,roadClass,reverse};
}

// Only pass the context needed by the statutory rules. Never unblock conditional or directional tags.
function context(t,roadClass) {
  const keys=Object.keys(t).filter(k=>/^(maxspeed|zone:maxspeed|source:maxspeed)(:|$)/.test(k));
  const names=keys.length?keys.map(k=>t[k]):[t['zone:traffic']];
  const regime=names[0];
  if (!roadClass && (!keys.every(k=>['maxspeed','maxspeed:type','source:maxspeed','zone:maxspeed','maxspeed:zone'].includes(k))
      || !names.every(v=>v===regime) || !/^[A-Z]{2}:(urban|rural|motorway|expressway)$/.test(regime))) return {};
  const ref=/^(CG|CS|N|R|L)\s*[-0-9]/.exec(t.ref||'')?.[1];
  return {roadClass:t.highway,regime,ref,
    european:/(?:^|;)\s*E\s*\d/i.test([t.int_ref,t.ref].join(';')) || undefined,
    divided:t.dual_carriageway==='yes'||undefined,
    surface:t.surface, lanes:Number(t.lanes)||undefined,forward:Number(t['lanes:forward'])||undefined,
    backward:Number(t['lanes:backward'])||undefined};
}

export default async function handler(request) {
  const match = /^\?tile=(-?\d{1,4}),(-?\d{1,4})$/.exec(new URL(request.url).search);
  if (request.method !== 'GET') return new Response(null,{status:405});
  if (!match || +match[1]<600 || +match[1]>=1740 || +match[2]<-720 || +match[2]>=1760)
    return new Response('Invalid tile',{status:400});
  const south = +match[1]/20, west = +match[2]/20;
  // A small overlap supplies the adjacent carriageway at a tile boundary.
  const bbox = [south-.002,west-.002,south+.052,west+.052].map(x=>x.toFixed(3)).join(',');
  const query = '[out:json][timeout:12];way[highway~"'+highways.source+'"]('+bbox+');out tags geom;';
  const deadline=Date.now()+18500;
  for (let attempt=0;attempt<2;attempt++) try {
    if (deadline-Date.now()<2000) break;
    const url = new URL(endpoint);
    url.searchParams.set('data',query);
    const response = await fetch(url,{signal:AbortSignal.timeout(Math.min(13000,deadline-Date.now())),redirect:'error',
      headers:{'User-Agent':'SrednaSkorost/1.0 (+https://sredna-skorost.netlify.app/)'}});
    if (response.status===429) {
      const retry=response.headers.get('retry-after') || '10';
      const delay=/^\d+$/.test(retry) ? Number(retry)*1000 : Date.parse(retry)-Date.now();
      if (attempt || !Number.isFinite(delay) || delay+2000>deadline-Date.now()) break;
      await new Promise(resolve=>setTimeout(resolve,Math.max(0,delay)));
      continue;
    }
    if (!response.ok) throw Error('Upstream unavailable');
    const data = await response.json();
    if (!Array.isArray(data.elements) || data.remark || !data.elements.length) continue;
    const ways=[];
    for (const road of data.elements) {
      const t=road.tags, coords=road.geometry;
      if (!t || t.area==='yes' || !Array.isArray(coords) || coords.length<2 ||
          !coords.every(p=>Number.isFinite(p?.lat)&&Number.isFinite(p.lon))) continue;
      const {f,b,one,roadClass,reverse}=roadLimits(t), g=coords.map(p=>[p.lat,p.lon]);
      ways.push({f,b,...context(t,roadClass),one,g:reverse?g.reverse():g});
    }
    if (ways.length) return Response.json(ways,{headers:{'Cache-Control':'public, max-age=3600','Netlify-CDN-Cache-Control':'public, durable, max-age=86400, stale-if-error=86400'}});
  } catch { /* Само един повторен опит в рамките на срока на клиента. */ }
  return new Response('Road data unavailable',{status:502,headers:{'Cache-Control':'no-store'}});
}
