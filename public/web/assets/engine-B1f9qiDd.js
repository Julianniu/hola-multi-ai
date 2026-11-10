import{a as e,c as t,d as n,f as r,i,l as a,n as o,o as s,s as c,t as l,u}from"./three.module-hU0zo1ND.js";var d=`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,f=`precision highp float;
float hash11(float n){ return fract(sin(n)*43758.5453123); }
float hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453123); }
vec2 hash22(vec2 p){ p = vec2(dot(p,vec2(127.1,311.7)), dot(p,vec2(269.5,183.3))); return fract(sin(p)*43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash21(i),hash21(i+vec2(1.0,0.0)),f.x), mix(hash21(i+vec2(0.0,1.0)),hash21(i+vec2(1.0,1.0)),f.x), f.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=0.5; } return s; }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }`,ee=f+`
varying vec2 vUv; uniform float uCells;
vec2 thash(vec2 p, float n){ p = mod(p, n); return hash22(p + n*0.37); }
float domes(vec2 uv, float n){
  vec2 p = uv*n, i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g = vec2(float(x),float(y)); vec2 r = g + thash(i+g, n) - f; float d = dot(r,r); if(d<d1){ d2=d1; d1=d; } else if(d<d2){ d2=d; } }
  return 1.0 - smoothstep(0.0, 0.80, sqrt(d1));
}
float height(vec2 uv){ return domes(uv, uCells)*0.72 + domes(uv+0.31, uCells*2.0)*0.28; }
void main(){
  float e = 1.0/512.0; float h = height(vUv);
  vec2 g = vec2(height(vUv+vec2(e,0.0)) - height(vUv-vec2(e,0.0)), height(vUv+vec2(0.0,e)) - height(vUv-vec2(0.0,e)));
  vec2 n = clamp(-g*5.0, -1.0, 1.0);
  gl_FragColor = vec4(n*0.5+0.5, h, 1.0);
}`,p=f+`
varying vec2 vUv; uniform float uTime, uAspect, uMix, uDark, uWind, uPhoto, uPhotoAspect, uLum; uniform vec2 uPointer; uniform sampler2D tPhoto;
float density(vec2 p){ float d = (p.x/uAspect)*0.80 + (0.50-p.y)*0.75 + (fbm(p*1.6+3.1)-0.5)*1.0; return smoothstep(0.14, 0.66, d); }
float leaf(vec2 q, float s){ float x = clamp(q.x,-1.0,1.0); float prof = 0.31*(1.0-x*x)*(0.82-0.18*x); float d = max(abs(q.y)-prof, abs(q.x)-1.0); return 1.0 - smoothstep(-s, s, d); }
vec4 leaves(vec2 p, float depth, float seed, float cells){
  vec2 sh = vec2(seed*13.7, seed*7.1); vec2 q0 = p*cells + sh; vec2 ip = floor(q0), fp = fract(q0);
  vec4 acc = vec4(0.0); float soft = 0.04 + depth*0.85;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 g = vec2(float(i),float(j)); vec2 id = ip+g; vec2 h = hash22(id+seed*31.0); float h3 = hash21(id*1.31+seed*5.0);
    vec2 wp = (id+0.5-sh)/cells; float dn = density(wp);
    if(h3 > dn*0.92) continue;
    vec2 c = g + 0.2 + 0.6*h;
    float sway = sin(uTime*(0.45+0.8*h.x) + h.y*6.283)*(0.07+0.22*uWind) + sin(uTime*0.21 + wp.x*3.0)*0.05*(0.4+uWind);
    float ang = hash21(id*2.7+seed)*6.283 + sway;
    float size = 0.44 + 0.32*h.y;
    vec2 q = rot(ang)*(fp-c)/size;
    float a = leaf(q, soft/size);
    if(a < 0.003) continue;
    vec3 col = mix(vec3(0.10,0.30,0.09), vec3(0.50,0.68,0.20), h.x);
    col = mix(col, vec3(0.80,0.74,0.24), step(0.86, hash21(id+7.7))*0.75);
    col *= 0.72 + 0.50*smoothstep(-0.35, 0.35, q.y);
    col = mix(col, col*1.38, smoothstep(0.05+soft, 0.0, abs(q.y))*0.45);
    float sun = fbm(wp*2.1 + vec2(uTime*0.035, 0.0));
    col *= 0.66 + 0.85*smoothstep(0.30, 0.70, sun);
    vec3 night = col*vec3(0.34,0.56,0.56) + vec3(0.03,0.10,0.11)*smoothstep(0.05,0.35,q.y);
    col = mix(col, night, uDark);
    vec3 haze = mix(vec3(0.62,0.74,0.60), vec3(0.05,0.13,0.13), uDark);
    col = mix(col, haze, depth*0.55);
    acc += (1.0-acc.a)*vec4(col*a, a);
  }
  return acc;
}
vec4 garden(vec2 p){
  float glow = smoothstep(1.35, 0.0, length((p - vec2(0.36*uAspect, 1.02))*vec2(0.55,1.0)));
  float dn = density(p);
  vec3 day = mix(vec3(0.34,0.47,0.30), vec3(0.97,0.98,0.94), glow); day = mix(day, vec3(0.07,0.17,0.08), dn*0.66);
  vec3 nite = mix(vec3(0.020,0.055,0.052), vec3(0.34,0.50,0.50), glow*0.9); nite = mix(nite, vec3(0.010,0.030,0.028), dn*0.62);
  vec3 col = mix(day, nite, uDark); float dep = 1.0; vec4 L;
  L = leaves(p + uPointer*0.004, 0.95, 1.0, 19.0); col = col*(1.0-L.a) + L.rgb; dep = mix(dep, 0.95, L.a);
  L = leaves(p + uPointer*0.010, 0.66, 2.0, 15.0);  col = col*(1.0-L.a) + L.rgb; dep = mix(dep, 0.66, L.a);
  L = leaves(p + uPointer*0.018, 0.40, 3.0, 12.0);  col = col*(1.0-L.a) + L.rgb; dep = mix(dep, 0.40, L.a);
  L = leaves(p + uPointer*0.028, 0.18, 4.0, 9.5);  col = col*(1.0-L.a) + L.rgb; dep = mix(dep, 0.18, L.a);
  L = leaves(p + uPointer*0.040, 0.02, 5.0, 7.6);  col = col*(1.0-L.a*0.96) + L.rgb*0.96; dep = mix(dep, 0.02, L.a);
  return vec4(col, dep);
}
void main(){
  vec2 p = vec2(vUv.x*uAspect, vUv.y);
  gl_FragColor = garden(p);
}`,m=f+`
varying vec2 vUv; uniform float uTime, uAspect, uMix, uDark, uWind, uPhoto, uPhotoAspect, uLum; uniform vec2 uPointer; uniform sampler2D tPhoto;
vec3 studio(vec3 r){
  float y = r.y;
  vec3 dC = mix(vec3(0.36,0.39,0.44), vec3(0.70,0.73,0.78), smoothstep(0.25, 0.90, y));
  vec3 dF = mix(vec3(0.30,0.32,0.36), vec3(0.82,0.84,0.86), smoothstep(-0.20, -0.90, y));
  vec3 day = mix(vec3(0.085,0.095,0.115), dC, smoothstep(0.02, 0.26, y));
  day = mix(day, dF, smoothstep(-0.02, -0.24, y));
  day += vec3(1.1)*smoothstep(0.16, 0.02, abs(y-0.56))*smoothstep(0.38, 0.12, abs(r.x+0.34));
  vec3 nC = mix(vec3(0.26,0.29,0.35), vec3(0.96,0.98,1.0), smoothstep(0.28, 0.82, y));
  vec3 nF = mix(vec3(0.045,0.05,0.06), vec3(0.22,0.24,0.29), smoothstep(-0.35, -0.95, y));
  vec3 nite = mix(vec3(0.022,0.025,0.032), nC, smoothstep(0.03, 0.32, y));
  nite = mix(nite, nF, smoothstep(-0.03, -0.35, y));
  nite += vec3(0.6,0.66,0.8)*smoothstep(0.10, 0.0, abs(y-0.62))*smoothstep(0.55, 0.15, abs(r.x+0.25));
  return mix(day, nite, uDark);
}
vec4 blobs(vec2 p, float depth, float seed){
  float f = 0.0; vec2 gr = vec2(0.0);
  for(int k=0;k<4;k++){
    float fk = float(k) + seed*10.0;
    vec2 c = vec2(uAspect*(0.55 + 0.42*sin(uTime*0.10*(0.6+hash11(fk)) + fk*2.1)), 0.50 + 0.44*cos(uTime*0.085*(0.6+hash11(fk+3.0)) + fk*1.3));
    float r = (0.058 + 0.050*hash11(fk+7.0))*(1.50-0.80*depth);
    vec2 d = p-c; float d2 = dot(d,d)+1e-4; f += r*r/d2; gr += -2.0*r*r*d/(d2*d2);
  }
  float s = 0.03 + depth*0.50;
  float a = smoothstep(1.0-s, 1.0+s, f);
  if(a < 0.003) return vec4(0.0);
  float inv = clamp(1.0/f, 0.0, 1.0);
  vec3 n = vec3(-normalize(gr+1e-6)*sqrt(inv), sqrt(1.0-inv));
  vec3 col = studio(reflect(vec3(0.0,0.0,-1.0), n));
  float rim = pow(1.0-n.z, 4.0);
  col = mix(col, mix(vec3(0.30,0.32,0.36), vec3(0.55,0.62,0.78), uDark), rim*mix(0.35, 0.40, uDark));
  col = mix(col, mix(vec3(0.70,0.72,0.75), vec3(0.09,0.10,0.12), uDark), depth*mix(0.34, 0.62, uDark));
  return vec4(col*a, a);
}
vec4 mercury(vec2 p){
  float glow = smoothstep(1.3, 0.0, length((p - vec2(0.2*uAspect, 0.95))*vec2(0.6,1.0)));
  vec3 col = mix(mix(vec3(0.66,0.68,0.71), vec3(0.92,0.93,0.94), glow), mix(vec3(0.030,0.034,0.042), vec3(0.15,0.16,0.19), glow), uDark);
  float dep = 1.0; vec4 L;
  L = blobs(p + uPointer*0.006, 0.85, 1.0); col = col*(1.0-L.a) + L.rgb; dep = mix(dep, 0.85, L.a);
  L = blobs(p + uPointer*0.018, 0.42, 2.0); col = col*(1.0-L.a) + L.rgb; dep = mix(dep, 0.42, L.a);
  vec4 S = blobs(p + uPointer*0.036 + vec2(0.006,0.012), 0.34, 3.0); col *= 1.0 - 0.42*S.a*(1.0-uDark*0.4);
  L = blobs(p + uPointer*0.036, 0.03, 3.0); col = col*(1.0-L.a) + L.rgb; dep = mix(dep, 0.03, L.a);
  return vec4(col, dep);
}
void main(){
  vec2 p = vec2(vUv.x*uAspect, vUv.y);
  gl_FragColor = mercury(p);
}`,h=f+`
varying vec2 vUv; uniform float uTime, uAspect, uMix, uDark, uWind, uPhoto, uPhotoAspect, uLum; uniform vec2 uPointer; uniform sampler2D tPhoto;
vec4 photo(vec2 p){
  vec2 uv = vUv - 0.5;
  if(uAspect > uPhotoAspect) uv.y *= uPhotoAspect/uAspect; else uv.x *= uAspect/uPhotoAspect;
  uv = uv*0.94 + uPointer*0.010 + vec2(sin(uTime*0.05), cos(uTime*0.04))*0.006;
  vec3 c = texture2D(tPhoto, uv + 0.5).rgb;
  c = mix(c, vec3(0.96), clamp((0.60-uLum)*1.0, 0.0, 0.45)*(1.0-uDark));
  c *= mix(1.0, clamp(0.20/max(uLum, 0.05), 0.32, 0.90), uDark);
  float d = mix(0.22, 0.62, fbm(p*1.3 + vec2(uTime*0.02, 0.0)));
  return vec4(c, d);
}
void main(){
  vec2 p = vec2(vUv.x*uAspect, vUv.y);
  gl_FragColor = photo(p);
}`,te=`precision highp float;
varying vec2 vUv; uniform sampler2D tScene, tPebble; uniform vec2 uRes; uniform float uTile, uDark, uPx, uFog;
void main(){
  vec2 px = vUv*uRes;
  vec4 pb = texture2D(tPebble, px/uTile);
  vec2 n = pb.xy*2.0-1.0;
  float d0 = texture2D(tScene, vUv).a;
  vec2 off = n*(1.5 + 30.0*d0)*uPx/uRes;
  vec4 a = texture2D(tScene, vUv + off);
  vec4 b = texture2D(tScene, vUv - off*0.55 + vec2(n.y,-n.x)*(10.0*d0)*uPx/uRes);
  vec3 col = mix(a.rgb, b.rgb, 0.40*smoothstep(0.05, 0.6, d0));
  float lum = dot(col, vec3(0.3,0.59,0.11));
  vec3 veil = mix(vec3(0.97,0.99,0.96), vec3(0.30,0.40,0.40), uDark);
  col = mix(col, veil, mix(0.17, 0.06, uDark) + 0.05*pb.z);
  vec3 N = normalize(vec3(n*1.5, 1.0)); vec3 L = normalize(vec3(-0.50, 0.62, 0.60)); vec3 H = normalize(L + vec3(0.0,0.0,1.0));
  col *= 0.955 + 0.075*dot(N, L);
  float spec = pow(max(dot(N,H),0.0), 110.0);
  col += spec*mix(0.60, 0.25, uDark)*(0.25 + lum);
  col = mix(col, mix(vec3(0.93,0.95,0.93), vec3(0.05,0.07,0.07), uDark), uFog);
  gl_FragColor = vec4(col, 1.0);
}`,ne=()=>{let e=document.documentElement.dataset.theme;return e?e===`dark`:matchMedia(`(prefers-color-scheme: dark)`).matches};function re(e){let t=document.createElement(`canvas`);t.width=t.height=24;let n=t.getContext(`2d`);n.drawImage(e,0,0,24,24);let r=n.getImageData(0,0,24,24).data,i=0,a=0,o=0,s=0;for(let e=0;e<r.length;e+=4){let t=r[e]/255,n=r[e+1]/255,c=r[e+2]/255,l=Math.max(t,n,c),u=l-Math.min(t,n,c);if(s+=.3*t+.59*n+.11*c,u<.12)continue;let d=l===t?(n-c)/u%6:l===n?(c-t)/u+2:(t-n)/u+4;i+=Math.cos(d*Math.PI/3)*u,a+=Math.sin(d*Math.PI/3)*u,o+=u}return{hue:o>8?Math.round((Math.atan2(a,i)*180/Math.PI+360)%360):220,lum:s/(r.length/4)}}var ie={garden:p,mercury:m,photo:h};function g(f,p){let m;try{m=new l({canvas:f,antialias:!1,alpha:!1,powerPreference:`high-performance`})}catch{return null}let h=new s(-1,1,1,-1,0,1),g=new e(new c(2,2)),_=new a;_.add(g);let v=(e,t)=>new u({vertexShader:d,fragmentShader:e,uniforms:t,depthTest:!1,depthWrite:!1}),y=(e,t)=>{g.material=e,m.setRenderTarget(t),m.render(_,h)},b=!1,x=async(e,t)=>{g.material=e,m.setRenderTarget(t);try{await m.compileAsync(_,h)}catch{}return!b},S=new r(512,512,{minFilter:i,magFilter:i,wrapS:t,wrapT:t,depthBuffer:!1}),C=new r(4,4,{minFilter:i,magFilter:i,depthBuffer:!1}),w={uTime:{value:0},uAspect:{value:1},uMix:{value:0},uDark:{value:+!!ne()},uWind:{value:0},uPointer:{value:new n},uPhoto:{value:1},uPhotoAspect:{value:1.5},uLum:{value:.5},tPhoto:{value:null}},T={},ae={},E=v(te,{tScene:{value:C.texture},tPebble:{value:S.texture},uRes:{value:new n(1,1)},uTile:{value:330},uDark:{value:w.uDark.value},uPx:{value:1},uFog:{value:1}}),D=p,O=null,k=!1,A=null,j=!1,oe={};function M(e){return oe[e]||(oe[e]=(async()=>{let t=T[e]=v(ie[e],w);await x(t,C)&&(ae[e]=!0,$())})())}let N=0,P=0,F=1,I=.5,se=()=>C.setSize(Math.max(2,Math.round(N*I/F*Math.min(F,1.5))),Math.max(2,Math.round(P*I/F*Math.min(F,1.5))));function L(){let e=f.getBoundingClientRect();F=Math.min(window.devicePixelRatio||1,2);let t=Math.max(2,Math.round(e.width*F)),n=Math.max(2,Math.round(e.height*F));(t!==N||n!==P)&&(N=t,P=n,m.setPixelRatio(1),m.setSize(N,P,!1),se(),w.uAspect.value=N/P,E.uniforms.uRes.value.set(N,P),E.uniforms.uTile.value=330*F,E.uniforms.uPx.value=F,$())}let R=matchMedia(`(prefers-reduced-motion: reduce)`),z=R.matches,B=!1,V=0,H=0,ce=0,U=0,W=!0,G=1,K={x:0,y:0,tx:0,ty:0},q=0,J=0,Y=0,X=0,le=0,Z=0,ue=e=>!!ae[e]&&(e!==`photo`||!!A);function de(e){if(V=0,b||document.hidden||!j)return;let t=e-H;if(!z&&t<30){Q();return}let n=Math.min(.1,t/1e3||0);H=e;let r=O!==D;r&&ue(D)&&(G>=.999||!O)&&(O=D);let i=O===D&&O?0:1;G+=(i-G)*Math.min(1,n*(i?9:3.2)),Math.abs(i-G)<.004&&(G=i);let a=+!!ne();w.uDark.value+=(a-w.uDark.value)*Math.min(1,n*5),Math.abs(a-w.uDark.value)<.002&&(w.uDark.value=a),U+=((k?1:.18)-U)*Math.min(1,n*1.5),ce+=n*(.55+U*.9),K.x+=(K.tx-K.x)*Math.min(1,n*5),K.y+=(K.ty-K.y)*Math.min(1,n*5),w.uTime.value=z?12:ce+12,w.uWind.value=U,w.uPointer.value.set(K.x,K.y),E.uniforms.uDark.value=w.uDark.value,E.uniforms.uFog.value=G;let o=performance.now();O&&T[O]&&y(T[O],C),y(E,null),J+=performance.now()-o,q++,Y||=e,e-Y>2e3&&(X=q*1e3/(e-Y),le=J/q,q=0,J=0,Y=e,!z&&X<12?(z=!0,B=!0):!z&&X<20?++Z>=2&&(Z=0,I>.26?(I=Math.max(.25,I-.12),se()):(z=!0,B=!0)):Z=0);let s=r||G!==i||w.uDark.value!==a||Math.abs(K.tx-K.x)>.002||Math.abs(K.ty-K.y)>.002;(!z||s||W)&&(W=!1,Q())}function Q(){!V&&!b&&j&&(V=requestAnimationFrame(de))}function $(){W=!0,Q()}let fe=e=>{z||(K.tx=e.clientX/window.innerWidth*2-1,K.ty=1-e.clientY/window.innerHeight*2,Q())},pe=()=>{document.hidden||(H=performance.now(),Y=0,q=0,J=0,$())},me=()=>{z=R.matches||B,$()},he=matchMedia(`(prefers-color-scheme: dark)`),ge=new MutationObserver($);return window.addEventListener(`resize`,L),window.addEventListener(`pointermove`,fe,{passive:!0}),document.addEventListener(`visibilitychange`,pe),R.addEventListener(`change`,me),he.addEventListener(`change`,$),ge.observe(document.documentElement,{attributes:!0,attributeFilter:[`data-theme`]}),L(),(async()=>{let e=v(ee,{uCells:{value:36}});await x(e,S)&&(y(e,S),e.dispose(),await x(E,null)&&(await M(D),b||(j=!0,H=performance.now(),f.dataset.on=`1`,$())))})(),{setScene(e){D=e,M(e),$()},setBusy(e){k!==e&&(k=e,$())},setPhoto(e){let t=A;if(!e)return A=null,w.tPhoto.value=null,t&&t.dispose(),$(),null;let n=e.naturalWidth||e.width,r=e.naturalHeight||e.height,a=Math.min(1,1600/Math.max(n,r)),s=Math.max(2,Math.round(n*a)),c=Math.max(2,Math.round(r*a)),l=document.createElement(`canvas`);l.width=s,l.height=c,l.getContext(`2d`).drawImage(e,0,0,s,c),A=new o(l),A.minFilter=i,A.magFilter=i,A.generateMipmaps=!1;let u=re(l);return w.tPhoto.value=A,w.uPhotoAspect.value=s/c,w.uLum.value=u.lum,t&&t.dispose(),$(),u},kick:$,stats:()=>({fps:X,ms:le,scale:I,scene:O||``,ready:j,still:z}),destroy(){b=!0,cancelAnimationFrame(V),window.removeEventListener(`resize`,L),window.removeEventListener(`pointermove`,fe),document.removeEventListener(`visibilitychange`,pe),R.removeEventListener(`change`,me),he.removeEventListener(`change`,$),ge.disconnect(),A&&A.dispose();for(let e of Object.values(T))e&&e.dispose();S.dispose(),C.dispose(),E.dispose(),g.geometry.dispose(),m.dispose()}}}export{g as createGlass};