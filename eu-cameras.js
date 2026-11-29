/* Regional OpenStreetMap stationary cameras. Load only tiles needed by the map or GPS. */
(function(root) {
  var index, inflight=new Map(), cache=new Map(), retry=new Map();
  function load(key) {
    if (!inflight.has(key) && Date.now() >= (retry.get(key)||0)) {
      var task=fetch('eu-cameras/'+key+'.json').then(function(r){
        if (!r.ok) throw Error('Camera tile unavailable');
        return r.json();
      }).then(function(data){
        if (key==='index') index=new Set(data.tiles);
        else {
          if(cache.size>=24) cache.delete(cache.keys().next().value);
          cache.set(key,data);
        }
        window.dispatchEvent(new Event('eu-cameras-loaded'));
      }).catch(function(){retry.set(key,Date.now()+60000);}).finally(function(){inflight.delete(key);});
      inflight.set(key,task);
    }
  }
  root.euCamerasIn=function(w,s,e,n){
    if(!index){load('index');return [];}
    var rows=[];
    for(var y=Math.floor(Math.max(s,30)/4);y<=Math.floor(Math.min(n,87)/4);y++)
      for(var x=Math.floor(Math.max(w,-36)/4);x<=Math.floor(Math.min(e,78)/4);x++){
        var key=y+'_'+x;
        if(!index.has(key))continue;
        if(!cache.has(key)){load(key);continue;}
        cache.get(key).forEach(function(c){if(c[0]>=s&&c[0]<=n&&c[1]>=w&&c[1]<=e)rows.push(c);});
      }
    return rows;
  };
})(window);
