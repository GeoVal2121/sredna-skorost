const {test}=require('node:test');
const assert=require('node:assert/strict');
const NC=require('../navcore.js');
const rows=q=>require('../eu-places/'+NC.europeanKey(q).codePointAt(0)+'.json');

test('European city files contain 50 countries and common Bulgarian aliases',()=>{
  const codes=new Set(),places=new Set();
  for(const file of require('node:fs').readdirSync(require('node:path').join(__dirname,'../eu-places'))){
    for(const [name,cc,y,x,,keys] of require('../eu-places/'+file)){
      assert(keys.every(k=>k.codePointAt(0)+'.json'===file));
      assert(Number.isFinite(y)&&Number.isFinite(x));
      codes.add(cc);places.add([name,cc,y,x].join());
    }
  }
  assert.equal(codes.size,50);assert(places.size>100000);
  for(const [q,cc] of [['Атина','GR'],['Bucuresti','RO'],['Букурещ','RO'],['Солун','GR'],['Wien','AT'],['Лондон','GB']]){
    assert.equal(NC.europeanCities(rows(q),q,[42,23])[0].country,cc);
  }
  const parsed=NC.splitEuropeanAddress(rows('Берлин'),'Берлин, Platz der Republik № 1');
  assert.equal(parsed.street,'Platz der Republik');assert.equal(parsed.number,'1');
});
test('country, locality and house numbers are checked separately',()=>{
  const city={country:'RO',name:'Bucharest',native:'București',p:[44.43,26.1]};
  const match=(number,cc='RO',x=26.1)=>NC.europeanMatches([{properties:{countrycode:cc,city:'București',street:'Calea Victoriei',housenumber:number},geometry:{coordinates:[x,44.43]}}],city,'Calea Victoriei','49',false);
  assert.equal(match('49')[0].exact,true);
  assert.equal(match('49-53')[0].exact,false);
  assert.equal(match('490').length,0);
  assert.equal(match('49','GR').length,0);
  assert.equal(match('49','RO',25).length,0);
  assert.equal(NC.fmtPhoton({countrycode:'GB',osm_key:'place',osm_value:'house',city:'London',street:'Baker Street',housenumber:'221B'}).main,'London, Baker Street 221B');
});
