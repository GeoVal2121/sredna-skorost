// Secondary renderer. The existing navigator owns GPS, route progress and speech.
(function () {
  "use strict";
  const el = id => document.getElementById(id);
  const position = p => ({lat:p[0], lng:p[1]});
  let mode, point, heading, line, map, car, road, panorama, service, loading;
  let generation = 0, pending = false, searched, shown, lastAttempt = 0;

  function close() {
    generation++; mode = null; pending = false; searched = shown = null;
    if (panorama) panorama.setVisible(false);
    el("googleView").hidden = el("googleBack").hidden = el("googleStreet").hidden = true;
    document.body.classList.remove("google-driving");
    window.SSMap.recenter();
  }
  function unavailable() {
    if (mode) { close(); window.SSApp.toast("Google изгледът е недостъпен."); }
  }
  function load() {
    if (window.google?.maps?.Map) return Promise.resolve();
    if (!loading) loading = new Promise((resolve,reject) => {
      const script = document.createElement("script");
      const fail = () => { clearTimeout(timer); script.remove(); loading = null; reject(Error("Google Maps")); };
      const timer = setTimeout(fail,15000);
      window.ssGoogleReady = () => { clearTimeout(timer); resolve(); };
      window.gm_authFailure = unavailable;
      script.onerror = fail; script.src = "/.netlify/functions/google-view"; document.head.append(script);
    });
    return loading;
  }
  function route(next) {
    line = next;
    if (road) road.setPath((line || []).map(position));
  }
  function hideStreet() {
    shown = null; el("googleStreet").hidden = true; panorama.setVisible(false);
  }
  function updateStreet() {
    if (shown && SSCore.dist(point,shown)>35) hideStreet();
    if (shown) panorama.setPov({heading,pitch:0});
    if (pending || (searched && (SSCore.dist(point,searched)<10 || Date.now()-lastAttempt<800))) return;
    searched = point; lastAttempt = Date.now(); pending = true;
    const token = generation, origin = point;
    service.getPanorama({location:position(origin),radius:25,preference:"nearest",source:"outdoor"}, (data,status) => {
      if (token !== generation) return;
      pending = false;
      const loc = data?.location, ll = loc?.latLng;
      if (status === "OK" && ll && SSCore.dist(point,[ll.lat(),ll.lng()])<=35) {
        shown = [ll.lat(),ll.lng()]; el("googleStreet").hidden = false;
        if (panorama.getPano() !== loc.pano) panorama.setPano(loc.pano);
        panorama.setPov({heading,pitch:0}); panorama.setVisible(true);
      } else {
        hideStreet();
        if (status!=="ZERO_RESULTS") searched=null;
      }
    });
  }
  function move(p,h) {
    point = p; heading = h;
    if (!mode || !map) return;
    map.moveCamera({center:position(p),heading:h});
    car.setPosition(position(p));
    if (mode==="streetview") updateStreet();
  }
  async function open(next,p,h,routeLine) {
    const token = ++generation;
    mode = next; point = p; heading = h; line = routeLine;
    searched = shown = null; pending = false; lastAttempt = 0;
    el("googleBack").hidden = false; el("googleBack").focus();
    try {
      await load();
      if (generation!==token) return;
      el("googleView").hidden = false; document.body.classList.add("google-driving");
      const g = google.maps;
      if (!map) {
        map = new g.Map(el("googleMap"),{center:position(point),zoom:17,renderingType:"VECTOR",disableDefaultUI:true,gestureHandling:"none",keyboardShortcuts:false,clickableIcons:false});
        car = new g.Marker({map,clickable:false,icon:{path:g.SymbolPath.FORWARD_CLOSED_ARROW,scale:6,fillColor:"#1a73e8",fillOpacity:1,strokeColor:"#fff",strokeWeight:2}});
        road = new g.Polyline({map,clickable:false,strokeColor:"#176ff2",strokeWeight:5});
      }
      if (mode==="streetview" && !panorama) {
        panorama = new g.StreetViewPanorama(el("googleStreet"),{visible:false,disableDefaultUI:true,clickToGo:false,linksControl:false,motionTracking:false,motionTrackingControl:false});
        service = new g.StreetViewService();
      }
      route(line); move(point,heading);
    } catch { if (generation===token) unavailable(); }
  }
  el("googleBack").onclick = close;
  window.SSGoogle = {open,move,route,active:()=>!!mode};
})();
