// 压花玻璃背景（three.js）。整扇窗口是一块压花玻璃，后面是会动的东西：水银（浅色 / 深色）、绿植，或者老板自己的图片。
// 2026-11-10 老板看过原型定的方向（https://claude.ai/artifact/DV2c7jx7hxFLNuE4gnQwtQ）。这个文件连同 three 是按需加载的一块，
// 页面先出来，它后到；开不了 WebGL、或者这台电脑没有显卡加速（soft.ts）就不启动，页面用纯色底（glass.css 里的 --wall）。
// 不卡的规矩：
// - 着色器在后台编译（compileAsync），编译好了才第一次画：合在一起同步编译要一秒多，会把页面卡住。三种景是三个小程序，用哪个编译哪个。
// - 每秒最多 30 张；窗口看不见就停；系统设了"减少动态效果"只画静止的一张。
// - 画得吃力（连续低于每秒 20 张）先把后面的景画小一点，还不行就只在有变化时画。
// 换景：玻璃先起一层雾（uFog），新的景准备好了再散开。
import { CanvasTexture, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, RepeatWrapping, Scene, ShaderMaterial, Vector2, WebGLRenderer, WebGLRenderTarget } from 'three';
import { GARDEN, MERCURY, PEBBLE, PHOTO, VERT } from './shaders.ts';
import { PLAIN } from './plain.ts';
import { PANE } from './pane.ts';
import { FROST_GRAIN, PEBBLE_TILE, type Texture } from './texture.ts';
import { rendererName, softwareRenderer } from './soft.ts';

export type SceneName = 'mercury' | 'garden' | 'photo' | 'plain';
export type Glass = {
  // tex：换成这款外观以后玻璃用什么质感（在起雾换景的那一刻一起换上，不会先跳一下）
  setScene(s: SceneName, tex?: Texture): void;
  // 还是这款外观，只是调了质感（拖滑杆）：马上生效
  setTexture(tex: Texture): void;
  setBusy(on: boolean): void;
  setPhoto(img: HTMLImageElement | HTMLCanvasElement | null): { hue: number; lum: number } | null;
  kick(): void;
  snap(maxW?: number): { img: string; clock: number } | null;
  stats(): { fps: number; ms: number; scale: number; scene: string; ready: boolean; still: boolean };
  destroy(): void;
};

const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

// 图片的主色调（0–360）和平均亮度（0–1）：强调色跟着图走，太暗 / 太亮和界面明暗不搭时玻璃自己提亮或压暗
export function pictureTone(src: CanvasImageSource): { hue: number; lum: number } {
  const sm = document.createElement('canvas'); sm.width = sm.height = 24;
  const sx = sm.getContext('2d')!; sx.drawImage(src, 0, 0, 24, 24);
  const d = sx.getImageData(0, 0, 24, 24).data;
  let X = 0, Y = 0, n = 0, lum = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), ch = mx - mn;
    lum += 0.3 * r + 0.59 * g + 0.11 * b;
    if (ch < 0.12) continue;
    const hue = mx === r ? ((g - b) / ch) % 6 : mx === g ? (b - r) / ch + 2 : (r - g) / ch + 4;
    X += Math.cos(hue * Math.PI / 3) * ch; Y += Math.sin(hue * Math.PI / 3) * ch; n += ch;
  }
  return { hue: n > 8 ? Math.round((Math.atan2(Y, X) * 180 / Math.PI + 360) % 360) : 220, lum: lum / (d.length / 4) };
}

const FRAG: Record<SceneName, string> = { garden: GARDEN, mercury: MERCURY, photo: PHOTO, plain: PLAIN };

const PEBBLED: Texture = { tex: 'pebble', relief: 100, grain: 'mid', blur: 50 };

export function createGlass(canvas: HTMLCanvasElement, first: SceneName, resume?: { clock: number } | null, firstTex?: Texture): Glass | null {
  let renderer: WebGLRenderer;
  try { renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' }); } catch (_) { return null; }
  // 没有显卡加速的电脑不画（为什么、量出来的数在 soft.ts）：把刚要来的画布还回去，和开不了 WebGL 一样，页面留着纯色底
  if (softwareRenderer(rendererName(renderer.getContext()))) { try { renderer.dispose(); renderer.forceContextLoss(); } catch (_) {} return null; }
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new Mesh(new PlaneGeometry(2, 2)), stage = new Scene();
  stage.add(quad);
  const mat = (frag: string, uniforms: Record<string, { value: any }>) => new ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
  const draw = (m: ShaderMaterial, target: WebGLRenderTarget | null) => { quad.material = m; renderer.setRenderTarget(target); renderer.render(stage, cam); };
  // 后台编译：编译完之前什么都不画，页面不受影响
  let dead = false;
  // 要按"以后往哪儿画"来编译：画到中间图和画到屏幕，three 用的是两个不同的程序。按错了等于白编，第一次画时还得现编一遍（量过：卡 0.6 秒）
  const compile = async (m: ShaderMaterial, target: WebGLRenderTarget | null) => { quad.material = m; renderer.setRenderTarget(target); try { await renderer.compileAsync(stage, cam); } catch (_) {} return !dead; };

  const pebbleRT = new WebGLRenderTarget(512, 512, { minFilter: LinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: false });
  const sceneRT = new WebGLRenderTarget(4, 4, { minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
  // 三种景共用一套参数
  const U = {
    uTime: { value: 0 }, uAspect: { value: 1 }, uMix: { value: 0 }, uDark: { value: isDark() ? 1 : 0 }, uWind: { value: 0 },
    uPointer: { value: new Vector2() }, uPhoto: { value: 1 }, uPhotoAspect: { value: 1.5 }, uLum: { value: 0.5 }, tPhoto: { value: null as CanvasTexture | null },
  };
  const mats: Partial<Record<SceneName, ShaderMaterial>> = {}, ready: Partial<Record<SceneName, boolean>> = {};
  const glassMat = mat(PANE, { tScene: { value: sceneRT.texture }, tPebble: { value: pebbleRT.texture }, uRes: { value: new Vector2(1, 1) }, uTile: { value: 330 }, uDark: { value: U.uDark.value }, uPx: { value: 1 }, uFog: { value: 1 },
    uRelief: { value: 1 }, uFrost: { value: 0 }, uGrain: { value: 0 }, uBlur: { value: 1 } });
  // 质感：tex = 现在用的；wantTex = 换景时要换上的（等雾满了、新的景上来那一刻再换）
  let tex: Texture = firstTex || PEBBLED, wantTex: Texture | null = null, tileK = 1;
  function useTexture(t: Texture) {
    tex = t;
    const g = glassMat.uniforms;
    g.uRelief.value = t.relief / 100; g.uFrost.value = t.tex === 'frost' ? 1 : 0; g.uGrain.value = FROST_GRAIN[t.grain]; g.uBlur.value = t.blur / 50;
    tileK = PEBBLE_TILE[t.grain]; g.uTile.value = 330 * DPR * tileK;
  }
  let want: SceneName = first, shown: SceneName | null = null, busy = false, photo: CanvasTexture | null = null, started = false;
  // 同一种景只编译一次；先后来要的人等的是同一件事（不然后来的不等，第一次画的时候显卡现编，页面会卡半秒）
  const pending: Partial<Record<SceneName, Promise<void>>> = {};
  function prepare(s: SceneName): Promise<void> {
    return pending[s] || (pending[s] = (async () => {
      const m = mats[s] = mat(FRAG[s], U);
      if (await compile(m, sceneRT)) { ready[s] = true; kick(); }
    })());
  }

  let W = 0, H = 0, DPR = 1, scale = 0.5;
  const sizeScene = () => sceneRT.setSize(Math.max(2, Math.round(W * scale / DPR * Math.min(DPR, 1.5))), Math.max(2, Math.round(H * scale / DPR * Math.min(DPR, 1.5))));
  function resize() {
    const r = canvas.getBoundingClientRect(); DPR = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.round(r.width * DPR)), h = Math.max(2, Math.round(r.height * DPR));
    if (w === W && h === H) return;
    W = w; H = h;
    renderer.setPixelRatio(1); renderer.setSize(W, H, false);
    sizeScene();
    U.uAspect.value = W / H;
    glassMat.uniforms.uRes.value.set(W, H); glassMat.uniforms.uTile.value = 330 * DPR * tileK; glassMat.uniforms.uPx.value = DPR;
    kick();
  }

  const mqMotion = matchMedia('(prefers-reduced-motion: reduce)');
  // tired = 这台电脑画不动，自己停成静止的（和"系统设了减少动态效果"一样对待，鼠标移动也不再跟着动）
  let still = mqMotion.matches, tired = false, raf = 0, last = 0, clock = resume ? resume.clock : 0, wind = resume ? 0.18 : 0, dirty = true, fog = resume ? 0 : 1;
  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  let frames = 0, cost = 0, statAt = 0, fps = 0, ms = 0, slow = 0;
  const usable = (s: SceneName) => !!ready[s] && (s !== 'photo' || !!photo);
  function frame(now: number) {
    raf = 0;
    if (dead || document.hidden || !started) return;
    const gap = now - last;
    // 纯白 / 纯黑那一款没有动效：和"减少动态效果"一样只画静止的一张（换进来、换深浅色的那一下照常过渡）
    const quiet = still || (want === 'plain' && (shown === 'plain' || !shown));
    if (!quiet && gap < 30) { schedule(); return; }
    const dt = Math.min(0.1, gap / 1000 || 0);
    last = now;
    // 换景：先起雾，雾满了（或者还没有任何景）再换上准备好的那个，然后散开
    const changing = shown !== want;
    if (changing && usable(want) && (fog >= 0.999 || !shown)) { shown = want; if (wantTex) { useTexture(wantTex); wantTex = null; } }
    const fogTo = shown === want && shown ? 0 : 1;
    fog += (fogTo - fog) * Math.min(1, dt * (fogTo ? 9 : 3.2)); if (Math.abs(fogTo - fog) < 0.004) fog = fogTo;
    const targetDark = isDark() ? 1 : 0;
    U.uDark.value += (targetDark - U.uDark.value) * Math.min(1, dt * 5); if (Math.abs(targetDark - U.uDark.value) < 0.002) U.uDark.value = targetDark;
    wind += ((busy ? 1 : 0.18) - wind) * Math.min(1, dt * 1.5);
    clock += dt * (0.55 + wind * 0.9);
    ptr.x += (ptr.tx - ptr.x) * Math.min(1, dt * 5); ptr.y += (ptr.ty - ptr.y) * Math.min(1, dt * 5);
    U.uTime.value = quiet ? 12 : clock + 12; U.uWind.value = wind; U.uPointer.value.set(ptr.x, ptr.y);
    glassMat.uniforms.uDark.value = U.uDark.value; glassMat.uniforms.uFog.value = fog;
    const c0 = performance.now();
    if (shown && mats[shown]) draw(mats[shown]!, sceneRT);
    draw(glassMat, null);
    cost += performance.now() - c0; frames++;
    // 静止的那一款平时不画，量出来的"每秒几张"不算数，不能据此认定这台电脑画不动
    if (quiet) { statAt = 0; frames = 0; cost = 0; }
    else if (!statAt) statAt = now;
    if (!quiet && now - statAt > 2000) {
      fps = frames * 1000 / (now - statAt); ms = cost / frames; frames = 0; cost = 0; statAt = now;
      // 画得吃力：后面的景再画小一点（隔着磨砂本来就是糊的，看不出来）；还是不行就只在有变化时画
      // 慢得厉害（每秒不到 12 张，比如没有显卡加速的电脑）：直接停成一张静止的，不再试
      if (!still && fps < 12) { still = true; tired = true; }
      else if (!still && fps < 20) { if (++slow >= 2) { slow = 0; if (scale > 0.26) { scale = Math.max(0.25, scale - 0.12); sizeScene(); } else { still = true; tired = true; } } } else slow = 0;
    }
    const moving = changing || fog !== fogTo || U.uDark.value !== targetDark || Math.abs(ptr.tx - ptr.x) > 0.002 || Math.abs(ptr.ty - ptr.y) > 0.002;
    if (!quiet || moving || dirty) { dirty = false; schedule(); }
  }
  function schedule() { if (!raf && !dead && started) raf = requestAnimationFrame(frame); }
  function kick() { dirty = true; schedule(); }

  const onMove = (e: PointerEvent) => { if (still || want === 'plain') return; ptr.tx = (e.clientX / window.innerWidth) * 2 - 1; ptr.ty = 1 - (e.clientY / window.innerHeight) * 2; schedule(); };
  const onVis = () => { if (!document.hidden) { last = performance.now(); statAt = 0; frames = 0; cost = 0; kick(); } };
  const onMotion = () => { still = mqMotion.matches || tired; kick(); };
  const mqDark = matchMedia('(prefers-color-scheme: dark)');
  const themeWatch = new MutationObserver(kick);
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('visibilitychange', onVis);
  mqMotion.addEventListener('change', onMotion);
  mqDark.addEventListener('change', kick);
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  resize();
  useTexture(tex);

  // 开头：烤凹凸图 → 编译玻璃和第一种景 → 从一层雾里散开
  (async () => {
    const pebbleMat = mat(PEBBLE, { uCells: { value: 36 } });
    if (!(await compile(pebbleMat, pebbleRT))) return;
    draw(pebbleMat, pebbleRT); pebbleMat.dispose();
    if (!(await compile(glassMat, null))) return;
    await prepare(want);
    if (dead) return;
    started = true; last = performance.now();
    canvas.dataset.on = '1';
    kick();
  })();

  return {
    setScene(s, t) {
      if (t) { if (s === shown && s === want) useTexture(t); else wantTex = t; }
      want = s; if (s === 'plain') { ptr.tx = 0; ptr.ty = 0; } prepare(s); kick();
    },
    setTexture(t) { if (want !== shown && wantTex) wantTex = t; else useTexture(t); kick(); },
    setBusy(on) { if (busy !== on) { busy = on; kick(); } },
    setPhoto(img) {
      const old = photo;
      if (!img) { photo = null; U.tPhoto.value = null; if (old) old.dispose(); kick(); return null; }
      const iw = (img as HTMLImageElement).naturalWidth || img.width, ih = (img as HTMLImageElement).naturalHeight || img.height;
      const k = Math.min(1, 1600 / Math.max(iw, ih)), w = Math.max(2, Math.round(iw * k)), h = Math.max(2, Math.round(ih * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d')!.drawImage(img, 0, 0, w, h);
      photo = new CanvasTexture(c); photo.minFilter = LinearFilter; photo.magFilter = LinearFilter; photo.generateMipmaps = false;
      const tone = pictureTone(c);
      U.tPhoto.value = photo; U.uPhotoAspect.value = w / h; U.uLum.value = tone.lum;
      if (old) old.dispose();
      kick();
      return tone;
    },
    kick,
    // 切换聊天 / 创作 / 编程要重开页面：拍下这一刻的玻璃，新页面先垫着这张、时间也接上，看起来背景没断过
    snap(maxW = 1600) {
      if (!started || !shown || !mats[shown] || dead) return null;
      try {
        draw(mats[shown]!, sceneRT); draw(glassMat, null);
        const k = Math.min(1, maxW / canvas.width), c = document.createElement('canvas');
        c.width = Math.max(2, Math.round(canvas.width * k)); c.height = Math.max(2, Math.round(canvas.height * k));
        c.getContext('2d')!.drawImage(canvas, 0, 0, c.width, c.height);
        return { img: c.toDataURL('image/jpeg', 0.82), clock };
      } catch (_) { return null; }
    },
    stats: () => ({ fps, ms, scale, scene: shown || '', ready: started, still }),
    destroy() {
      dead = true; cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize); window.removeEventListener('pointermove', onMove); document.removeEventListener('visibilitychange', onVis);
      mqMotion.removeEventListener('change', onMotion); mqDark.removeEventListener('change', kick); themeWatch.disconnect();
      if (photo) photo.dispose();
      for (const m of Object.values(mats)) if (m) m.dispose();
      pebbleRT.dispose(); sceneRT.dispose(); glassMat.dispose(); quad.geometry.dispose(); renderer.dispose();
    },
  };
}
