# 开发者致辞（web/src/chat/letter.ts）用的中文衬线字：从思源宋体（Noto Serif SC，SIL OFL 1.1）裁出这封信里出现的字，
# 存成 public/fonts/HolaLetterSC.woff2。改了信的中文就重新跑一次：
#   python tools/make-letter-font.py [Noto Serif SC 可变字体的路径，默认 C:/Windows/Fonts/NotoSerifSC-VF.ttf]
# 需要 fontTools 和 brotli（pip install fonttools brotli）
import os, re, sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools import subset

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = sys.argv[1] if len(sys.argv) > 1 else 'C:/Windows/Fonts/NotoSerifSC-VF.ttf'
text = open(os.path.join(ROOT, 'web', 'src', 'chat', 'letter.ts'), encoding='utf-8').read()
zh = text[text.index('LETTER_ZH'):text.index('LETTER_EN')]
# 信里的中文和全角标点；拉丁字母交给 HolaSerif（Fraunces）
chars = {ord(c) for c in zh if ord(c) > 0x2000}
chars |= {ord(c) for c in '，。、；：？！“”‘’「」《》（）…—·'}
font = TTFont(src)
if 'fvar' in font:
    font = instantiateVariableFont(font, {'wght': (400, 700)})
opts = subset.Options(); opts.flavor = 'woff2'; opts.name_IDs = ['*']; opts.layout_features = ['*']
s = subset.Subsetter(opts); s.populate(unicodes=sorted(chars)); s.subset(font)
font.flavor = 'woff2'
out = os.path.join(ROOT, 'public', 'fonts', 'HolaLetterSC.woff2')
font.save(out)
print(len(chars), 'chars ->', out, os.path.getsize(out), 'bytes')
