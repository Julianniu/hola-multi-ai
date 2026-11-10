// 把原型里定稿的着色器原样取出来，写成正式程序用的 web/src/glass/shaders.ts（照搬数值，不重写）。
// 和原型的不同只有三处，都是为了正式程序里不卡：① 三种景拆成三个小程序，用哪个编译哪个（合在一起时显卡要编译一秒多）；
// ② 玻璃多一个 uFog（换景时先起一层雾再散开，代替原型里两种景叠着过渡）；③ uPx（高分屏上偏移量按倍数放大）。夹丝网格老板去掉了，不带。
const fs = require('fs');
const html = fs.readFileSync(process.argv[2], 'utf8');
const a = html.indexOf('var VERT ='), b = html.indexOf('var cam = new THREE');
if (a < 0 || b < 0) throw new Error('markers not found');
const out = new Function(html.slice(a, b) + '; return { VERT: VERT, COMMON: COMMON, PEBBLE: PEBBLE, SCENE: SCENE, GLASS: GLASS };')();
for (const k of ['PEBBLE', 'SCENE']) if (out[k].startsWith(out.COMMON)) out[k] = out[k].slice(out.COMMON.length).replace(/^\n?/, '');

// 玻璃：去掉网格，加雾和高分屏倍数
let glass = out.GLASS.split('\n').filter((l) => !/uPitch|uWire|float line|float hi\b|vec2 g2|g\.x, g\.y/.test(l) || /uniform/.test(l)).join('\n')
  .replace(', uWire', '').replace(', uPitch', '')
  .replace('uniform float uTile, uDark;', 'uniform float uTile, uDark, uPx, uFog;')
  .replace('vec2 off = n*(1.5 + 30.0*d0)/uRes;', 'vec2 off = n*(1.5 + 30.0*d0)*uPx/uRes;')
  .replace('vec2(n.y,-n.x)*(10.0*d0)/uRes);', 'vec2(n.y,-n.x)*(10.0*d0)*uPx/uRes);')
  .replace('  gl_FragColor = vec4(col, 1.0);', '  col = mix(col, mix(vec3(0.93,0.95,0.93), vec3(0.05,0.07,0.07), uDark), uFog);\n  gl_FragColor = vec4(col, 1.0);');
for (const need of ['uPx/uRes', 'uFog']) if (!glass.includes(need)) throw new Error('glass patch missed ' + need);

// 景：按函数切成三段
const L = out.SCENE.split('\n');
const at = (re) => { const i = L.findIndex((l) => re.test(l)); if (i < 0) throw new Error('not found ' + re); return i; };
const iStudio = at(/^vec3 studio\(/), iPhoto = at(/^vec4 photo\(/), iMain = at(/^void main\(\)\{/);
const head = L[0];
const main = (fn) => `void main(){\n  vec2 p = vec2(vUv.x*uAspect, vUv.y);\n  gl_FragColor = ${fn}(p);\n}`;
const garden = [head, ...L.slice(1, iStudio), main('garden')].join('\n');
const mercury = [head, ...L.slice(iStudio, iPhoto), main('mercury')].join('\n');
const photo = [head, ...L.slice(iPhoto, iMain), main('photo')].join('\n');

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
const text = `// 压花玻璃的着色器。数值是 2026-11-10 老板在原型上看过定下来的（https://claude.ai/artifact/DV2c7jx7hxFLNuE4gnQwtQ），
// 由原型文件原样导出（node docs/glass/extract.js docs/glass/prototype.html web/src/glass/shaders.ts），改这里之前先在原型上调好再搬过来。写法是 GLSL ES 1（three 会替 WebGL2 补上兼容定义）。
// 画三步：PEBBLE 把玻璃的凹凸烤成一张能平铺的图（只画一次）；景（绿植 / 水银 / 图片，三个小程序，用哪个编译哪个）用一半的清晰度画玻璃后面的东西，
// 颜色在 rgb，离玻璃多远在 a（0 = 贴着，1 = 很远）；GLASS 按原清晰度画玻璃本身：每颗凸起是个小透镜，后面的东西越远偏得越多。
// 和原型不同的只有：景拆成了三个程序；GLASS 多了 uFog（换景时起一层雾）和 uPx（高分屏倍数）；没有夹丝网格。

export const VERT = \`${esc(out.VERT)}\`;

export const COMMON = \`${esc(out.COMMON)}\`;

export const PEBBLE = COMMON + \`
${esc(out.PEBBLE)}\`;

export const GARDEN = COMMON + \`
${esc(garden)}\`;

export const MERCURY = COMMON + \`
${esc(mercury)}\`;

export const PHOTO = COMMON + \`
${esc(photo)}\`;

export const GLASS = \`${esc(glass)}\`;
`;
fs.mkdirSync(require('path').dirname(process.argv[3]), { recursive: true });
fs.writeFileSync(process.argv[3], text);
console.log('written', process.argv[3], text.length, 'chars; lines: garden', garden.split('\n').length, 'mercury', mercury.split('\n').length, 'photo', photo.split('\n').length);
