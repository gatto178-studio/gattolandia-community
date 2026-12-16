"""Prerender the original Atlante Notturno concept (Python, NumPy, Pillow).

The browser only displays WebP frames. The terrain, cave, water and trees share
one coordinate system across both shots. Each frame projects a 3D terrain mesh.
Run from the checkout root: python tools/render_atlas.py
"""
from math import cos, sin, radians
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUTPUT = Path(__file__).resolve().parents[1] / "assets" / "atlante"
SIZE = (720, 576)
HERO_FRAMES = 64
WORLD_FRAMES = 24
X = range(-35, 36)
Y = range(-32, 33)

GRASS = (99, 125, 53)
PINE = (51, 91, 56)
SNOW = (192, 202, 193)
STONE = (118, 121, 127)
SHORE = (163, 145, 98)
WATER = (36, 157, 157)
LAYERS = ((98, 79, 66), (127, 91, 69), (90, 92, 102),
          (69, 78, 91), (50, 64, 77), (40, 54, 68))


def noise(x, y):
    return sin(x * 1.91 + y * 1.39) * cos(x * .71 - y * .92)


def gaussian(x, y, cx, cy, rx, ry):
    return np.exp(-((x - cx) / rx)**2 - ((y - cy) / ry)**2)


def ground(x, y):
    edge = (x / 30)**2 + ((y + 3) / 26)**2
    body = edge < 1 + .045 * sin(y * .6) + .035 * cos(x * .53)
    ears = 10 < y < 31 and abs(abs(x) - 22) < (31 - y) * .46
    if not body and not ears:
        return None
    depth = min(26, 8 + 22 * max(0, 1 - edge)**.62)
    hill = (24 * gaussian(x, y, 0, 15, 10, 9) +
            20 * gaussian(x, y, -22, 23, 8, 10) +
            18 * gaussian(x, y, 22, 25, 8, 9) +
            11 * gaussian(x, y, 0, -8, 9, 8) +
            7 * gaussian(x, y, 22, -9, 10, 12))
    ripple = 1.5 * sin(x * .36 + y * .21) + cos(y * .48 - x * .25)
    # Carve gentle approaches from the front shore toward both lake basins.
    approach = sum(3.2 * gaussian(x, y, c, -7, 7, 13) for c in (-14, 14))
    top = round(3 + max(0, hill + ripple + noise(x, y) * .75 - approach))
    lake = min(((x - c) / 7.7)**2 + ((y - 1 + .09 * x) / 6.5)**2 for c in (-14, 14))
    if lake < .92 + .10 * sin(x + y):
        return 2, -round(depth), WATER
    if lake < 1.23:
        return 3, -round(depth), SHORE
    if top >= 22:
        return top, -round(depth), SNOW
    if top >= 14:
        return top, -round(depth), STONE
    return top, -round(depth), GRASS


TERRAIN = {(x, y): tile for y in Y for x in X if (tile := ground(x, y))}
QUADS = {
    "up": ((0, 0), (1, 0), (1, 1), (0, 1)),
    "left": ((0, 0), (0, 1)), "right": ((1, 1), (1, 0)),
    "front": ((1, 0), (0, 0)), "back": ((0, 1), (1, 1)),
}
NORMALS = {"up": (0, 0, 1), "left": (-1, 0, 0), "right": (1, 0, 0),
           "front": (0, -1, 0), "back": (0, 1, 0)}
SIDES = ("left", "right", "front", "back")


def tint(color, factor):
    return tuple(int(np.clip(c * factor, 0, 255)) for c in color)


def mesh(cut=None):
    """Build the exposed faces. A moving cut plane removes the near bank."""
    tiles = {xy: value for xy, value in TERRAIN.items() if cut is None or xy[1] >= cut}
    faces, colors, normals = [], [], []

    def face(x, y, z, end, side, color):
        v = QUADS[side]
        points = [(x + dx, y + dy, end) for dx, dy in v]
        if side != "up":
            points += [(x + dx, y + dy, z) for dx, dy in reversed(v)]
        faces.append(points)
        colors.append(color)
        normals.append(NORMALS[side])

    def cube(x, y, z, h, color):
        face(x, y, z, z+h, "up", color)
        for side in SIDES:
            face(x, y, z, z+h, side, color)

    for (x, y), (top, bottom, surface) in tiles.items():
        grain = 1 + noise(x, y) * (.13 if surface == WATER else .085)
        face(x, y, top, top, "up", tint(surface, grain))
        for side, (dx, dy, _) in zip(SIDES, (NORMALS[s] for s in SIDES)):
            above = tiles.get((x+dx, y+dy))
            near_section = side == "front" and cut is not None and y == cut
            # Recessed cave in the exposed bank, with a solid roof and floor.
            cavern = near_section and ((x-2)/11)**2 < 1
            ceiling = -3 - int(abs(x-2) / 4)
            floor = -12 + int(abs(x-2) / 5)
            if cavern:
                face(x, y+.72, floor, ceiling, side, tint((30, 41, 46), grain))
                if (x + 5) % 4 == 0:
                    face(x, y+.58, floor+1, floor+2, side, (57, 91, 94))
                face(x, y, floor, floor, "up", (52, 65, 75))
            bounds = [bottom, -20, -14, -8, -3, 0, top]
            if cavern:
                bounds += [floor, ceiling]
            bounds = sorted({min(top, max(bottom, z)) for z in bounds})
            for a, b in zip(bounds, bounds[1:]):
                intervals = [(a, b)]
                if above:
                    neighbor_top, neighbor_bottom, _ = above
                    intervals = [(a, min(b, neighbor_bottom)), (max(a, neighbor_top), b)]
                for low, high in intervals:
                    if low >= high or (cavern and floor <= low < ceiling):
                        continue
                    center = (low + high) / 2
                    layer = sum(center < point for point in (0, -3, -8, -14, -20))
                    face(x, y, low, high, side, tint(LAYERS[layer], grain))
        tree = (x * 31337 + y * 15013 + x*y*617) % 97
        if surface == GRASS and tree in (1, 9, 24) and top < 14:
            cube(x, y, top, 2, (94, 70, 43))
            cube(x-.36, y-.36, top+1, 2, tint(PINE, .88 + (tree % 4) * .07))
            cube(x+.16, y+.16, top+3, 1.3, (93, 125, 60))

    points = np.array(faces, dtype=np.float32)
    return points, points.mean(axis=1), np.array(colors), np.array(normals)


def background():
    w, h = SIZE
    sx, sy = np.meshgrid(np.linspace(-1, 1, w), np.linspace(-1, 1, h))
    glow = np.exp(-(sx*sx * 1.5 + (sy+.18)**2 * 1.35))
    horizon = np.exp(-((sy-.22)*5)**2)
    pixels = np.array((7, 21, 28)) + glow[..., None] * (13, 30, 34) + horizon[..., None] * (1, 6, 8)
    base = Image.fromarray(pixels.astype(np.uint8))
    # A thin sea haze grounds the flying island without obscuring its silhouette.
    return base.filter(ImageFilter.GaussianBlur(2))


BACKDROP = background()
LIGHT = np.array((-.60, -.38, .70))


def render(geometry, azimuth, elevation, distance, center):
    # A moving perspective camera, with parallax between terrain, trees and water.
    points, centers, colors, normals = geometry
    a, e = radians(azimuth), radians(elevation)
    outward = np.array((sin(a)*cos(e), -cos(a)*cos(e), sin(e)))
    right = np.array((cos(a), sin(a), 0.))
    up = np.cross(outward, right)
    rotation = np.stack((right, up, outward), axis=1)
    camera_relative = (points - center) @ rotation
    depth = distance - camera_relative[:, :, 2]
    to_camera = np.array(center) + outward * distance - centers
    visible = ((normals * to_camera).sum(axis=1) > 0) & (depth.min(axis=1) > 2)
    indices = np.flatnonzero(visible)
    indices = indices[np.argsort(depth[indices].mean(axis=1))[::-1]]
    w, h = SIZE
    xy = camera_relative[:, :, :2] * (685 / np.maximum(depth[:, :, None], 2))
    xy = (xy * (1, -1) + (w / 2, h / 2)).round().astype(int)
    light = (.71 + .42 * (normals @ LIGHT)).clip(.47, 1.16)
    shades = (colors * light[:, None] + np.array((4, 9, 13))).clip(0, 255).astype(int)
    scene = BACKDROP.copy()
    draw = ImageDraw.Draw(scene)
    for i in indices:
        draw.polygon([tuple(pt) for pt in xy[i]], fill=tuple(shades[i]))
    return scene


def pose(keyframes, t):
    for (start, old), (end, new) in zip(keyframes, keyframes[1:]):
        if t <= end:
            f = (t - start) / (end - start)
            f = f*f*(3-2*f)
            return tuple(a + (b-a)*f for a, b in zip(old, new))
    return keyframes[-1][1]


def write_frames(name, count, shots):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    prior_cut = False
    for frame in range(count):
        az, el, dist, x, y, z, section = pose(shots, frame / (count-1))
        cut = round(section) if section > -31 else None
        if prior_cut != cut:
            geometry = mesh(cut)
            prior_cut = cut
        image = render(geometry, az, el, dist, (x, y, z))
        image.save(OUTPUT / f"{name}-{frame:03}.webp", quality=78, method=4)
        if frame % 8 == 0:
            print(f"{name} {frame}/{count-1}", flush=True)


if __name__ == "__main__":
    write_frames("isola", HERO_FRAMES, [
        (0, (-20, 42, 94, 0, 0, 2, -34)),
        (.36, (35, 37, 92, 0, 0, 2, -34)),
        (.63, (9, 34, 70, 0, 3, 5, -34)),
        (.82, (4, 21, 69, 0, -2, -1, -14)),
        (1, (12, 21, 84, 0, 0, -3, -11)),
    ])
    write_frames("mondo", WORLD_FRAMES, [
        (0, (-10, 42, 38, -13, 2, 4, -34)),
        (.42, (-21, 45, 54, -8, 2, 5, -34)),
        (1, (-35, 48, 101, 0, 0, 3, -34)),
    ])
