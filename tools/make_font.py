#!/usr/bin/env python3
"""Convert a TrueType font to the outline JSON used for the 3D stop names.

    pip install fonttools
    python tools/make_font.py /usr/share/fonts/truetype/noto/NotoSans-Bold.ttf

Only needed to change the font; the result is web/src/scene/signfont.json.
"""
import json, sys
from pathlib import Path
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont

CHARS = "".join(map(chr, range(32, 127))) + "ÄÖÜäöüßéèáàóšžčñç’–" + "ÀÁÂÅÆÇÈÉÊËÍÎÏÑÓÔØÚÛŒŠŽŞĞİĆČâåæêëìíîïòôõøùúûýœşğıćđłńřēīōū°·«»„“”‘…—"


class Pen(BasePen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.o = []

    def _moveTo(self, p): self.o += ["m", *p]
    def _lineTo(self, p): self.o += ["l", *p]
    def _qCurveToOne(self, c, p): self.o += ["q", *p, *c]
    def _curveToOne(self, a, b, p): self.o += ["b", *p, *a, *b]


font = TTFont(sys.argv[1])
cmap, glyphs, out = font.getBestCmap(), font.getGlyphSet(), {}
for ch in CHARS:
    pen = Pen(glyphs)
    glyphs[cmap[ord(ch)]].draw(pen)
    out[ch] = {"ha": glyphs[cmap[ord(ch)]].width, "o": " ".join(str(round(v)) if not isinstance(v, str) else v for v in pen.o)}
head = font["head"]
data = {"glyphs": out, "familyName": font["name"].getDebugName(4), "resolution": head.unitsPerEm,
        "boundingBox": {"xMin": head.xMin, "xMax": head.xMax, "yMin": head.yMin, "yMax": head.yMax}, "underlineThickness": 50}
Path(__file__).resolve().parent.parent.joinpath("web/src/scene/signfont.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
