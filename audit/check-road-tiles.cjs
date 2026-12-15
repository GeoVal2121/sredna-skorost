const fs=require('node:fs'),assert=require('node:assert/strict');
const api=require('../roadlim.js'),index=require('../lim/index.json');
const seen=new Set(),tiles=new Map();
let copies=0,segments=0,checks=0;
for(const key of index.tiles){
  const tile=JSON.parse(fs.readFileSync(__dirname+'/../lim/'+key+'.json'));
  tiles.set(key,tile);
  for(const [cell,ids] of Object.entries(tile.cells)){
    assert.equal(Math.floor(cell/500000)+'_'+Math.floor(cell%10000/50),key);
    for(const i of ids)assert(tile.rows[i]);
  }
}
for(const [key,tile] of tiles){
  const ids=new Map(tile.rows.map((r,i)=>[r,i]));
  for(const row of tile.rows){
    copies++;
    const w=api.way(row);
    assert(w.g.length>1);
    for(const value of [w.f,w.b])assert(value===null || (value>0 && value<=160));
    for(let i=1;i<w.g.length;i++){
      const a=w.g[i-1],b=w.g[i];
      assert(b[0]>39 && b[0]<46 && b[1]>20 && b[1]<31);
      const y=Math.floor((a[0]+b[0])*50),x=Math.floor((a[1]+b[1])*50);
      if(Math.floor(y/50)+'_'+Math.floor(x/50)!==key)continue;
      assert(tile.cells[y*10000+x]?.includes(ids.get(row)));
      segments++;
    }
    const a=w.g[0],b=w.g[1],p=[(a[0]+b[0])/2,(a[1]+b[1])/2];
    const heading=(Math.atan2((b[1]-a[1])*Math.cos(p[0]*Math.PI/180),b[0]-a[0])*180/Math.PI+360)%360;
    const edge={...w,g:[a,b]};
    assert.equal(api.match([edge],p,heading),w.f);
    assert.equal(api.match([edge],p,(heading+180)%360),w.one?undefined:w.b);
    checks+=2;
    seen.add(row[3]);
  }
}
assert.equal(segments,index.segments);
console.log({tiles:tiles.size,copies,uniqueGeometry:seen.size,segments,checks});
