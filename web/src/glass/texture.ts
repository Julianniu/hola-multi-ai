// 玻璃质感的几个选项（5.6.1）。单独一个小文件：look.ts 在首页那一块里就要用它，不能把着色器那一大块也带进去。
//   tex     frost = 毛玻璃（把后面的景散开，盖一层很细的颗粒）；pebble = 压花（原来的）
//   relief  纹理深浅 0–100（压花 100 = 原来的样子）
//   grain   颗粒粗细
//   blur    毛玻璃把后面散开多少 0–100（后面有东西的外观才看得出来）
export type Texture = { tex: 'frost' | 'pebble'; relief: number; grain: 'fine' | 'mid' | 'coarse'; blur: number };
// 压花：凹凸图铺得密一点 / 疏一点；毛玻璃：颗粒几个界面像素一粒（0 = 屏幕能显示的最细）
export const PEBBLE_TILE = { fine: 0.55, mid: 1, coarse: 1.5 };
export const FROST_GRAIN = { fine: 0, mid: 1.5, coarse: 2.6 };
export function cleanTexture(t: any, d: Texture): Texture {
  const o = t && typeof t === 'object' ? t : {};
  const num = (v: any, f: number) => (typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : f);
  return {
    tex: o.tex === 'frost' || o.tex === 'pebble' ? o.tex : d.tex,
    relief: num(o.relief, d.relief),
    grain: o.grain === 'fine' || o.grain === 'mid' || o.grain === 'coarse' ? o.grain : d.grain,
    blur: num(o.blur, d.blur),
  };
}
