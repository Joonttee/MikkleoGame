#!/usr/bin/env python3
"""Darkest Dungeon colour grade + parchment grain + vignette, output at exact 8K."""
import argparse

import numpy as np
from PIL import Image, ImageFilter

Image.MAX_IMAGE_PIXELS = None


def srgb_grade(a):
    """a: float32 RGB 0..1 -> graded."""
    # 1. gentle desaturation toward DD's muted palette
    lum = (a * np.array([0.299, 0.587, 0.114], np.float32)).sum(2, keepdims=True)
    a = lum + (a - lum) * 0.88

    # 2. S-curve contrast: crush the blacks, hold the highlights
    a = np.clip(a, 0, 1)
    a = a * a * (3.0 - 2.0 * a) * 0.42 + a * 0.58          # smoothstep blend
    a = np.clip((a - 0.5) * 1.10 + 0.5 - 0.012, 0, 1)      # contrast + black lift down

    # 3. split tone: cold steel-blue shadows, warm torch-ochre highlights
    shadow = np.clip(1.0 - lum * 1.9, 0, 1)
    high = np.clip((lum - 0.45) * 1.8, 0, 1)
    a[..., 2] += shadow[..., 0] * 0.035          # blue into shadows
    a[..., 0] -= shadow[..., 0] * 0.012
    a[..., 0] += high[..., 0] * 0.040            # warm into highlights
    a[..., 1] += high[..., 0] * 0.018
    a[..., 2] -= high[..., 0] * 0.030
    return np.clip(a, 0, 1)


def vignette(a, strength=0.34):
    h, w, _ = a.shape
    y = np.linspace(-1, 1, h, dtype=np.float32)[:, None]
    x = np.linspace(-1, 1, w, dtype=np.float32)[None, :]
    r = np.sqrt(x * x * 0.86 + y * y)
    m = 1.0 - strength * np.clip((r - 0.55) / 0.85, 0, 1) ** 1.6
    return np.clip(a * m[..., None], 0, 1)


def parchment_grain(a, rng, fine=0.030, coarse=0.022):
    h, w, _ = a.shape
    # fine film grain
    g = rng.normal(0.0, 1.0, (h, w)).astype(np.float32)
    # coarse paper fibre: low-res noise, smoothly upscaled
    ch, cw = max(h // 22, 8), max(w // 22, 8)
    c = rng.normal(0.0, 1.0, (ch, cw)).astype(np.float32)
    c = np.asarray(
        Image.fromarray(((c * 0.5 + 0.5) * 255).clip(0, 255).astype(np.uint8))
        .resize((w, h), Image.BICUBIC)
        .filter(ImageFilter.GaussianBlur(1.2)),
        dtype=np.float32,
    ) / 255.0 * 2.0 - 1.0
    # grain rides on the midtones, spares pure blacks (keeps ink solid)
    lum = (a * np.array([0.299, 0.587, 0.114], np.float32)).sum(2)
    mask = np.clip(lum * 3.2, 0, 1) * np.clip((1.05 - lum) * 1.6, 0, 1)
    n = (g * fine + c * coarse) * mask
    return np.clip(a + n[..., None], 0, 1)


def unsharp(a, amount=0.32, radius=1.6):
    im = Image.fromarray((a * 255).astype(np.uint8))
    blur = np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255.0
    return np.clip(a + (a - blur) * amount, 0, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--width", type=int, required=True)
    ap.add_argument("--height", type=int, required=True)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--quality", type=int, default=96)
    a = ap.parse_args()

    im = Image.open(a.src).convert("RGB")
    print("in ", im.size)
    if im.size != (a.width, a.height):
        im = im.resize((a.width, a.height), Image.LANCZOS)
        print("resampled ->", im.size)

    arr = np.asarray(im, dtype=np.float32) / 255.0
    del im
    arr = srgb_grade(arr)
    arr = unsharp(arr)
    arr = parchment_grain(arr, np.random.default_rng(a.seed))
    arr = vignette(arr)

    out = Image.fromarray((arr * 255.0 + 0.5).astype(np.uint8))
    if a.dst.lower().endswith((".jpg", ".jpeg")):
        out.save(a.dst, quality=a.quality, subsampling=0, optimize=True, progressive=True)
    else:
        out.save(a.dst, optimize=True)
    print("saved", a.dst, out.size)


if __name__ == "__main__":
    main()
