"""Derive a display tint for foliage variants from the item's own UI icon.

Several home items reuse one tree/shrub mesh and pick their leaf colour from a
runtime material instance that the game does not store in the save file or in
an exportable asset.  The UI icon, however, is rendered with the intended
colour, so it is the only reliable colour reference available to the editor.

The helper intentionally ignores neutral and branch-coloured pixels: tree icons
are mostly white background and brown trunks, and those would otherwise wash
out the leaf colour.
"""

from __future__ import annotations

import colorsys
import math
from pathlib import Path

from PIL import Image


def _linear(channel: float) -> float:
    channel = max(0.0, min(1.0, channel))
    return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4


def _pixels(path: Path):
    with Image.open(path) as image:
        return list(image.convert("RGBA").getdata())


def icon_style(path: Path) -> dict:
    """Return ``{hue, tint, chroma, green}`` for an item icon.

    ``tint`` is a linear RGB multiplier with its strongest channel normalised
    to one.  It is only returned when enough chromatic pixels exist; flower
    icons cover a small area, so callers use ``chroma`` to decide whether a
    texture-array layer is a better fit than a flat tint.
    """

    pixels = _pixels(Path(path))
    buckets = [0.0] * 36
    for red, green, blue, alpha in pixels:
        if alpha < 200:
            continue
        _, saturation, value = colorsys.rgb_to_hsv(red / 255, green / 255, blue / 255)
        if saturation < 0.04 or value < 0.18 or value > 0.985:
            continue
        buckets[int(colorsys.rgb_to_hsv(red / 255, green / 255, blue / 255)[0] * 36) % 36] += saturation * saturation

    dominant = max(range(36), key=buckets.__getitem__) if any(buckets) else 0
    x = y = 0.0
    for index, weight in enumerate(buckets):
        if min((index - dominant) % 36, (dominant - index) % 36) > 5:
            continue
        angle = math.radians((index + 0.5) * 10)
        x += math.cos(angle) * weight
        y += math.sin(angle) * weight
    hue = math.degrees(math.atan2(y, x)) % 360 if (x or y) else (dominant + 0.5) * 10

    chromatic = []
    for red, green, blue, alpha in pixels:
        if alpha < 200:
            continue
        pixel_hue, saturation, value = colorsys.rgb_to_hsv(red / 255, green / 255, blue / 255)
        if saturation <= 0.18 or value <= 0.15:
            continue
        if 15 <= pixel_hue * 360 <= 55 and saturation < 0.65:
            continue
        chromatic.append((red, green, blue, saturation))

    tint = None
    if len(chromatic) >= 500:
        weight = sum(pixel[3] for pixel in chromatic)
        average = [sum(pixel[channel] * pixel[3] for pixel in chromatic) / weight / 255 for channel in range(3)]
        linear = [_linear(channel) for channel in average]
        peak = max(linear) or 1.0
        # A small white blend keeps the pastel variants from turning neon.
        tint = [round(0.15 + 0.85 * channel / peak, 3) for channel in linear]

    return {"hue": round(hue, 1), "tint": tint, "chroma": len(chromatic), "green": 55 <= hue <= 180}
