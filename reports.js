(function(){
  "use strict";
  var $=id=>document.getElementById(id),panel=$("reportPanel"),notice=$("reportNotice"),enabled=$("reportNearby");
  var kinds={police:["Полиция","👮","Police"],incident:["Инцидент","⚠️","Incident"],camera:["Мобилна камера","📷","Mobile camera"]};
  var map,fix,pending,busy=false,next=0,generation=0,markers=new Map(),announced=new Set();
  var token,offline=false;
  function fresh(){
    return fix&&Number.isFinite(fix.acc)&&fix.acc>=0&&fix.acc<=50&&Date.now()-fix.t>=0&&Date.now()-fix.t<15000;
  }
  async function send(data){
    if(data.action!=="list"){
      if(!token){
        token=crypto.randomUUID();
        try{token=localStorage.getItem("ssReportToken")||token;localStorage.setItem("ssReportToken",token);}catch{}
      }
      data.token=token;
    }
    var r=await fetch("/.netlify/functions/reports",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:AbortSignal.timeout(9000)});
    var result=await r.json();
    if(!r.ok||!(result.ok===true||Array.isArray(result)))throw Error(result.error||"offline");
    return result;
  }
  function cancel(){
    clearTimeout(pending);pending=null;notice.hidden=true;
  }
  function submit(action,kind,id){
    if(busy||pending)return;
    if(!fresh()){
      panel.close();
      return SSApp.toast("Нужен е актуален GPS сигнал с точност до 50 м.");
    }
    var data={action,kind,id,lat:+fix.lat.toFixed(5),lon:+fix.lon.toFixed(5),
      heading:Number.isFinite(fix.heading)&&fix.speed>1?Math.round(fix.heading)%360:null};
    panel.close();
    notice.hidden=false;
    $("reportMessage").textContent=kinds[kind][0]+" · изпращане след 5 секунди";
    pending=setTimeout(async function(){
      cancel();busy=true;
      try{
        await send(data);
        SSApp.toast(action==="add"?"Сигналът е приет.":"Благодарим за проверката.");
        next=0;refresh();
      }catch(e){
        SSApp.toast(({rate:"Твърде много заявки. Опитай след минута.",duplicate:"Вече си подал сигнал или мнение за това място.",missing:"Сигналът е изтекъл или е твърде далеч."})[e.message]||"Няма потвърждение за изпращане. Провери връзката.");
      }finally{busy=false;}
    },5000);
  }
  function showReport(r){
    if(!fresh()||SSCore.dist([fix.lat,fix.lon],[r.lat,r.lon])>120)return SSApp.toast("Потвърждение е възможно до 120 м от сигнала.");
    $("reportTitle").textContent=kinds[r.kind][0]+" · още ли е там?";
    $("reportVotes").hidden=false;$("reportTypes").hidden=true;
    $("reportYes").onclick=()=>submit("yes",r.kind,r.id);
    $("reportNo").onclick=()=>submit("no",r.kind,r.id);
    panel.showModal();
  }
  function remove(id){
    markers.get(id).marker.remove();markers.delete(id);announced.delete(id);
  }
  function clear(){
    generation++;next=0;
    for(var id of markers.keys())remove(id);
  }
  async function refresh(){
    if(!map||!enabled.checked||!fresh()||document.hidden||Date.now()<next)return;
    next=Date.now()+45000;
    var seq=++generation;
    try{
      var rows=await send({action:"list",lat:Math.round(fix.lat*10)/10,lon:Math.round(fix.lon*10)/10});
      if(seq!==generation||!Array.isArray(rows)||!fresh())return;
      offline=false;
      var keep=new Set();
      for(var r of rows){
        if(!Object.hasOwn(kinds,r.kind)||!Number.isFinite(r.lat)||!Number.isFinite(r.lon)||!(Date.parse(r.expires)>Date.now())||
           SSCore.dist([fix.lat,fix.lon],[r.lat,r.lon])>6000)continue;
        keep.add(r.id);
        if(markers.has(r.id)){markers.get(r.id).row=r;continue;}
        var button=document.createElement("button");
        button.className="road-report";button.textContent=kinds[r.kind][1];button.setAttribute("aria-label",kinds[r.kind][0]);
        button.onclick=(function(row){return function(e){e.stopPropagation();showReport(row);};})(r);
        markers.set(r.id,{row:r,marker:new maplibregl.Marker({element:button}).setLngLat([r.lon,r.lat]).addTo(map)});
      }
      for(var id of markers.keys())if(!keep.has(id))remove(id);
    }catch{
      if(seq!==generation)return;
      if(!offline)SSApp.toast("Близките сигнали временно са недостъпни.");
      offline=true;next=Date.now()+90000;
    }
  }
  function update(position){
    fix=position;
    if(!enabled.checked)return;
    refresh();
    for(var [id,item] of markers){
      var r=item.row;
      if(Date.parse(r.expires)<=Date.now()){remove(id);continue;}
      if(announced.has(id)||!fresh()||!Number.isFinite(fix.heading)||!(fix.speed>2)||document.hidden)continue;
      var a=[fix.lat,fix.lon],b=[r.lat,r.lon],distance=SSCore.dist(a,b);
      if(distance<30||distance>700||Math.cos((SSCore.bearing(a,b)-fix.heading)*Math.PI/180)<.85||
        (r.heading!=null&&Math.cos((r.heading-fix.heading)*Math.PI/180)<.5))continue;
      announced.add(id);
      SSApp.say("Сигнал за "+kinds[r.kind][0].toLowerCase()+" напред.",false,kinds[r.kind][2]+" reported ahead.");
    }
  }
  $("reportBtn").onclick=function(){
    if(pending||busy)return;
    $("reportTitle").textContent="Сигнализирай";$("reportVotes").hidden=true;$("reportTypes").hidden=false;panel.showModal();
  };
  $("reportClose").onclick=()=>panel.close();
  panel.onclick=e=>{if(e.target===panel)panel.close();};
  $("reportUndo").onclick=function(){cancel();SSApp.toast("Изпращането е отменено.");};
  for(var button of document.querySelectorAll("[data-report]")){
    button.onclick=e=>submit("add",e.currentTarget.dataset.report);
  }
  enabled.onchange=function(){clear();if(enabled.checked)refresh();};
  setInterval(function(){
    for(var [id,item] of markers)if(Date.parse(item.row.expires)<=Date.now())remove(id);
  },10000);
  window.SSReports={mount:m=>{map=m;},update,stop:function(){fix=null;cancel();clear();}};
})();
