// Слой „Истинска София“: центърът на града в обем върху картата. Изключен е, докато клиентът не го включи от Настройки.
// Данните се теглят само тогава и само когато картата е над центъра. Мерки в метри от началната точка.
(()=>{
"use strict";
const SUN=(()=>{const v=[.06,-.72,.70],n=Math.hypot(...v);return v.map(k=>k/n)})(); // както на самата снимка: слънцето е на юг
const FLOOR=3.2;
function buildMesh(D,cut){
 const V=[],I=[];let n=0;
 // място, посока, вид, основа, дължина по стената, дължина на стената, височина, етажи
 const put=(x,y,z,nx,ny,nz,kind,seed,u,len,h,fl)=>{V.push(x,y,z,nx,ny,nz,kind,seed,u,len,h,fl);return n++};
 const area=r=>r.reduce((t,p,i)=>{const q=r[(i+1)%r.length];return t+p[0]*q[1]-q[0]*p[1]},0)/2;
 const inside=(r,x,y)=>{let c=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[i],b=r[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])c=!c}return c};
 const clean=(r,ccw)=>{const o=r.filter((p,i)=>{const q=r[(i+1)%r.length];return Math.hypot(p[0]-q[0],p[1]-q[1])>.08});return area(o)>0===ccw?o:o.reverse()};
 const B=D.buildings.map(b=>({o:clean(b[0],true),holes:b[1].map(r=>clean(r,false)).filter(r=>r.length>2),h:b[2],lo:b[3],dome:b[4],win:b[6],tiled:b[7]})).filter(b=>b.o.length>2);
 const cell=new Map(),C=40;B.forEach((b,i)=>{const xs=b.o.map(p=>p[0]),ys=b.o.map(p=>p[1]);for(let x=Math.floor((Math.min(...xs)-1)/C);x<=Math.floor((Math.max(...xs)+1)/C);x++)for(let y=Math.floor((Math.min(...ys)-1)/C);y<=Math.floor((Math.max(...ys)+1)/C);y++){const k=x+','+y;(cell.get(k)||cell.set(k,[]).get(k)).push(i)}});
 const joined=(me,x,y)=>(cell.get(Math.floor(x/C)+','+Math.floor(y/C))||[]).some(i=>B[i]!==me&&B[i].h>=me.h-3.3&&B[i].lo<2&&inside(B[i].o,x,y));
 // външните ръбове: само те свалят покрива, общите калкани не
 const free=b=>{const S=[];for(const r of[b.o,...b.holes])for(let i=0;i<r.length;i++){const p=r[i],q=r[(i+1)%r.length],L=Math.hypot(q[0]-p[0],q[1]-p[1]),N=Math.max(1,Math.round(L/2)),nx=(q[1]-p[1])/L,ny=-(q[0]-p[0])/L;let st=null;
   for(let k=0;k<=N;k++){const f=(k+.5)/N,ok=k<N&&!joined(b,p[0]+(q[0]-p[0])*f+nx*.9,p[1]+(q[1]-p[1])*f+ny*.9);if(ok&&st===null)st=k;if(!ok&&st!==null){const g=t=>[p[0]+(q[0]-p[0])*t/N,p[1]+(q[1]-p[1])*t/N];S.push([g(st),g(k),nx,ny]);st=null}}}return S};
 const dist=(S,x,y)=>{let d=1e9,w=null;for(const s of S){const[a,b]=s,dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1))),e=Math.hypot(x-a[0]-dx*t,y-a[1]-dy*t);if(e<d-1e-6){d=e;w=s}}return[d,w]};
 const clip=(poly,ax,ay,c,keep)=>{const o=[];for(let i=0;i<poly.length;i++){const p=poly[i],q=poly[(i+1)%poly.length],a=(p[0]*ax+p[1]*ay-c)*keep,b=(q[0]*ax+q[1]*ay-c)*keep;if(a>=0)o.push(p);if(a>0!==b>0&&a!==b){const t=a/(a-b);o.push([p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t])}}return o};
 const quad=(a,b,c,d)=>I.push(a,b,c,a,c,d);
 const wall=(r,lo,top,seed,fl,foot)=>{for(let i=0;i<r.length;i++){const p=r[i],q=r[(i+1)%r.length],L=Math.hypot(q[0]-p[0],q[1]-p[1]),nx=(q[1]-p[1])/L,ny=-(q[0]-p[0])/L,N=typeof top==='function'?Math.max(1,Math.ceil(L/1.5)):1;let w=null;
   for(let k=0;k<=N;k++){const x=p[0]+(q[0]-p[0])*k/N,y=p[1]+(q[1]-p[1])*k/N,z=N>1||typeof top==='function'?top(x,y):top,v=[put(x,y,lo,nx,ny,0,2,seed,L*k/N,L,foot,fl),put(x,y,z,nx,ny,0,2,seed,L*k/N,L,foot,fl)];if(w)quad(w[0],v[0],v[1],w[1]);w=v}}};
 const shift=(r,d)=>r.map((p,i)=>{const a=r[(i+r.length-1)%r.length],b=r[(i+1)%r.length],l=Math.hypot(p[0]-a[0],p[1]-a[1]),m=Math.hypot(b[0]-p[0],b[1]-p[1]),n1=[(p[1]-a[1])/l,-(p[0]-a[0])/l],n2=[(b[1]-p[1])/m,-(b[0]-p[0])/m],k=Math.max(.45,1+n1[0]*n2[0]+n1[1]*n2[1]);return[p[0]+(n1[0]+n2[0])/k*d,p[1]+(n1[1]+n2[1])/k*d]});
 // корниз или борд: истинска издатина по ръба на покрива
 const rim=(r,z0,z1,out,back,seed)=>{const o=shift(r,out),c=shift(r,-back);for(let i=0;i<r.length;i++){const j=(i+1)%r.length,p=o[i],q=o[j],L=Math.hypot(q[0]-p[0],q[1]-p[1])||1,nx=(q[1]-p[1])/L,ny=-(q[0]-p[0])/L,g=(a,z,x,y,w)=>put(a[0],a[1],z,x,y,w,4,seed,0,L,0,0);
   quad(g(p,z0,nx,ny,0),g(q,z0,nx,ny,0),g(q,z1,nx,ny,0),g(p,z1,nx,ny,0));quad(g(p,z1,0,0,1),g(q,z1,0,0,1),g(c[j],z1,0,0,1),g(c[i],z1,0,0,1));quad(g(c[j],z0,-nx,-ny,0),g(c[i],z0,-nx,-ny,0),g(c[i],z1,-nx,-ny,0),g(c[j],z1,-nx,-ny,0));quad(g(r[i],z0,0,0,-1),g(r[j],z0,0,0,-1),g(q,z0,0,0,-1),g(p,z0,0,0,-1))}};
 B.forEach((b,bi)=>{const seed=(bi*.61803)%1,{o,holes,h,lo,dome}=b,fl=b.win===2?-1:b.win?Math.max(1,Math.round((h-lo)/FLOOR)):0,top=h-dome,pts=[o,...holes].flat(),ix=[];let c=o.length;for(const r of holes){ix.push(c);c+=r.length}
  const tri=cut(pts.flat(),ix),S=b.tiled?free(b):[];
  if(S.length){
   const SLOPE=b.tiled===2?.34:.62,lim=b.tiled===2?3:4.6,z=(x,y)=>h+Math.min(lim,dist(S,x,y)[0]*SLOPE);
   for(const r of[o,...holes])wall(r,lo,z,seed,fl,lo);
   let best=0,ang=0;o.forEach((p,i)=>{const q=o[(i+1)%o.length],L=Math.hypot(q[0]-p[0],q[1]-p[1]);if(L>best){best=L;ang=Math.atan2(q[1]-p[1],q[0]-p[0])}});
   const ca=Math.cos(ang),sa=Math.sin(ang),far=Math.hypot(...o[0]),G=far>520?7:far>300?4.5:2.6;
   for(let t=0;t<tri.length;t+=3){const T=[pts[tri[t]],pts[tri[t+1]],pts[tri[t+2]]],a=T.map(p=>p[0]*ca+p[1]*sa),e=T.map(p=>-p[0]*sa+p[1]*ca);
    for(let i=Math.floor(Math.min(...a)/G);i*G<Math.max(...a);i++){let P=clip(clip(T,ca,sa,i*G,1),ca,sa,(i+1)*G,-1);if(P.length<3)continue;
     for(let j=Math.floor(Math.min(...e)/G);j*G<Math.max(...e);j++){const Q=clip(clip(P,-sa,ca,j*G,1),-sa,ca,(j+1)*G,-1);if(Q.length<3)continue;
      const mx=Q.reduce((t,p)=>t+p[0],0)/Q.length,my=Q.reduce((t,p)=>t+p[1],0)/Q.length,[d,w]=dist(S,mx,my),flat=d*SLOPE>=lim||!w,k=Math.hypot(1,SLOPE),N=flat?[0,0,1]:[w[2]*SLOPE/k,w[3]*SLOPE/k,1/k],at=Q.map(p=>put(p[0],p[1],z(...p),...N,1,seed,0,0,0,0));
      for(let m=1;m<at.length-1;m++)I.push(at[0],at[m],at[m+1])}}}
   rim(o,h-.35,h+.06,.5,0,seed);
  }else{
   if(top>lo)for(const r of[o,...holes])wall(r,lo,top,seed,fl,lo);
   if(dome){const cx=o.reduce((t,p)=>t+p[0],0)/o.length,cy=o.reduce((t,p)=>t+p[1],0)/o.length,N=10;let was;
    for(let j=0;j<=N;j++){const t=j/N*Math.PI/2,f=Math.cos(t),row=o.map(p=>{const x=p[0]-cx,y=p[1]-cy,l=Math.hypot(x,y)||1;return put(cx+x*f,cy+y*f,top+dome*Math.sin(t),x/l*f,y/l*f,Math.sin(t),1,seed,0,0,0,0)});if(was)row.forEach((v,i)=>{const k=(i+1)%row.length;quad(was[i],was[k],row[k],v)});was=row}
   }else{const at=n;for(const p of pts)put(p[0],p[1],h,0,0,1,1,seed,0,0,0,0);for(const t of tri)I.push(at+t)}
   if(h-lo>3.2&&Math.hypot(...o[0])<620)rim(o,top-.3,top+(dome?0:.55),.22,dome?0:.25,seed);
  }});
 return{V:new Float32Array(V),I:new Uint32Array(I)};
}
// лист 5x4 с рисунките на знаците
function signAtlas(){
 const C=document.createElement('canvas');C.width=640;C.height=512;const g=C.getContext('2d'),R='#c8102e',B='#0b4ea2',W='#fff',K='#111';
 const poly=(p,f)=>{g.beginPath();p.forEach(([x,y])=>g.lineTo(x,y));g.closePath();g.fillStyle=f;g.fill()},disc=(r,f)=>{g.beginPath();g.arc(64,64,r,0,7);g.fillStyle=f;g.fill()},box=(x,y,w,h,f)=>{g.fillStyle=f;g.fillRect(x,y,w,h)},txt=(t,s,f,y=67)=>{g.font=`700 ${s}px Arial,sans-serif`;g.textAlign='center';g.textBaseline='middle';g.fillStyle=f;g.fillText(t,64,y)};
 const up=f=>{box(56,52,16,50,f);poly([[64,20],[92,56],[36,56]],f)},side=(s,f)=>{g.save();if(s<0){g.translate(128,0);g.scale(-1,1)}box(40,52,14,46,f);box(40,52,36,14,f);poly([[74,34],[104,59],[74,84]],f);g.restore()},ring=()=>{disc(62,R);disc(47,W)},slash=()=>{g.save();g.translate(64,64);g.rotate(Math.PI/4);box(-50,-6,100,12,R);g.restore()};
 const S=[()=>{const o=r=>[...Array(8)].map((_,i)=>[64+r*Math.cos((i+.5)*Math.PI/4),64+r*Math.sin((i+.5)*Math.PI/4)]);poly(o(66),W);poly(o(61),R);txt('STOP',38,W)},
  ()=>{poly([[2,10],[126,10],[64,120]],R);poly([[28,25],[100,25],[64,89]],W)},
  ()=>{box(3,3,122,122,B);poly([[64,14],[114,106],[14,106]],W);g.strokeStyle=K;g.lineWidth=8;g.lineCap='round';for(const l of[[[64,52],[62,72],[50,94]],[[62,72],[74,94]],[[64,56],[78,68]],[[64,56],[50,68]]]){g.beginPath();l.forEach(([x,y])=>g.lineTo(x,y));g.stroke()}g.beginPath();g.arc(65,42,6,0,7);g.fillStyle=K;g.fill()},
  ()=>{box(3,3,122,122,B);up(W)},()=>{disc(62,R);box(20,52,88,24,W)},
  ()=>{ring();side(-1,K);slash()},()=>{ring();side(1,K);slash()},
  ()=>{disc(62,B);up(W)},()=>{disc(62,B);side(1,W)},()=>{disc(62,B);side(-1,W)},
  ()=>{disc(62,B);for(let i=0;i<3;i++){g.save();g.translate(64,64);g.rotate(i*Math.PI*2/3);g.beginPath();g.arc(0,0,32,-.1,-1.35,true);g.strokeStyle=W;g.lineWidth=11;g.lineCap='butt';g.stroke();g.rotate(-1.35);poly([[18,2],[46,2],[32,-20]],W);g.restore()}},
  ...[10,20,30,40,60,80].map(v=>()=>{ring();txt(v,58,K)}),
  ()=>{box(3,3,122,122,K);box(6,6,116,116,W);g.save();g.translate(64,50);g.scale(.66,.66);g.translate(-64,-64);ring();txt(30,58,K);g.restore();txt('ЗОНА',28,K,108)}];
 S.forEach((f,i)=>{g.save();g.translate(i%5*128,(i/5|0)*128);g.beginPath();g.rect(0,0,128,128);g.clip();f();g.restore()});return C;
}
const VS=`#version 300 es
in vec3 p,n;in vec2 k;in vec4 a;uniform mat4 m;out vec3 w,N;out vec2 K;out vec4 A;void main(){w=p;N=n;K=k;A=a;gl_Position=m*vec4(w,1.);}`;
const SHADE=`uniform highp sampler2DShadow sm;uniform mat4 sv;
float lit(vec3 p){vec4 q=sv*vec4(p,1.);vec3 s=q.xyz*.5+.5;if(any(lessThan(s,vec3(0.)))||any(greaterThan(s,vec3(1.))))return 1.;float t=0.;for(int i=0;i<4;i++)t+=texture(sm,vec3(s.xy+(vec2(i&1,i>>1)-.5)/2600.,s.z-.0007));return t*.25;}
const vec3 SUNC=vec3(1.14,1.08,.97),SKY=vec3(.60,.64,.70);
vec3 air(vec3 q,float d){return mix(q,vec3(.78,.84,.89),.62*(1.-exp(-max(0.,d-250.)/1500.)));}`;
const FS=`#version 300 es
precision highp float;in vec3 w,N;in vec2 K;in vec4 A;uniform sampler2D near,far,atl;uniform vec3 b0,b1,eye,sun;uniform vec3 dim;out vec4 o;
${SHADE}
float h1(vec2 p){p=fract(p*vec2(.1031,.1130));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*17.3);}
vec3 photo(vec2 x){vec2 u=(x-b0.xy)/b0.z,v=(x-b1.xy)/b1.z;vec3 f=texture(far,vec2(v.x,1.-v.y)).rgb,n=texture(near,vec2(u.x,1.-u.y)).rgb;vec2 e=min(u,1.-u);return mix(f,n,smoothstep(0.,.015,min(e.x,e.y)));}
vec3 tone(vec3 q){return clamp((q-.03)*1.2,0.,1.);}
void main(){vec3 n=normalize(N),v=w-eye;float dist=length(v);vec3 q;
if(K.x<.5){q=tone(photo(w.xy));float s=lit(w),g=dot(q,vec3(.33));q*=mix(min(1.,.25/max(g,.01)),1.,s);}
else if(K.x<1.5){q=tone(photo(w.xy));float s=lit(w+n*.25);float l=max(0.,dot(n,sun));q*=.60+.55*l*mix(.25,1.,s);}
else if(K.x>6.5){vec4 c=texture(atl,A.xy);if(c.a<.5)discard;q=(dot(n,eye-w)<0.?vec3(.5,.52,.54):c.rgb)*(SKY*.95+SUNC*.5*mix(.5,1.,lit(w+n*.2)));}
else if(K.x>5.5){q=A.w>.5?A.rgb:A.rgb*(SKY*.9+SUNC*max(0.,dot(n,sun))*lit(w+n*.2));}
else{
 vec3 base=K.y<.22?vec3(.80,.76,.68):K.y<.45?vec3(.74,.73,.70):K.y<.65?vec3(.82,.79,.74):K.y<.82?vec3(.76,.70,.61):vec3(.70,.69,.68);
 float g=h1(floor(w.xy*3.)+floor(w.z*3.));base*=.97+.05*g;
 float z=w.z-A.z,s=lit(w+n*.3),l=max(0.,dot(n,sun));float ao=K.x>3.5?1.:mix(.62,1.,smoothstep(0.,6.,z));
 vec3 L=SUNC*l*s+SKY*(.62+.38*max(0.,n.z))*ao;q=base*L;if(K.x>3.5)q*=.84;
 float bays=floor(A.y/3.1);
 if(K.x<2.5&&A.w>.5&&bays>.5){
  float bw=A.y/bays;vec2 c=vec2(A.x/bw,z/3.2),id=floor(c);
  if(id.y<A.w&&id.y>=0.){
   vec2 f=(c-id)*vec2(bw,3.2);float ww=K.y<.5?1.3:1.75,y0=.85,y1=K.y<.35?2.75:2.45;
   vec2 lo=vec2(bw*.5-ww*.5,y0),hi=vec2(bw*.5+ww*.5,y1);float px=max(fwidth(A.x),fwidth(w.z));
   float show=1.-smoothstep(.34,.95,px);
   vec2 T=vec2(-n.y,n.x);vec3 d=normalize(v);float into=max(.06,-dot(d,n));vec2 slide=vec2(dot(d.xy,T),d.z)/into;const float DEEP=.32;
   vec2 in_=step(lo,f)*step(f,hi);vec3 win=q;
   if(in_.x*in_.y>.5){vec2 b=f+slide*DEEP;
    if(b.x<lo.x||b.x>hi.x)win=base*(SKY*.55*ao+SUNC*.25*l*s);
    else if(b.y<lo.y)win=base*(SKY*.8+SUNC*max(0.,sun.z)*.55*s);
    else if(b.y>hi.y)win=base*SKY*.34;
    else{float r=h1(id+floor(K.y*977.));vec2 m=(b-lo)/(hi-lo);vec3 rf=reflect(d,n);vec3 sky=mix(vec3(.30,.34,.38),vec3(.62,.73,.85),smoothstep(-.1,.55,rf.z));float fr=.34+.5*pow(1.-into,3.);
     vec3 room=mix(vec3(.15,.17,.20),vec3(.30,.28,.26),r*m.y);if(r>.45&&(m.x<.24||m.x>.76))room=vec3(.52,.50,.46);if(r>.86&&m.y>.45)room=vec3(.60,.57,.52);
     win=mix(room*(.6+.5*l*s),sky,fr);float e=min(min(m.x,1.-m.x)*ww,min(m.y,1.-m.y)*(y1-y0));
     if(e<.07||abs(m.x-.5)*ww<.04)win=vec3(.80)*(SUNC*l*s*.7+SKY*.7);
     vec2 sh=b-vec2(dot(sun.xy,T),sun.z)/max(.15,l)*-DEEP;if(l>.02&&(sh.y>hi.y||sh.x<lo.x||sh.x>hi.x))win*=.62;}
   }else if(f.x>lo.x-.12&&f.x<hi.x+.12&&f.y>lo.y-.14&&f.y<lo.y)win=q*1.13;
   else if(f.x>lo.x-.1&&f.x<hi.x+.1&&f.y<lo.y-.14&&f.y>lo.y-.34)win=q*.80;
   else if(f.y<.1&&id.y>.5)win=q*.9;
   vec3 mean=mix(q,vec3(.36,.39,.43)*(.75+.35*l*s),ww*(y1-y0)/(bw*3.2)*(.72+.28*smoothstep(.1,.25,min(min(f.x-lo.x,hi.x-f.x),min(f.y-lo.y,hi.y-f.y))))*mix(1.,.0,0.));q=mix(mean,win,show);
  }}
if(K.x<2.5&&A.w<-.5){base=vec3(.86,.82,.74);float row=fract(w.z/1.1);base*=row<.16?.90:1.;q=base*L;float H=A.y>0.?A.y:1.,nb=max(1.,floor(H/3.)),bw=H/nb,x=(fract(A.x/bw)-.5)*bw,y=mod(z-1.6,6.),pw=min(.62,bw*.27);
  float top=3.4+sqrt(max(0.,pw*pw-x*x)),px=max(fwidth(A.x),fwidth(w.z));bool in_=abs(x)<pw&&y>0.&&y<top&&z>1.6&&bw>1.1;bool fr=abs(x)<pw+.2&&y>-.2&&y<3.4+sqrt(max(0.,(pw+.2)*(pw+.2)-x*x));
  vec3 g=in_?vec3(.17,.19,.22)*(.8+.5*l*s):fr?q*1.10:q;q=mix(g,q*.86,smoothstep(.34,.95,px));}
}
q=air(q,dist);if(K.x<5.5||K.x>6.5||A.w<.5)q*=dim;o=vec4(q,1.);}`;
// корона: обемно тяло, което взема цвета си от снимката точно над него
const TV=`#version 300 es
in vec3 c;in vec4 i;in vec4 j;uniform mat4 m;out vec3 P,Q,N;out vec4 J;flat out float S;
void main(){S=fract(i.x*.371+i.y*.733);float r=i.w*.5,h=i.z;bool con=j.w>.5/255.;vec3 d=c;vec3 p;
if(c.z<-1.5){p=vec3(c.xy*.16*clamp(r/3.,.6,1.8),(c.z+3.)*h*.5);N=vec3(c.xy,0.);J=vec4(.30,.25,.20,1.);Q=vec3(0.);}
else{float a=S*40.;float k=1.02+.17*sin(d.x*4.7+a)*cos(d.z*3.+a)+.16*sin(d.y*5.3+a*1.7)+.11*sin(d.z*6.1+d.x*3.+a*2.3);float base=con?h*.10:max(h*.20,min(1.6,h*.3)),rv=(h-base)*.5;
if(con){float t=(d.z+1.)*.5;p=vec3(normalize(d.xy+1e-4)*r*(1.-t)*1.05*step(.001,1.-t),base+t*(h-base));N=vec3(normalize(d.xy+1e-4),.5);}
else{p=vec3(d.xy*r*k*(d.z<0.?1.-.15*d.z*d.z:1.),base+rv+d.z*rv*(.9+.1*k));N=normalize(vec3(d.xy/r,d.z/rv));}J=vec4(j.rgb,0.);Q=d;}
P=vec3(i.xy,0.)+p;gl_Position=m*vec4(P,1.);}`;
const TF=`#version 300 es
precision highp float;in vec3 P,Q,N;in vec4 J;flat in float S;uniform sampler2D near,far;uniform vec3 b0,b1,eye,sun;uniform float only;uniform vec3 dim;out vec4 o;
${SHADE}
float h3(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float ns(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
void main(){vec3 v=P-eye;float dist=length(v);vec3 n=normalize(N);
if(J.a>.5){if(only>.5){o=vec4(1.);return;}o=vec4(air(J.rgb*(.55+.5*lit(P+n*.3)),dist)*dim,1.);return;}
float fine=1.-smoothstep(120.,420.,dist),a=ns(P*1.1),b=fine>.02?ns(P*3.6):.5,c=fine>.02?ns(P*9.):.5,e=abs(dot(n,normalize(v)));
if(only<.5&&fine>.02){float cut=a*.45+b*.35+c*.2;if(cut>mix(1.,.36+e*.62,fine))discard;}if(only>.5){o=vec4(1.);return;}
n=normalize(n+(vec3(b,1.-a,a)-.5)*1.5);vec3 q=J.rgb*(.86+.28*fract(S*7.3))*mix(.9,1.12,a);q=max(q-vec3(.035,.045,.105),0.)*1.12;q=mix(vec3(dot(q,vec3(.33))),q,1.12);
float l=max(0.,dot(n,sun)),s=lit(P+normalize(N)*.9+sun*1.2);q*=.50+.34*clamp(Q.z*.5+.5,0.,1.)+.62*l*s;q*=mix(.66+.68*a,(.55+.5*a+.3*b+.5*c*c),fine);o=vec4(air(q,dist)*dim,1.);}`;
const ball=(W,H,trunk)=>{const v=[],x=[];for(let j=0;j<=H;j++)for(let i=0;i<=W;i++){const t=j/H*Math.PI,a=(i+(j&1)*.5)/W*2*Math.PI;v.push(Math.sin(t)*Math.cos(a),Math.sin(t)*Math.sin(a),Math.cos(t))}
 for(let j=0;j<H;j++)for(let i=0;i<W;i++){const a=j*(W+1)+i,b=a+W+1;if(j)x.push(a,b,a+1);if(j<H-1)x.push(a+1,b,b+1)}
 if(trunk){const o=v.length/3;for(let i=0;i<4;i++){const a=i*Math.PI/2;v.push(Math.cos(a),Math.sin(a),-3,Math.cos(a),Math.sin(a),-2)}for(let i=0;i<4;i++){const a=o+i*2,b=o+(i+1)%4*2;x.push(a,b,b+1,a,b+1,a+1)}}return[new Float32Array(v),new Uint16Array(x)]};
const mul=(a,b)=>{const o=new Float64Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]*b[c*4+k];return o};
function buildCity(D,trees,cut){
 // близо до пътя короните са по-подробни
 const close=t=>D.route.some(p=>Math.hypot(p[0]-t[0],p[1]-t[1])<100),sets=[trees.filter(close),trees.filter(t=>!close(t))];
 const M=buildMesh(D,cut),pos=[],idx=[];let c=M.V.length/12;
 const flat=(x,y,z,k,a=0,b=0)=>{pos.push(x,y,z,0,0,1,k,0,a,b,0,0);return c++};
 {const[l,b,s]=D.boxes[1],g=[flat(l,b,0,0),flat(l+s,b,0,0),flat(l+s,b+s,0,0),flat(l,b+s,0,0)];idx.push(g[0],g[1],g[2],g[0],g[2],g[3])}
 // светофари: стълб, при три и повече ленти и рамо над платното; трите лампи се виждат винаги
 const sidx=[];for(const[X,Y,ux,uy,arm]of D.signals){
  const rx=uy,ry=-ux,put=(r,f,z,n,q,e)=>{pos.push(X+rx*r+ux*f,Y+ry*r+uy*f,z,...n,6,0,...q,e);return c++};
  const box=(r0,r1,f0,f1,z0,z1,q)=>{for(const[n,Q]of[[[-ux,-uy,0],[[r0,f0,z0],[r1,f0,z0],[r1,f0,z1],[r0,f0,z1]]],[[ux,uy,0],[[r0,f1,z0],[r1,f1,z0],[r1,f1,z1],[r0,f1,z1]]],[[-rx,-ry,0],[[r0,f0,z0],[r0,f1,z0],[r0,f1,z1],[r0,f0,z1]]],[[rx,ry,0],[[r1,f0,z0],[r1,f1,z0],[r1,f1,z1],[r1,f0,z1]]],[[0,0,1],[[r0,f0,z1],[r1,f0,z1],[r1,f1,z1],[r0,f1,z1]]]]){const v=Q.map(p=>put(...p,n,q,0));sidx.push(v[0],v[1],v[2],v[0],v[2],v[3])}};
  const disc=(r,h,f,R0,q)=>{const n=[-ux,-uy,0],o=put(r,f,h,n,q,1),R=[...Array(10)].map((_,k)=>put(r+R0*Math.cos(k*Math.PI/5),f,h+R0*Math.sin(k*Math.PI/5),n,q,1));R.forEach((v,k)=>sidx.push(o,v,R[(k+1)%10]))};
  const head=(r,z)=>{box(r-.62,r+.62,-.02,.02,z-.17,z+2.87,[.92,.92,.9]);box(r-.48,r+.48,-.4,.3,z,z+2.7,[.07,.08,.09]);[[.1,.85,.35],[1,.75,.1],[.95,.16,.12]].forEach((q,i)=>disc(r,z+.48+i*.87,-.43,.34,q))};
  const g=[.42,.44,.46];
  if(arm<0){box(-.08,.08,.18,.34,0,3.7,g);box(-.35,.35,-.25,.2,2.3,3.7,[.07,.08,.09]);disc(0,3.35,-.28,.26,[.95,.16,.12]);disc(0,2.66,-.28,.26,[.1,.85,.35]);continue}
  box(-.11,.11,.3,.52,0,arm?7.4:5.4,g);head(0,2.9);if(arm){box(-arm,0,.32,.5,7.2,7.4,g);head(-arm,4.9)}}
 // пътни знаци: стълб и табели от общ лист с рисунки, обърнати към водача
 for(const[X,Y,ux,uy,ks]of D.signs){
  const rx=uy,ry=-ux,top=2.4+ks.length*1.55,add=(r,f,z,n,k,a)=>{pos.push(X+rx*r+ux*f,Y+ry*r+uy*f,z,...n,k,0,...a);return c++},quad=v=>sidx.push(v[0],v[1],v[2],v[0],v[2],v[3]),g=[.5,.52,.54,0];
  quad([[-.06,0],[.06,0],[.06,top],[-.06,top]].map(([r,z])=>add(r,.05,z,[-ux,-uy,0],6,g)));quad([[-.06,0],[.06,0],[.06,top],[-.06,top]].map(([r,z])=>add(0,.05+r,z,[rx,ry,0],6,g)));
  ks.forEach((k,j)=>{const z=top-1.5-j*1.55,u=k%5/5,v=(k/5|0)/4;quad([[-.75,0,0,1],[.75,0,1,1],[.75,1.5,1,0],[-.75,1.5,0,0]].map(([r,h,s,t])=>add(r,-.03,z+h,[-ux,-uy,0],7,[u+s/5,v+t/4,0,0])))})}
 const all=new Float32Array(M.V.length+pos.length);all.set(M.V);all.set(pos,M.V.length);
 const ind=new Uint32Array(M.I.length+sidx.length+idx.length);ind.set(M.I);ind.set(sidx,M.I.length);ind.set(idx,M.I.length+sidx.length);
 return{all,ind,solid:M.I.length+sidx.length,sets};
}
function cityLayer({boxes,mesh,near,far,O,K,state}){
 const{all,ind,solid,sets}=mesh,D={boxes};
 const SIZE=Math.min(4096,innerWidth<700?2048:4096),R=640,sun=SUN;
 // камерата на слънцето
 const sx=(()=>{const n=Math.hypot(sun[0],sun[1]);return[-sun[1]/n,sun[0]/n,0]})(),sy=[sun[1]*sx[2]-sun[2]*sx[1],sun[2]*sx[0]-sun[0]*sx[2],sun[0]*sx[1]-sun[1]*sx[0]],far2=900;
 const sv=new Float32Array([sx[0]/R,sy[0]/R,-sun[0]/far2,0,sx[1]/R,sy[1]/R,-sun[1]/far2,0,sx[2]/R,sy[2]/R,-sun[2]/far2,0,0,0,0,1]);
 return{
 init(gl){
  if(this.gl===gl)return;
  const own=this.own=[],keep=kind=>{const v=gl['create'+kind]();own.push([kind,v]);return v};
  const sh=(t,s)=>{const x=gl.createShader(t);gl.shaderSource(x,s);gl.compileShader(x);if(!gl.getShaderParameter(x,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(x));return x};
  const prog=(v,f)=>{const P=keep('Program');gl.attachShader(P,sh(gl.VERTEX_SHADER,v));gl.attachShader(P,sh(gl.FRAGMENT_SHADER,f));gl.linkProgram(P);if(!gl.getProgramParameter(P,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(P));const u={};return{P,u:n=>u[n]??=gl.getUniformLocation(P,n),a:n=>gl.getAttribLocation(P,n)}};
  const A=this.A=prog(VS,FS),T=this.T=prog(TV,TF),buf=(t,d)=>{const b=keep('Buffer');gl.bindBuffer(t,b);gl.bufferData(t,d,gl.STATIC_DRAW)};
  const at=(P,n,c,st,o,type=gl.FLOAT,norm=false,div=0)=>{const i=P.a(n);if(i<0)return;gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,c,type,norm,st,o);gl.vertexAttribDivisor(i,div)};
  this.solid=solid;this.n=ind.length;this.gl=gl;
  this.va=keep('VertexArray');gl.bindVertexArray(this.va);buf(gl.ARRAY_BUFFER,all);buf(gl.ELEMENT_ARRAY_BUFFER,ind);at(A,'p',3,48,0);at(A,'n',3,48,12);at(A,'k',2,48,24);at(A,'a',4,48,32);
  this.vt=sets.map((set,q)=>{const[v,x]=q?ball(6,3,false):ball(9,6,true),va=keep('VertexArray');gl.bindVertexArray(va);buf(gl.ARRAY_BUFFER,v);at(T,'c',3,12,0);buf(gl.ELEMENT_ARRAY_BUFFER,x);
   const B=new ArrayBuffer(set.length*20),F=new Float32Array(B),E=new Uint8Array(B);set.forEach((t,i)=>{F.set([t[0],t[1],t[2],t[3]],i*5);E.set([t[5],t[6],t[7],t[4]?1:0],i*20+16)});
   buf(gl.ARRAY_BUFFER,E);at(T,'i',4,20,0,gl.FLOAT,false,1);at(T,'j',4,20,16,gl.UNSIGNED_BYTE,true,1);gl.bindVertexArray(null);return[va,x.length,set.length]});
  const an=gl.getExtension('EXT_texture_filter_anisotropic');gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  this.X=[near,far].map(im=>{const t=keep('Texture');gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,im);gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);for(const w of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,w,gl.CLAMP_TO_EDGE);if(an)gl.texParameterf(gl.TEXTURE_2D,an.TEXTURE_MAX_ANISOTROPY_EXT,8);return t});
  {const t=this.atl=keep('Texture');gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,signAtlas());gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);if(an)gl.texParameterf(gl.TEXTURE_2D,an.TEXTURE_MAX_ANISOTROPY_EXT,8)}
  const sm=this.sm=keep('Texture');gl.bindTexture(gl.TEXTURE_2D,sm);gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT24,SIZE,SIZE);for(const f of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,f,gl.LINEAR);for(const w of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,w,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);gl.bindTexture(gl.TEXTURE_2D,null);
  this.fb=keep('Framebuffer');this.ready=null},
 set(gl,P,m,eye){gl.useProgram(P.P);gl.uniformMatrix4fv(P.u('m'),false,m);gl.uniformMatrix4fv(P.u('sv'),false,sv);gl.uniform3f(P.u('eye'),...eye);gl.uniform3f(P.u('sun'),...sun);gl.uniform3f(P.u('dim'),...(state.dark?[.34,.40,.56]:[1,1,1]));gl.uniform1i(P.u('sm'),2);gl.uniform1i(P.u('near'),0);gl.uniform1i(P.u('far'),1);gl.uniform1i(P.u('atl'),3);gl.uniform3f(P.u('b0'),...D.boxes[0]);gl.uniform3f(P.u('b1'),...D.boxes[1])},
 // what: 0 земята, 1 сгради, дървета, светофари и знаци, 2 сенките им
 draw(gl,m,eye,what){
  const A=this.A,T=this.T;this.set(gl,A,m,eye);gl.bindVertexArray(this.va);
  if(!what)gl.drawElements(gl.TRIANGLES,this.n-this.solid,gl.UNSIGNED_INT,this.solid*4);
  else{gl.drawElements(gl.TRIANGLES,this.solid,gl.UNSIGNED_INT,0);this.set(gl,T,m,eye);gl.uniform1f(T.u('only'),what===2?1:0);for(const[va,c,k]of this.vt){gl.bindVertexArray(va);gl.drawElementsInstanced(gl.TRIANGLES,c,gl.UNSIGNED_SHORT,0,k)}}
  gl.bindVertexArray(null)},
 bind(gl,shadow){const b=(i,t,x)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(t,x)};b(0,gl.TEXTURE_2D,this.X[0]);b(1,gl.TEXTURE_2D,this.X[1]);b(2,gl.TEXTURE_2D,shadow?this.sm:null);b(3,gl.TEXTURE_2D,this.atl);for(let i=0;i<4;i++)gl.bindSampler(i,null)},
 common(gl){gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.disable(gl.STENCIL_TEST)},
 // сенките не се менят, затова се смятат веднъж
 prerender(gl){if(this.ready)return;this.ready=true;gl.bindFramebuffer(gl.FRAMEBUFFER,this.fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,this.sm,0);gl.drawBuffers([gl.NONE]);gl.viewport(0,0,SIZE,SIZE);this.common(gl);gl.disable(gl.SCISSOR_TEST);gl.depthRange(0,1);gl.clearDepth(1);gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1.5,2);this.bind(gl,false);this.draw(gl,sv,[0,0,1],2);gl.disable(gl.POLYGON_OFFSET_FILL)},
 // земята се рисува под маршрута, сградите над него: два слоя на картата с общи данни
 render(gl,a,what){const g=a.defaultProjectionData?.mainMatrix||a,m=mul(g,[K,0,0,0,0,-K,0,0,0,0,K,0,O.x,O.y,0,1]);
  // окото: точката, за която x, y и w на матрицата са нула
  const rw=[0,1,3].map(r=>[m[r],m[4+r],m[8+r],-m[12+r]]),det=(a,b,c)=>a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]),d=det(...rw),eye=[0,1,2].map(k=>det(...rw.map(r=>r.slice(0,3).map((v,i)=>i===k?r[3]:v)))/d);
  this.common(gl);this.bind(gl,true);if(!what)gl.disable(gl.DEPTH_TEST);this.draw(gl,new Float32Array(m),eye,what)},
 free(){const gl=this.gl;this.gl=null;if(gl&&!gl.isContextLost())for(const[kind,v]of this.own)gl['delete'+kind](v)}};
}

if(typeof document==='undefined'){ // worker: обемите се смятат встрани, за да не спира картата
 self.onmessage=async e=>{try{
  importScripts(e.data.earcut);const json=u=>fetch(u).then(r=>{if(!r.ok)throw Error(r.status);return r.json()}),[D,trees]=await Promise.all([json(e.data.city),json(e.data.trees)]);
  const made=buildCity(D,trees,self.earcut.default||self.earcut);postMessage({...made,boxes:D.boxes},[made.all.buffer,made.ind.buffer]);
 }catch(x){postMessage({error:String(x)})}};
 return;
}
const HASH='?v=1a9a0de23b97',ORIGIN=[23.3345, 42.6935],BOX=[-861.18, -1006.87, 1797.78],NEAR=15.5;
window.SSSofia=(map,isDark,say)=>{
 const M=maplibregl.MercatorCoordinate,O=M.fromLngLat(ORIGIN),K=O.meterInMercatorCoordinateUnits(),state={dark:false};
 const ll=(x,y)=>new M(O.x+x*K,O.y-y*K).toLngLat().toArray(),[l,b,s]=BOX,area={type:'Polygon',coordinates:[[ll(l,b),ll(l+s,b),ll(l+s,b+s),ll(l,b+s),ll(l,b)]]};
 const here=document.getElementById('sofiaCity').href,url=f=>new URL('lib/'+f,here).href;
 let on=false,active=false,city=null,loading=0,failed=0,times=[],slow=0,filter;
 // колко метра има от средата на картата до района
 const away=()=>{const c=M.fromLngLat(map.getCenter()),x=(c.x-O.x)/K,y=(O.y-c.y)/K;return Math.hypot(Math.max(l-x,x-l-s,0),Math.max(b-y,y-b-s,0))};
 const layer=(id,what)=>({id,type:'custom',renderingMode:'3d',onAdd(m,gl){city.init(gl)},prerender(gl){city.prerender(gl)},render(gl,a){city.render(gl,a,what)}});
 function show(next){
  const plain=map.getLayer('building-3d'),list=map.getStyle().layers;
  if(next===active||!plain||next&&!map.getLayer('secs-up'))return;
  active=next;times=[];
  for(const id of['sofia-ground','sofia-objects','sofia-known'])if(map.getLayer(id))map.removeLayer(id);
  if(!next){map.setFilter('building-3d',filter);return}
  const at=list.findIndex(v=>v.id==='building-3d'),inside=['==',['distance',area],0];filter=list[at].filter;
  map.addLayer(layer('sofia-ground',0),'secs-up');
  // прозрачно копие на сградите от картата: по тях приложението познава населеното място
  map.addLayer({id:'sofia-known',type:'fill',source:plain.source,'source-layer':'building',minzoom:14,filter:inside,paint:{'fill-opacity':0}},'building-3d');
  map.addLayer(layer('sofia-objects',1),list[at+1]&&list[at+1].id);
  map.setFilter('building-3d',['all',...(filter?[filter]:[]),['!',inside]]);
 }
 async function load(){
  const turn=++loading,picture=f=>fetch(url('sofia/'+f+HASH)).then(r=>{if(!r.ok)throw Error(r.status);return r.blob()}).then(v=>createImageBitmap(v));
  let worker;say('Зареждам 3D изгледа на София…');
  try{
   const mesh=new Promise((done,fail)=>{worker=new Worker(here);worker.onmessage=e=>e.data.error?fail(Error(e.data.error)):done(e.data);worker.onerror=()=>fail(Error('worker'));
    worker.postMessage({earcut:url('earcut-3.0.2.min.js'),city:url('sofia/city.json'+HASH),trees:url('sofia/trees.json'+HASH)})});
   const[made,near,far]=await Promise.all([mesh,picture('near.webp'),picture('far.webp')]);
   if(turn!==loading)return;
   city=cityLayer({boxes:made.boxes,mesh:made,near,far,O,K,state});
  }catch(e){if(turn===loading){failed=Date.now();say('3D изгледът на София не се зареди. Провери интернета.')}}
  finally{worker?.terminate();if(turn===loading)loading=0}
  update();
 }
 function drop(){loading=0;show(false);if(city){city.free();city=null}}
 function update(){
  const d=on?away():Infinity;
  if(d>4000){if(city||loading)drop();return}
  const want=d<700&&map.getZoom()>=NEAR&&map.getPitch()>25;
  if(want&&!city){if(!loading&&Date.now()-failed>30000)load();return}
  show(!!want);
 }
 function set(next){on=next;slow=failed=0;state.dark=isDark();if(on)update();else drop()}
 let checked=0;
 map.on('style.load',()=>{active=false;state.dark=isDark();if(on)update()});
 map.on('move',()=>{if(on&&performance.now()-checked>250){checked=performance.now();update()}});
 map.on('moveend',()=>{if(on)update()});
 map.getCanvas().addEventListener('webglcontextlost',()=>{if(city)city.gl=null;active=false});
 // Под 15 кадъра в секунда два пъти по 6 секунди движение: обикновеният изглед се връща до следващото включване.
 map.on('render',()=>{
  if(!active||!map.isMoving())return;
  const began=document.timeline.currentTime;
  requestAnimationFrame(next=>{
   if(!active||document.hidden)return;
   times.push(next-began);if(times.reduce((a,v)=>a+v,0)<6000)return;
   const typical=times.sort((a,v)=>a-v)[times.length>>1];times=[];slow=typical>66?slow+1:0;
   if(slow>1){set(false);say('3D изгледът на София е бавен на този телефон. Спрян е до следващото пускане.')}
  })});
 return{set,active:()=>active};
};
})();
