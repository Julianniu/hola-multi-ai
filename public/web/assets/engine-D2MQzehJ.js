import{a as e,c as t,d as n,f as r,i,l as a,n as o,o as s,s as c,t as l,u}from"./three.module-hU0zo1ND.js";import{F as ee,P as te}from"./index-B3Gj2eKN.js";var ne=`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,d=`precision highp float;
float hash11(float n){ return fract(sin(n)*43758.5453123); }
float hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453123); }
vec2 hash22(vec2 p){ p = vec2(dot(p,vec2(127.1,311.7)), dot(p,vec2(269.5,183.3))); return fract(sin(p)*43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash21(i),hash21(i+vec2(1.0,0.0)),f.x), mix(hash21(i+vec2(0.0,1.0)),hash21(i+vec2(1.0,1.0)),f.x), f.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=0.5; } return s; }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }`,re=d+`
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
}`,ie=d+`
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
}`,f=d+`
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
}`,ae=d+`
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
}`,p=`precision highp float;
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
}`,m=`precision highp float;
varying vec2 vUv; uniform float uAspect, uDark;
void main(){
  vec2 q = vUv - 0.5;
  float up = smoothstep(0.0, 1.0, vUv.y);
  // 白：很浅的灰白，上亮下略暗；黑：接近纯黑的石墨色，留一点亮度凹凸才看得见
  vec3 light = mix(vec3(0.890, 0.896, 0.902), vec3(0.972, 0.976, 0.980), up);
  vec3 dark = mix(vec3(0.026, 0.028, 0.032), vec3(0.074, 0.078, 0.086), up);
  vec3 c = mix(light, dark, uDark);
  // 左上方来的一片柔光，右下角收暗一点：像一整块有厚度的玻璃
  vec2 lp = vec2(q.x*uAspect, q.y) - vec2(-0.30*uAspect, 0.34);
  float glow = exp(-dot(lp, lp)*1.6);
  c += glow*mix(0.022, 0.050, uDark);
  float vig = smoothstep(0.30, 0.95, length(q*vec2(1.0, 0.92)));
  c *= 1.0 - vig*mix(0.060, 0.38, uDark);
  gl_FragColor = vec4(c, 0.50);
}`,h=[[`uniform float uTile, uDark, uPx, uFog;`,`uniform float uTile, uDark, uPx, uFog, uRelief, uFrost, uGrain, uBlur;
float fh(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y)*p3.z); }
float fn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(fh(i),fh(i+vec2(1.0,0.0)),f.x), mix(fh(i+vec2(0.0,1.0)),fh(i+vec2(1.0,1.0)),f.x), f.y); }`],[`vec2 n = pb.xy*2.0-1.0;`,`vec2 n = (pb.xy*2.0-1.0)*uRelief;`],[`0.05*pb.z);`,`0.05*pb.z*uRelief);`],[`col += spec*mix(0.60, 0.25, uDark)*(0.25 + lum);`,`col += spec*mix(0.60, 0.25, uDark)*(0.25 + lum);
  if (uFrost > 0.5) {
    float rot = fh(floor(px))*6.2832;
    float rad = (4.0 + 54.0*d0)*uPx*uBlur;
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      float an = fi*2.39996 + rot;
      float rr = sqrt((fi + 0.5)/12.0)*rad;
      acc += texture2D(tScene, vUv + vec2(cos(an), sin(an))*rr/uRes).rgb;
    }
    vec3 base = mix(acc/12.0, veil, mix(0.17, 0.06, uDark));
    float cell = max(1.0, uPx*uGrain);
    vec2 gq = floor(px/cell);
    float fine = (fh(gq) + fh(gq.yx + vec2(41.0, 289.0)))*0.5 - 0.5;
    float soft = fn(px/(cell*2.6) + 17.0) - 0.5;
    float mott = fn(px/(uPx*52.0) + 3.0)*0.6 + fn(px/(uPx*140.0) + 9.0)*0.4 - 0.5;
    col = base + (fine*mix(0.150, 0.105, uDark) + soft*mix(0.050, 0.038, uDark) + mott*mix(0.030, 0.024, uDark))*uRelief;
  }`]];function g(){let e=p;for(let[t,n]of h){if(e.split(t).length!==2)return{frag:p,ok:!1};e=e.replace(t,n)}return{frag:e,ok:!0}}var _=g(),oe=_.frag;_.ok;function se(e){return/swiftshader|llvmpipe|softpipe|software|basic render driver/i.test(String(e||``))}function ce(e){if(!e)return``;try{let t=e.getExtension(`WEBGL_debug_renderer_info`);return String(e.getParameter(t?t.UNMASKED_RENDERER_WEBGL:e.RENDERER)||``)}catch{return``}}var le=()=>{let e=document.documentElement.dataset.theme;return e?e===`dark`:matchMedia(`(prefers-color-scheme: dark)`).matches};function ue(e){let t=document.createElement(`canvas`);t.width=t.height=24;let n=t.getContext(`2d`);n.drawImage(e,0,0,24,24);let r=n.getImageData(0,0,24,24).data,i=0,a=0,o=0,s=0;for(let e=0;e<r.length;e+=4){let t=r[e]/255,n=r[e+1]/255,c=r[e+2]/255,l=Math.max(t,n,c),u=l-Math.min(t,n,c);if(s+=.3*t+.59*n+.11*c,u<.12)continue;let ee=l===t?(n-c)/u%6:l===n?(c-t)/u+2:(t-n)/u+4;i+=Math.cos(ee*Math.PI/3)*u,a+=Math.sin(ee*Math.PI/3)*u,o+=u}return{hue:o>8?Math.round((Math.atan2(a,i)*180/Math.PI+360)%360):220,lum:s/(r.length/4)}}var de={garden:ie,mercury:f,photo:ae,plain:m},fe={tex:`pebble`,relief:100,grain:`mid`,blur:50};function v(d,ie,f,ae){let p;try{p=new l({canvas:d,antialias:!1,alpha:!1,powerPreference:`high-performance`})}catch{return null}if(se(ce(p.getContext()))){try{p.dispose(),p.forceContextLoss()}catch{}return null}let m=new s(-1,1,1,-1,0,1),h=new e(new c(2,2)),g=new a;g.add(h);let _=(e,t)=>new u({vertexShader:ne,fragmentShader:e,uniforms:t,depthTest:!1,depthWrite:!1}),v=(e,t)=>{h.material=e,p.setRenderTarget(t),p.render(g,m)},y=!1,b=async(e,t)=>{h.material=e,p.setRenderTarget(t);try{await p.compileAsync(g,m)}catch{}return!y},x=new r(512,512,{minFilter:i,magFilter:i,wrapS:t,wrapT:t,depthBuffer:!1}),S=new r(4,4,{minFilter:i,magFilter:i,depthBuffer:!1}),C={uTime:{value:0},uAspect:{value:1},uMix:{value:0},uDark:{value:+!!le()},uWind:{value:0},uPointer:{value:new n},uPhoto:{value:1},uPhotoAspect:{value:1.5},uLum:{value:.5},tPhoto:{value:null}},w={},pe={},T=_(oe,{tScene:{value:S.texture},tPebble:{value:x.texture},uRes:{value:new n(1,1)},uTile:{value:330},uDark:{value:C.uDark.value},uPx:{value:1},uFog:{value:1},uRelief:{value:1},uFrost:{value:0},uGrain:{value:0},uBlur:{value:1}}),me=ae||fe,E=null,D=1;function O(e){me=e;let t=T.uniforms;t.uRelief.value=e.relief/100,t.uFrost.value=+(e.tex===`frost`),t.uGrain.value=te[e.grain],t.uBlur.value=e.blur/50,D=ee[e.grain],t.uTile.value=330*F*D}let k=ie,A=null,he=!1,j=null,M=!1,ge={};function _e(e){return ge[e]||(ge[e]=(async()=>{let t=w[e]=_(de[e],C);await b(t,S)&&(pe[e]=!0,$())})())}let N=0,P=0,F=1,I=.5,ve=()=>S.setSize(Math.max(2,Math.round(N*I/F*Math.min(F,1.5))),Math.max(2,Math.round(P*I/F*Math.min(F,1.5))));function L(){let e=d.getBoundingClientRect();F=Math.min(window.devicePixelRatio||1,2);let t=Math.max(2,Math.round(e.width*F)),n=Math.max(2,Math.round(e.height*F));(t!==N||n!==P)&&(N=t,P=n,p.setPixelRatio(1),p.setSize(N,P,!1),ve(),C.uAspect.value=N/P,T.uniforms.uRes.value.set(N,P),T.uniforms.uTile.value=330*F*D,T.uniforms.uPx.value=F,$())}let R=matchMedia(`(prefers-reduced-motion: reduce)`),z=R.matches,B=!1,V=0,H=0,U=f?f.clock:0,W=f?.18:0,G=!0,K=+!f,q={x:0,y:0,tx:0,ty:0},J=0,Y=0,X=0,Z=0,ye=0,be=0,xe=e=>!!pe[e]&&(e!==`photo`||!!j);function Se(e){if(V=0,y||document.hidden||!M)return;let t=e-H,n=z||k===`plain`&&(A===`plain`||!A);if(!n&&t<30){Q();return}let r=Math.min(.1,t/1e3||0);H=e;let i=A!==k;i&&xe(k)&&(K>=.999||!A)&&(A=k,E&&=(O(E),null));let a=A===k&&A?0:1;K+=(a-K)*Math.min(1,r*(a?9:3.2)),Math.abs(a-K)<.004&&(K=a);let o=+!!le();C.uDark.value+=(o-C.uDark.value)*Math.min(1,r*5),Math.abs(o-C.uDark.value)<.002&&(C.uDark.value=o),W+=((he?1:.18)-W)*Math.min(1,r*1.5),U+=r*(.55+W*.9),q.x+=(q.tx-q.x)*Math.min(1,r*5),q.y+=(q.ty-q.y)*Math.min(1,r*5),C.uTime.value=n?12:U+12,C.uWind.value=W,C.uPointer.value.set(q.x,q.y),T.uniforms.uDark.value=C.uDark.value,T.uniforms.uFog.value=K;let s=performance.now();A&&w[A]&&v(w[A],S),v(T,null),Y+=performance.now()-s,J++,n?(X=0,J=0,Y=0):X||=e,!n&&e-X>2e3&&(Z=J*1e3/(e-X),ye=Y/J,J=0,Y=0,X=e,!z&&Z<12?(z=!0,B=!0):!z&&Z<20?++be>=2&&(be=0,I>.26?(I=Math.max(.25,I-.12),ve()):(z=!0,B=!0)):be=0);let c=i||K!==a||C.uDark.value!==o||Math.abs(q.tx-q.x)>.002||Math.abs(q.ty-q.y)>.002;(!n||c||G)&&(G=!1,Q())}function Q(){!V&&!y&&M&&(V=requestAnimationFrame(Se))}function $(){G=!0,Q()}let Ce=e=>{z||k===`plain`||(q.tx=e.clientX/window.innerWidth*2-1,q.ty=1-e.clientY/window.innerHeight*2,Q())},we=()=>{document.hidden||(H=performance.now(),X=0,J=0,Y=0,$())},Te=()=>{z=R.matches||B,$()},Ee=matchMedia(`(prefers-color-scheme: dark)`),De=new MutationObserver($);return window.addEventListener(`resize`,L),window.addEventListener(`pointermove`,Ce,{passive:!0}),document.addEventListener(`visibilitychange`,we),R.addEventListener(`change`,Te),Ee.addEventListener(`change`,$),De.observe(document.documentElement,{attributes:!0,attributeFilter:[`data-theme`]}),L(),O(me),(async()=>{let e=_(re,{uCells:{value:36}});await b(e,x)&&(v(e,x),e.dispose(),await b(T,null)&&(await _e(k),y||(M=!0,H=performance.now(),d.dataset.on=`1`,$())))})(),{setScene(e,t){t&&(e===A&&e===k?O(t):E=t),k=e,e===`plain`&&(q.tx=0,q.ty=0),_e(e),$()},setTexture(e){k!==A&&E?E=e:O(e),$()},setBusy(e){he!==e&&(he=e,$())},setPhoto(e){let t=j;if(!e)return j=null,C.tPhoto.value=null,t&&t.dispose(),$(),null;let n=e.naturalWidth||e.width,r=e.naturalHeight||e.height,a=Math.min(1,1600/Math.max(n,r)),s=Math.max(2,Math.round(n*a)),c=Math.max(2,Math.round(r*a)),l=document.createElement(`canvas`);l.width=s,l.height=c,l.getContext(`2d`).drawImage(e,0,0,s,c),j=new o(l),j.minFilter=i,j.magFilter=i,j.generateMipmaps=!1;let u=ue(l);return C.tPhoto.value=j,C.uPhotoAspect.value=s/c,C.uLum.value=u.lum,t&&t.dispose(),$(),u},kick:$,snap(e=1600){if(!M||!A||!w[A]||y)return null;try{v(w[A],S),v(T,null);let t=Math.min(1,e/d.width),n=document.createElement(`canvas`);return n.width=Math.max(2,Math.round(d.width*t)),n.height=Math.max(2,Math.round(d.height*t)),n.getContext(`2d`).drawImage(d,0,0,n.width,n.height),{img:n.toDataURL(`image/jpeg`,.82),clock:U}}catch{return null}},stats:()=>({fps:Z,ms:ye,scale:I,scene:A||``,ready:M,still:z}),destroy(){y=!0,cancelAnimationFrame(V),window.removeEventListener(`resize`,L),window.removeEventListener(`pointermove`,Ce),document.removeEventListener(`visibilitychange`,we),R.removeEventListener(`change`,Te),Ee.removeEventListener(`change`,$),De.disconnect(),j&&j.dispose();for(let e of Object.values(w))e&&e.dispose();x.dispose(),S.dispose(),T.dispose(),h.geometry.dispose(),p.dispose()}}}export{v as createGlass};