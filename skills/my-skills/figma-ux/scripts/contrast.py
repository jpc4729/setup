#!/usr/bin/env python3
"""WCAG 2.2 contrast ratio of a foreground colour on a background colour.

Usage: contrast.py <foreground> <background>
Colours are hex: #RGB, #RRGGBB, or #RRGGBBAA for the foreground. A foreground
with alpha is blended over the background first. The background must be opaque.
Prints the ratio and PASS or FAIL for AA body text (4.5), and for AA large text
and UI parts (3).
"""

import sys


def parse(hex_colour: str) -> tuple[float, float, float, float]:
    h = hex_colour.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    if len(h) not in (6, 8):
        raise ValueError(f"not a hex colour: {hex_colour}")
    channels = [int(h[i : i + 2], 16) / 255 for i in range(0, len(h), 2)]
    return (*channels[:3], channels[3] if len(channels) == 4 else 1.0)


def luminance(rgb: tuple[float, float, float]) -> float:
    def linear(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (linear(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    try:
        *fg, alpha = parse(sys.argv[1])
        *bg, bg_alpha = parse(sys.argv[2])
    except ValueError as e:
        print(e, file=sys.stderr)
        return 2
    if bg_alpha < 1:
        print("the background must be opaque", file=sys.stderr)
        return 2
    blended = tuple(alpha * f + (1 - alpha) * b for f, b in zip(fg, bg))
    lighter, darker = sorted((luminance(blended), luminance(tuple(bg))), reverse=True)
    ratio = (lighter + 0.05) / (darker + 0.05)
    print(f"ratio {ratio:.2f}:1")
    print(f"body text (4.5): {'PASS' if ratio >= 4.5 else 'FAIL'}")
    print(f"large text and UI parts (3): {'PASS' if ratio >= 3 else 'FAIL'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
