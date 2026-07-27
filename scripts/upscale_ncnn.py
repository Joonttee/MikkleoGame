#!/usr/bin/env python3
"""Tiled Real-ESRGAN (ncnn) upscaler for CPU. Used to bring the 2D art to 8K."""
import argparse
import os
import sys
import time

import numpy as np
import ncnn
from PIL import Image

MODEL_DIR = "/usr/local/lib/python3.11/dist-packages/realesrgan_ncnn_py/models"
MODELS = {
    "anime4": ("realesrgan-x4plus-anime", 4, 10),
    "photo4": ("realesrgan-x4plus", 4, 10),
    "v3x4": ("realesr-animevideov3-x4", 4, 10),
    "v3x3": ("realesr-animevideov3-x3", 3, 10),
    "v3x2": ("realesr-animevideov3-x2", 2, 10),
}


def build_net(name, threads):
    net = ncnn.Net()
    net.opt.use_vulkan_compute = False
    net.opt.num_threads = threads
    net.opt.use_fp16_packed = False
    net.opt.use_fp16_storage = False
    net.opt.use_fp16_arithmetic = False
    net.load_param(os.path.join(MODEL_DIR, name + ".param"))
    net.load_model(os.path.join(MODEL_DIR, name + ".bin"))
    return net


def upscale(img, model_key="anime4", tile=160, threads=2, verbose=True):
    name, scale, pad = MODELS[model_key]
    net = build_net(name, threads)
    h, w, _ = img.shape
    out = np.zeros((h * scale, w * scale, 3), dtype=np.uint8)
    tiles_x = (w + tile - 1) // tile
    tiles_y = (h + tile - 1) // tile
    total = tiles_x * tiles_y
    done = 0
    t0 = time.time()

    for ty in range(tiles_y):
        for tx in range(tiles_x):
            x0, y0 = tx * tile, ty * tile
            x1, y1 = min(x0 + tile, w), min(y0 + tile, h)
            # padded read window (clamped)
            px0, py0 = max(x0 - pad, 0), max(y0 - pad, 0)
            px1, py1 = min(x1 + pad, w), min(y1 + pad, h)
            patch = np.ascontiguousarray(img[py0:py1, px0:px1, :])
            ph, pw, _ = patch.shape

            mat_in = ncnn.Mat.from_pixels(
                patch.tobytes(), ncnn.Mat.PixelType.PIXEL_RGB, pw, ph
            )
            mat_in.substract_mean_normalize([], [1 / 255.0, 1 / 255.0, 1 / 255.0])
            ex = net.create_extractor()
            ex.set_light_mode(True)
            ex.input("data", mat_in)
            _, mat_out = ex.extract("output")
            mat_out.substract_mean_normalize([], [255.0, 255.0, 255.0])
            res = np.array(mat_out)  # (3, H, W)
            res = np.transpose(res, (1, 2, 0))
            res = np.clip(res, 0, 255).astype(np.uint8)

            # crop the padding back off, in output resolution
            cx0 = (x0 - px0) * scale
            cy0 = (y0 - py0) * scale
            cw = (x1 - x0) * scale
            ch = (y1 - y0) * scale
            out[y0 * scale:y0 * scale + ch, x0 * scale:x0 * scale + cw, :] = \
                res[cy0:cy0 + ch, cx0:cx0 + cw, :]

            del ex, mat_in, mat_out, res
            done += 1
            if verbose:
                el = time.time() - t0
                eta = el / done * (total - done)
                sys.stdout.write(
                    f"\r  {model_key} tile {done}/{total} | {el:6.1f}s elapsed | ETA {eta:6.1f}s"
                )
                sys.stdout.flush()
    if verbose:
        print()
    net.clear()
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--model", default="anime4", choices=list(MODELS))
    ap.add_argument("--tile", type=int, default=160)
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--final-width", type=int, default=0)
    ap.add_argument("--final-height", type=int, default=0)
    a = ap.parse_args()

    Image.MAX_IMAGE_PIXELS = None
    img = np.array(Image.open(a.src).convert("RGB"))
    print(f"in : {img.shape[1]}x{img.shape[0]}")
    out = upscale(img, a.model, a.tile, a.threads)
    print(f"out: {out.shape[1]}x{out.shape[0]}")
    im = Image.fromarray(out)
    if a.final_width and a.final_height:
        im = im.resize((a.final_width, a.final_height), Image.LANCZOS)
        print(f"resized -> {a.final_width}x{a.final_height}")
    im.save(a.dst)
    print("saved", a.dst)


if __name__ == "__main__":
    main()
