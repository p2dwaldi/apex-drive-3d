# Rally-Umbau-Kit: Offroad-Stollenrad + Winter-Spikereifen (Blender 5.3, headless)
# Aufruf: blender --background --python scripts/build_rally_wheels.py
# Konvention (gelesen aus die bestehenden Fahrzeug-GLBs):
#   Drehachse = X, Felgen-Aussenseite auf +X (= rechte Fahrzeugseite FR/RR),
#   Zentrum (0,0,0), Radius 0.325 m. Linke Seite wird in rallyKit.ts um 180 Grad um Y gedreht.
# 0 Markenzeichen, 0 Durchlicht-Extension, 100% occlusionTexture AO, 512px PBR.
import math
import os
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "public" / "models"
QA_PATH = ROOT / "qa" / "rally_wheels_qa.png"
TMP = Path("/tmp/lena_rally_kit")
TMP.mkdir(parents=True, exist_ok=True)

R_OUT = 0.325
HALF_W = 0.120
SEG = 64

scene = bpy.context.scene


# ------------------------------------------------------------------------------
# Texturen (prozedural, 512x512)
# ------------------------------------------------------------------------------
def _noise(n, freq, seed):
    rng = np.random.default_rng(seed)
    g = rng.random((freq, freq)).astype(np.float32)
    # bilinear upsample mit Wrap
    xs = np.linspace(0, freq, n, endpoint=False)
    x0 = np.floor(xs).astype(int) % freq
    x1 = (x0 + 1) % freq
    fx = (xs - np.floor(xs)).astype(np.float32)
    fx = fx * fx * (3 - 2 * fx)
    a = g[np.ix_(x0, x0)]
    b = g[np.ix_(x0, x1)]
    c = g[np.ix_(x1, x0)]
    d = g[np.ix_(x1, x1)]
    top = a + (b - a) * fx[None, :]
    bot = c + (d - c) * fx[None, :]
    return top + (bot - top) * fx[:, None]


def fbm(n, seed, octaves=5, base=4):
    out = np.zeros((n, n), np.float32)
    amp = 1.0
    tot = 0.0
    for o in range(octaves):
        out += amp * _noise(n, base * (2 ** o), seed + o * 17)
        tot += amp
        amp *= 0.5
    return out / tot


def write_png(path, arr8):
    import struct, zlib
    h, w = arr8.shape[:2]
    raw = b"".join(b"\x00" + arr8[y].tobytes() for y in range(h))
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as fh:
        fh.write(png)


def save_img(name, rgb, non_color=False):
    h, w = rgb.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    rgba = np.ones((h, w, 4), np.float32)
    rgba[..., :3] = np.clip(rgb, 0, 1)
    img.pixels = rgba.ravel()
    if non_color:
        img.colorspace_settings.name = "Non-Color"
    # Non-Color-Bilder speichert Blender sonst schwarz -> PNG selbst schreiben (zlib)
    arr8 = (np.clip(rgba, 0, 1) * 255.0 + 0.5).astype(np.uint8)
    write_png(str(TMP / (name + ".png")), arr8)
    img = bpy.data.images.load(str(TMP / (name + ".png")), check_existing=False)
    img.name = name
    if non_color:
        img.colorspace_settings.name = "Non-Color"
    img.pack()
    return img


def normal_from_height(hgt, strength):
    dx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) * strength
    dy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) * strength
    nx, ny, nz = -dx, -dy, np.ones_like(hgt)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, nz / l * 0.5 + 0.5], -1)


def gray(v):
    return np.stack([v, v, v], -1)


TEX = {}


def build_textures():
    n = 512
    # --- Stollen-Gummi: staubig, schmutzig ---
    big = fbm(n, 11, 5, 3)
    fine = fbm(n, 23, 4, 24)
    grain = fbm(n, 37, 2, 96)
    dust = np.clip((big - 0.42) * 2.4, 0, 1) * np.clip(fine * 1.3, 0, 1)
    base = np.array([0.045, 0.043, 0.040], np.float32)
    dirt = np.array([0.30, 0.22, 0.13], np.float32)
    col = base[None, None] * (0.8 + 0.5 * grain[..., None]) + (dirt - base)[None, None] * (dust * 0.75)[..., None]
    TEX["stollen_col"] = save_img("T_Stollen_Rubber_BaseColor", col)
    rough = 0.80 + 0.14 * dust + 0.05 * (grain - 0.5)
    TEX["stollen_mr"] = save_img("T_Stollen_Rubber_MR", gray(rough), True)
    hgt = 0.55 * grain + 0.3 * fine + 0.15 * big
    TEX["stollen_nrm"] = save_img("T_Stollen_Rubber_Normal", normal_from_height(hgt, 2.2), True)

    # --- Winter-Gummi: Lamellen, Frost/Schnee in den Rillen ---
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    sipe = 0.5 + 0.5 * np.sin((yy * 40 + 0.25 * np.sin(xx * 2 * math.pi * 5)) * 2 * math.pi)
    sipe = np.clip((sipe - 0.70) * 3.0, 0, 1)
    snow_n = fbm(n, 51, 5, 6)
    snow = np.clip((snow_n - 0.60) * 3.0, 0, 1)
    snow = np.clip(snow * (0.35 + 0.45 * sipe), 0, 1) * 0.8
    frost = fbm(n, 63, 3, 40)
    wbase = np.array([0.040, 0.042, 0.048], np.float32)
    wcol = wbase[None, None] * (0.85 + 0.4 * grain[..., None])
    snowc = np.array([0.80, 0.84, 0.90], np.float32)
    wcol = wcol + (snowc - wbase)[None, None] * snow[..., None] * 0.55
    wcol += (frost[..., None] - 0.5) * 0.05
    TEX["winter_col"] = save_img("T_Winter_Rubber_BaseColor", wcol)
    wrough = 0.78 - 0.25 * snow + 0.06 * (grain - 0.5)
    TEX["winter_mr"] = save_img("T_Winter_Rubber_MR", gray(wrough), True)
    whgt = 0.45 * sipe + 0.35 * grain + 0.4 * snow
    TEX["winter_nrm"] = save_img("T_Winter_Rubber_Normal", normal_from_height(whgt, 2.6), True)

    # --- Bronze / Gunmetal Rally-Felge ---
    brushed = fbm(n, 71, 3, 8)
    streaks = _noise(n, 4, 77)
    streaks = np.repeat(np.repeat(np.random.default_rng(5).random((1, 256)), n, 0), 2, 1)[:, :n]
    streaks = 0.5 * streaks + 0.5 * np.roll(streaks, 3, 0)
    scratch = (fbm(n, 81, 2, 64) > 0.62).astype(np.float32)
    mud = np.clip((fbm(n, 91, 5, 5) - 0.55) * 3.0, 0, 1)
    bronze = np.array([0.50, 0.33, 0.17], np.float32)
    gunmetal = np.array([0.20, 0.20, 0.21], np.float32)
    mix = np.clip(0.35 + 0.5 * brushed, 0, 1)[..., None]
    bcol = bronze[None, None] * (1 - mix) + gunmetal[None, None] * mix
    bcol *= (0.85 + 0.3 * streaks[..., None])
    bcol *= (1 - 0.25 * scratch[..., None])
    mudc = np.array([0.24, 0.17, 0.10], np.float32)
    bcol = bcol * (1 - 0.7 * mud[..., None]) + mudc[None, None] * 0.7 * mud[..., None]
    TEX["bronze_col"] = save_img("T_Bronze_Rim_BaseColor", bcol)
    bmet = 0.92 - 0.75 * mud
    brough = 0.32 + 0.18 * brushed + 0.5 * mud + 0.1 * scratch
    mr = np.ones((n, n, 3), np.float32)
    mr[..., 1] = np.clip(brough, 0, 1)
    mr[..., 2] = np.clip(bmet, 0, 1)
    TEX["bronze_mr"] = save_img("T_Bronze_Rim_MR", mr, True)
    TEX["bronze_nrm"] = save_img("T_Bronze_Rim_Normal", normal_from_height(0.5 * streaks + 0.3 * brushed - 0.3 * scratch + 0.4 * mud, 1.2), True)

    # --- Silber/Anthrazit Winter-Rally-Felge mit Schneeresten ---
    sn = np.clip((fbm(n, 101, 5, 5) - 0.56) * 3.0, 0, 1)
    silv = np.array([0.62, 0.64, 0.67], np.float32)
    anth = np.array([0.16, 0.17, 0.19], np.float32)
    mix2 = np.clip(0.25 + 0.6 * fbm(n, 111, 4, 4), 0, 1)[..., None]
    scol = silv[None, None] * (1 - mix2) + anth[None, None] * mix2
    scol *= 0.88 + 0.24 * streaks[..., None]
    snowc2 = np.array([0.86, 0.89, 0.94], np.float32)
    scol = scol * (1 - 0.85 * sn[..., None]) + snowc2[None, None] * 0.85 * sn[..., None]
    TEX["silver_col"] = save_img("T_Silver_Rim_BaseColor", scol)
    mr2 = np.ones((n, n, 3), np.float32)
    mr2[..., 1] = np.clip(0.28 + 0.15 * brushed + 0.6 * sn, 0, 1)
    mr2[..., 2] = np.clip(0.95 - 0.9 * sn, 0, 1)
    TEX["silver_mr"] = save_img("T_Silver_Rim_MR", mr2, True)
    TEX["silver_nrm"] = save_img("T_Silver_Rim_Normal", normal_from_height(0.4 * streaks + 0.3 * brushed + 0.6 * sn, 1.2), True)

    # --- Hartmetall-Spikes ---
    sp = fbm(n, 121, 3, 32)
    spc = np.array([0.70, 0.72, 0.75], np.float32)[None, None] * (0.85 + 0.3 * sp[..., None])
    TEX["spike_col"] = save_img("T_Spike_Carbide_BaseColor", spc)
    mr3 = np.ones((n, n, 3), np.float32)
    mr3[..., 1] = 0.18 + 0.1 * sp
    mr3[..., 2] = 1.0
    TEX["spike_mr"] = save_img("T_Spike_Carbide_MR", mr3, True)


def make_mat(name, col, mr=None, nrm=None, metal=0.0, rough=0.8):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Roughness"].default_value = rough
    if col is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = col
        nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
    if mr is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = mr
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(t.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    if nrm is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = nrm
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = 0.8
        nt.links.new(t.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return m


# ------------------------------------------------------------------------------
# Geometrie-Helfer (Blender: Achse = X, Radebene = YZ)
# ------------------------------------------------------------------------------
class MB:
    def __init__(self):
        self.bm = bmesh.new()

    def lathe(self, profile, seg=SEG, smooth=True, cap=False):
        rings = []
        for (x, r) in profile:
            ring = []
            for i in range(seg):
                a = 2 * math.pi * i / seg
                ring.append(self.bm.verts.new((x, r * math.cos(a), r * math.sin(a))))
            rings.append(ring)
        n = len(rings)
        rng = n if cap else n - 1
        for k in range(rng):
            r0 = rings[k]
            r1 = rings[(k + 1) % n]
            for i in range(seg):
                j = (i + 1) % seg
                f = self.bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
                f.smooth = smooth
        return rings

    def box(self, center, axes, half, smooth=False):
        c = Vector(center)
        vs = []
        for sx in (-1, 1):
            for sy in (-1, 1):
                for sz in (-1, 1):
                    vs.append(self.bm.verts.new(c + axes[0] * (sx * half[0]) + axes[1] * (sy * half[1]) + axes[2] * (sz * half[2])))
        # index: bit0 z, bit1 y, bit2 x
        def v(ix, iy, iz):
            return vs[ix * 4 + iy * 2 + iz]
        quads = [
            (v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)),
            (v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), v(0, 1, 0)),
            (v(0, 1, 0), v(0, 1, 1), v(1, 1, 1), v(1, 1, 0)),
            (v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)),
            (v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)),
            (v(0, 0, 0), v(0, 1, 0), v(1, 1, 0), v(1, 0, 0)),
        ]
        for q in quads:
            f = self.bm.faces.new(q)
            f.smooth = smooth

    def cyl(self, base, direction, r0, r1, length, seg=8, smooth=True, caps=True):
        d = Vector(direction).normalized()
        up = Vector((1, 0, 0)) if abs(d.x) < 0.9 else Vector((0, 1, 0))
        u = d.cross(up).normalized()
        w = d.cross(u).normalized()
        b = Vector(base)
        rings = []
        for (off, r) in ((0.0, r0), (length, r1)):
            ring = []
            for i in range(seg):
                a = 2 * math.pi * i / seg
                ring.append(self.bm.verts.new(b + d * off + (u * math.cos(a) + w * math.sin(a)) * r))
            rings.append(ring)
        for i in range(seg):
            j = (i + 1) % seg
            f = self.bm.faces.new((rings[0][i], rings[0][j], rings[1][j], rings[1][i]))
            f.smooth = smooth
        if caps:
            f = self.bm.faces.new(list(reversed(rings[0])))
            f.smooth = False
            f = self.bm.faces.new(rings[1])
            f.smooth = False

    def prism_spoke(self, a, r_in, r_out, x_in, x_out, w_in, w_out, thick_in, thick_out, split=False):
        # Speiche radial von r_in nach r_out, entlang Winkel a, mit Dicke in X
        rad = Vector((0, math.cos(a), math.sin(a)))
        tan = Vector((0, -math.sin(a), math.cos(a)))
        ax = Vector((1, 0, 0))
        stations = [(r_in, x_in, w_in, thick_in)]
        if split:
            stations.append(((r_in + r_out) * 0.5, (x_in + x_out) * 0.5 + 0.004, (w_in + w_out) * 0.5, (thick_in + thick_out) * 0.5))
        stations.append((r_out, x_out, w_out, thick_out))
        rings = []
        for (r, x, w, t) in stations:
            c = rad * r + ax * x
            rings.append([
                self.bm.verts.new(c + tan * w + ax * t),
                self.bm.verts.new(c - tan * w + ax * t),
                self.bm.verts.new(c - tan * w - ax * t),
                self.bm.verts.new(c + tan * w - ax * t),
            ])
        for k in range(len(rings) - 1):
            for i in range(4):
                j = (i + 1) % 4
                self.bm.faces.new((rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]))
        self.bm.faces.new(list(reversed(rings[0])))
        self.bm.faces.new(rings[-1])

    def to_obj(self, name, mat):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        me.materials.append(mat)
        ob = bpy.data.objects.new(name, me)
        scene.collection.objects.link(ob)
        return ob


def frame(a):
    rad = Vector((0, math.cos(a), math.sin(a)))
    tan = Vector((0, -math.sin(a), math.cos(a)))
    return Vector((1, 0, 0)), tan, rad



def tire_profile(tread_r, shoulder_r, bulge=0.0):
    hw = HALF_W
    # (x, r, zone)  zone: None, "shL"/"shR" Schulter, "tL"/"tR" Laufflaechen-Haelfte
    return [
        (hw - 0.012, 0.196, None),
        (hw + bulge, 0.224, None),
        (hw + bulge + 0.002, 0.262, None),
        (hw - 0.002, shoulder_r - 0.010, "shR"),
        (hw - 0.020, shoulder_r, "shR"),
        (hw - 0.032, tread_r, "tR"),
        (0.0, tread_r + 0.002, "tR"),
        (-(hw - 0.032), tread_r, "tL"),
        (-(hw - 0.020), shoulder_r, "shL"),
        (-(hw - 0.002), shoulder_r - 0.010, "shL"),
        (-(hw + bulge + 0.002), 0.262, None),
        (-(hw + bulge), 0.224, None),
        (-(hw - 0.012), 0.196, None),
        (-(hw - 0.030), 0.190, None),
        (hw - 0.030, 0.190, None),
    ]


def build_tread_tire(mb, profile, seg, disp_fn, smooth=False):
    # Geschlossenes Reifen-Lathe, bei dem jeder Segment-Streifen eigene Vertices hat,
    # damit Profilbloecke als echte Stufen (Block -> Rille -> Block) entstehen.
    P = len(profile)
    cols = []
    for i in range(seg):
        a0 = 2 * math.pi * i / seg
        a1 = 2 * math.pi * (i + 1) / seg
        pair = []
        for a in (a0, a1):
            col = []
            for k, (x, r, zone) in enumerate(profile):
                rr = r + disp_fn(i, k, zone)
                col.append(mb.bm.verts.new((x, rr * math.cos(a), rr * math.sin(a))))
            pair.append(col)
        cols.append(pair)
    for i in range(seg):
        c0, c1 = cols[i]
        for k in range(P):
            k2 = (k + 1) % P
            f = mb.bm.faces.new((c0[k], c1[k], c1[k2], c0[k2]))
            f.smooth = smooth and profile[k][2] is None and profile[k2][2] is None
        # Stufenwand zum naechsten Segment
        n0 = cols[(i + 1) % seg][0]
        for k in range(P):
            k2 = (k + 1) % P
            if (c1[k].co - n0[k].co).length > 1e-6 or (c1[k2].co - n0[k2].co).length > 1e-6:
                f = mb.bm.faces.new((c1[k], n0[k], n0[k2], c1[k2]))
                f.smooth = False


# ------------------------------------------------------------------------------
# Rad 1: Offroad-Stollen
# ------------------------------------------------------------------------------
def build_stollen(mats):
    objs = []
    rub = MB()
    seg = 48  # 16 Stollen-Perioden a 3 Segmente (2 Block, 1 Rille)
    lug_h = 0.024

    def disp(i, k, zone):
        if zone is None:
            return 0.0
        p = i % 3
        period = i // 3
        if zone == "tR":
            return lug_h if (p < 2 and period % 2 == 0) else 0.0
        if zone == "tL":
            return lug_h if (p < 2 and period % 2 == 1) else 0.0
        if zone == "shR":
            return lug_h * 0.9 if (p < 2 and period % 2 == 0) else 0.0
        if zone == "shL":
            return lug_h * 0.9 if (p < 2 and period % 2 == 1) else 0.0
        return 0.0

    build_tread_tire(rub, tire_profile(0.300, 0.292), seg, disp)
    objs.append(rub.to_obj("Stollen_Rubber", mats["stollen_rubber"]))

    rim = MB()
    rim.lathe([
        (0.104, 0.196), (0.110, 0.206), (0.110, 0.214), (0.100, 0.214), (0.094, 0.204),
        (0.070, 0.190), (-0.060, 0.184), (-0.090, 0.196), (-0.104, 0.206), (-0.110, 0.206),
        (-0.110, 0.196), (-0.100, 0.190), (-0.100, 0.184),
    ], 32, cap=True)
    # 8 kraeftige Doppelspeichen
    for i in range(8):
        a = 2 * math.pi * i / 8
        for off in (-0.075, 0.075):
            rim.prism_spoke(a + off, 0.052, 0.192, 0.070, 0.086, 0.0125, 0.017, 0.012, 0.010)
    rim.lathe([(0.092, 0.0), (0.092, 0.056), (0.080, 0.062), (0.040, 0.060)], 20, cap=True)
    for i in range(6):
        a = 2 * math.pi * i / 6 + 0.3
        p = Vector((0.078, 0.040 * math.cos(a), 0.040 * math.sin(a)))
        rim.cyl(p, (1, 0, 0), 0.0095, 0.0085, 0.014, seg=6)
    objs.append(rim.to_obj("Stollen_Rim", mats["bronze"]))

    bl = MB()
    # Mud-Rim / Beadlock-Ring aussen (+X) mit 12 Schrauben
    bl.lathe([(0.104, 0.176), (0.1185, 0.176), (0.1185, 0.214), (0.104, 0.214)], 32, smooth=False, cap=True)
    for i in range(10):
        a = 2 * math.pi * i / 10
        p = Vector((0.1175, 0.195 * math.cos(a), 0.195 * math.sin(a)))
        bl.cyl(p, (1, 0, 0), 0.0075, 0.0070, 0.0025, seg=6)
    objs.append(bl.to_obj("Stollen_Beadlock", mats["beadlock"]))
    return objs


# ------------------------------------------------------------------------------
# Rad 2: Winter-Spikes
# ------------------------------------------------------------------------------
def build_spikes(mats):
    objs = []
    rub = MB()
    seg = 44  # 11 Perioden a 4 Segmente, versetzte Bloecke links/rechts
    blk = 0.009

    def disp(i, k, zone):
        if zone is None:
            return 0.0
        p = i % 4
        period = i // 4
        if zone in ("tR", "shR"):
            return blk if p in (0, 1) else 0.0
        if zone in ("tL", "shL"):
            return blk if p in (2, 3) else 0.0
        return 0.0

    prof = tire_profile(0.308, 0.300)
    build_tread_tire(rub, prof, seg, disp)
    objs.append(rub.to_obj("Winter_Rubber", mats["winter_rubber"]))

    sp = MB()
    # Hartmetall-Spikes in den aeusseren und mittleren Blockreihen, Spitze exakt auf R = 0.325
    placements = []
    axis_targets = [0.0, math.pi / 2, math.pi, 3 * math.pi / 2]
    for period in range(11):
        base = period * 4
        # rechte Bloecke: Segmente base+0..1 -> Mitte bei base+1
        ar = 2 * math.pi * (base + 1) / seg
        al = 2 * math.pi * (base + 3) / seg
        if period % 2 == 0:
            placements.append((0.082, ar))
            placements.append((-0.030, al))
        else:
            placements.append((-0.082, al))
            placements.append((0.030, ar))
    # ein Spike exakt auf jeder Achse? -> Radius wird ueber Normierung gesetzt; Achs-Extrema kommen vom Reifen
    def ang_dist(u, v):
        d = abs((u - v + math.pi) % (2 * math.pi) - math.pi)
        return d
    drop = set()
    for a_ax in axis_targets:
        best = min((k for k in range(len(placements)) if k not in drop), key=lambda k: ang_dist(placements[k][1], a_ax))
        drop.add(best)
    placements = [pl for k, pl in enumerate(placements) if k not in drop]
    print("SPIKES REGULAR", len(placements))
    for (xc, a) in placements:
        rad = Vector((0, math.cos(a), math.sin(a)))
        base_r = 0.308 + blk - 0.003
        sp.cyl(rad * base_r + Vector((xc, 0, 0)), rad, 0.0105, 0.0092, 0.0040, seg=6, caps=False)
        sp.cyl(rad * (base_r + 0.0030) + Vector((xc, 0, 0)), rad, 0.0062, 0.0050, R_OUT - base_r - 0.0030, seg=6)
    for a_ax in axis_targets:
        rad = Vector((0, math.cos(a_ax), math.sin(a_ax)))
        xc = 0.056 if a_ax in (0.0, math.pi) else -0.056
        base_r = 0.306
        sp.cyl(rad * base_r + Vector((xc, 0, 0)), rad, 0.0105, 0.0092, 0.0040, seg=6, caps=False)
        sp.cyl(rad * (base_r + 0.0030) + Vector((xc, 0, 0)), rad, 0.0062, 0.0050, R_OUT - base_r - 0.0030, seg=6)
    objs.append(sp.to_obj("Winter_Spikes", mats["spike"]))
    print("SPIKE COUNT", len(placements))

    rim = MB()
    rim.lathe([
        (0.100, 0.196), (0.106, 0.206), (0.106, 0.213), (0.096, 0.213), (0.090, 0.203),
        (0.066, 0.190), (-0.060, 0.184), (-0.090, 0.196), (-0.102, 0.206), (-0.106, 0.206),
        (-0.106, 0.196), (-0.096, 0.190), (-0.096, 0.184),
    ], 24, cap=True)
    for i in range(6):
        a = 2 * math.pi * i / 6
        rim.prism_spoke(a, 0.050, 0.125, 0.066, 0.078, 0.020, 0.018, 0.013, 0.011)
        for off in (-0.16, 0.16):
            rim.prism_spoke(a + off * 0.55, 0.118, 0.192, 0.077, 0.088, 0.012, 0.015, 0.011, 0.009)
    rim.lathe([(0.090, 0.0), (0.090, 0.052), (0.078, 0.058), (0.040, 0.056)], 20, cap=True)
    for i in range(5):
        a = 2 * math.pi * i / 5 + 0.2
        p = Vector((0.076, 0.038 * math.cos(a), 0.038 * math.sin(a)))
        rim.cyl(p, (1, 0, 0), 0.0095, 0.0085, 0.014, seg=6)
    objs.append(rim.to_obj("Winter_Rim", mats["silver"]))
    return objs


# ------------------------------------------------------------------------------
# UV + AO
# ------------------------------------------------------------------------------
def ensure_uv(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if not obj.data.uv_layers:
        obj.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")


def cyl_uv(obj):
    me = obj.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    uvl = me.uv_layers.active.data
    for poly in me.polygons:
        angs = []
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            angs.append((math.atan2(co.z, co.y) / (2 * math.pi)) % 1.0)
        seam = max(angs) - min(angs) > 0.5
        for li, a in zip(poly.loop_indices, angs):
            co = me.vertices[me.loops[li].vertex_index].co
            if seam and a < 0.5:
                a += 1.0
            u = a * 3.0
            v = (co.x + HALF_W) / (2 * HALF_W)
            uvl[li].uv = (u % 1.0 if not seam else u, v)


def bake_ao_all(objs, size=512):
    for o in objs:
        if "Rubber" in o.name:
            cyl_uv(o)
        else:
            ensure_uv(o)
    img = bpy.data.images.new("AO_" + objs[0].name, size, size, alpha=False)
    added = []
    for o in objs:
        for slot in o.material_slots:
            mat = slot.material
            tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
            tex.image = img
            mat.node_tree.nodes.active = tex
            added.append((mat, tex))
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.cycles.device = "CPU"
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.bake(type="AO", margin=4, use_clear=True)
    for mat, tex in added:
        mat.node_tree.nodes.remove(tex)
    img.pack()
    px = np.array(img.pixels[:]).reshape(-1, 4)
    print("AO", objs[0].name, "mean", float(px[:, 0].mean()), "min", float(px[:, 0].min()))
    return img


def wire_occlusion(mat, img):
    nt = mat.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    ng = bpy.data.node_groups.get("glTF Material Output")
    if ng is None:
        ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    g = nt.nodes.new("ShaderNodeGroup")
    g.node_tree = ng
    nt.links.new(tex.outputs["Color"], g.inputs["Occlusion"])


def clear_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)


def tris(objs):
    t = 0
    for o in objs:
        o.data.calc_loop_triangles()
        t += len(o.data.loop_triangles)
    return t


def bounds(objs):
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for v in o.data.vertices:
            for k in range(3):
                mn[k] = min(mn[k], v.co[k])
                mx[k] = max(mx[k], v.co[k])
    return mn, mx


def normalize(objs):
    # Radius in der YZ-Ebene exakt auf 0.325 skalieren (nur radial), Zentrum auf 0
    mn, mx = bounds(objs)
    rmax = 0.0
    for o in objs:
        for v in o.data.vertices:
            rmax = max(rmax, math.hypot(v.co.y, v.co.z))
    s = R_OUT / rmax
    cy = (mn.y + mx.y) * 0.5
    cz = (mn.z + mx.z) * 0.5
    cx = (mn.x + mx.x) * 0.5
    for o in objs:
        for v in o.data.vertices:
            v.co.x -= cx
            v.co.y = (v.co.y - cy) * s
            v.co.z = (v.co.z - cz) * s
    print("NORMALIZE rmax", rmax, "scale", s, "center", cx, cy, cz)


def export(objs, path, root_name):
    root = bpy.data.objects.new(root_name, None)
    scene.collection.objects.link(root)
    for o in objs:
        o.parent = root
    for o in list(scene.objects):
        if o.type in {"CAMERA", "LIGHT"}:
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        export_apply=True,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
        export_image_format="JPEG",
        export_image_quality=88,
    )
    print("WROTE", path, path.stat().st_size)


def build_wheel(kind):
    clear_scene()
    if kind == "stollen":
        mats = {
            "stollen_rubber": make_mat("Mat_Rally_StollenRubber", TEX["stollen_col"], TEX["stollen_mr"], TEX["stollen_nrm"]),
            "bronze": make_mat("Mat_Rally_BronzeGunmetalRim", TEX["bronze_col"], TEX["bronze_mr"], TEX["bronze_nrm"]),
            "beadlock": make_mat("Mat_Rally_MudRimBeadlock", TEX["bronze_col"], TEX["bronze_mr"], TEX["bronze_nrm"]),
        }
        objs = build_stollen(mats)
        name = "RallyWheel_Stollen"
        path = OUT_DIR / "rally_wheel_stollen.glb"
    else:
        mats = {
            "winter_rubber": make_mat("Mat_Rally_WinterRubber", TEX["winter_col"], TEX["winter_mr"], TEX["winter_nrm"]),
            "spike": make_mat("Mat_Rally_CarbideSpikes", TEX["spike_col"], TEX["spike_mr"], None, metal=1.0, rough=0.2),
            "silver": make_mat("Mat_Rally_SilverAnthraciteRim", TEX["silver_col"], TEX["silver_mr"], TEX["silver_nrm"]),
        }
        objs = build_spikes(mats)
        name = "RallyWheel_Spikes"
        path = OUT_DIR / "rally_wheel_spikes.glb"
    normalize(objs)
    ao = bake_ao_all(objs, 512)
    used = []
    for o in objs:
        for s in o.material_slots:
            if s.material and s.material not in used:
                used.append(s.material)
    for m in used:
        wire_occlusion(m, ao)
    mn, mx = bounds(objs)
    print(kind, "TRIS", tris(objs), "MATS", len(used), "BLENDER BBOX", tuple(round(c, 4) for c in mn), tuple(round(c, 4) for c in mx))
    export(objs, path, name)
    return path


def main():
    build_textures()
    build_wheel("stollen")
    build_wheel("spikes")


if __name__ == "__main__":
    main()
