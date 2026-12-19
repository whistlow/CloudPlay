#!/usr/bin/env python3
# SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
"""Draws the app icon for both apps: pip install cairosvg pillow"""
import os, cairosvg
from PIL import Image
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
# On a 108 unit square. Everything that matters is inside the middle 66, as Android wants it.
WAY = "M33.5 52 Q54 17 74.500 44"
PHONE = "M30 59 h7 a3.500 3.500 0 0 1 3.500 3.500 v15 a3.500 3.500 0 0 1 -3.500 3.500 h-7 a3.500 3.500 0 0 1 -3.500 -3.500 v-15 a3.500 3.500 0 0 1 3.500 -3.500 z"
SLAB = "M70 51 h9 a2.500 2.500 0 0 1 2.500 2.500 v25 a2.500 2.500 0 0 1 -2.500 2.500 h-9 a2.500 2.500 0 0 1 -2.500 -2.500 v-25 a2.500 2.500 0 0 1 2.500 -2.500 z"
DOT = (54.0, 32.6, 4.8)
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s" width="1024" height="1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#26324A"/><stop offset="1" stop-color="#0A0C10"/></linearGradient>
    <linearGradient id="way" gradientUnits="userSpaceOnUse" x1="33" y1="0" x2="75" y2="0"><stop offset="0" stop-color="#7FE0B8"/><stop offset="1" stop-color="#8FB4FF"/></linearGradient>
  </defs>
  <rect width="108" height="108" fill="url(#bg)"/>
  <path d="{WAY}" fill="none" stroke="url(#way)" stroke-width="5" stroke-linecap="round"/>
  <circle cx="{DOT[0]}" cy="{DOT[1]}" r="{DOT[2]}" fill="#FFFFFF"/>
  <path d="{PHONE}" fill="#FFFFFF"/><path d="{SLAB}" fill="#FFFFFF"/>
</svg>'''
out = os.path.join(ROOT, "ios/RemotePlay5/Assets.xcassets/AppIcon.appiconset")
os.makedirs(out, exist_ok=True)
cairosvg.svg2png(bytestring=(svg % "18 18 72 72").encode(), write_to=out + "/icon-1024.png", output_width=1024, output_height=1024)
Image.open(out + "/icon-1024.png").convert("RGB").save(out + "/icon-1024.png")
open(out + "/Contents.json", "w").write('{\n  "images" : [ { "filename" : "icon-1024.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" } ],\n  "info" : { "author" : "xcode", "version" : 1 }\n}\n')

res = os.path.join(ROOT, "android/app/src/main/res")
os.makedirs(res + "/mipmap-anydpi", exist_ok=True)
HEAD = '<?xml version="1.0" encoding="utf-8"?>\n<!-- Made by art/make_icons.py -->\n'
VEC = '<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:aapt="http://schemas.android.com/aapt"\n    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n'
def grad(attr, x2, y2, a, b, x1=0, y1=0):
    return f'''        <aapt:attr name="android:{attr}">
            <gradient android:startX="{x1}" android:startY="{y1}" android:endX="{x2}" android:endY="{y2}" android:type="linear"
                android:startColor="{a}" android:endColor="{b}" />
        </aapt:attr>
'''
x, y, r = DOT
dot = f"M{x-r} {y} a{r} {r} 0 1 1 {2*r} 0 a{r} {r} 0 1 1 {-2*r} 0 z"
open(res + "/drawable/ic_launcher_background.xml", "w").write(HEAD + VEC + '    <path android:pathData="M0 0h108v108h-108z">\n' + grad("fillColor", 0, 108, "#FF26324A", "#FF0A0C10") + "    </path>\n</vector>\n")
open(res + "/drawable/ic_launcher_foreground.xml", "w").write(HEAD + VEC + f'    <path android:pathData="{WAY}" android:strokeWidth="5" android:strokeLineCap="round">\n' + grad("strokeColor", 75, 0, "#FF7FE0B8", "#FF8FB4FF", 33, 0) + "    </path>\n" + "".join(f'    <path android:fillColor="#FFFFFF" android:pathData="{p}" />\n' for p in (dot, PHONE, SLAB)) + "</vector>\n")
mono = "".join(f'    <path android:fillColor="#FFFFFF" android:pathData="{p}" />\n' for p in (dot, PHONE, SLAB))
open(res + "/drawable/ic_launcher_monochrome.xml", "w").write(HEAD + VEC + f'    <path android:pathData="{WAY}" android:strokeWidth="5" android:strokeLineCap="round" android:strokeColor="#FFFFFF" />\n' + mono + "</vector>\n")
open(res + "/mipmap-anydpi/ic_launcher.xml", "w").write(HEAD + '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@drawable/ic_launcher_background" />\n    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />\n</adaptive-icon>\n')
