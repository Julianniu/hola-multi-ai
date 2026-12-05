// 水银（WebGL）· V3「银白水银 + 层叠玻璃」
// 规矩：水银只在"有事发生"时动。一直活着的只有顶栏的队友水银（Merc.lights，平时很慢地呼吸）；
// 其他都是平时静止、碰到才动：水银按钮（Merc.button：鼠标移上去鼓一下、按下去压扁、忙的时候里面流动）、
// 开关里的水银珠（Merc.bead 画一张静止的图给 CSS 用）、更新进度条（Merc.bar：只在检查 / 下载时流）、
// 验收通过的对勾（canvas.merc data-merc="check"，播一次停在最后一帧）。背景的液态银（Merc.wall）只画一次。
// 原理：很多个小液团叠成一个"场"，场值过 1 的地方就是水银，所以轮廓不规则、会牵出液桥、会融合；
// 镜面反射一个单色的摄影棚（柔光箱 + 两束白光），红绿蓝三个通道错开一点点，边缘有金属的色散。
// 只用一个隐藏的 WebGL 画布画所有水银，画完复制到页面上的普通画布里（浏览器同时能开的 WebGL 数量有限）。
// 电脑不支持 WebGL 时：对勾画成一笔普通的勾，顶栏画几个灰色圆点，按钮和开关用 CSS 自己的银色渐变（不报错）。
(function () {
  'use strict';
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
  col+=vec3(1.0)*0.5*pow(max(dot(r,normalize(vec3(-0.70,0.55,0.45))),0.0),30.0);
  return col;
}`;
  // uS = 整体放大倍数（高度跟着放大，所以大水珠和顶栏的小水珠质感一样）；uLift = 反射往上抬多少（越大越亮）
  const FRAG = (N) => `
precision highp float;
uniform vec2 uRes;uniform float uTime;uniform float uDark;uniform float uPersp;uniform float uLift;uniform float uS;uniform vec3 uB[${N}];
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
  // 背景：一整片起伏的液态银（只画一次，定格）
  const WALL = `
precision highp float;uniform vec2 uRes;uniform float uDark;
float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hs(i),hs(i+vec2(1.0,0.0)),f.x),mix(hs(i+vec2(0.0,1.0)),hs(i+vec2(1.0,1.0)),f.x),f.y);}
float fb(vec2 p){float v=0.0,a=0.5;for(int i=0;i<5;i++){v+=a*ns(p);p=p*2.03+vec2(1.7,9.2);a*=0.5;}return v;}
float H(vec2 p){vec2 q=vec2(fb(p+0.06),fb(p+vec2(5.2,1.3)-0.045));return fb(p*0.9+1.8*q);}
void main(){
  vec2 p=gl_FragCoord.xy/uRes.y*1.05;float e=0.006;float h=H(p);
  vec3 n=normalize(vec3((h-H(p+vec2(e,0.0)))/e*0.065,(h-H(p+vec2(0.0,e)))/e*0.065,1.0));
  vec3 r=reflect(vec3(0.0,0.0,-1.0),n);float y=r.y;vec3 c;
  if(uDark>0.5){c=mix(vec3(0.045,0.047,0.052),vec3(0.20,0.205,0.215),smoothstep(-0.35,0.55,y));c+=vec3(0.34)*exp(-pow((r.x+0.25)/0.22,2.0)-pow((y-0.30)/0.18,2.0));}
  else{c=mix(vec3(0.70,0.71,0.73),vec3(0.955,0.957,0.962),smoothstep(-0.35,0.55,y));c+=vec3(0.10)*exp(-pow((r.x+0.25)/0.22,2.0)-pow((y-0.30)/0.18,2.0));c*=1.0-0.10*exp(-pow((y+0.10)/0.12,2.0));}
  gl_FragColor=vec4(c,1.0);
}`;
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const spring = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-6 * t) * Math.cos(10 * t));
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dprOf = () => Math.min(window.devicePixelRatio || 1, 2);
  const OFF = [-9, 0, 0];

  // ---------- 没有显卡加速的电脑（5.9.2）：水银平时不流动
  // 这类电脑上每一帧水银都是处理器硬算出来的（云桌面、虚拟机、有的远程桌面、显卡驱动被浏览器内核拉黑的机器）。
  // 2026-12-05 在 GitHub 的 Windows 云电脑上量过（4 个逻辑处理器，三台不同的机器结果一致）：窗口停在空白的新对话页、什么都不干，
  // Hola 一直占着 0.6~0.9 个处理器核；把头像的循环停掉 = 0。也就是全花在"头像每秒流动 30 次"上。
  // 所以这类电脑上：头像、顶栏那组水银平时停在当前这一帧，队友干活 / 开会时照常流动，干完缓下来再停。
  // 有显卡的电脑一切照旧（老板定的：头像要"灵动"）。系统里开了"减少动态效果"的也一样歇着（本来就不流动，以前却照样每秒重画 30 张一样的）。
  // 显卡名字的认法和 web/src/glass/soft.ts 的 softwareRenderer 是同一条（tests/app.test.js 看着两边一致）；认不出来的一律当有显卡。
  const softName = (name) => /swiftshader|llvmpipe|softpipe|software|basic render driver/i.test(String(name || ''));
  let softSeen = false, softForce = null;   // softSeen：这台电脑的 WebGL 是处理器硬算的；softForce：Merc.calm(true/false) 指定的（测试用）
  const isSoft = () => (softForce == null ? softSeen : softForce);
  // 连 WebGL 都没有的电脑（水银根本画不出来，头像显示的是底下那张图）：更没必要一直转
  const noGl = () => broken && !painter;
  const REST_MS = 400;   // 歇着的时候隔多久看一眼"要不要重画一张"（大小变了、换了深浅色、刚露出来）

  // ---------- 共用的 WebGL
  let glc = null, gl = null, progs = {}, wallProg = null, broken = false;
  // 新页面（压花玻璃界面，2026-11-10）：水银改由 three.js 来画（web/src/glass/merc3.ts 用 Merc.setPainter 接进来）。
  // 这里的摆法、动法（每颗水珠在哪、多大、怎么流）一行不变，只是"把这一组液团画出来"这一步换了人；没接进来时照旧用下面这套。
  let painter = null;
  // 5.2.3：显卡支持"后台编译"（KHR_parallel_shader_compile）时，会动的头像不等编译完：编译好之前这一帧先不画，下一帧再看。
  // 以前第一次画每种水滴数都要停下来等编译（开页面那一下卡几百毫秒）。要马上出图的（静止头像、按钮）照旧等
  let par = null;
  function compile(fs, lazy) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!lazy && !gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader'); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}'));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    const cache = {};
    const pr = { p, a: -1, done: false, U: (n) => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n))) };
    pr.ok = (wait) => {
      if (pr.done) return true;
      if (!wait && lazy && par && !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR)) return false;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link');
      pr.a = gl.getAttribLocation(p, 'a'); pr.done = true; return true;
    };
    if (!lazy || !par) pr.ok(true);
    return pr;
  }
  function program(N, lazy) { return progs[N] || (progs[N] = Object.assign(compile(FRAG(N), lazy), { B: new Float32Array(N * 3) })); }
  function ready() {
    if (painter) return true;
    if (broken) return false;
    if (gl) return true;
    try {
      glc = document.createElement('canvas');
      gl = glc.getContext('webgl', { premultipliedAlpha: true, antialias: true, alpha: true, preserveDrawingBuffer: true });
      if (!gl) throw new Error('no webgl');
      try { const dbg = gl.getExtension('WEBGL_debug_renderer_info'); softSeen = softName(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); } catch (_) { softSeen = false; }
      par = gl.getExtension('KHR_parallel_shader_compile');
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; progs = {}; wallProg = null; });
      // 常用的几种水滴数先在后台编译上（头像、顶栏、开关珠子），真用到时多半已经编好，不用停下来等
      // 编好后在 1×1 的角上先画一下（不读回来、主线程不用等）：显卡驱动趁空把它准备好，第一次真画时就不会停顿
      if (par) {
        wallProg = compile(WALL, true); for (const n of [4, 8, 12]) program(n, true);
        const warm = () => {
          if (!gl) return;
          let left = 0;
          for (const pr of [wallProg, ...Object.values(progs)]) {
            if (!pr || pr.warm) continue;
            if (!pr.ok()) { left++; continue; }
            try { use(pr, 1, 1); gl.drawArrays(gl.TRIANGLES, 0, 3); } catch (_) {}
            pr.warm = true;
          }
          if (left) requestAnimationFrame(warm);
        };
        requestAnimationFrame(warm);
      }
      return true;
    } catch (_) { broken = true; gl = null; return false; }
  }
  const isDark = () => getComputedStyle(document.documentElement).getPropertyValue('--blend').trim() === 'screen';
  // 5.2.3：共用画布只会变大、不来回改尺寸（以前每画一个不同大小的头像就重设一次画布 = 重新分配显存，侧栏头像一动就卡）。
  // 每次只用左下角 w×h 那一块（gl_FragCoord 从左下角算起），拷出去时取同一块
  function use(pr, w, h) {
    if (glc.width < w || glc.height < h) { glc.width = Math.max(glc.width, w); glc.height = Math.max(glc.height, h); }
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h);
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(pr.p); gl.enableVertexAttribArray(pr.a); gl.vertexAttribPointer(pr.a, 2, gl.FLOAT, false, 0, 0);
  }
  const blit = (ctx, w, h) => ctx.drawImage(glc, 0, glc.height - h, w, h, 0, 0, w, h);
  // 把一组液团画进 el（普通 2D 画布）。list 里每项是 [x, y, 半径]，单位是画布高度
  function paint(el, list, o) {
    const w = el.width, h = el.height, ctx = el.getContext('2d');
    if (!ctx || !w || !h) return false;
    if (painter) { try { return !!painter(el, list, o, w, h, ctx); } catch (_) { return false; } }
    if (!ready()) return false;
    try {
      const pr = program(list.length, o.lazy);
      if (!pr.ok(!o.lazy)) return false;
      use(pr, w, h);
      list.forEach((b, i) => pr.B.set(b, i * 3));
      gl.uniform2f(pr.U('uRes'), w, h); gl.uniform1f(pr.U('uTime'), o.time == null ? 1.2 : o.time); gl.uniform1f(pr.U('uDark'), isDark() ? 1 : 0);
      gl.uniform1f(pr.U('uPersp'), o.persp == null ? 0.35 : o.persp); gl.uniform1f(pr.U('uLift'), o.lift == null ? (isDark() ? 0.22 : 0.30) : o.lift); gl.uniform1f(pr.U('uS'), o.s || 1);
      gl.uniform3fv(pr.U('uB'), pr.B);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      ctx.clearRect(0, 0, w, h);
      blit(ctx, w, h);
      return true;
    } catch (_) { broken = true; return false; }
  }
  // 画布像素大小跟着它在页面上的大小 × 屏幕缩放
  function fit(el) {
    const d = dprOf(), cw = Math.round(el.clientWidth * d), ch = Math.round(el.clientHeight * d);
    if (!cw || !ch) return false;
    if (el.width !== cw || el.height !== ch) { el.width = cw; el.height = ch; }
    return true;
  }

  // ---------- 一颗水珠（顶栏每位队友、水银按钮都是它）：一大三小在里面流，整体放大 s 倍
  const SUB = [[0.072, 0, 0], [0.056, 0.62, 1.7], [0.048, 0.8, 3.4], [0.026, 1.25, 5.1]];
  function drop(t, cx, cy, ang, s, amp, size) {
    return SUB.map(([r, orbit, ph], j) => {
      const o = orbit * 0.045 * amp, u = Math.cos(t * (0.5 + 0.2 * j) + ph) * o, v = Math.sin(t * (0.6 + 0.2 * j) + ph) * o * 0.8;
      return [(cx + u * Math.cos(ang) - v * Math.sin(ang)) * s, (cy + u * Math.sin(ang) + v * Math.cos(ang)) * s - 0.012 * s, r * size * s];
    });
  }

  // ---------- 验收通过：一滴水银落下，顺着笔画流成一个对勾（播一次，停在最后一帧）
  const CHECK = [[-0.23, 0.0], [-0.075, -0.15], [0.235, 0.17]];
  function checkPoint(u) {
    const [a, b, c] = CHECK, l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]), s = u * (l1 + l2);
    if (s <= l1) return [a[0] + (b[0] - a[0]) * s / l1, a[1] + (b[1] - a[1]) * s / l1];
    const v = (s - l1) / l2;
    return [b[0] + (c[0] - b[0]) * v, b[1] + (c[1] - b[1]) * v];
  }
  function checkBlobs(t, N) {
    const out = [], grow = spring(clamp(t / 0.55)), S = 1.7;
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const home = [Math.cos(t * 1.7 + i * 1.3) * 0.022, -0.02 + Math.sin(t * 1.4 + i * 2.2) * 0.022];
      const go = spring(clamp((t - 0.5 - 0.6 * u) / 0.75));
      const q = checkPoint(u), wave = Math.sin(t * 3.2 - u * 9) * 0.004 * go;
      out.push([(home[0] + (q[0] - home[0]) * go - wave * 0.7) * S, (home[1] + (q[1] - home[1]) * go + wave) * S, (0.0178 + 0.0018 * Math.sin(t * 2.1 + i * 0.7)) * grow * S]);
    }
    return out;
  }
  function fallbackCheck(el) {
    const ctx = el.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    const s = Math.min(el.width, el.height);
    ctx.strokeStyle = getComputedStyle(el).color || '#5A5F68'; ctx.lineWidth = s * 0.1; ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(el.width / 2 - s * 0.3, el.height / 2); ctx.lineTo(el.width / 2 - s * 0.1, el.height / 2 + s * 0.2); ctx.lineTo(el.width / 2 + s * 0.32, el.height / 2 - s * 0.22); ctx.stroke();
  }
  const END = 2.4;
  function frame(el, now) {
    if (!fit(el)) return;
    const e = Math.min((now - el._start) / 1000, END);
    if (!paint(el, checkBlobs(e, 30), { time: 1.2, persp: 0.55, lift: 0.12 })) fallbackCheck(el);
  }
  const live = new Set(), played = new Map();
  let raf = 0;
  function loop(now) {
    raf = 0;
    for (const el of [...live]) {
      if (!el.isConnected) { live.delete(el); continue; }
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) continue; // 不在屏幕上就先不画
      frame(el, now);
      if ((now - el._start) / 1000 >= END) live.delete(el);
    }
    if (live.size) raf = requestAnimationFrame(loop);
  }
  function bind(el) {
    if (el._merc) return;
    el._merc = true;
    const d = el.dataset, key = (d.key || '') + ':' + (d.state || 'pass'), now = performance.now();
    const ts = +d.ts || 0, fresh = ts && Date.now() - ts < 15000;
    if (played.has(key)) { el._start = played.get(key); if ((now - el._start) / 1000 < END) live.add(el); }
    else if (fresh && !reduce()) { el._start = now; played.set(key, now); live.add(el); }
    else { el._start = now - 1e6; played.set(key, el._start); }
    requestAnimationFrame((t) => frame(el, t));
    if (live.size && !raf) raf = requestAnimationFrame(loop);
  }

  // ---------- 顶栏的队友水银：每位队友一颗，严格摆在正多边形的顶点上（2 = 左右、3 = 正三角形、4 = 正方形……），中心对称；
  // 每颗里面的流动都一样，只是按自己的角度转过去，所以任何时刻整体都是中心对称的。
  // 三种状态：idle = 各自分开、很慢地呼吸；meet = 开会中，参会的几颗融在一起又分开、反复；merge = 得出结论，融成一滩。
  // 不在线的那颗缩小；不参会的（帮手、这次没选上的）开会时待在原地。
  function lights(el) {
    let drops = [], mode = 'idle', last = 0, raf = 0, clock = 0, timer = 0, drawn = '';
    const t0 = performance.now();
    const shape = (n) => {
      if (n <= 1) return { ang: [Math.PI / 2], rad: 0, ds: 1.15 };
      if (n === 2) return { ang: [Math.PI, 0], rad: 0.22, ds: 1 };
      // 5.9.0 四颗以上：以前圈太大（4 颗 0.235、5 颗以上 0.27），下面一排贴着甚至超出画布下沿，看着整组偏下、被裁掉；
      // 现在圈收小，颗数越多每颗越小，保证整组留在画布里、上下左右居中
      return { ang: Array.from({ length: n }, (_, i) => Math.PI / 2 + (2 * Math.PI * i) / n + (n === 4 ? Math.PI / 4 : 0)), rad: n === 3 ? 0.2 : n === 4 ? 0.2 : 0.215, ds: n === 3 ? 1 : n === 4 ? 0.7 : Math.max(0.4, 0.56 - (n - 5) * 0.05) };
    };
    function tick(now) {
      raf = 0;
      if (!el.isConnected) return;
      const idle = mode === 'idle' && drops.every((d) => d.k < 0.002);
      // 歇着（没有显卡加速的电脑、或系统开了"减少动态效果"，见最上面的说明）：平时不流动，样子该变时才重画一张
      const rest = idle && (isSoft() || reduce() || noGl());
      // 平时一秒画 15 次就够了（动得很慢）；开会、合并时 30 次
      if (!document.hidden && now - last > (idle ? 66 : 33)) {
        const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
        if (!rest) clock += dt * (reduce() ? 0 : mode === 'idle' ? 0.35 : 1);
        const t = (now - t0) / 1000, cyc = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 4.2);
        for (const d of drops) {
          const target = !d.join || mode === 'idle' ? 0 : mode === 'merge' ? 1 : cyc;
          d.k += (target - d.k) * (1 - Math.exp(-dt * (mode === 'meet' ? 6 : 2.4)));
        }
        const sig = rest ? [el.clientWidth, el.clientHeight, dprOf(), isDark() ? 1 : 0, drops.map((d) => d.id + (d.on ? '+' : '-')).join(',')].join('|') : '';
        if (!rest || sig !== drawn) { draw(); drawn = sig; }
      }
      if (!rest) raf = requestAnimationFrame(tick);
      else if (!timer) timer = setTimeout(() => { timer = 0; if (!raf) raf = requestAnimationFrame(tick); }, REST_MS);
    }
    function draw() {
      if (!drops.length || !fit(el)) return;
      const { ang, rad, ds } = shape(drops.length), out = [], t = clock;
      const breathe = 1 + 0.035 * Math.sin(t * 1.6);
      drops.forEach((d, i) => {
        const a = ang[i], k = d.k, cx = Math.cos(a) * rad * (1 - 0.95 * k), cy = Math.sin(a) * rad * (1 - 0.95 * k);
        const shrink = 1 - 0.2 * Math.max(0, (k - 0.75) / 0.25);
        out.push(...drop(t, cx, cy, a, 1.42, (1 - 0.4 * k) * (mode === 'idle' ? 0.7 : 1), ds * breathe * shrink * (d.on ? 1 : drops.length > 3 ? 0.8 : 0.6)));   // 不在线的那颗缩小；四颗以上本来就小，少缩一点，免得看着大小不一
      });
      if (!paint(el, out, { time: 1.2, persp: 0.35 })) fallbackLights();
    }
    // 没有 WebGL：画几个普通的灰色圆点
    function fallbackLights() {
      const ctx = el.getContext('2d'); if (!ctx) return;
      const { ang, rad } = shape(drops.length), w = el.width, h = el.height;
      ctx.clearRect(0, 0, w, h);
      drops.forEach((d, i) => {
        const k = d.k, x = w / 2 + Math.cos(ang[i]) * rad * (1 - 0.9 * k) * h * 1.42, y = h / 2 - Math.sin(ang[i]) * rad * (1 - 0.9 * k) * h * 1.42;
        ctx.globalAlpha = d.on ? 0.9 : 0.35; ctx.fillStyle = '#9AA0A9'; ctx.beginPath(); ctx.arc(x, y, h * 0.13, 0, Math.PI * 2); ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    return {
      // list: [{ id, on, join }]；mode: idle / meet / merge
      set(list, m) {
        const old = new Map(drops.map((d) => [d.id, d]));
        drops = list.map((x) => Object.assign(old.get(x.id) || { k: 0 }, x));
        mode = m || 'idle';
        if (!raf) raf = requestAnimationFrame(tick);
      },
      redraw() { draw(); },
    };
  }

  // ---------- 水银按钮：<button class="mb"><canvas class="mbc"></canvas><svg …/></button>，然后 Merc.button(按钮)
  // 平时是一颗静止的水珠；鼠标移上去鼓一点，按下去压扁再弹回；busy(true) 时里面的水银流动（比如正在检查更新）
  const buttons = new Set();
  let btnRaf = 0;
  function button(btn) {
    if (!btn || btn._mb) return btn && btn._mb;
    let cv = btn.querySelector('canvas.mbc');
    if (!cv) { cv = document.createElement('canvas'); cv.className = 'mbc'; cv.setAttribute('aria-hidden', 'true'); btn.prepend(cv); }
    const m = { btn, cv, h: 0, p: 0, hv: 0, pv: 0, busy: false, clk: 0, key: '' };
    btn.addEventListener('pointerenter', () => { m.h = 1; wake(); });
    btn.addEventListener('pointerleave', () => { m.h = 0; m.p = 0; wake(); });
    btn.addEventListener('pointerdown', () => { m.p = 1; wake(); });
    window.addEventListener('pointerup', () => { if (m.p) { m.p = 0; wake(); } });
    m.api = { busy(v) { m.busy = !!v; wake(); }, redraw() { m.key = ''; wake(); } };
    btn._mb = m.api;
    buttons.add(m);
    wake();
    return m.api;
  }
  function wake() { if (!btnRaf) btnRaf = requestAnimationFrame(btnLoop); }
  let btnLast = 0;
  function btnLoop(now) {
    btnRaf = 0;
    const dt = Math.min(0.05, (now - (btnLast || now)) / 1000); btnLast = now;
    let moving = false;
    for (const m of [...buttons]) {
      if (!m.btn.isConnected) { buttons.delete(m); continue; }
      m.hv += ((m.h ? 1 : 0) - m.hv) * (1 - Math.exp(-dt * 12));
      m.pv += ((m.p ? 1 : 0) - m.pv) * (1 - Math.exp(-dt * 20));
      if (m.busy && !reduce()) m.clk += dt * 3.2;
      const off = m.btn.disabled ? 1 : 0;
      const key = [m.hv.toFixed(3), m.pv.toFixed(3), m.clk.toFixed(2), off, m.cv.clientWidth, isDark() ? 1 : 0].join('|');
      if (Math.abs(m.hv - m.h) > 0.002 || Math.abs(m.pv - m.p) > 0.002 || (m.busy && !reduce())) moving = true;
      if (key === m.key || document.hidden) continue;
      m.key = key;
      if (!fit(m.cv)) continue;
      // 画布比按钮四周各大 12px（给影子留位置），所以水珠的大小按比例算
      const B = m.btn.clientWidth, C = m.cv.clientWidth, s = (B / 2) / C / 0.15;
      const br = (1 + 0.03 * Math.sin(m.clk * 1.6)) * (1 + 0.07 * m.hv);
      const list = SUB.map(([r, orbit, ph], j) => {
        const o = orbit * 0.045 * (m.busy ? 1.8 : 1), u = Math.cos(m.clk * (0.5 + 0.2 * j) + ph) * o, v = Math.sin(m.clk * (0.6 + 0.2 * j) + ph) * o * 0.8;
        return [u * 1.42 * s * (1 + 0.14 * m.pv), (v * 1.42 - 0.012) * s * (1 - 0.14 * m.pv), r * 1.42 * s * br * (1 - 0.04 * m.pv)];
      });
      if (paint(m.cv, list, { time: 1.2, s })) m.btn.classList.add('merc-on');
    }
    if (moving) btnRaf = requestAnimationFrame(btnLoop);
  }

  // ---------- 开关里的水银珠：画一张静止的图（每种深浅色一张），交给 CSS 当开关圆点的背景
  function beadURL(px) {
    if (!ready()) return '';
    const c = document.createElement('canvas'); c.width = c.height = px;
    const R = 0.235 / 0.5 * 0.42; // 珠子占画布的比例
    const list = [[0, 0.01, R], [0.02, -0.005, R * 0.8], [-0.025, -0.01, R * 0.55], [-0.02, 0.02, R * 0.5]];
    return paint(c, list, { time: 1.2, persp: 0.3, lift: 0.24, s: 2.2 }) ? c.toDataURL('image/png') : '';
  }
  function setBead() {
    const u = beadURL(96);
    if (u) document.documentElement.style.setProperty('--bead', `url("${u}")`);
  }

  // ---------- 进度条：一条水银在槽里往前流（下载）、来回晃（检查中）；平时一颗小水珠歇在左边，完全静止
  function bar(el) {
    let mode = 'idle', target = 0, fill = 0, slosh = 0, last = 0, raf = 0, since = performance.now(), key = '';
    function tick(now) {
      raf = 0;
      if (!el.isConnected) return;
      const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
      const el2 = (now - since) / 1000;
      fill += (target - fill) * (1 - Math.exp(-dt * (target > fill ? 30 : 5)));
      slosh += ((mode === 'checking' ? 1 : 0) - slosh) * (1 - Math.exp(-dt * 6));
      const moving = Math.abs(target - fill) > 0.002 || slosh > 0.01 || mode === 'downloading';
      if (!document.hidden && fit(el)) {
        // 水珠大小按画布高度算（原型里槽高 14px、画布 64px）
        const kk = 64 / Math.max(20, el.clientHeight), asp = el.width / el.height, x0 = -asp / 2 + 0.12 * kk, full = asp - 0.24 * kk, gap = 0.085 * kk, len = full * fill, out = [];
        const n = Math.max(1, Math.round(len / gap) + 1), sx = -(full / 2 - 0.3) * Math.cos(el2 * 3.1) * slosh, sv = (full / 2 - 0.3) * 3.1 * Math.sin(el2 * 3.1) * slosh;
        const wob = mode === 'downloading' && !reduce() ? 1 : 0;
        for (let i = 0; i < 90; i++) {
          if (fill > 0.01) { out.push(i < n ? [x0 + Math.min(len, i * gap), 0.003 * kk * wob * Math.sin(now / 333 + i * 0.4), (i === 0 ? 0.07 : 0.05) * kk] : OFF); continue; }
          if (slosh > 0.02 && i < 9) { const k = i / 8 - 0.5, st = Math.min(0.5, Math.abs(sv) * 0.07); out.push([sx + k * (0.55 + st) * kk - sv * 0.03 * (0.5 - Math.abs(k)), 0, (0.056 - Math.abs(k) * 0.016) * kk]); continue; }
          out.push(i === 0 ? [x0, 0, 0.065 * kk * (1 - slosh)] : OFF);
        }
        out.push(fill > 0.01 ? [x0 + len, 0, 0.074 * kk] : OFF);
        const k2 = [fill.toFixed(3), slosh.toFixed(3), wob ? now.toFixed(0) : 0, el.width, isDark() ? 1 : 0].join('|');
        if (k2 !== key) { key = k2; paint(el, out, { time: 1.2, persp: 0.05 }); }
      }
      if (moving) raf = requestAnimationFrame(tick);
    }
    const go = () => { if (!raf) raf = requestAnimationFrame(tick); };
    go();
    return {
      // mode: idle / checking / downloading / ready / latest；p: 下载进度 0~1（不知道时自己慢慢涨）
      set(m, p) { if (m !== mode) since = performance.now(); mode = m; target = m === 'downloading' ? (p == null ? 0.85 : p) : m === 'ready' ? 1 : 0; go(); },
      redraw() { key = ''; go(); },
    };
  }

  // ---------- 背景的液态银：画一次（低分辨率，放大后本来就是柔的），窗口大小变了、换深浅色时重画
  let wallEl = null, wallT = 0;
  function wall(el) {
    wallEl = el;
    const draw = () => {
      if (painter) return; // 新页面的背景是压花玻璃，不用这张液态银
      if (!wallEl || !ready()) { document.documentElement.classList.add('no-wall'); return; }
      try {
        const w = Math.max(64, Math.round(innerWidth / 3)), h = Math.max(64, Math.round(innerHeight / 3));
        if (!wallProg) wallProg = compile(WALL, true);
        // 还在后台编译：下一帧再画（这几帧露的是底色，和以前开页面时一样）
        if (!wallProg.ok()) { requestAnimationFrame(draw); return; }
        use(wallProg, w, h);
        gl.uniform2f(wallProg.U('uRes'), w, h); gl.uniform1f(wallProg.U('uDark'), isDark() ? 1 : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        wallEl.width = w; wallEl.height = h;
        blit(wallEl.getContext('2d'), w, h);
        document.documentElement.classList.remove('no-wall');
      } catch (_) { document.documentElement.classList.add('no-wall'); }
    };
    draw();
    addEventListener('resize', () => { clearTimeout(wallT); wallT = setTimeout(draw, 250); });
    wall.draw = draw;
  }


  // ---------- 头像水银（4.0 聊天模式）：队友一颗水珠，主脑三颗（Hola 标志）。平时轻轻流动，干活时流得快一些、幅度大一点；
  // 主脑三颗平时慢慢靠拢又分开，开会时融成一大滴再分开。所有头像共用一个循环，一秒画 30 次，不在屏幕上的不画。
  // 老板定的（2026-11-02）：头像要"灵动"，所以这里平时也动，幅度按原型里调过的来。聊天记录里的头像用 avatarStill 画一张静止的图。
  const AV = { idleAmp: 1.15, busyAmp: 1.7, idleSpeed: 0.9, busySpeed: 2.0, size: 0.9 };
  const avs = new Set();
  let avRaf = 0, avLast = 0, avTimer = 0, avMoving = true;
  function avatar(el, opt) {
    const a = { el, trio: !!(opt && opt.trio), n: Math.min(4, (opt && opt.n) | 0), busy: false, clk: Math.random() * 20, bv: 0 };
    avs.add(a);
    avMoving = true;
    avWake();
    return {
      set(busy) { a.busy = !!busy; avMoving = true; avWake(); },
      // 头像从页面上拿下来又放回去（侧栏重画）时，重新登记
      revive() { avs.add(a); a.sig = ''; avWake(); },
      frame(t, busy) { a.clk = t; a.bv = busy ? 1 : 0; avDraw(a); },
    };
  }
  function avWake() { if (!avRaf) avRaf = requestAnimationFrame(avLoop); }
  function avLoop(now) {
    avRaf = 0;
    const dt = Math.min(0.05, (now - (avLast || now)) / 1000);
    if (now - avLast >= 32) {
      avLast = now;
      // 歇着（没有显卡加速的电脑、或系统开了"减少动态效果"，见最上面的说明）：不干活的头像停在当前这一帧，
      // 样子该变时（大小、深浅色、刚露出来、还没画上）才重画一张；干活的照常流动，干完缓下来（bv 回到 0）再停
      const calm = isSoft() || reduce(), dead = noGl();
      let moving = false;
      for (const a of [...avs]) {
        if (!a.el.isConnected) { avs.delete(a); continue; }
        a.bv += ((a.busy ? 1 : 0) - a.bv) * (1 - Math.exp(-dt * 3));
        const rest = dead || (calm && !a.busy && a.bv < 0.02);
        if (!rest) moving = true;
        if (!rest && !reduce()) a.clk += dt * (AV.idleSpeed + (AV.busySpeed - AV.idleSpeed) * a.bv);
        if (document.hidden) continue;
        const r = a.el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight || !r.width) continue;
        if (!rest) { a.sig = ''; avDraw(a); continue; }
        const sig = [a.el.clientWidth, a.el.clientHeight, dprOf(), isDark() ? 1 : 0].join('|');
        // 还没画上（比如着色器还在后台编译）：先别歇，下一帧接着试，免得头像晚出来
        if (a.sig !== sig) { if (avDraw(a)) a.sig = sig; else if (!dead) moving = true; }
      }
      avMoving = moving;
    }
    if (!avs.size) return;
    // 都歇着：不再一帧一帧地转，隔一会儿看一眼（有队友开始干活时 set() 会马上叫醒）
    if (avMoving) avRaf = requestAnimationFrame(avLoop);
    else if (!avTimer) avTimer = setTimeout(() => { avTimer = 0; avWake(); }, REST_MS);
  }
  // 画布比头像大 60%（四周留出流动的空间，不会被画布边切掉）
  function avList(trio, t, bv, n) {
    const amp = AV.idleAmp + (AV.busyAmp - AV.idleAmp) * bv;
    // 群：几颗分开摆，平时只轻轻靠一点（不粘在一起），开会时（bv）融成一滴再分开
    if (n >= 2) {
      const rad = [0, 0, 0.15, 0.16, 0.165][n], sz = [0, 0, 0.8, 0.74, 0.64][n], base = n === 2 ? 0 : n === 4 ? Math.PI / 4 : Math.PI / 2;
      const k = (0.5 - 0.5 * Math.cos(t * 0.9)) * (0.08 + 0.92 * bv), breathe = 1 + 0.04 * Math.sin(t * 1.6), out = [];
      for (let i = 0; i < n; i++) {
        const g = base + (2 * Math.PI * i) / n, cx = Math.cos(g) * rad * (1 - 0.95 * k), cy = Math.sin(g) * rad * (1 - 0.95 * k);
        out.push(...drop(t + i * 1.7, cx, cy, g, 1.42, (1 - 0.4 * k) * (amp / 1.6), sz * breathe * (1 + 0.45 * k)));
      }
      return { s: 0, list: out };
    }
    if (!trio) {
      const s = 1 / (2 * 1.6 * 0.15), br = 1 + 0.045 * Math.sin(t * 1.3) + 0.03 * bv * Math.sin(t * 3.1);
      return { s, list: SUB.map(([r, orbit, ph], j) => {
        const o = orbit * 0.045 * amp, u = Math.cos(t * (0.5 + 0.2 * j) + ph) * o, v = Math.sin(t * (0.6 + 0.2 * j) + ph) * o * 0.8;
        return [u * 1.42 * s, (v * 1.42 - 0.012) * s, r * 1.42 * s * br * AV.size];
      }) };
    }
    // 三颗摆成正三角形；k = 往中间靠多少：平时 0~0.35 慢慢来回，开会时 0~1 融了又分
    const ang = [0, 1, 2].map((i) => Math.PI / 2 + (2 * Math.PI * i) / 3), rad = 0.2;
    const k = (0.5 - 0.5 * Math.cos(t * 0.9)) * (0.35 + 0.65 * bv), breathe = 1 + 0.04 * Math.sin(t * 1.6), out = [];
    ang.forEach((g, i) => {
      const cx = Math.cos(g) * rad * (1 - 0.95 * k), cy = Math.sin(g) * rad * (1 - 0.95 * k);
      out.push(...drop(t + i * 1.7, cx, cy, g, 1.42, (1 - 0.4 * k) * (amp / 1.6), breathe * (1 + 0.45 * k)));
    });
    return { s: 0, list: out };
  }
  function avDraw(a) {
    if (!fit(a.el)) return false;
    const { s, list } = avList(a.trio, a.clk, a.bv, a.n);
    const ok = !s ? paint(a.el, list, { time: 1.2, persp: 0.35, lazy: true }) : paint(a.el, list, { time: 1.2, s, lazy: true });
    if (ok) a.el.dataset.ok = '1';
    return ok;
  }
  // 静止的一张（聊天记录里每条消息的头像）：每种只画一次，记下来反复用
  const stills = new Map();
  // mode（5.2.3）：'peek' = 只拿画好的，没有就返回 null（调用的一方先放空位，空下来再画）；
  // 'try' = 着色器编好了才画，还在后台编译就返回 null；不传 = 马上画（要等就等）
  function avatarStill(trio, px, n, mode) {
    const d = dprOf(), key = (trio ? 't' : 'o') + (n || '') + px + '@' + d + (isDark() ? 'd' : 'l');
    if (stills.has(key)) return stills.get(key);
    if (!ready()) return '';
    if (mode === 'peek') return null;
    const c = document.createElement('canvas'); c.width = c.height = Math.round(px * 1.6 * d);
    const { s, list } = avList(trio, trio ? 2.2 : 1.1, 0, n);
    const ok = !s ? paint(c, list, { time: 1.2, persp: 0.35, lazy: !!mode }) : paint(c, list, { time: 1.2, s, lazy: !!mode });
    if (!ok && mode && !broken) return null;
    const url = ok ? c.toDataURL('image/png') : '';
    if (url) stills.set(key, url);
    return url;
  }
  const bars = new Set();
  window.Merc = {
    // 这台电脑是不是"没有显卡加速"（水银平时歇着）；softName = 按显卡名字认的那条规则
    soft: isSoft,
    softName,
    // 指定歇不歇：true / false；null = 按这台电脑的显卡来（平时就是它）。测试用，也留给以后做"省电"开关
    calm(v) { softForce = v == null ? null : !!v; },
    lights,
    avatar,
    avatarStill,
    wall,
    button,
    bar(el) { const b = bar(el); bars.add(b); return b; },
    bead: setBead,
    // 换一个画水银的人（three.js）。原来那个 WebGL 画布用不上了，还给显卡；已经画好的静止图都作废，按新的重画
    setPainter(fn) {
      painter = fn || null;
      if (painter && gl) { try { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } catch (_) {} gl = null; progs = {}; wallProg = null; }
      window.Merc.redraw();
    },
    scan(root) {
      try {
        (root || document).querySelectorAll('canvas.merc').forEach(bind);
        (root || document).querySelectorAll('.mb').forEach(button);
      } catch (_) {}
    },
    // 换深浅色后：背景、开关珠子、按钮、停在最后一帧的对勾都按新颜色重画一遍
    redraw() {
      try {
        stills.clear();
        if (wall.draw) wall.draw();
        setBead();
        const now = performance.now();
        document.querySelectorAll('canvas.merc').forEach((el) => { if (el._merc) frame(el, now); });
        for (const m of buttons) m.key = '';
        wake();
        for (const a of avs) a.sig = '';
        avWake();
        bars.forEach((b) => b.redraw());
      } catch (_) {}
    },
  };
})();
