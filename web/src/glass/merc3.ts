// 水银（头像、顶栏的队友水银、发送按钮、开关里的珠子、进度条、验收的对勾）改由 three.js 来画。
// 老板 2026-11-10："包括之前水银头像这些，也要用 three.js 重构"。
// 怎么分工：public/mercury.js 还是管"每颗水珠在哪、多大、怎么流"（那些是老板一版版调出来的，一行不动），
// 它把一组液团（[x, y, 半径]，单位是画布高度）交到这里的 painter，这里用 three.js 画出来、拷进页面上的普通画布。
// 和原来比，变的是水银照出来的东西：以前是一间灰白的摄影棚，现在照的是玻璃后面那个世界——
// 绿植就带一点绿、夜里是冷光、自己的图片就带图片的主色调，所以头像和背景是同一个地方的东西。
// 形状（很多个小液团叠成一个场，过 1 的地方是水银）和原来完全一样，头像不会变形。
// 不卡：每种液团数一个程序，在后台编译；会动的头像在编好之前这一帧不画（mercury.js 的 lazy），要马上出图的才等。
import { Color, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderer } from 'three';

const VERT = 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }';
// 照出来的世界：原来的摄影棚（柔光箱 + 两束光），上半边乘 uSky、下半边乘 uGround
const ENV = `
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
}`;
const FRAG = (N: number) => `
precision highp float;
uniform vec2 uRes;uniform float uTime;uniform float uDark;uniform float uPersp;uniform float uLift;uniform float uS;uniform vec3 uB[${N}];uniform vec3 uSky;uniform vec3 uGround;
float fo(vec2 p){float f=0.0;for(int i=0;i<${N};i++){vec2 d=p-uB[i].xy;float r2=uB[i].z*uB[i].z;f+=r2/(dot(d,d)+0.06*r2+1e-7);}return f;}
float hg(float f){return 0.068*uS*sqrt(clamp(1.0-exp(-3.6*(f-1.0)),0.0,1.0));}
${ENV}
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
}`;

type Opt = { time?: number; persp?: number; lift?: number; s?: number; lazy?: boolean };
type Prog = { m: ShaderMaterial; B: Float32Array; ready: boolean };

const isDark = () => getComputedStyle(document.documentElement).getPropertyValue('--blend').trim() === 'screen';
// 玻璃后面是什么，水银就带一点它的颜色（上半边照天、下半边照地）
function tints(dark: boolean): { sky: Color; ground: Color } {
  const de = document.documentElement, scene = de.dataset.scene || 'mercury';
  if (scene === 'garden') return dark ? { sky: new Color(0.86, 1.0, 0.96), ground: new Color(0.52, 0.86, 0.74) } : { sky: new Color(0.97, 1.0, 0.94), ground: new Color(0.66, 0.88, 0.56) };
  if (scene === 'photo') {
    const hue = Number(de.style.getPropertyValue('--ah')) || 220;
    return { sky: new Color().setHSL(hue / 360, 0.25, dark ? 0.9 : 0.96), ground: new Color().setHSL(hue / 360, 0.5, dark ? 0.66 : 0.74) };
  }
  return { sky: new Color(1, 1, 1), ground: new Color(1, 1, 1) };
}

export function createPainter(): ((el: HTMLCanvasElement, list: number[][], o: Opt, w: number, h: number, ctx: CanvasRenderingContext2D) => boolean) | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  let renderer: WebGLRenderer;
  try { renderer = new WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true }); } catch (_) { return null; }
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new Mesh(new PlaneGeometry(2, 2)), stage = new Scene();
  quad.frustumCulled = false;
  stage.add(quad);
  let tint = tints(isDark()), tintKey = '', lost = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; });
  const progs = new Map<number, Prog>();
  function program(N: number): Prog {
    let p = progs.get(N);
    if (p) return p;
    const B = new Float32Array(N * 3);
    const m = new ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG(N), depthTest: false, depthWrite: false, blending: NoBlending,
      uniforms: { uRes: { value: new Vector2(1, 1) }, uTime: { value: 1.2 }, uDark: { value: 0 }, uPersp: { value: 0.35 }, uLift: { value: 0.3 }, uS: { value: 1 }, uB: { value: B }, uSky: { value: tint.sky }, uGround: { value: tint.ground } },
    });
    p = { m, B, ready: false };
    progs.set(N, p);
    const pp = p;
    quad.material = m; renderer.setRenderTarget(null);
    renderer.compileAsync(stage, cam).then(() => { pp.ready = true; }, () => { pp.ready = true; });
    return p;
  }
  // 常用的几种先编上：单颗头像 4、两颗 8、主脑三颗 12、四颗 16、开关珠子 4
  for (const n of [4, 12, 8, 16]) program(n);

  return (el, list, o, w, h, ctx) => {
    if (lost || !list.length) return false;
    const p = program(list.length);
    // 会动的（lazy）：还在后台编译就先不画这一帧；要马上出图的只好等（three 会现编）
    if (!p.ready && o.lazy) return false;
    if (canvas.width < w || canvas.height < h) renderer.setSize(Math.max(canvas.width, w), Math.max(canvas.height, h), false);
    const u = p.m.uniforms, dark = isDark(), de = document.documentElement;
    // 外观、深浅色、图片的主色调变了：换一套颜色
    const key = (de.dataset.scene || '') + '|' + (dark ? 1 : 0) + '|' + de.style.getPropertyValue('--ah');
    if (key !== tintKey) { tintKey = key; tint = tints(dark); }
    u.uSky.value = tint.sky; u.uGround.value = tint.ground;
    for (let i = 0; i < list.length; i++) { const b = list[i]; p.B[i * 3] = b[0]; p.B[i * 3 + 1] = b[1]; p.B[i * 3 + 2] = b[2]; }
    u.uRes.value.set(w, h); u.uTime.value = o.time == null ? 1.2 : o.time; u.uDark.value = dark ? 1 : 0;
    u.uPersp.value = o.persp == null ? 0.35 : o.persp; u.uLift.value = o.lift == null ? (dark ? 0.22 : 0.30) : o.lift; u.uS.value = o.s || 1;
    quad.material = p.m;
    renderer.setRenderTarget(null);
    // 共用画布只变大不变小，每次只用左下角 w×h 那一块（和原来一样的办法）
    renderer.setScissorTest(true); renderer.setScissor(0, 0, w, h); renderer.setViewport(0, 0, w, h);
    renderer.clear(true, false, false);
    renderer.render(stage, cam);
    p.ready = true;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h);
    return true;
  };
}
