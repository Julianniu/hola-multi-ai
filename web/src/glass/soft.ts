// 没有显卡加速的电脑不画玻璃（5.9.2）。
// 这类电脑上 WebGL 是 CPU 硬算出来的：云桌面、虚拟机、有的远程桌面、显卡驱动太老被浏览器内核拉黑的机器。
// 2026-12-05 在 GitHub 的 Windows 云电脑上量过（显卡一栏写的是 Microsoft Basic Render Driver）：页面打开后的头 8~10 秒，
// 页面和外壳一顿一顿地卡，每顿 1.2 秒，点"+"开一个新任务要 8.4 秒；engine.ts 里"画得吃力就停成静止"那套要先画上几秒才量得出来
// （量到每秒 2 张），停下之前已经卡完了。同一台电脑不开 WebGL：一顿都没有，同样的操作 0.5 秒。
// 所以一开始就按显卡的名字认出来，这种电脑不启动玻璃，页面留着纯色底（glass.css 里的 --wall，和玻璃画出来之前一样）。
// 名字认不出来（空的、没见过的）一律当成有显卡：宁可照旧画，也不要让正常电脑丢了玻璃。
// 这个文件不依赖别的东西，tests/glass.test.js 直接拿它来测。

// 显卡名字是不是"CPU 硬算"的那几种：
// SwiftShader（Chromium 自带的）、llvmpipe / softpipe（Linux 的 Mesa）、Microsoft Basic Render Driver（Windows 的 WARP）、Apple Software Renderer
export function softwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render driver/i.test(String(name || ''));
}

// 这块画布用的显卡叫什么；拿不到就是空的
export function rendererName(gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined): string {
  if (!gl) return '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
  } catch (_) { return ''; }
}
