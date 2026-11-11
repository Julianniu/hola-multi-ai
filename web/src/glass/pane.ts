// 玻璃这一层的着色器，在原型导出的 GLASS 上加了"质感"的几个量（5.6.1，老板 2026-11-11 看过原型
// https://claude.ai/artifact/WG47m8TtQfEodSbGg4SUHu 说"就做成这种感觉吧，反正让用户自己选就好了"）：
//   uRelief  纹理深浅 0–1（压花：凹凸有多深；毛玻璃：颗粒有多明显）。1 = 原来的压花，一字不差。
//   uFrost   0 = 压花（原来的），1 = 毛玻璃：把后面的景往四周散开（离玻璃越远散得越开），再盖一层很细的静止颗粒。
//   uGrain   毛玻璃颗粒的大小（界面像素；0 = 屏幕能显示的最细，一个物理像素一粒）
//   uBlur    毛玻璃把后面散开多少（1 = 原型里的 50）
// 不直接改 shaders.ts：那个文件必须和 docs/glass/prototype.html 导出的一字不差（tests/glass.test.js 核对）。
// 所以这里用"找到那几行、换掉"的办法；万一哪天原型那几行变了、换不上，就原样用 GLASS，只是这些选项不起作用。
import { GLASS } from './shaders.ts';

const FROST = `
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
  }`;

const STEPS: [string, string][] = [
  ['uniform float uTile, uDark, uPx, uFog;',
    'uniform float uTile, uDark, uPx, uFog, uRelief, uFrost, uGrain, uBlur;\n'
    + 'float fh(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y)*p3.z); }\n'
    + 'float fn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(fh(i),fh(i+vec2(1.0,0.0)),f.x), mix(fh(i+vec2(0.0,1.0)),fh(i+vec2(1.0,1.0)),f.x), f.y); }'],
  ['vec2 n = pb.xy*2.0-1.0;', 'vec2 n = (pb.xy*2.0-1.0)*uRelief;'],
  ['0.05*pb.z);', '0.05*pb.z*uRelief);'],
  ['col += spec*mix(0.60, 0.25, uDark)*(0.25 + lum);', 'col += spec*mix(0.60, 0.25, uDark)*(0.25 + lum);' + FROST],
];

function build(): { frag: string; ok: boolean } {
  let s = GLASS;
  for (const [a, b] of STEPS) {
    if (s.split(a).length !== 2) return { frag: GLASS, ok: false };
    s = s.replace(a, b);
  }
  return { frag: s, ok: true };
}
const built = build();
export const PANE = built.frag;
export const PANE_OK = built.ok;
