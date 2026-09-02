# -*- coding: utf-8 -*-
"""Demo partisinin kanit dosyasi.

Bu bir fotograf degil ve oyle gorunmemeli. Sema en az bir kanit istiyor;
uydurma bir orman fotografi koymak tam da projenin elestirdigi seyin kucuk
bir versiyonu olurdu. Onun yerine dosyanin KENDISI ne oldugunu soyluyor.

"trees: none" yazmistim -- kayitta treeCount 40 oldugu icin celisiyordu
(sema sifira izin vermiyor). Satir "status: fixture" oldu; sayinin ornek
oldugunu kaydin notes alani soyluyor.
"""
import sys
from PIL import Image, ImageDraw, ImageFont
sys.stdout.reconfigure(encoding="utf-8")

W, H = 1200, 800
MINT, INK, GREEN, MUTED = (238, 248, 242), (34, 48, 41), (44, 112, 85), (108, 130, 118)
F = "C:/Windows/Fonts/%s"
big  = ImageFont.truetype(F % "arialbd.ttf", 58)
mid  = ImageFont.truetype(F % "arialbd.ttf", 30)
body = ImageFont.truetype(F % "arial.ttf", 27)
mono = ImageFont.truetype(F % "consola.ttf", 23)

img = Image.new("RGB", (W, H), MINT)
d = ImageDraw.Draw(img)
d.rectangle([0, 0, W, 10], fill=GREEN)

def center(y, text, font, fill):
    d.text(((W - d.textbbox((0, 0), text, font=font)[2]) / 2, y), text, font=font, fill=fill)

center(120, "DEVNET DEMONSTRATION", big, GREEN)
center(196, "FIXTURE", big, GREEN)
d.line([(220, 300), (W - 220, 300)], fill=(200, 222, 210), width=2)
center(340, "No trees were planted for this record.", mid, INK)
center(396, "It exists to show how a batch record is verified.", body, MUTED)

d.rounded_rectangle([180, 480, W - 180, 690], radius=16,
                    outline=(200, 222, 210), width=2, fill=(246, 252, 249))
for i, l in enumerate([
    "batch     DEVNET-DEMO-001",
    "network   solana devnet",
    "purpose   verifier demonstration",
    "status    fixture, not a planting",
]):
    d.text((222, 512 + i * 42), l, font=mono, fill=INK)

img.save("demo/devnet-demo-001-evidence.png", "PNG", optimize=True)
print("  yazildi")
