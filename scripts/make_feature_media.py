#!/usr/bin/env python3
"""Feature-media composite (1600x900) for the Shopify App Store listing.

Hero band: app icon + tagline left, s1 dashboard art right on brand navy.
Deterministic — regenerate anytime: python3 scripts/make_feature_media.py
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter

BASE = "/home/hermes/projects/multistore-metrics"
NAVY = (10, 17, 33)
NAVY_LIGHT = (17, 27, 48)
BLUE = (46, 116, 233)
ICE = (226, 238, 252)
GREY = (125, 148, 183)
FONT_DIR = "/home/hermes/.local/chromium-libs/usr/usr/share/fonts/truetype/dejavu/"

def F(size, bold=False):
    return ImageFont.truetype(FONT_DIR + ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"), size)

W, H = 1600, 900
img = Image.new("RGB", (W, H), NAVY)

# gentle vertical sheen
sheen = Image.new("RGB", (W, H), NAVY)
sd = ImageDraw.Draw(sheen)
for i in range(H):
    t = i / H
    sd.line([(0, i), (W, i)], fill=(
        int(NAVY[0] + (NAVY_LIGHT[0] - NAVY[0]) * t),
        int(NAVY[1] + (NAVY_LIGHT[1] - NAVY[1]) * t),
        int(NAVY[2] + (NAVY_LIGHT[2] - NAVY[2]) * t),
    ))
img = sheen.copy()
d = ImageDraw.Draw(img)

# accent bar
d.rectangle([0, 0, W, 14], fill=BLUE)

# ---- left column: icon + copy (safe zone: x < 740) ---------------------------
icon = Image.open(f"{BASE}/assets/doctech-icon-1200.png").convert("RGBA").resize((180, 180), Image.LANCZOS)
mask = Image.new("L", icon.size, 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, 180, 180], radius=40, fill=255)
glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
glow.paste(Image.new("RGBA", (180, 180), BLUE + (90,)), (64, 120), mask.filter(ImageFilter.GaussianBlur(18)))
img_rgba = img.convert("RGBA")
img = Image.alpha_composite(img_rgba, glow).convert("RGB")
d = ImageDraw.Draw(img)
img.paste(icon, (64, 120), mask)

LX = 64
SAFE_R = 720  # nothing extends past this

d.text((LX, 340), "MULTISTORE METRICS", font=F(26, True), fill=(140, 175, 235))
d.text((LX, 385), "Every store,", font=F(58, True), fill=ICE)
d.text((LX, 455), "one dashboard.", font=F(58, True), fill=ICE)
d.text((LX, 548), "Live revenue, orders and refunds", font=F(23), fill=GREY)
d.text((LX, 582), "across all your shops — refund-aware,", font=F(23), fill=GREY)
d.text((LX, 616), "never resetting, always current.", font=F(23), fill=GREY)

# badges: lay out cumulatively so they can never collide
bx = LX
by = 672
for badge in ["CONSOLIDATED LIVE VIEW", "SYNC-HEALTH", "CSV EXPORT"]:
    tw = F(17, True).getlength(badge)
    bw = int(tw) + 36
    if bx + bw > SAFE_R:  # wrap (shouldn't trigger with current labels)
        bx = LX
        by += 46
    d.rounded_rectangle([bx, by, bx + bw, by + 38], radius=19, outline=(60, 90, 150), width=2)
    d.text((bx + 18, by + 8), badge, font=F(17, True), fill=ICE)
    bx += bw + 14

# ---- right: dashboard art with shadow ----------------------------------------
shot = Image.open(f"{BASE}/assets/screenshots/s1-consolidated.png").convert("RGB")
TW, TH = 790, 444  # preserves the 1600x900 aspect
shot = shot.resize((TW, TH), Image.LANCZOS)

sx, sy = 770, 228
shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle(
    [sx + 10, sy + 20, sx + TW + 10, sy + TH + 20], radius=16, fill=(0, 0, 0, 130))
img = Image.alpha_composite(img.convert("RGBA"), shadow.filter(ImageFilter.GaussianBlur(14))).convert("RGB")
d = ImageDraw.Draw(img)
d.rounded_rectangle([sx - 3, sy - 3, sx + TW + 3, sy + TH + 3], radius=18, fill=(70, 100, 150))
img.paste(shot, (sx, sy))

# caption pill docked UNDER the art (never overlaps artwork text)
pw = 330
py = sy + TH + 18
d.rounded_rectangle([sx, py, sx + pw, py + 44], radius=22, fill=(20, 30, 50))
d.ellipse([sx + 22, py + 15, sx + 34, py + 27], fill=(125, 255, 178))
d.text((sx + 46, py + 11), "3 stores · syncing live", font=F(19, True), fill=ICE)

img.save(f"{BASE}/assets/screenshots/feature-media-1600x900.png", quality=95)
print("wrote", img.size)
