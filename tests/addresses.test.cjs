const test=require('node:test');
const assert=require('node:assert/strict');
const NC=require('../navcore.js'),cities=require('../bg-settlements.json');
function search(q){
  return NC.addressCities(cities,q).flatMap(c=>NC.addresses(require('../bg-addresses/'+c.cityIndex%256+'.json')[c.cityIndex]||[],c,c.query,'',true));
}
test('BG address search accepts city first/last, street fragments, squares and exact numbers',()=>{
  assert.equal(search('гр. София, булевард „Витоша“ № 100')[0].main,'гр. София, бул. Витоша № 100');
  assert.equal(search('София ул. Витоша 100').length,0);
  assert.equal(search('площад Независимост 1 Варна')[0].main,'гр. Варна, пл. Независимост № 1');
  assert.equal(search('Дебнево Драганов')[0].main,'с. Дебнево, ул. Васил Драганов');
  assert.equal(search('София България 49В')[0].exact,true);
  assert.equal(search('София Витоша 999999').length,0);
  assert.equal(search('София Черни връх 31').filter(r=>r.exact).length>1,true);
});
test('all local addresses use settlement buckets and plausible Bulgarian coordinates',()=>{
  let places=0,numbers=0;
  for(let b=0;b<256;b++)for(const [id,rows] of Object.entries(require('../bg-addresses/'+b+'.json'))){
    assert(cities[id]&&id%256===b);places++;
    for(const row of rows){
      numbers+=row[4].length;
      for(const [name,y,x,estimated] of [row,...row[4]])assert(name&&y>41&&y<45&&x>22&&x<29&&(estimated===0||estimated===1));
    }
  }
  assert(places>=1502&&numbers>=153555);
});
