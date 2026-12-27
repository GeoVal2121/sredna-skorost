// Wind, rain and snow on a canvas of their own above the map. Redrawing a city in 3D takes a phone far longer
// than drawing the air, so the air moves without redrawing the map. weather-zones.js hands over the forecast.
(function(root){
  'use strict';
  const EARTH=40075016.7,CELLS=32,GUSTS=45,STRANDS=16,STEPS=36,DROPS=4200;
  const still=root.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The field holds wind to the east and north in km/h, then how densely rain and snow fall (0 to 1).
  const HEAD=`#version 300 es
precision highp float;uniform mat4 M;uniform vec2 A,Px,At,Lift;uniform float R,T,U1,W,Side,Base,Tall;uniform highp sampler2D Field;
in vec4 s;in vec3 t;out float a;out vec2 q;vec2 Dir;float Speed;
vec4 field(vec2 b){vec4 f=texture(Field,(b-At)/Side+.5);Speed=length(f.xy);Dir=f.xy/max(Speed,.01);return f;}
vec4 hide(){a=0.;return vec4(2.,2.,2.,1.);}
// Seen from straight above, height has no length: it leans up the screen instead, so rain still falls down.
vec4 place(vec3 c){return M*vec4(c.xy+Lift*c.z,c.z*Tall+Base,1.);}
`;
  // A gust is a feather: many hair-thin strands that share a spine, open towards the tail and melt away.
  const GUST_V=HEAD+`uniform float Lo,Hi;float Bend,Len;
float hash(float x){return fract(sin(x*91.7+s.w*47.3)*4375.5);}
vec3 at(vec2 b,float u,float j,float fan){float side=j/7.5-1.,k=u/Len,w=s.w*6.283;
 float y=Len*Bend*sin(k*2.8+w)+side*U1*(15.+13.*fan+5.*sin(k*2.+w*2.))+U1*3.*sin(k*4.+j*.9+w);
 return vec3(b+Dir*u+vec2(-Dir.y,Dir.x)*y,mix(Lo,Hi,s.z)+Len*.03*sin(k*3.+w)+U1*9.*fan*hash(j+4.));}
void main(){vec2 b=(fract(s.xy+floor(T+s.w)*vec2(.37,.61)-A)-.5)*R;vec4 f=field(b);float v=min(Speed,70.);
 Len=(230.+2.6*v)*U1;Bend=mix(.12,.05,smoothstep(0.,.05,f.z+f.w));
 float p=fract(T+s.w),c=1.-abs(t.z/7.5-1.),l=Len*(.5+.6*hash(t.z+11.)),d=(p-.5)*(200.+15.8*v)*U1-Len*.55*hash(t.z+17.)-t.x*l;
 vec4 P=place(at(b,d,t.z,pow(t.x,1.4))),Q=place(at(b,d+.02*l,t.z,pow(max(t.x-.02,0.),1.4))),O=place(vec3(0.));
 if(P.w<O.w*.12){gl_Position=hide();return;}
 vec2 n=normalize((Q.xy/Q.w-P.xy/P.w)*Px+1e-6);
 P.xy+=vec2(-n.y,n.x)/Px*2.*t.y*W*clamp(O.w/P.w,.5,1.4)*P.w;gl_Position=P;q=t.xy;
 a=smoothstep(.5,3.,Speed)*smoothstep(0.,.3,p)*smoothstep(1.,.55,p)*smoothstep(0.,.4,t.x)*smoothstep(1.,.3,t.x)*(.3+.7*hash(t.z+23.))*(.45+.55*c)*smoothstep(.5,.38,length(b)/R);}`;
  const GUST_F=`#version 300 es
precision mediump float;uniform vec4 C;in float a;in vec2 q;out vec4 o;void main(){float k=a*C.a*smoothstep(1.,0.,abs(q.y));o=vec4(C.rgb*k,k);}`;
  // Rain and snow fill a box of air that repeats around the view. They fall by their own weight and lean with
  // the wind: rain drops at 4 to 9 m/s, snow near 1.3. Denser curtains travel across the map with the wind.
  const BOX=HEAD+`uniform vec2 Home,Mid;uniform float H,L,Drift,Time,Snow,Few;out float v;
vec2 anchor(float n){return(fract(s.xy+n*vec2(.37,.61)-A)-.5)*R;}
float curtain(vec2 b){vec2 w=(b-Home)/U1;float x=dot(w,Mid)-Drift,y=dot(w,vec2(-Mid.y,Mid.x));return .5+.5*sin(x/62.+1.3*sin(y/95.)+.6*sin(x/29.+y/47.));}
// How dense it falls here decides which particles exist at all.
float wet(vec2 b,vec4 f){vec2 e=abs(b)/R;float d=Snow>0.?f.w:f.z;return smoothstep(.5,.45,max(e.x,e.y))*smoothstep(0.,.02,d*Few-t.z);}
vec2 lean(vec4 f){float x=Speed*.125/(Snow>0.?1.3:mix(4.,9.,sqrt(f.z))),top=Snow>0.?.65:.75;return Dir*top*(1.-exp(-x/top));}
float put(vec3 c,vec2 px,float fade){vec4 P=place(c),O=place(vec3(0.));if(fade<=0.||P.w<O.w*.12){gl_Position=hide();return 1.;}
 float k=clamp(O.w/P.w,.45,3.);P.xy+=px/Px*2.*k*P.w;gl_Position=P;a=fade*mix(.3,1.,smoothstep(.4,1.,k));return k;}
`;
  const RAIN_V=BOX+`void main(){float x=T*(.8+.4*s.w)+s.z,f=fract(x);vec2 b=anchor(floor(x));vec4 w=field(b);vec2 g=lean(w);q=t.xy;v=s.w;
 vec3 c=vec3(b+g*H*(f-.5),H*(1.-f)),up=normalize(vec3(-g,1.))*L*(.6+.8*s.w);
 vec4 P=place(c),Q=place(c+up);vec2 n=normalize((Q.xy/Q.w-P.xy/P.w)*Px+1e-6);
 float k=put(c+up*t.x,vec2(-n.y,n.x)*t.y*W*(.6+.6*s.w),smoothstep(0.,.1,f)*wet(b,w)*(.35+.65*s.w)*mix(1.,.3+curtain(b),.75));a*=mix(1.,.55,smoothstep(1.2,2.2,k));}`;
  const RAIN_F=`#version 300 es
precision mediump float;uniform vec4 C;in float a;in vec2 q;in float v;out vec4 o;void main(){float k=a*C.a*smoothstep(0.,.12,q.x)*pow(1.-q.x,1.1)*smoothstep(1.,.1,abs(q.y));o=vec4(C.rgb*k,k);}`;
  // Where a drop lands: a few beads jump up, on the ground a thin ring opens.
  const SPLASH_V=BOX+`uniform float Up;void main(){float x=T*(.8+.4*s.z)+s.w,f=min(1.,fract(x)*2.2);vec2 b=anchor(floor(x));q=t.xy;v=f;
 float fade=(1.-f)*wet(b,field(b))*mix(1.,.3+curtain(b),.75);
 if(Up>0.)put(vec3(b,1.),(t.xy+vec2(0.,.8))*W*vec2(1.,1.1),fade);else put(vec3(b+t.xy*L*(.2+.8*f),.8),vec2(0.),fade);}`;
  const SPLASH_F=`#version 300 es
precision highp float;uniform vec4 C;uniform float Up;in float a;in vec2 q;in float v;out vec4 o;void main(){float k;
 if(Up>0.){k=0.;for(int i=0;i<4;i++){float d=float(i)-1.5;vec2 c=vec2(d*.5*v,-.8+(3.4-abs(d)*.7)*v*(1.-v)*1.7);k=max(k,smoothstep(.17,.05,length(q-c)));}}
 else{float d=length(q),g=fwidth(d)*1.2;k=smoothstep(g+.08,.04,abs(d-.85))*.75;}
 k*=a*C.a;o=vec4(C.rgb*k,k);}`;
  // Flakes ride swirls that neighbours share, and flutter on their own; big ones fall faster, near ones blur.
  const SNOW_V=BOX+`void main(){float z=pow(fract(s.w*7.),1.8),x=T*(.65+.35*fract(s.w*3.)+.35*z)+s.z,f=fract(x),w=s.w*40.;vec2 b=anchor(floor(x));vec4 e=field(b);q=t.xy;
 vec2 g=(b-Home)/U1;float hh=H*(1.-f)/U1;
 vec2 swirl=vec2(sin(g.y/74.+hh/51.+Time*.8)+.6*sin(g.x/39.-Time*1.3+hh/33.),cos(g.x/68.-hh/57.+Time*.7)+.6*sin(g.y/43.+Time*1.1))*9.;
 vec2 flutter=vec2(sin(Time*(1.4+s.w)+w),cos(Time*(1.1+s.w)+w*2.))*3.;
 float lift=sin(g.x/58.+g.y/71.+Time*.9)*7.;
 float k=put(vec3(b+lean(e)*H*(f-.5)+(swirl+flutter)*U1,max(1.,H*(1.-f)+lift*U1*smoothstep(1.,.8,f))),t.xy*W*(.35+1.05*z),smoothstep(0.,.12,f)*smoothstep(1.,.97,f)*wet(b,e)*mix(1.,.45+curtain(b),.6));
 v=smoothstep(1.3,2.6,k);a*=mix(1.,.4,v);}`;
  // From afar a dot says nothing, so flakes become small six-ray stars.
  const SNOW_F=`#version 300 es
precision mediump float;uniform vec4 C;uniform float Star;in float a;in vec2 q;in float v;out vec4 o;void main(){float d=length(q),k=smoothstep(1.,mix(.25,.05,v),d);
 if(Star>0.){float l=min(abs(q.x),min(abs(dot(q,vec2(.5,.866))),abs(dot(q,vec2(.5,-.866)))));k=smoothstep(.2,.08,l)*smoothstep(1.,.85,d);}
 k*=a*C.a;o=vec4(C.rgb*k,k);}`;
  function program(gl,vertex,fragment){
    const p=gl.createProgram(),u={};
    for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
      const x=gl.createShader(type);gl.shaderSource(x,source);gl.compileShader(x);gl.attachShader(p,x);
    }
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('wind3d: '+gl.getProgramInfoLog(p));
    for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){const n=gl.getActiveUniform(p,i).name;u[n]=gl.getUniformLocation(p,n);}
    return {p,u};
  }
  // 0.1 to 20 mm an hour on a logarithmic scale, as forecasts class it: light under 2.5, heavy from 10.
  const power=mm=>Math.min(1,Math.max(0,Math.log(Math.max(mm,.1)*10)/Math.log(200)));
  const density=(mm,snow)=>(snow?.13:.09)+(snow?.87:.91)*Math.pow(power(mm),1.7);
  class Wind3D{
    constructor(map){
      Object.assign(this,{id:'weather-wind3d',map,field:null,failed:false,view:null,raf:0,drawn:0,
        // A slow phone gets a coarser picture with fewer particles, never a different one.
        coarse:0,pace:0,frames:0,born:0,R:0,last:0,clock:.35,rain:0,snow:0,drift:0,time:0});
      const canvas=this.canvas=document.createElement('canvas');
      canvas.className='weather-air';canvas.setAttribute('aria-hidden','true');
      canvas.style.cssText='position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
      this.gl=canvas.getContext('webgl2',{antialias:false,depth:false,stencil:false});
      if(!this.gl){this.failed=true;return;}
      map.getCanvas().after(canvas);
      // Phones drop the drawing memory of apps in the background.
      canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.ready=false;});
      canvas.addEventListener('webglcontextrestored',()=>{this.setup();this.wake();});
      this.setup();
    }
    usable(){return !this.failed;}
    // An empty map layer: it only reports where the map looks, in the same frame the map moves.
    layer(){
      return {id:this.id,type:'custom',render:(gl,args)=>{
        const map=this.map;
        this.view={m:Array.from(args.defaultProjectionData.mainMatrix),center:map.getCenter(),raised:!!map.getTerrain(),elevation:map.transform.elevation};
        // Time the map takes says nothing about the air.
        this.moved=2;
        if(this.field)this.draw();
      }};
    }
    wake(){
      if(this.field&&!this.raf)this.raf=requestAnimationFrame(()=>{
        this.raf=0;
        if(!this.field)return;
        if(performance.now()-this.drawn>8)this.draw();
        if(!still)this.wake();
      });
    }
    setup(){
      const gl=this.gl;
      try{
        this.gust=program(gl,GUST_V,GUST_F);this.drop=program(gl,RAIN_V,RAIN_F);this.splash=program(gl,SPLASH_V,SPLASH_F);this.flake=program(gl,SNOW_V,SNOW_F);
        const hairs=[],index=[],box=[],line=[],seed=(n,x,y,z,w)=>[(n*.7549+x)%1,(n*.5698+y)%1,(n*z)%1,(n*w)%1];
        for(let n=0;n<GUSTS;n++)for(let j=0,s=seed(n,0,0,.381,.618);j<STRANDS;j++)for(let i=0,o=hairs.length/7;i<=STEPS;i++){
          hairs.push(...s,i/STEPS,1,j,...s,i/STEPS,-1,j);
          if(i)index.push(o+i*2-2,o+i*2-1,o+i*2,o+i*2-1,o+i*2+1,o+i*2);
        }
        for(let n=0;n<DROPS;n++)for(const [x,y] of [[-1,-1],[1,-1],[-1,1],[1,-1],[1,1],[-1,1]]){
          const s=seed(n,.1,.3,.8191,.618);box.push(...s,x,y,n/DROPS);line.push(...s,(x+1)/2,y,n/DROPS);
        }
        const bind=(prog,data)=>{
          const a=gl.createVertexArray();gl.bindVertexArray(a);gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
          for(const [name,size,offset] of [['s',4,0],['t',3,16]]){const l=gl.getAttribLocation(prog.p,name);gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,size,gl.FLOAT,false,28,offset);}
          return a;
        };
        this.drop.a=bind(this.drop,line);this.splash.a=bind(this.splash,box);this.flake.a=bind(this.flake,box);this.gust.a=bind(this.gust,hairs);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(index),gl.STATIC_DRAW);
        this.hairs=index.length;gl.bindVertexArray(null);
        this.texture=gl.createTexture();this.uploaded=null;this.ready=true;
      }catch(e){if(!gl.isContextLost()){console.warn(e.message);this.failed=true;}}
    }
    // Lengths are metres at the equator, so the pattern does not swim while the map pans north or south.
    scale(){const px=EARTH/512/2**this.map.getZoom(),steps=this.map.getPitch()<20?2:1;return {px,R:2**(Math.ceil(Math.log2(900*px)*steps)/steps)};}
    // read(lng,lat) returns {wind:{speed,towards},kind,mm} or nothing where the forecast is unknown.
    update(read){
      const count={w:0,rain:0,snow:0};
      if(!read){this.field=null;if(this.ready)this.gl.clear(this.gl.COLOR_BUFFER_BIT);return count;}
      const c=maplibregl.MercatorCoordinate.fromLngLat(this.map.getCenter()),side=this.scale().R*2/EARTH,data=new Float32Array(CELLS*CELLS*4),top={rain:-1,snow:-1};
      let middle=null;
      for(let y=0;y<CELLS;y++)for(let x=0;x<CELLS;x++){
        const at=new maplibregl.MercatorCoordinate(c.x+((x+.5)/CELLS-.5)*side,c.y-((y+.5)/CELLS-.5)*side).toLngLat(),v=read(at.lng,at.lat);
        if(!v)continue;
        const i=(y*CELLS+x)*4,a=v.wind?v.wind.towards*Math.PI/180:0;
        if(v.wind){data[i]=v.wind.speed*Math.sin(a);data[i+1]=v.wind.speed*Math.cos(a);if(v.gusts&&v.wind.speed>=.5)count.w++;if(x===CELLS/2&&y===CELLS/2)middle=v.wind;}
        if(v.kind){const snow=v.kind==='snow';data[i+(snow?3:2)]=density(v.mm,snow);top[v.kind]=Math.max(top[v.kind],v.mm);count[v.kind]++;}
      }
      this.field={data,x:c.x,y:c.y,side,top,wind:middle||{speed:10,towards:90},gusts:count.w>0};
      if(still&&this.view)this.draw();
      this.wake();
      return count;
    }
    draw(){
      const f=this.field,map=this.map,gl=this.gl,seen=this.view,canvas=this.canvas;
      if(!f||!seen||!this.ready||this.failed)return;
      const now=performance.now()/1000,gap=now-this.last,dt=still?0:Math.min(.1,gap);this.last=now;this.drawn=now*1000;
      if(this.moved)this.moved--;
      else if(gap<1&&this.coarse<2){
        this.pace+=(gap-this.pace)*.05;
        if(++this.frames>40&&this.pace>.045){this.coarse++;this.frames=0;this.pace=0;}
      }
      const share=[1,.7,.45][this.coarse],ratio=Math.min(root.devicePixelRatio||1,[2,1.5,1][this.coarse]),width=map.getCanvas().clientWidth,height=map.getCanvas().clientHeight;
      if(canvas.width!==Math.round(width*ratio)||canvas.height!==Math.round(height*ratio)){canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);}
      gl.viewport(0,0,canvas.width,canvas.height);gl.clear(gl.COLOR_BUFFER_BIT);
      const {px,R}=this.scale(),street=map.getZoom()>14,dark=document.documentElement.classList.contains('dark');
      if(R!==this.R){this.R=R;this.born=now;}
      const show=still?1:Math.min(1,(now-this.born)*2);
      // Metres (east, north, up) around the centre, multiplied in double precision to avoid jitter.
      const {m,raised}=seen,c=maplibregl.MercatorCoordinate.fromLngLat(seen.center),M=new Float32Array(16);
      for(let i=0;i<4;i++){M[i]=m[i]/EARTH;M[4+i]=-m[4+i]/EARTH;M[8+i]=m[8+i]/EARTH;M[12+i]=m[i]*c.x+m[4+i]*c.y+m[12+i];}
      const X=c.x*EARTH,Y=-c.y*EARTH,stretch=1/Math.cos(seen.center.lat*Math.PI/180);
      const view=Math.min(1,map.getPitch()/40),above=view<.5,up=map.getBearing()*Math.PI/180;
      const {speed,towards}=f.wind,a=towards*Math.PI/180;
      // The swirls and curtains need a fixed point nearby.
      if(!this.home||Math.hypot(this.home[0]-X,this.home[1]-Y)>4000*px)this.home=[X,Y];
      this.clock+=dt/4.4;this.drift+=dt*(36+speed*2.9);this.time+=dt*(.7+speed*.018);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.texture);
      if(this.uploaded!==f){
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,CELLS,CELLS,0,gl.RGBA,gl.FLOAT,f.data);
        for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
        this.uploaded=f;
      }
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      const use=(prog,values)=>{
        const u=prog.u;gl.useProgram(prog.p);gl.bindVertexArray(prog.a);gl.uniformMatrix4fv(u.M,false,M);
        const all=Object.assign({A:[X/R%1,Y/R%1],Px:[width,height],At:[f.x*EARTH-X,-f.y*EARTH-Y],Side:f.side*EARTH,Base:raised?seen.elevation*stretch:0,R,U1:px,Tall:.15+.85*view,Lift:[Math.sin(up)*.85*(1-view),Math.cos(up)*.85*(1-view)],
          Home:[this.home[0]-X,this.home[1]-Y],Mid:[Math.sin(a),Math.cos(a)],Drift:this.drift,Time:this.time},values);
        for(const k in all)if(u[k])Array.isArray(all[k])?gl.uniform2f(u[k],...all[k]):gl.uniform1f(u[k],all[k]);
        gl.uniform1i(u.Field,0);
      };
      const paint=(prog,width,color,alpha,draw)=>{gl.uniform1f(prog.u.W,width);gl.uniform4f(prog.u.C,...color,alpha*show);draw();};
      if(f.gusts){
        use(this.gust,{T:this.clock,Lo:Math.max(street?42*stretch:0,18*px),Hi:Math.max(street?70*stretch:0,45*px)});
        const draw=()=>gl.drawElements(gl.TRIANGLES,above?this.hairs:this.hairs*2/3,gl.UNSIGNED_SHORT,0);
        // A tilted view reaches further, so fewer gusts fill it.
        // A faint mist, then the hairs. Light maps need a cool tint, or white disappears.
        paint(this.gust,dark?8:9,dark?[.7,.85,1]:[.36,.54,.74],dark?.055:above?.26:.19,draw);
        // Grey buildings swallow pale hairs, so streets get a deeper blue.
        if(!dark)paint(this.gust,street?3:2.4,street?[.08,.34,.66]:[.2,.42,.68],street?.85:.5,draw);
        paint(this.gust,1.1,dark?[.92,.97,1]:[1,1,1],dark?.62:.95,draw);
      }
      const H=(street?420:130)*px,mix=(from,to,p)=>from+(to-from)*p;
      for(const kind of ['rain','snow']){
        if(f.top[kind]<0)continue;
        // Whole regions stay readable with fewer particles.
        const snow=kind==='snow',few=(street?1:snow?.4:.25)*share,p=power(f.top[kind]),n=Math.round(DROPS*density(f.top[kind],snow)*few),draw=n=>()=>gl.drawArrays(gl.TRIANGLES,0,n*6);
        this[kind]+=dt*(snow?mix(34,58,p):street?mix(190,360,p):mix(60,105,p))*px/H;
        const box=(prog,values)=>use(prog,Object.assign({H,Snow:snow?1:0,Few:few},values));
        if(snow){
          box(this.flake,{T:this.snow,Star:street?0:1});
          if(!street)paint(this.flake,6.5,dark?[.85,.94,1]:[.07,.48,.8],.95,draw(n));
          else{
            paint(this.flake,dark?3.6:3.9,dark?[.5,.7,.95]:[.42,.54,.7],dark?.2:.4,draw(n));
            paint(this.flake,dark?2.9:3,[1,1,1],1,draw(n));
          }
          continue;
        }
        const water=dark?[.74,.86,.97]:[.3,.42,.56],landed=draw(Math.round(n*.3));
        if(street){
          box(this.splash,{T:this.time*1.1,L:mix(5,8,p)*px,Up:0});paint(this.splash,1,water,.65,landed);
          gl.uniform1f(this.splash.u.Up,1);paint(this.splash,mix(2.8,4.2,p),dark?water:[.24,.36,.5],.8,landed);
        }
        box(this.drop,{T:this.rain,L:mix(20,46,p)*(street?1:.5)*px});
        paint(this.drop,mix(.9,1.25,p)*(above?1.5:1),water,street?mix(.5,.62,p):.6,draw(n));
        if(!dark)paint(this.drop,above?1:street?.5:.8,[1,1,1],street?.55:.6,draw(n));
      }
      gl.bindVertexArray(null);
    }
  }
  root.SSWind3D=Wind3D;
})(window);
