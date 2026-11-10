// 纯白 / 纯黑两款外观的"景"（5.6.1，老板 2026-11-10："还是提供纯深色，纯白色两个版本吧，有些人不爱看有背景的"，
// "也要保持咱们这个质感"，"有玻璃，但是没动效的"）。玻璃后面什么东西都没有，只有一面被柔光照着的墙：
// 上面亮一点、四角收一点，压花玻璃的凹凸和反光才显得出来。不随时间变、不跟鼠标动，engine.ts 里这一款只画静止的一张。
// 不放进 shaders.ts：那个文件是从原型里原样导出来的（tests/glass.test.js 逐字核对）。
export const PLAIN = `precision highp float;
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
}`;
