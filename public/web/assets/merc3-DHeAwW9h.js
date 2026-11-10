import{a as e,d as t,l as n,o as r,r as i,s as a,t as o,u as s}from"./three.module-hU0zo1ND.js";var c=`void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`,l=`
vec3 env(vec3 r){
  float a=sin(uTime*0.3)*0.35;r=vec3(r.x*cos(a)-r.z*sin(a),r.y,r.x*sin(a)+r.z*cos(a));
  float y=r.y;vec3 col;float box=exp(-pow(abs(r.x+0.08)/0.34,6.0)-pow(abs(y-0.24)/0.11,6.0));
  if(uDark>0.5){
    col=mix(vec3(0.012),vec3(0.31,0.32,0.34),smoothstep(-0.45,0.95,y));
    col+=vec3(1.0)*exp(-pow((r.x+0.42)/0.22,2.0)-pow((y-0.55)/0.26,2.0));
    col+=vec3(0.78)*exp(-pow((r.x-0.50)/0.16,2.0)-pow((y-0.40)/0.34,2.0));
    col*=1.0-0.70*exp(-pow((y+0.05)/0.10,2.0));
    col+=vec3(0.95)*0.95*box;
  } else {
    col=mix(vec3(0.21,0.22,0.24),vec3(1.0),smoothstep(-0.50,0.70,y));
    col*=1.0-0.62*exp(-pow((y-0.16)/0.16,2.0));
    col*=1.0-0.50*exp(-pow((r.x-0.55)/0.12,2.0)-pow((y-0.45)/0.35,2.0));
    col+=vec3(0.25)*exp(-pow((r.x+0.30)/0.18,2.0)-pow((y-0.62)/0.20,2.0));
    col=mix(col,vec3(1.0),0.85*box);
  }
  col*=mix(uGround,uSky,smoothstep(-0.25,0.35,y));
  col+=vec3(1.0)*0.5*pow(max(dot(r,normalize(vec3(-0.70,0.55,0.45))),0.0),30.0);
  return col;
}`,u=e=>`
precision highp float;
uniform vec2 uRes;uniform float uTime;uniform float uDark;uniform float uPersp;uniform float uLift;uniform float uS;uniform vec3 uB[${e}];uniform vec3 uSky;uniform vec3 uGround;
float fo(vec2 p){float f=0.0;for(int i=0;i<${e};i++){vec2 d=p-uB[i].xy;float r2=uB[i].z*uB[i].z;f+=r2/(dot(d,d)+0.06*r2+1e-7);}return f;}
float hg(float f){return 0.068*uS*sqrt(clamp(1.0-exp(-3.6*(f-1.0)),0.0,1.0));}
${l}
void main(){
  vec2 p=(gl_FragCoord.xy-0.5*uRes)/uRes.y;
  float f=fo(p);float fs=fo(p+vec2(0.0,0.03));float sa=smoothstep(0.55,1.0,fs)*(uDark>0.5?0.45:0.22);
  if(f<0.9){gl_FragColor=vec4(0.0,0.0,0.0,sa);return;}
  float e=1.0/uRes.y;
  float gx=(hg(fo(p+vec2(e,0.0)))-hg(fo(p-vec2(e,0.0))))/(2.0*e);
  float gy=(hg(fo(p+vec2(0.0,e)))-hg(fo(p-vec2(0.0,e))))/(2.0*e);
  vec3 n=normalize(vec3(-gx,-gy,1.0));
  vec3 r=reflect(normalize(vec3(p*uPersp,-1.0)),n);
  vec3 c=vec3(env(normalize(vec3(r.x+0.006,r.y+uLift,abs(r.z)))).r,env(normalize(vec3(r.x,r.y+uLift,abs(r.z)))).g,env(normalize(vec3(r.x-0.006,r.y+uLift,abs(r.z)))).b);
  float fr=pow(1.0-n.z,3.0);
  if(uDark>0.5){c=mix(c,env(normalize(vec3(r.x,r.y+0.6,0.25)))*1.15,fr*0.55);}else{c=mix(c,c*0.42,fr*0.85);}
  vec3 L=normalize(vec3(-0.45,0.65,0.62));
  c+=vec3(1.0)*pow(max(dot(reflect(-L,n),vec3(0.0,0.0,1.0)),0.0),140.0)*1.6;
  c=c/(1.0+c*0.10);
  float a=smoothstep(0.96,1.04,f);
  gl_FragColor=vec4(c*a,a+sa*(1.0-a));
}`,d=()=>getComputedStyle(document.documentElement).getPropertyValue(`--blend`).trim()===`screen`;function f(e){let t=document.documentElement,n=t.dataset.scene||`mercury`;if(n===`garden`)return e?{sky:new i(.86,1,.96),ground:new i(.52,.86,.74)}:{sky:new i(.97,1,.94),ground:new i(.66,.88,.56)};if(n===`photo`){let n=Number(t.style.getPropertyValue(`--ah`))||220;return{sky:new i().setHSL(n/360,.25,e?.9:.96),ground:new i().setHSL(n/360,.5,e?.66:.74)}}return{sky:new i(1,1,1),ground:new i(1,1,1)}}function p(){let i=document.createElement(`canvas`);i.width=i.height=256;let l;try{l=new o({canvas:i,alpha:!0,premultipliedAlpha:!0,antialias:!0,preserveDrawingBuffer:!0})}catch{return null}l.setPixelRatio(1),l.setClearColor(0,0),l.autoClear=!1;let p=new r(-1,1,1,-1,0,1),m=new e(new a(2,2)),h=new n;m.frustumCulled=!1,h.add(m);let g=f(d()),_=``,v=!1;i.addEventListener(`webglcontextlost`,e=>{e.preventDefault(),v=!0}),i.addEventListener(`webglcontextrestored`,()=>{v=!1});let y=new Map;function b(e){let n=y.get(e);if(n)return n;let r=new Float32Array(e*3),i=new s({vertexShader:c,fragmentShader:u(e),depthTest:!1,depthWrite:!1,blending:0,uniforms:{uRes:{value:new t(1,1)},uTime:{value:1.2},uDark:{value:0},uPersp:{value:.35},uLift:{value:.3},uS:{value:1},uB:{value:r},uSky:{value:g.sky},uGround:{value:g.ground}}});n={m:i,B:r,ready:!1},y.set(e,n);let a=n;return m.material=i,l.setRenderTarget(null),l.compileAsync(h,p).then(()=>{a.ready=!0},()=>{a.ready=!0}),n}for(let e of[4,12,8,16])b(e);return(e,t,n,r,a,o)=>{if(v||!t.length)return!1;let s=b(t.length);if(!s.ready&&n.lazy)return!1;(i.width<r||i.height<a)&&l.setSize(Math.max(i.width,r),Math.max(i.height,a),!1);let c=s.m.uniforms,u=d(),y=document.documentElement,x=(y.dataset.scene||``)+`|`+ +!!u+`|`+y.style.getPropertyValue(`--ah`);x!==_&&(_=x,g=f(u)),c.uSky.value=g.sky,c.uGround.value=g.ground;for(let e=0;e<t.length;e++){let n=t[e];s.B[e*3]=n[0],s.B[e*3+1]=n[1],s.B[e*3+2]=n[2]}return c.uRes.value.set(r,a),c.uTime.value=n.time==null?1.2:n.time,c.uDark.value=+!!u,c.uPersp.value=n.persp==null?.35:n.persp,c.uLift.value=n.lift==null?u?.22:.3:n.lift,c.uS.value=n.s||1,m.material=s.m,l.setRenderTarget(null),l.setScissorTest(!0),l.setScissor(0,0,r,a),l.setViewport(0,0,r,a),l.clear(!0,!1,!1),l.render(h,p),s.ready=!0,o.clearRect(0,0,r,a),o.drawImage(i,0,i.height-a,r,a,0,0,r,a),!0}}export{p as createPainter};