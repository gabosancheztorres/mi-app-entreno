#!/usr/bin/env python3
"""Genera iconos de MARCADOR DE POSICIÓN (mancuerna sobre fondo oscuro).
Uso: python3 scripts/make-placeholder-icons.py   (requiere Pillow)
Sustitúyelos por el arte final cuando exista (mismos nombres y tamaños)."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BG = (15, 23, 42, 255)        # #0f172a  (background_color / theme_color)
FG = (34, 197, 94, 255)       # #22c55e  (acento)

def dumbbell(draw, cx, cy, w):
    """Dibuja una mancuerna centrada de ancho total w."""
    u = w / 20
    bar_h = 1.2 * u
    draw.rounded_rectangle([cx - 7 * u, cy - bar_h / 2, cx + 7 * u, cy + bar_h / 2], radius=bar_h / 2, fill=FG)
    for s in (-1, 1):
        # disco grande y disco pequeño a cada lado
        x0 = cx + s * 5.5 * u
        draw.rounded_rectangle(sorted_box(x0, x0 + s * 2.2 * u, cy - 5 * u, cy + 5 * u), radius=0.8 * u, fill=FG)
        x1 = x0 + s * 2.8 * u
        draw.rounded_rectangle(sorted_box(x1, x1 + s * 1.8 * u, cy - 3.3 * u, cy + 3.3 * u), radius=0.7 * u, fill=FG)

def sorted_box(xa, xb, y0, y1):
    return [min(xa, xb), y0, max(xa, xb), y1]

def icon(size, glyph_ratio, rounded=True, transparent_bg=False):
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if not transparent_bg:
        if rounded:
            d.rounded_rectangle([0, 0, size - 1, size - 1], radius=size * 0.22, fill=BG)
        else:
            d.rectangle([0, 0, size, size], fill=BG)
    dumbbell(d, size / 2, size / 2, size * glyph_ratio)
    return im

def splash(size, bg):
    im = Image.new('RGBA', (size, size), bg)
    dumbbell(ImageDraw.Draw(im), size / 2, size / 2, size * 0.25)
    return im

web = ROOT / 'src' / 'icons'
web.mkdir(parents=True, exist_ok=True)
icon(192, 0.78).save(web / 'icon-192.png')
icon(512, 0.78).save(web / 'icon-512.png')
# maskable: fondo a sangre completa y glifo dentro de la zona segura (círculo de radio 40 %)
icon(512, 0.62, rounded=False).save(web / 'icon-512-maskable.png')
icon(180, 0.70, rounded=False).save(web / 'apple-touch-icon.png')
icon(32, 0.90).save(web / 'favicon-32.png')

# Fuentes para @capacitor/assets (iconos adaptativos y splash de Android)
a = ROOT / 'assets'
a.mkdir(exist_ok=True)
icon(1024, 0.70, rounded=False).save(a / 'icon-only.png')
icon(1024, 0.50, transparent_bg=True).save(a / 'icon-foreground.png')   # zona segura adaptativa = 66 % central
Image.new('RGBA', (1024, 1024), BG).save(a / 'icon-background.png')
splash(2732, BG).save(a / 'splash.png')
splash(2732, (2, 6, 23, 255)).save(a / 'splash-dark.png')
print('Iconos generados en src/icons/ y assets/')
