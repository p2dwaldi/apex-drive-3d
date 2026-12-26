# V10 Apex-GT Concept (v2 — GT7 / FH5 Cinema-Grade Photorealism)
# Derived from 2003 Honda HSC Concept + Honda HSV-010 GT (100% Badge-Free)
# Dimensions: ~4.50 m L x 2.02 m W x 1.12 m H, Wheelbase 2.60 m (front axle y=-1.30, rear axle y=+1.30)
# Features: Crisp dark panel-line seams, flush sculpted carbon aero vents, multi-element glass headlights
# with dark anodized reflector bowls & glowing LED blades, carbon GT wheel-arch flares, deep concave
# forged 10-spoke titanium rims with slotted brake discs & luminous gold calipers, swan-neck GT wing.
# Blender Z-up, nose toward -Y => glTF Y-up, facing +Z, min_y = 0.000.

import bpy
import bmesh
import math
import json
import subprocess
from mathutils import Vector, Matrix
from pathlib import Path

OUT_GLB = Path("/workspace/honda-nsx-vtec/public/models/hsc_hsv_v10.glb")
OUT_QA = Path("/workspace/honda-nsx-vtec/qa/hsc_hsv_glb_qa.png")
OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
OUT_QA.parent.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"

AXLE_F = -1.30
AXLE_R = +1.30
WHEEL_R_F = 0.330
WHEEL_R_R = 0.342
WHEEL_X_F = 0.855
WHEEL_X_R = 0.875

MAT = {}


def srgb(hexcol):
    h = hexcol.lstrip("#")
    rgb = [int(h[i:i+2], 16) / 255.0 for i in (0, 2, 4)]
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(lin(c) for c in rgb)


def new_mat(name, color, metallic, roughness, alpha=1.0, coat=0.0, coat_rough=0.04,
            emission=None, estr=0.0, spec=0.5, backface_cull=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = spec
    if emission is not None and estr > 0.0:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = estr
    if alpha < 0.999:
        mat.blend_method = "BLEND"
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        mat.use_backface_culling = backface_cull
    return mat


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def sample_curve(keys, y):
    if y <= keys[0][0]:
        return keys[0][1]
    if y >= keys[-1][0]:
        return keys[-1][1]
    for i in range(len(keys) - 1):
        y0, v0 = keys[i]
        y1, v1 = keys[i + 1]
        if y0 <= y <= y1:
            t = (y - y0) / (y1 - y0)
            return lerp(v0, v1, smoothstep(t))
    return keys[-1][1]


def link_obj(name, mesh):
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj


def mesh_from_py(name, verts, faces, mat=None, smooth=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    mesh.update()
    obj = link_obj(name, mesh)
    if mat is not None:
        obj.data.materials.append(mat)
    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    return obj


def recalc(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()


def apply_mods(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)


def join_objs(name, objs):
    objs = [o for o in objs if o is not None]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = name
    res.select_set(False)
    return res


def grid_surface(name, nu, nv, fn, mat, flip=False, smooth=True):
    verts = []
    for j in range(nv + 1):
        v = j / nv
        for i in range(nu + 1):
            u = i / nu
            verts.append(fn(u, v))
    faces = []
    stride = nu + 1
    for j in range(nv):
        for i in range(nu):
            a = j * stride + i
            b = a + 1
            c = a + stride + 1
            d = a + stride
            faces.append((a, d, c, b) if flip else (a, b, c, d))
    obj = mesh_from_py(name, verts, faces, mat, smooth=smooth)
    recalc(obj)
    return obj


def seam_strip(name, pts, radius=0.0055, mat=None):
    """Creates a crisp recessed dark panel-line seam tube hugging a 3D contour."""
    segs = 4
    verts = []
    faces = []
    n = len(pts)
    for i, p in enumerate(pts):
        p_v = Vector(p)
        if i == 0:
            tang = (Vector(pts[1]) - p_v).normalized()
        elif i == n - 1:
            tang = (p_v - Vector(pts[-2])).normalized()
        else:
            tang = (Vector(pts[i + 1]) - Vector(pts[i - 1])).normalized()
        up = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
        u_dir = tang.cross(up).normalized()
        v_dir = tang.cross(u_dir).normalized()
        for k in range(segs):
            ang = 2.0 * math.pi * k / segs
            offset = (u_dir * math.cos(ang) + v_dir * math.sin(ang)) * radius
            verts.append(tuple(p_v + offset))
    for i in range(n - 1):
        for k in range(segs):
            k2 = (k + 1) % segs
            a = i * segs + k
            b = i * segs + k2
            c = (i + 1) * segs + k2
            d = (i + 1) * segs + k
            faces.append((a, b, c, d))
    obj = mesh_from_py(name, verts, faces, mat or MAT["seam"], smooth=False)
    recalc(obj)
    return obj


def add_box(name, loc, size, mat, bevel=0.0, segs=1, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segs
        mod.limit_method = "ANGLE"
        apply_mods(obj)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def add_cyl(name, loc, radius, depth, verts, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def lathe_x(profile, segs):
    verts = []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        ca, sa = math.cos(a), math.sin(a)
        for ax, r in profile:
            verts.append((ax, r * ca, r * sa))
    faces = []
    np = len(profile)
    for i in range(segs):
        i2 = (i + 1) % segs
        for j in range(np - 1):
            a = i * np + j
            b = i * np + j + 1
            c = i2 * np + j + 1
            d = i2 * np + j
            faces.append((a, d, c, b))
    return verts, faces


def center_pivot(obj):
    bpy.context.view_layer.update()
    pts = [obj.matrix_world @ v.co for v in obj.data.vertices]
    if not pts:
        return
    c = sum(pts, Vector((0, 0, 0))) / len(pts)
    inv = obj.matrix_world.inverted()
    local_c = inv @ c
    obj.data.transform(Matrix.Translation(-local_c))
    obj.location = c


# ==============================================================================
# SCULPTED HSC + HSV-010 GT BODY PROFILES (~4.48 m L x 2.02 m W x 1.12 m H)
# ==============================================================================

HALF_W = [
    (-2.22, 0.56),
    (-2.10, 0.80),
    (-1.84, 0.94),
    (-1.44, 0.985),
    (-1.08, 0.980),
    (-0.68, 0.895),
    (-0.10, 0.900),
    (+0.45, 0.945),
    (+0.98, 1.005),
    (+1.48, 1.000),
    (+1.90, 0.925),
    (+2.14, 0.835),
    (+2.22, 0.720),
]

SILL_W = [
    (-2.22, 0.54),
    (-2.02, 0.82),
    (-1.54, 0.945),
    (-1.00, 0.935),
    (-0.50, 0.885),
    (+0.30, 0.905),
    (+0.95, 0.975),
    (+1.54, 0.965),
    (+2.02, 0.855),
    (+2.22, 0.735),
]

DECK_Z = [
    (-2.22, 0.33),
    (-2.04, 0.44),
    (-1.70, 0.56),
    (-1.30, 0.64),
    (-0.88, 0.695),
    (-0.22, 1.075),
    (+0.22, 1.115),
    (+0.78, 1.025),
    (+1.35, 0.865),
    (+1.86, 0.805),
    (+2.18, 0.785),
    (+2.22, 0.755),
]

SHOULDER_Z = [
    (-2.22, 0.31),
    (-2.02, 0.45),
    (-1.66, 0.62),
    (-1.30, 0.72),
    (-0.85, 0.685),
    (-0.20, 0.715),
    (+0.50, 0.765),
    (+1.15, 0.855),
    (+1.65, 0.835),
    (+2.06, 0.795),
    (+2.22, 0.755),
]

FLOOR_Z = [
    (-2.22, 0.112),
    (-1.78, 0.102),
    (-1.08, 0.102),
    (+1.08, 0.108),
    (+1.84, 0.132),
    (+2.22, 0.215),
]

CABIN_W = [
    (-0.88, 0.69),
    (-0.45, 0.66),
    (+0.05, 0.63),
    (+0.55, 0.57),
    (+1.05, 0.48),
    (+1.55, 0.39),
    (+1.95, 0.32),
]


def build_sculpted_chassis():
    ys = [
        -2.22, -2.16, -2.04, -1.86, -1.66, -1.46, -1.30, -1.12, -0.94,
        -0.74, -0.50, -0.22, +0.06, +0.34, +0.62, +0.88, +1.10, +1.30,
        +1.50, +1.70, +1.88, +2.06, +2.17, +2.22
    ]

    rings = []
    for y in ys:
        hw = sample_curve(HALF_W, y)
        sw = sample_curve(SILL_W, y)
        dz = sample_curve(DECK_Z, y)
        sz = sample_curve(SHOULDER_Z, y)
        fz = sample_curve(FLOOR_Z, y)
        cw = sample_curve(CABIN_W, y)

        hood_dip = 0.0
        if -1.90 < y < -1.04:
            t_h = math.sin(math.pi * (y + 1.90) / 0.86)
            hood_dip = 0.044 * (t_h ** 1.3)

        side_scoop = 0.0
        if -0.76 < y < 0.50:
            t_s = math.sin(math.pi * (y + 0.76) / 1.26)
            side_scoop = 0.068 * (t_s ** 1.35)

        if -0.84 < y < 1.22:
            top_mid_z = min(sz - 0.025, lerp(0.68, 0.84, smoothstep((y + 0.84) / 2.06)))
            top_edge_x = max(0.32, cw + 0.015)
        else:
            top_mid_z = dz - hood_dip
            top_edge_x = hw * 0.56

        pts = [
            (0.0, y, fz),
            (sw * 0.65, y, fz),
            (sw, y, fz + 0.04),
            (sw * 0.98 - side_scoop * 0.45, y, lerp(fz, sz, 0.28)),
            (hw - side_scoop, y, lerp(fz, sz, 0.56)),
            (hw, y, lerp(fz, sz, 0.82)),
            (hw * 0.94, y, sz),
            (lerp(top_edge_x, hw * 0.94, 0.55), y, sz + 0.015),
            (top_edge_x, y, lerp(sz, top_mid_z, 0.65)),
            (top_edge_x * 0.48, y, top_mid_z + 0.006),
            (0.0, y, top_mid_z),
        ]
        rings.append(pts)

    verts = []
    n_p = len(rings[0])
    for r in rings:
        verts.extend(r)

    faces = []
    for i in range(len(rings) - 1):
        for j in range(n_p - 1):
            a = i * n_p + j
            b = a + 1
            c = (i + 1) * n_p + j + 1
            d = (i + 1) * n_p + j
            faces.append((a, b, c, d))

    for end_i, rev in ((0, True), (len(rings) - 1, False)):
        base = end_i * n_p
        mid_z = 0.5 * (rings[end_i][0][2] + rings[end_i][-1][2])
        c_idx = len(verts)
        verts.append((0.0, rings[end_i][0][1], mid_z))
        for j in range(n_p - 1):
            if rev:
                faces.append((c_idx, base + j + 1, base + j))
            else:
                faces.append((c_idx, base + j, base + j + 1))

    body = mesh_from_py("HSC_Body", verts, faces, MAT["paint"], smooth=True)

    mir = body.modifiers.new("Mirror", "MIRROR")
    mir.use_axis = (True, False, False)
    mir.use_clip = True
    mir.merge_threshold = 0.002

    sub = body.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1

    apply_mods(body)
    recalc(body)

    for ay, rad, wr in ((AXLE_F, 0.376, WHEEL_R_F), (AXLE_R, 0.390, WHEEL_R_R)):
        cutter = add_cyl(f"cut_{ay}", (0.0, ay, wr), rad, 2.35, 28, MAT["trim"], rot=(0, math.radians(90), 0))
        mod = body.modifiers.new("BoolArch", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.object = cutter
        mod.solver = "FLOAT"
        apply_mods(body)
        bpy.data.objects.remove(cutter, do_unlink=True)

    recalc(body)
    return body


def build_panel_line_seams():
    """Crisp dark recessed GT panel-line seams (hood, doors, side intakes, rear engine clamshell)
    so the car has razor-sharp GT7 / FH5 coachbuilt shutlines — ZERO soap-bar look!"""
    seams = []

    for sx in (-1, 1):
        # 1. Hood longitudinal cutline (from nose corner back to windshield base)
        hood_pts = []
        for k in range(10):
            y = lerp(-2.08, -0.88, k / 9.0)
            hw = sample_curve(HALF_W, y)
            sz = sample_curve(SHOULDER_Z, y)
            x = sx * (hw * 0.56)
            z = sz - 0.012 + (0.016 if k > 6 else 0.0)
            hood_pts.append((x, y, z))
        seams.append(seam_strip(f"Seam_Hood_{sx}", hood_pts, 0.0055))

        # 2. Door front vertical shutline (behind front wheel arch)
        door_f = []
        for k in range(7):
            t = k / 6.0
            y = lerp(-0.80, -0.84, t)
            hw = sample_curve(HALF_W, y) - 0.01
            fz = sample_curve(FLOOR_Z, y) + 0.05
            sz = sample_curve(SHOULDER_Z, y) + 0.005
            x = sx * (hw - 0.03 * math.sin(math.pi * t))
            door_f.append((x, y, lerp(fz, sz, t)))
        seams.append(seam_strip(f"Seam_DoorF_{sx}", door_f, 0.0055))

        # 3. Door rear sculpted intake shutline (ahead of rear haunch)
        door_r = []
        for k in range(8):
            t = k / 7.0
            y = lerp(+0.52, +0.44, t)
            hw = sample_curve(HALF_W, y) + 0.005
            fz = sample_curve(FLOOR_Z, y) + 0.05
            sz = sample_curve(SHOULDER_Z, y) + 0.005
            x = sx * (hw - 0.035 * math.sin(math.pi * t))
            door_r.append((x, y, lerp(fz, sz, t)))
        seams.append(seam_strip(f"Seam_DoorR_{sx}", door_r, 0.0055))

        # 4. Lower door rocker crease shutline
        rocker = []
        for k in range(8):
            y = lerp(-0.80, +0.52, k / 7.0)
            sw = sample_curve(SILL_W, y) + 0.004
            fz = sample_curve(FLOOR_Z, y) + 0.065
            rocker.append((sx * sw, y, fz))
        seams.append(seam_strip(f"Seam_Rocker_{sx}", rocker, 0.0050))

        # 5. Rear V10 clamshell / engine deck shutline
        deck = []
        for k in range(9):
            y = lerp(+0.86, +2.08, k / 8.0)
            hw = sample_curve(HALF_W, y)
            sz = sample_curve(SHOULDER_Z, y) + 0.008
            x = sx * lerp(hw * 0.54, hw * 0.72, k / 8.0)
            deck.append((x, y, sz))
        seams.append(seam_strip(f"Seam_Deck_{sx}", deck, 0.0055))

    # Front bumper transverse nose shutline
    nose_seam = []
    for k in range(11):
        u = k / 10.0
        x = lerp(-0.52, +0.52, u)
        y = -2.06 + 0.04 * ((2.0 * u - 1.0) ** 2)
        z = sample_curve(DECK_Z, y) + 0.004
        nose_seam.append((x, y, z))
    seams.append(seam_strip("Seam_Nose", nose_seam, 0.0050))

    return join_objs("HSC_PanelSeams", seams)


def build_fighter_canopy():
    """Seamless wrap-around fighter-jet canopy with flush painted roof skin, sleek A-pillars,
    twin flying buttresses, and louvered V10 engine bay (ZERO floating roof gap!)."""
    parts = []

    # 1. Wrap-around smoked fighter canopy glass sweeping cleanly into hood cowl
    ys = [-0.94, -0.74, -0.48, -0.20, +0.10, +0.40, +0.72, +1.05, +1.42]
    rings = []
    for y in ys:
        cw = sample_curve(CABIN_W, y)
        dz = sample_curve(DECK_Z, y)
        base_z = lerp(0.66, 0.82, smoothstep((y + 0.94) / 2.36))
        w_top = cw * (0.74 if y < 0.45 else 0.58)
        z_mid = lerp(base_z, dz, 0.60)
        pts = [
            (-cw, y, base_z - 0.025),
            (-lerp(cw, w_top, 0.45), y, z_mid),
            (-w_top, y, dz - 0.018),
            (0.0, y, dz),
            (+w_top, y, dz - 0.018),
            (+lerp(cw, w_top, 0.45), y, z_mid),
            (+cw, y, base_z - 0.025),
        ]
        rings.append(pts)

    verts = []
    n_p = len(rings[0])
    for r in rings:
        verts.extend(r)
    faces = []
    for i in range(len(rings) - 1):
        for j in range(n_p - 1):
            a = i * n_p + j
            b = a + 1
            c = (i + 1) * n_p + j + 1
            d = (i + 1) * n_p + j
            faces.append((a, d, c, b))

    glass = mesh_from_py("Canopy_Glass", verts, faces, MAT["glass"], smooth=True)
    sub = glass.modifiers.new("Sub", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    apply_mods(glass)
    recalc(glass)
    parts.append(glass)

    # 2. Flush painted roof panel hugging the exact canopy curvature (NO gap!)
    def roof_fn(u, v):
        y = lerp(-0.24, +0.92, v)
        cw = sample_curve(CABIN_W, y) * 0.70
        x = lerp(-cw, +cw, u)
        dz = sample_curve(DECK_Z, y) + 0.004
        arch = -0.020 * ((2.0 * u - 1.0) ** 2)
        return (x, y, dz + arch)

    roof = grid_surface("Canopy_RoofPanel", 8, 10, roof_fn, MAT["paint"])
    sol = roof.modifiers.new("Sol", "SOLIDIFY")
    sol.thickness = 0.014
    sol.offset = -1.0
    apply_mods(roof)
    recalc(roof)
    parts.append(roof)

    # Sleek carbon A-pillar trim strips framing the windshield seamlessly
    for sx in (-1, 1):
        ap_pts = []
        for k in range(7):
            t = k / 6.0
            y = lerp(-0.90, -0.22, t)
            cw = sample_curve(CABIN_W, y) * lerp(0.95, 0.72, t)
            dz = sample_curve(DECK_Z, y)
            base_z = lerp(0.67, dz - 0.015, t)
            ap_pts.append((sx * cw, y, base_z))
        parts.append(seam_strip(f"APillar_{sx}", ap_pts, 0.018, MAT["carbon"]))

    # 3. Twin HSC flying buttresses sweeping back over the V10 engine bay
    for sx in (-1, 1):
        def but_fn(u, v, s=sx):
            y = lerp(+0.38, +1.94, v)
            cw = sample_curve(CABIN_W, y)
            dz = sample_curve(DECK_Z, y)
            sz = sample_curve(SHOULDER_Z, y)
            x_in = s * (cw * 0.85)
            x_out = s * (cw * 0.85 + 0.14 * (1.0 - 0.35 * v))
            x = lerp(x_in, x_out, u)
            z = lerp(dz + 0.003, sz + 0.020, u)
            return (x, y, z)

        but = grid_surface(f"Buttress_{sx}", 4, 10, but_fn, MAT["paint"], flip=(sx < 0))
        sol = but.modifiers.new("Sol", "SOLIDIFY")
        sol.thickness = 0.026
        sol.offset = -1.0
        apply_mods(but)
        recalc(but)
        parts.append(but)

    # 4. Exposed carbon V10 engine bay slats / louvers
    for k in range(5):
        yk = 0.98 + k * 0.17
        zk = sample_curve(DECK_Z, yk) - 0.004
        wk = sample_curve(CABIN_W, yk) * 1.44
        parts.append(add_box(f"V10_Louver_{k}", (0.0, yk, zk), (wk, 0.070, 0.014), MAT["carbon"],
                             bevel=0.004, segs=1, rot=(math.radians(-16), 0, 0)))

    # 5. Sleek aerodynamic GT side mirrors
    for sx in (-1, 1):
        parts.append(add_box(f"MirrorStalk_{sx}", (sx * 0.86, -0.58, 0.755), (0.14, 0.028, 0.020), MAT["carbon"],
                             bevel=0.004, segs=1, rot=(0, sx * math.radians(-14), sx * math.radians(-18))))
        parts.append(add_box(f"MirrorCap_{sx}", (sx * 0.95, -0.55, 0.790), (0.13, 0.072, 0.044), MAT["paint"],
                             bevel=0.014, segs=2, rot=(0, sx * math.radians(-8), sx * math.radians(-14))))

    return join_objs("HSC_Canopy", parts)


def build_hsv_gt_aero():
    """HSV-010 GT aero package with carbon wheel-arch lip flares, flush sculpted carbon side aero vents,
    front splitter + canards, 5-fin rear diffuser, central stacked quad titanium exhaust, and swan-neck GT wing."""
    parts = []

    # 1. Exposed-carbon GT wheel-arch lip flares (eliminates any boolean pinch & adds crisp GT racecar edge!)
    for is_rear, ay, rad, wr, bx in ((False, AXLE_F, 0.382, WHEEL_R_F, 0.975), (True, AXLE_R, 0.396, WHEEL_R_R, 0.995)):
        for sx in (-1, 1):
            def arch_lip(u, v, s=sx, cy=ay, r0=rad, cz=wr, w_base=bx):
                ang = lerp(math.radians(-14), math.radians(194), u)
                r = lerp(r0 - 0.010, r0 + 0.036, v)
                y = cy - r * math.cos(ang)
                z = max(0.115, cz + r * math.sin(ang))
                body_x = sample_curve(HALF_W, y)
                flare = 0.016 * math.sin(math.pi * v) + 0.008
                return (s * (body_x + flare), y, z)
            lip = grid_surface(f"ArchLip_{int(is_rear)}_{sx}", 14, 3, arch_lip, MAT["carbon"], flip=(sx > 0))
            sol = lip.modifiers.new("Sol", "SOLIDIFY")
            sol.thickness = 0.014
            sol.offset = -1.0
            apply_mods(lip)
            recalc(lip)
            parts.append(lip)

    # 2. Front carbon splitter + upturned fences + dual dive-plane canards
    def splitter_fn(u, v):
        x = lerp(-0.98, +0.98, u)
        curve = (2.0 * u - 1.0) ** 2
        y = lerp(-2.27, -1.94, v) + 0.15 * curve
        z = 0.095 + 0.010 * v
        return (x, y, z)

    spl = grid_surface("HSV_Splitter", 12, 3, splitter_fn, MAT["carbon"])
    sol = spl.modifiers.new("Sol", "SOLIDIFY")
    sol.thickness = 0.022
    sol.offset = 1.0
    apply_mods(spl)
    recalc(spl)
    parts.append(spl)

    for sx in (-1, 1):
        parts.append(add_box(f"SplFence_{sx}", (sx * 0.975, -1.99, 0.160), (0.014, 0.30, 0.125), MAT["carbon"],
                             bevel=0.003, segs=1, rot=(0, 0, sx * math.radians(10))))
        for ci, (cy, cz) in enumerate(((-1.95, 0.250), (-1.88, 0.355))):
            parts.append(add_box(f"Canard_{sx}_{ci}", (sx * 0.94, cy, cz), (0.085, 0.24, 0.012), MAT["carbon"],
                                 bevel=0.003, segs=1, rot=(math.radians(-14), sx * math.radians(12), sx * math.radians(18))))
        # Recessed angular front intake grilles with horizontal carbon vane
        parts.append(add_box(f"FrontIntake_{sx}", (sx * 0.56, -2.09, 0.245), (0.42, 0.14, 0.165), MAT["trim"],
                             bevel=0.010, segs=1, rot=(0, 0, sx * math.radians(14))))
        parts.append(add_box(f"IntakeBlade_{sx}", (sx * 0.56, -2.14, 0.245), (0.40, 0.04, 0.012), MAT["carbon"],
                             bevel=0.003, segs=1, rot=(0, 0, sx * math.radians(14))))

    parts.append(add_box("FrontCenterGrille", (0.0, -2.17, 0.230), (0.56, 0.12, 0.15), MAT["trim"], bevel=0.008, segs=1))
    # Recessed vented GT hood duct with twin carbon extractor slats
    parts.append(add_box("HoodVentFrame", (0.0, -1.52, 0.555), (0.58, 0.38, 0.024), MAT["trim"],
                         bevel=0.006, segs=1, rot=(math.radians(13), 0, 0)))
    for k in range(3):
        parts.append(add_box(f"HoodSlat_{k}", (0.0, -1.62 + k * 0.10, 0.545 + k * 0.022), (0.52, 0.036, 0.012), MAT["carbon"],
                             bevel=0.003, segs=1, rot=(math.radians(-8), 0, 0)))

    # 3. Flush sculpted carbon side skirts + sleek tucked side aero vents (NO chunky boxes!)
    for sx in (-1, 1):
        parts.append(add_box(f"SideSkirt_{sx}", (sx * 0.94, 0.0, 0.102), (0.13, 1.88, 0.024), MAT["carbon"], bevel=0.005, segs=1))
        parts.append(add_box(f"SkirtFlick_{sx}", (sx * 0.985, +0.84, 0.175), (0.014, 0.20, 0.14), MAT["carbon"], bevel=0.003, segs=1))
        # Sleek flush front-fender exit gill (tucked cleanly into wasp-waist)
        parts.append(add_box(f"FenderExit_{sx}", (sx * 0.855, -0.74, 0.40), (0.045, 0.24, 0.28), MAT["trim"],
                             bevel=0.008, segs=1, rot=(0, 0, sx * math.radians(-16))))
        parts.append(add_box(f"FenderStrake_{sx}", (sx * 0.880, -0.72, 0.40), (0.045, 0.22, 0.014), MAT["carbon"],
                             bevel=0.003, segs=1, rot=(0, 0, sx * math.radians(-16))))
        # Sleek flush rear side intake duct with floating carbon aero blade
        parts.append(add_box(f"RearScoop_{sx}", (sx * 0.895, +0.58, 0.46), (0.055, 0.34, 0.28), MAT["trim"],
                             bevel=0.008, segs=1, rot=(0, 0, sx * math.radians(14))))
        parts.append(add_box(f"RearScoopBlade_{sx}", (sx * 0.928, +0.56, 0.46), (0.065, 0.30, 0.016), MAT["carbon"],
                             bevel=0.003, segs=1, rot=(math.radians(5), 0, sx * math.radians(14))))

    # 4. 5-fin carbon Venturi rear diffuser + central stacked quad titanium GT exhaust
    parts.append(add_box("RearDiffuserTray", (0.0, +2.04, 0.162), (1.44, 0.42, 0.028), MAT["carbon"],
                         bevel=0.005, segs=1, rot=(math.radians(15), 0, 0)))
    for fx in (-0.64, -0.34, 0.0, +0.34, +0.64):
        parts.append(add_box(f"DiffFin_{fx:.2f}", (fx, +2.08, 0.172), (0.016, 0.40, 0.155), MAT["carbon"],
                             bevel=0.003, segs=1, rot=(math.radians(14), 0, 0)))
    parts.append(add_box("RearFasciaRecess", (0.0, +2.18, 0.555), (1.54, 0.08, 0.23), MAT["trim"], bevel=0.010, segs=1))
    parts.append(add_box("ExhaustBezel", (0.0, +2.20, 0.350), (0.36, 0.11, 0.13), MAT["carbon"], bevel=0.010, segs=1))
    for ex, ez in ((-0.095, 0.370), (+0.095, 0.370), (-0.052, 0.322), (+0.052, 0.322)):
        parts.append(add_cyl(f"ExTip_{ex:.2f}_{ez:.2f}", (ex, +2.23, ez), 0.034, 0.11, 14, MAT["titanium"],
                             rot=(math.radians(90), 0, 0)))
        parts.append(add_cyl(f"ExIn_{ex:.2f}_{ez:.2f}", (ex, +2.25, ez), 0.026, 0.08, 12, MAT["trim"],
                             rot=(math.radians(90), 0, 0)))

    # 5. Massive SWAN-NECK active carbon GT rear wing (tucked cleanly within ~4.50 m length)
    def wing_fn(u, v):
        x = lerp(-0.96, +0.96, u)
        sweep = 0.048 * ((2.0 * u - 1.0) ** 2)
        y = lerp(+1.96, +2.24, v) + sweep
        camber = 0.018 * math.sin(math.pi * v)
        z = 1.025 + 0.028 * v + camber - 0.010 * ((2.0 * u - 1.0) ** 2)
        return (x, y, z)

    wing = grid_surface("HSV_WingBlade", 14, 4, wing_fn, MAT["carbon"])
    sol = wing.modifiers.new("Sol", "SOLIDIFY")
    sol.thickness = 0.022
    sol.offset = -1.0
    apply_mods(wing)
    recalc(wing)
    parts.append(wing)

    for sx in (-1, 1):
        parts.append(add_box(f"WingEP_{sx}", (sx * 0.97, +2.13, 1.015), (0.016, 0.34, 0.195), MAT["carbon"],
                             bevel=0.004, segs=1, rot=(math.radians(-12), 0, 0)))
        parts.append(add_box(f"SwanBase_{sx}", (sx * 0.35, +1.92, 0.915), (0.020, 0.13, 0.30), MAT["carbon"],
                             bevel=0.004, segs=1, rot=(math.radians(-16), 0, 0)))
        parts.append(add_box(f"SwanHook_{sx}", (sx * 0.35, +2.02, 1.062), (0.020, 0.20, 0.038), MAT["carbon"],
                             bevel=0.004, segs=1, rot=(math.radians(8), 0, 0)))
        parts.append(add_box(f"SwanClamp_{sx}", (sx * 0.35, +2.08, 1.038), (0.026, 0.08, 0.042), MAT["titanium"],
                             bevel=0.004, segs=1))

    for ay, wr in ((AXLE_F, WHEEL_R_F), (AXLE_R, WHEEL_R_R)):
        for sx in (-1, 1):
            parts.append(add_cyl(f"Well_{ay}_{sx}", (sx * 0.72, ay, wr + 0.03), 0.36, 0.36, 16, MAT["trim"],
                                 rot=(0, math.radians(90), 0)))

    return join_objs("HSC_HSV_Aero", parts)


def build_lights():
    """Sharp multi-element GT glass headlights with dark anodized reflector bowls, twin LED projectors,
    sweeping L-shaped DRL blades & glossy clearcoat cover lenses + glowing ruby-red blade taillights."""
    hl_parts = []
    for sx in (-1, 1):
        # Dark anodized recessed reflector bowl hugging the front fender slope
        hl_parts.append(add_box(f"HL_Bowl_{sx}", (sx * 0.68, -1.92, 0.468), (0.28, 0.32, 0.048), MAT["anodized"],
                                bevel=0.010, segs=1, rot=(math.radians(-18), sx * math.radians(10), sx * math.radians(-22))))
        # Twin crisp LED projector optics inside the bowl
        hl_parts.append(add_cyl(f"HL_Proj1_{sx}", (sx * 0.64, -1.94, 0.466), 0.022, 0.042, 12, MAT["head_emit"],
                                rot=(math.radians(90), 0, sx * math.radians(-18))))
        hl_parts.append(add_cyl(f"HL_Proj2_{sx}", (sx * 0.72, -1.88, 0.486), 0.020, 0.042, 12, MAT["head_emit"],
                                rot=(math.radians(90), 0, sx * math.radians(-18))))
        # Razor-sharp glowing L-shaped LED DRL blade
        hl_parts.append(add_box(f"HL_DRL_{sx}", (sx * 0.69, -1.98, 0.454), (0.26, 0.026, 0.014), MAT["head_emit"],
                                bevel=0.003, segs=1, rot=(math.radians(-18), sx * math.radians(10), sx * math.radians(-22))))
        # Glossy clearcoat outer cover lens (0 transmission!)
        hl_parts.append(add_box(f"HL_Lens_{sx}", (sx * 0.68, -1.93, 0.484), (0.29, 0.33, 0.014), MAT["head_lens"],
                                bevel=0.006, segs=1, rot=(math.radians(-18), sx * math.radians(10), sx * math.radians(-22))))
    hl = join_objs("Headlights", hl_parts)
    center_pivot(hl)

    tl_parts = [
        add_box("TL_BladeCenter", (0.0, +2.218, 0.670), (1.56, 0.028, 0.026), MAT["tail"], bevel=0.005, segs=1),
    ]
    for sx in (-1, 1):
        tl_parts.append(add_box(f"TL_Fang_{sx}", (sx * 0.75, +2.185, 0.635), (0.14, 0.080, 0.090), MAT["tail"],
                                bevel=0.008, segs=1, rot=(0, 0, sx * math.radians(18))))
    tl = join_objs("Taillights", tl_parts)
    center_pivot(tl)

    bl_parts = [
        add_box("BL_F1Rain", (0.0, +2.222, 0.242), (0.082, 0.028, 0.065), MAT["brake"], bevel=0.005, segs=1),
    ]
    for sx in (-1, 1):
        bl_parts.append(add_box(f"BL_Bar_{sx}", (sx * 0.55, +2.216, 0.614), (0.40, 0.028, 0.032), MAT["brake"],
                                bevel=0.005, segs=1))
    bl = join_objs("Brakelights", bl_parts)
    center_pivot(bl)


def build_interior_and_cockpit():
    """Matte Alcantara GT cockpit tucked completely inside the canopy, glowing NSX_DashGauges,
    and SteeringWheel -> SteeringWheel_Spin hierarchy oriented along its exact spin axis!"""
    parts = [
        add_box("IntFloor", (0.0, +0.05, 0.24), (1.28, 1.48, 0.05), MAT["interior"]),
        add_box("IntBulkhead", (0.0, +0.82, 0.56), (1.22, 0.08, 0.58), MAT["interior"]),
        add_box("IntConsole", (0.0, -0.02, 0.44), (0.22, 1.32, 0.24), MAT["carbon"], bevel=0.020, segs=1),
        # Tucked neatly INSIDE the windshield cowl so nothing protrudes outside!
        add_box("IntDashMain", (0.0, -0.52, 0.635), (1.16, 0.34, 0.18), MAT["interior"], bevel=0.028, segs=1),
        add_box("IntDashHood", (-0.35, -0.45, 0.735), (0.34, 0.22, 0.11), MAT["interior"], bevel=0.020, segs=1),
        add_cyl("SteerCol", (-0.35, -0.34, 0.715), 0.026, 0.24, 10, MAT["carbon"], rot=(math.radians(66), 0, 0)),
    ]
    for sx in (-1, 1):
        cx = sx * 0.35
        parts.append(add_box(f"SeatBase_{sx}", (cx, +0.16, 0.33), (0.42, 0.46, 0.10), MAT["interior"], bevel=0.028, segs=1))
        parts.append(add_box(f"SeatBack_{sx}", (cx, +0.39, 0.62), (0.41, 0.10, 0.56), MAT["interior"], bevel=0.028, segs=1,
                             rot=(math.radians(20), 0, 0)))
        parts.append(add_box(f"SeatHead_{sx}", (cx, +0.50, 0.90), (0.21, 0.08, 0.16), MAT["interior"], bevel=0.022, segs=1,
                             rot=(math.radians(12), 0, 0)))
    join_objs("HSC_Interior", parts)

    g_parts = [
        add_box("GaugeFrame", (-0.35, -0.435, 0.725), (0.28, 0.022, 0.095), MAT["carbon"],
                bevel=0.004, segs=1, rot=(math.radians(-16), 0, 0)),
        add_box("GaugeScreen", (-0.35, -0.424, 0.725), (0.245, 0.012, 0.075), MAT["gauge"],
                bevel=0.003, segs=1, rot=(math.radians(-16), 0, 0)),
    ]
    gauges = join_objs("NSX_DashGauges", g_parts)
    center_pivot(gauges)

    sw_pivot = bpy.data.objects.new("SteeringWheel", None)
    sw_pivot.empty_display_type = "ARROWS"
    sw_pivot.empty_display_size = 0.08
    sw_pivot.location = (-0.35, -0.23, 0.755)
    sw_pivot.rotation_euler = (math.radians(24), 0.0, 0.0)
    scene.collection.objects.link(sw_pivot)

    R_rim, r_tube = 0.150, 0.015
    n_maj, n_min = 24, 8
    vs, fs = [], []
    for i in range(n_maj):
        th = 2.0 * math.pi * i / n_maj
        ct, st = math.cos(th), math.sin(th)
        z_r = max(-0.120, R_rim * st)
        x_r = R_rim * ct
        n_len = math.hypot(x_r, z_r) or 1.0
        nx, nz = x_r / n_len, z_r / n_len
        for j in range(n_min):
            ph = 2.0 * math.pi * j / n_min
            cp, sp = math.cos(ph), math.sin(ph)
            vs.append((x_r + r_tube * cp * nx, r_tube * sp, z_r + r_tube * cp * nz))
    for i in range(n_maj):
        inext = (i + 1) % n_maj
        for j in range(n_min):
            jnext = (j + 1) % n_min
            fs.append((i * n_min + j, inext * n_min + j, inext * n_min + jnext, i * n_min + jnext))

    sw_rim = mesh_from_py("SW_Rim", vs, fs, MAT["interior"], smooth=True)
    recalc(sw_rim)
    sw_parts = [
        sw_rim,
        add_cyl("SW_Hub", (0, 0.008, 0), 0.046, 0.034, 14, MAT["carbon"], rot=(math.radians(90), 0, 0)),
        add_box("SW_SpokeL", (-0.092, 0.004, 0.0), (0.110, 0.015, 0.022), MAT["carbon"], bevel=0.003, segs=1),
        add_box("SW_SpokeR", (+0.092, 0.004, 0.0), (0.110, 0.015, 0.022), MAT["carbon"], bevel=0.003, segs=1),
        add_box("SW_SpokeB", (0.0, 0.004, -0.085), (0.026, 0.015, 0.086), MAT["carbon"], bevel=0.003, segs=1),
        add_box("SW_TopMark", (0.0, 0.002, +0.150), (0.016, 0.032, 0.016), MAT["caliper"], bevel=0.002, segs=1),
    ]
    sw_spin = join_objs("SteeringWheel_Spin", sw_parts)
    sw_spin.parent = sw_pivot
    sw_spin.location = (0.0, 0.0, 0.0)


def build_forged_gt_wheel(name, loc, side_sign, radius, tire_w):
    """Deep concave forged 10-spoke titanium GT wheel + visible slotted brake disc + gold center-lock nut."""
    hw = tire_w * 0.5
    r_rim = radius * 0.695
    profile = [
        (-hw * 0.78, r_rim), (-hw * 0.98, r_rim + 0.026), (-hw * 1.00, radius - 0.032),
        (-hw * 0.90, radius - 0.007), (-hw * 0.50, radius), (0.0, radius),
        (hw * 0.50, radius), (hw * 0.90, radius - 0.007), (hw * 1.00, radius - 0.032),
        (hw * 0.98, r_rim + 0.026), (hw * 0.78, r_rim),
    ]
    tv, tf = lathe_x(profile, 28)
    tire = mesh_from_py(name + "_tire", tv, tf, MAT["tire"], True)

    lip_out = side_sign * hw * 0.90
    lip_in = side_sign * (-hw * 0.65)
    rv, rf = lathe_x([
        (lip_in, r_rim - 0.014),
        (lip_out - side_sign * 0.016, r_rim - 0.006),
        (lip_out, r_rim + 0.008),
        (lip_out + side_sign * 0.006, r_rim + 0.002),
        (lip_out - side_sign * 0.006, r_rim - 0.012),
        (lip_in, r_rim - 0.022),
    ], 24)
    rim = mesh_from_py(name + "_rim", rv, rf, MAT["titanium"], True)

    # Deep concave 10-spoke forged GT spokes (center hub recessed deep, spokes sweeping outward to lip!)
    verts, faces = [], []
    for s in range(10):
        a = 2.0 * math.pi * s / 10.0
        ca, sa = math.cos(a), math.sin(a)
        tx, ty = -sa, ca
        x_out = side_sign * (hw * 0.78)
        x_in = side_sign * (hw * 0.14)  # Deep concave!
        corners = []
        for rad, xx, th in ((0.044, x_in, 0.011), (r_rim - 0.008, x_out, 0.008)):
            for st in (-th, th):
                for dx in (-0.008, 0.008):
                    corners.append((xx + dx, rad * ca + st * tx, rad * sa + st * ty))
        base = len(verts)
        verts.extend(corners)
        for q in [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]:
            faces.append(tuple(base + k for k in q))
    spokes = mesh_from_py(name + "_spokes", verts, faces, MAT["titanium"], False)
    recalc(spokes)

    nut = add_cyl(name + "_nut", (side_sign * hw * 0.28, 0, 0), 0.036, 0.032, 6, MAT["caliper"],
                  rot=(0, math.radians(90), 0))

    # Visible slotted performance brake rotor (sits slightly outboard so it gleams through the 10 spokes!)
    disc_x = side_sign * (hw * 0.08)
    dv, df = lathe_x([
        (disc_x - 0.012, 0.056), (disc_x - 0.012, r_rim - 0.026),
        (disc_x + 0.012, r_rim - 0.026), (disc_x + 0.012, 0.056), (disc_x - 0.012, 0.056),
    ], 24)
    disc = mesh_from_py(name + "_disc", dv, df, MAT["rotor"], True)

    wheel = join_objs(name, [tire, rim, spokes, nut, disc])
    wheel.location = loc
    return wheel


def build_gold_caliper(name, loc, side_sign, is_rear):
    # Positioned clearly visible behind the outer rim spokes!
    cx = loc[0] + side_sign * 0.022
    cy = loc[1] + (0.145 if not is_rear else -0.145)
    cz = loc[2] + 0.055
    cal = add_box(name, (cx, cy, cz), (0.064, 0.088, 0.175), MAT["caliper"], bevel=0.012, segs=1)
    center_pivot(cal)
    return cal


def pack_ao_atlas(meshes):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = False

    tile = 64
    images = []
    for idx, obj in enumerate(meshes):
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj

        if not obj.data.uv_layers:
            obj.data.uv_layers.new(name="UVMap")
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.04)
        bpy.ops.object.mode_set(mode="OBJECT")

        img = bpy.data.images.new(f"AO_{idx}", tile, tile, alpha=False)
        img.generated_color = (0.85, 0.85, 0.85, 1.0)

        tmp_nodes = []
        for slot in obj.material_slots:
            if slot.material and slot.material.use_nodes:
                nt = slot.material.node_tree
                n = nt.nodes.new("ShaderNodeTexImage")
                n.image = img
                nt.nodes.active = n
                tmp_nodes.append((nt, n))

        try:
            bpy.ops.object.bake(type="AO", margin=2, use_clear=True)
        except Exception as e:
            print(f"AO bake fallback on {obj.name}: {e}")

        for nt, n in tmp_nodes:
            nt.nodes.remove(n)

        images.append((obj, img))

    n = max(1, len(images))
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    atlas = bpy.data.images.new("HSC_HSV_AO_Atlas", cols * tile, rows * tile, alpha=False)
    pix = [1.0] * (cols * tile * rows * tile * 4)

    for idx, (obj, img) in enumerate(images):
        cx = idx % cols
        cy = idx // cols
        src = list(img.pixels)
        for y in range(tile):
            for x in range(tile):
                si = (y * tile + x) * 4
                dx = cx * tile + x
                dy = cy * tile + y
                di = (dy * cols * tile + dx) * 4
                pix[di:di+4] = src[si:si+4]
        uv = obj.data.uv_layers.active.data
        inset = 1.5 / tile
        for loop in uv:
            u, v = loop.uv
            u = inset + u * (1.0 - 2.0 * inset)
            v = inset + v * (1.0 - 2.0 * inset)
            loop.uv = ((cx + u) / cols, (cy + v) / rows)

    atlas.pixels = pix
    atlas.pack()
    return atlas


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


def world_bounds():
    bpy.context.view_layer.update()
    mn = [1e9, 1e9, 1e9]
    mx = [-1e9, -1e9, -1e9]
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        for v in obj.data.vertices:
            w = obj.matrix_world @ v.co
            for k in range(3):
                mn[k] = min(mn[k], w[k])
                mx[k] = max(mx[k], w[k])
    return mn, mx


def tri_count():
    total = 0
    for obj in scene.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    return total


def align_ground():
    mn, mx = world_bounds()
    mz = mn[2]
    if abs(mz) > 1e-6:
        for obj in scene.objects:
            if obj.parent is not None:
                continue
            if obj.type == "EMPTY" or obj.name.startswith("Wheel_") or obj.name.startswith("Caliper_") or obj.name in {"NSX_DashGauges", "Headlights", "Taillights", "Brakelights"}:
                obj.location.z -= mz
            elif obj.type == "MESH":
                obj.data.transform(Matrix.Translation((0, 0, -mz)))
    return world_bounds()


def render_4panel_qa():
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 800
    scene.render.resolution_y = 500
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - High Contrast"
    scene.view_settings.exposure = 0.1

    floor_mat = new_mat("QA_StudioFloor", srgb("#12141B"), 0.12, 0.24, coat=0.35)
    bpy.ops.mesh.primitive_plane_add(size=40.0, location=(0, 0, -0.002))
    fl = bpy.context.object
    fl.data.materials.append(floor_mat)

    world = bpy.data.worlds.new("QA_World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (*srgb("#1E202C"), 1.0)
    bg.inputs["Strength"].default_value = 0.85

    def add_area(name, loc, target, energy, size, color):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        direction = Vector(target) - Vector(loc)
        lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(lo)

    add_area("KeyLight", (-5.2, -5.4, 4.4), (0, 0, 0.55), 900, 4.8, srgb("#FFF5EB"))
    add_area("RimLight", (+5.4, +4.8, 3.8), (0, 0, 0.55), 760, 4.2, srgb("#C8DCFF"))
    add_area("TopSoft", (0.0, -0.2, 6.2), (0, 0, 0.55), 420, 6.0, srgb("#F0F4FF"))

    cam_data = bpy.data.cameras.new("QA_Cam")
    cam_obj = bpy.data.objects.new("QA_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    views = [
        ("FRONT 3/4 - V10 Apex-GT (HSC/HSV v2)", (-4.1, -4.5, 1.48), (0.0, -0.05, 0.48), 46),
        ("REAR 3/4 - Swan-Neck & Quad GT Exhaust", (+4.0, +4.6, 1.50), (0.0, +0.08, 0.50), 46),
        ("SIDE PROFILE - 4.50m x 1.12m Wedge", (-7.6, 0.0, 0.68), (0.0, 0.0, 0.54), 56),
        ("TOP VIEW - 2.02m Wide GT Silhouette", (0.0, 0.0, 9.2), (0.0, 0.0, 0.45), 56),
    ]

    tmp_imgs = []
    for idx, (label, loc, tgt, lens) in enumerate(views):
        cam_data.lens = lens
        cam_obj.location = loc
        direction = Vector(tgt) - Vector(loc)
        up_axis = "X" if idx == 3 else "Y"
        cam_obj.rotation_euler = direction.to_track_quat("-Z", up_axis).to_euler()
        p = Path(f"/tmp/hsc_hsv_v2_panel_{idx}.png")
        scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        tmp_imgs.append((label, p))

    stitch_code = """
from PIL import Image, ImageDraw
import sys, json
items = json.loads(sys.argv[1])
out_path = sys.argv[2]
sheet = Image.new("RGB", (1600, 1000), (16, 18, 24))
draw = ImageDraw.Draw(sheet)
positions = [(0, 0), (800, 0), (0, 500), (800, 500)]
for (label, p), (ox, oy) in zip(items, positions):
    im = Image.open(p).convert("RGB")
    sheet.paste(im, (ox, oy))
    draw.rectangle([ox + 12, oy + 12, ox + 430, oy + 42], fill=(12, 14, 22))
    draw.text((ox + 22, oy + 21), label, fill=(245, 220, 165))
sheet.save(out_path)
"""
    subprocess.run(
        ["python3", "-c", stitch_code, json.dumps([(lbl, str(p)) for lbl, p in tmp_imgs]), str(OUT_QA)],
        check=True,
    )
    print("WROTE QA SHEET:", OUT_QA)


def main():
    # Two-layer metallic clearcoat Chameleon Deep Pearl Amethyst-Crimson / Liquid Midnight Ruby
    MAT["paint"] = new_mat("Mat_ApexGT_MidnightRuby", srgb("#5E0B36"), 0.48, 0.10, coat=1.0, coat_rough=0.02, spec=0.76)
    MAT["carbon"] = new_mat("Mat_ApexGT_Carbon", srgb("#16181F"), 0.22, 0.25, coat=0.50, coat_rough=0.07, spec=0.55)
    MAT["seam"] = new_mat("Mat_ApexGT_PanelSeam", srgb("#050508"), 0.05, 0.85, spec=0.05)
    MAT["anodized"] = new_mat("Mat_ApexGT_DarkAnodized", srgb("#10131A"), 0.78, 0.24, coat=0.3)
    MAT["trim"] = new_mat("Mat_ApexGT_Trim", srgb("#0A0B0F"), 0.08, 0.62, spec=0.18)
    MAT["interior"] = new_mat("Mat_ApexGT_Alcantara", srgb("#121419"), 0.0, 0.86, spec=0.10)
    MAT["glass"] = new_mat("Mat_ApexGT_SmokedGlass", srgb("#070A14"), 0.16, 0.03, alpha=0.82, coat=1.0, coat_rough=0.02, backface_cull=True)
    MAT["head_lens"] = new_mat("Mat_ApexGT_HeadlightLens", srgb("#D4E4F8"), 0.10, 0.02, alpha=0.32, coat=1.0, coat_rough=0.02, backface_cull=True)
    MAT["head_emit"] = new_mat("Mat_ApexGT_HeadlightLED", srgb("#F0F6FF"), 0.80, 0.08, emission=srgb("#EBF4FF"), estr=1.25)
    MAT["tail"] = new_mat("Mat_ApexGT_RubyBlade", srgb("#7E0510"), 0.08, 0.06, coat=1.0, coat_rough=0.02, emission=srgb("#E80A20"), estr=1.10)
    MAT["brake"] = new_mat("Mat_ApexGT_BrakeLED", srgb("#960812"), 0.08, 0.06, coat=1.0, coat_rough=0.02, emission=srgb("#FF1828"), estr=1.40)
    MAT["tire"] = new_mat("Mat_ApexGT_Tire", srgb("#0A0B0D"), 0.0, 0.85, spec=0.08)
    MAT["titanium"] = new_mat("Mat_ApexGT_ForgedTitanium", srgb("#949EAE"), 0.96, 0.15, coat=0.45, coat_rough=0.06)
    MAT["rotor"] = new_mat("Mat_ApexGT_BrakeRotor", srgb("#8A909C"), 0.94, 0.24)
    MAT["caliper"] = new_mat("Mat_ApexGT_GoldCaliper", srgb("#DFA938"), 0.70, 0.20, coat=0.70, coat_rough=0.04)
    MAT["gauge"] = new_mat("Mat_ApexGT_DashGauge", srgb("#0D1522"), 0.05, 0.18, emission=srgb("#55D8FF"), estr=0.45)

    build_sculpted_chassis()
    build_panel_line_seams()
    build_fighter_canopy()
    build_hsv_gt_aero()
    build_lights()
    build_interior_and_cockpit()

    hubs = {
        "Wheel_FL": ((-WHEEL_X_F, AXLE_F, WHEEL_R_F), -1, WHEEL_R_F, 0.275, False),
        "Wheel_FR": ((+WHEEL_X_F, AXLE_F, WHEEL_R_F), +1, WHEEL_R_F, 0.275, False),
        "Wheel_RL": ((-WHEEL_X_R, AXLE_R, WHEEL_R_R), -1, WHEEL_R_R, 0.315, True),
        "Wheel_RR": ((+WHEEL_X_R, AXLE_R, WHEEL_R_R), +1, WHEEL_R_R, 0.315, True),
    }
    for name, (loc, side, rad, tw, is_rear) in hubs.items():
        build_forged_gt_wheel(name, loc, side, rad, tw)
        build_gold_caliper(name.replace("Wheel", "Caliper"), loc, side, is_rear)

    mn, mx = align_ground()
    tris = tri_count()
    print(f"ALIGNED BOUNDS: min=({mn[0]:.4f},{mn[1]:.4f},{mn[2]:.4f}) max=({mx[0]:.4f},{mx[1]:.4f},{mx[2]:.4f})")
    print(f"DIMENSIONS: W={mx[0]-mn[0]:.4f}m L={mx[1]-mn[1]:.4f}m H={mx[2]-mn[2]:.4f}m | TRIS={tris}")

    meshes = [o for o in scene.objects if o.type == "MESH"]
    atlas = pack_ao_atlas(meshes)
    used = set()
    for obj in meshes:
        for slot in obj.material_slots:
            if slot.material:
                used.add(slot.material)
    for mat in used:
        wire_occlusion(mat, atlas)
    print("AO wired to materials:", len(used))

    for obj in list(scene.objects):
        if obj.type in {"CAMERA", "LIGHT"}:
            bpy.data.objects.remove(obj, do_unlink=True)

    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_apply=True,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
    )
    print("EXPORTED GLB:", OUT_GLB, "BYTES:", OUT_GLB.stat().st_size, "TRIS:", tris)

    for nm in ("Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR", "SteeringWheel", "SteeringWheel_Spin",
               "NSX_DashGauges", "Headlights", "Taillights", "Brakelights",
               "Caliper_FL", "Caliper_FR", "Caliper_RL", "Caliper_RR"):
        o = bpy.data.objects.get(nm)
        if o:
            w = o.matrix_world.translation
            print(f"NODE {nm:20s} glTF=({w.x:+.4f}, {w.z:+.4f}, {-w.y:+.4f})")

    render_4panel_qa()


if __name__ == "__main__":
    main()
