#!/usr/bin/env python3
"""Generate assets/banner.png and assets/demo.gif for dsh-plugin-rag.

Run:  python3 scripts/make-assets.py
Requires Pillow (PIL).
"""
import math
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ASSETS = os.path.join(ROOT, "assets")
os.makedirs(ASSETS, exist_ok=True)

SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SANS_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
MONO_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"

TEAL = (78, 201, 176)
GREEN = (106, 153, 85)
ORANGE = (206, 145, 120)
MAGENTA = (197, 134, 192)
BLUE = (86, 156, 214)
FG = (212, 212, 212)
DIM = (154, 160, 166)
FAINT = (106, 112, 118)


def font(path, size):
    return ImageFont.truetype(path, size)


# ─────────────────────────────────────────────────────────────────────────────
# Banner
# ─────────────────────────────────────────────────────────────────────────────
def make_banner():
    W, H = 1280, 360
    img = Image.new("RGB", (W, H), "#10131c")
    px = img.load()

    # Vertical gradient: deep navy -> slightly teal-tinted near bottom.
    top = (22, 26, 40)
    bottom = (16, 19, 28)
    for y in range(H):
        t = y / (H - 1)
        r = int(top[0] + (bottom[0] - top[0]) * t)
        g = int(top[1] + (bottom[1] - top[1]) * t)
        b = int(top[2] + (bottom[2] - top[2]) * t)
        for x in range(W):
            px[x, y] = (r, g, b)

    # Soft teal glow blob (top-right) and magenta glow (bottom-left).
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W - 560, -260, W + 160, 320], fill=(78, 201, 176, 28))
    gd.ellipse([-220, H - 240, 320, H + 180], fill=(197, 134, 192, 22))
    img = Image.alpha_composite(img.convert("RGBA"), glow).convert("RGB")
    draw = ImageDraw.Draw(img)

    # Fine dotted grid for texture.
    for gx in range(0, W, 32):
        for gy in range(0, H, 32):
            draw.point((gx, gy), fill=(255, 255, 255))

    # Left margin accent bar.
    draw.rectangle([0, 0, 6, H], fill=TEAL)

    x = 72
    # Kicker.
    kicker = "DEEPSEEK HARNESS  ·  PLUGIN"
    kf = font(MONO_BOLD, 22)
    draw.text((x, 66), kicker, font=kf, fill=TEAL)

    # Title: "dsh-plugin-rag"
    t1 = "dsh-plugin-"
    t2 = "rag"
    f1 = font(SANS_BOLD, 84)
    w1 = draw.textlength(t1, font=f1)
    draw.text((x, 116), t1, font=f1, fill=(232, 234, 237))
    draw.text((x + w1, 116), t2, font=f1, fill=TEAL)

    # Tagline.
    tag = "Semantic memory (RAG) over all your chat sessions"
    tf = font(SANS, 30)
    draw.text((x + 2, 232), tag, font=tf, fill=(204, 209, 214))

    # Feature chips.
    chips = ["automatic", "self-contained", "non-destructive"]
    cf = font(MONO, 18)
    cx = x + 2
    for i, chip in enumerate(chips):
        cw = draw.textlength(chip, font=cf) + 28
        draw.rounded_rectangle([cx, 296, cx + cw, 330], radius=16, outline=(78, 201, 176), width=1)
        draw.text((cx + 14, 303), chip, font=cf, fill=(154, 160, 166))
        cx += cw + 14

    out = os.path.join(ASSETS, "banner.png")
    img.save(out)
    print("wrote", out)


# ─────────────────────────────────────────────────────────────────────────────
# Demo GIF (scripted terminal animation)
# ─────────────────────────────────────────────────────────────────────────────
def make_gif():
    W, H = 760, 440
    PAD_X, PAD_Y = 20, 14
    LINE_H = 21
    FS = 15

    # (text, color) transcript lines, in order.
    transcript = [
        ("$ dsh", TEAL),
        ("● dsh-plugin-rag mounted — listening on session/event", BLUE),
        ("", DIM),
        ("[rag] seed  session 9dbf1a52…  (replay 41 events)", FAINT),
        ("[rag] index user/message       #12  \"how often do i need to rebuild the rag?\"", DIM),
        ("[rag] index assistant/message #13  \"almost never — rebuild only when the model…\"", DIM),
        ("[rag] index tool/result       #15  (bash: find ~/.dsh/sessions …)", DIM),
        ("[rag] replace  shadowed 2 chunks  (compaction)  → decrement", MAGENTA),
        ("[rag] index user/message       #14  \"i'm thinking about a self-contained plugin…\"", DIM),
        ("[rag] flush  128 chunks · dim 1024 · bge-m3  (index.json)", GREEN),
        ("", DIM),
        ("> rag_search \"keep the RAG index fresh without rebuilding\"", TEAL),
        ("  ▸ [assistant] \"how often do i need to rebuild the rag?\"      score 0.87", ORANGE),
        ("  ▸ [user]      \"i'm thinking about a self-contained plugin…\"   score 0.81", FG),
        ("  ▸ [tool]      \"find ~/.dsh/sessions …\"                        score 0.74", DIM),
        ("", DIM),
        ("  ✓ 3 results · 12 ms · bge-m3", GREEN),
    ]

    mono = font(MONO, FS)
    mono_bold = font(MONO_BOLD, FS)

    # Total typed characters across the transcript.
    total_chars = sum(len(t) for t, _ in transcript)

    frames = []
    TYPED_PER_FRAME = 6  # characters revealed per frame
    n_steps = math.ceil(total_chars / TYPED_PER_FRAME) + 8

    for step in range(n_steps):
        budget = step * TYPED_PER_FRAME
        img = Image.new("RGB", (W, H), "#1e1e1e")
        draw = ImageDraw.Draw(img)

        # Title bar.
        draw.rectangle([0, 0, W, 30], fill="#252526")
        for i, c in enumerate(["#ff5f56", "#ffbd2e", "#27c93f"]):
            draw.ellipse([14 + i * 18, 10, 24 + i * 18, 20], fill=c)
        draw.text((W // 2 - 60, 6), "dsh-plugin-rag", font=mono_bold, fill="#cccccc")

        # Cursor blink (soft).
        y = 40
        remaining = budget
        blink = (step % 2 == 0)
        for line, color in transcript:
            if y > H - 24:
                break
            if remaining <= 0:
                break
            visible = line[:remaining]
            remaining -= len(line)
            # Colorize the "prefix" part of rag lines for readability.
            if line.startswith("[rag]") or line.startswith("●"):
                prefix_len = len(line) - len(line.lstrip())
                # keep simple: draw whole visible line in its color
            draw.text((PAD_X, y), visible, font=mono, fill=color)
            # blinking block cursor at the currently-typed position
            if remaining < 0 and blink:
                w = draw.textlength(visible, font=mono)
                draw.rectangle([PAD_X + w, y, PAD_X + w + 8, y + LINE_H - 4], fill=color)
            y += LINE_H

        frames.append(img)

    # Hold the last frame a bit longer.
    for _ in range(12):
        frames.append(frames[-1].copy())

    out = os.path.join(ASSETS, "demo.gif")
    frames[0].save(
        out,
        save_all=True,
        append_images=frames[1:],
        duration=55,
        loop=0,
        optimize=True,
    )
    print("wrote", out, f"({len(frames)} frames)")


if __name__ == "__main__":
    make_banner()
    make_gif()
