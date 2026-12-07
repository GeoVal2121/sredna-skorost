const endpoint = 'https://ovp.dresel.systems/api/interpreter';

function limit(value) {
  const match = /^(\d+(?:\.\d+)?)\s*(mph|km\/h)?$/.exec(value || '');
  const speed = match && Number(match[1]) * (match[2] === 'mph' ? 1.609344 : 1);
  return speed > 0 && speed <= 160 ? Math.round(speed * 100) / 100 : null;
}

// Keep untagged and conditional roads as geometry: an adjacent fast road must not lend them its sign.
function carLimit(tags, direction) {
  const values = ['maxspeed:motorcar', 'maxspeed:motor_vehicle', 'maxspeed:vehicle', 'maxspeed'];
  if (Object.keys(tags).some(k => values.some(v => k === v + ':conditional' ||
      k === v + ':' + direction + ':conditional' || k === v + ':conditional:' + direction))) return null;
  for (const key of values) {
    const value = tags[key + ':' + direction] ?? tags[key];
    if (value != null) return limit(value);
  }
  // Numeric signed zones, for example DE:30. Never convert a named regime into a guessed speed.
  const zone = tags['zone:maxspeed'] ?? tags['maxspeed:zone'];
  const signed = /^(?:[A-Z]{2}:)?(\d+(?:\.\d+)?(?:\s*(?:mph|km\/h))?)$/.exec(zone || '');
  return signed ? limit(signed[1]) : null;
}

export default async function handler(request) {
  const match = /^\?tile=(-?\d{1,4}),(-?\d{1,4})$/.exec(new URL(request.url).search);
  if (request.method !== 'GET') return new Response(null,{status:405});
  if (!match || +match[1]<600 || +match[1]>=1740 || +match[2]<-720 || +match[2]>=1560)
    return new Response('Invalid tile',{status:400});
  const south = +match[1]/20, west = +match[2]/20;
  // A small overlap supplies the adjacent carriageway at a tile boundary.
  const bbox = [south-.002,west-.002,south+.052,west+.052].map(x=>x.toFixed(3)).join(',');
  const query = '[out:json][timeout:12];way[highway~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$|^(unclassified|residential|living_street|service|road|track)$"]('+bbox+');out tags geom;';
  try {
    const url = new URL(endpoint);
    url.searchParams.set('data',query);
    const response = await fetch(url,{signal:AbortSignal.timeout(16000),redirect:'error'});
    if (!response.ok) throw Error('Upstream unavailable');
    const data = await response.json();
    if (!Array.isArray(data.elements) || data.remark) throw Error('Incomplete data');
    const ways=[];
    for (const road of data.elements) {
      const t=road.tags, coords=road.geometry;
      if (!t || !Array.isArray(coords) || coords.length<2 ||
          !coords.every(p=>Number.isFinite(p?.lat)&&Number.isFinite(p.lon))) continue;
      const f=carLimit(t,'forward'), b=carLimit(t,'backward');
      const reverse=t.oneway==='-1', g=coords.map(p=>[p.lat,p.lon]);
      ways.push({f:reverse?b:f,b:reverse?f:b,roadClass:Object.keys(t).some(k=>k.startsWith('maxspeed')) ? undefined : t.highway,one:reverse||['yes','true','1'].includes(t.oneway),g:reverse?g.reverse():g});
    }
    return Response.json(ways,{headers:{'Cache-Control':'public, max-age=86400','Netlify-CDN-Cache-Control':'public, durable, max-age=604800'}});
  } catch {return new Response('Road data unavailable',{status:502,headers:{'Cache-Control':'no-store'}});}
}
