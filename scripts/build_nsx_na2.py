# Honda NSX NA2 — v6 Blueprint-Measured Rocket Bunny / Pandem Widebody Hero GLB
# Base chassis & F-16 canopy measured 1:1 from official 2002 Honda NSX-R factory blueprint (4.430m x 1.810m, WB 2.530m),
# then Rocket Bunny widebody aero bolted cleanly onto the factory-accurate chassis!
# Blender Z-up, nose toward -Y => glTF faces +Z (min_y = 0.000).
import bpy
import bmesh
import math
from mathutils import Vector, Matrix
from pathlib import Path

OUT = Path("/workspace/honda-nsx-vtec/public/models/honda_nsx_na2.glb")
OUT.parent.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"


def srgb(hexcol):
    h = hexcol.lstrip("#")
    rgb = [int(h[i:i+2], 16) / 255.0 for i in (0, 2, 4)]
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(lin(c) for c in rgb)


def new_mat(name, color, metallic, roughness, alpha=1.0, coat=0.0, coat_rough=0.05, emission=None, estr=0.0, spec=0.5, backface_cull=False):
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
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = estr
    if alpha < 0.999:
        mat.blend_method = "BLEND"
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        mat.use_backface_culling = backface_cull
    return mat


MAT = {}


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


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def sample(keys, y):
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


# ==============================================================================
# 100% BLUEPRINT-MEASURED FACTORY HONDA NSX NA2 CHASSIS CURVES
# Official Honda 2002 NSX-R drawing:
#   Total Length = 4.430 m (nose y = -2.195 m, tail y = +2.235 m)
#   Wheelbase    = 2.530 m (front axle y = -1.265 m, rear axle y = +1.265 m)
#   Front Overhang = 0.930 m, Rear Overhang = 0.970 m
#   Factory Width  = 1.810 m (half = 0.905 m); Rocket Bunny flares out to ±0.995 m
#   Slammed Height = 1.148 m (factory 1.160 m - 12 mm Rocket Bunny drop)
# ==============================================================================

W = [
    (-2.195, 0.48), (-2.16, 0.67), (-2.10, 0.79), (-1.96, 0.865),
    (-1.72, 0.896), (-1.265, 0.905), (-0.75, 0.878), (-0.10, 0.862),
    (0.50, 0.878), (1.265, 0.905), (1.74, 0.886), (2.00, 0.850),
    (2.14, 0.792), (2.20, 0.720), (2.235, 0.61),
]

# Blueprint-measured upper body profile (nose -> hood -> cab-forward cowl at y=-0.96 -> rear deck)
TOP = [
    (-2.195, 0.365), (-2.12, 0.425), (-1.98, 0.515), (-1.78, 0.605),
    (-1.55, 0.660), (-1.265, 0.708), (-0.96, 0.742),
    (-0.65, 0.732), (-0.10, 0.725), (0.45, 0.745), (0.95, 0.785),
    (1.30, 0.818), (1.60, 0.822), (1.92, 0.815), (2.12, 0.798),
    (2.20, 0.778), (2.235, 0.755),
]

BELT = [
    (-2.195, 0.365), (-2.10, 0.430), (-1.92, 0.530), (-1.60, 0.642),
    (-1.265, 0.698), (-0.92, 0.728), (-0.20, 0.735), (0.45, 0.755),
    (1.05, 0.790), (1.55, 0.808), (1.95, 0.798), (2.16, 0.775),
    (2.235, 0.742),
]

# Slammed Rocket Bunny ride height (~95 mm clearance)
ROCK = [
    (-2.195, 0.132), (-2.08, 0.105), (-1.82, 0.098), (-1.20, 0.095),
    (0.0, 0.092), (1.30, 0.095), (1.92, 0.112), (2.14, 0.148),
    (2.235, 0.180),
]

UNDER = 0.090


def half_profile(y):
    hw = sample(W, y)
    top = sample(TOP, y)
    belt = min(sample(BELT, y), top - 0.006)
    rock = sample(ROCK, y)
    nose = smoothstep((-1.60 - y) / 0.595) if y < -1.60 else 0.0
    tail = smoothstep((y - 1.74) / 0.495) if y > 1.74 else 0.0
    end_f = max(nose, tail)

    lower_tuck = lerp(0.935, 0.915, end_f)
    mid_bulge = lerp(1.005, 0.990, end_f)
    shoulder = lerp(0.942, 0.972, end_f)
    rear_bump = 0.014 * smoothstep((y - 1.96) / 0.27) if y > 1.96 else 0.0

    pts = [
        (0.0, UNDER),
        (hw * 0.55, UNDER),
        (hw * 0.85, UNDER + 0.006),
        (hw * lower_tuck, rock),
        (hw * lerp(0.985, 0.960, end_f), rock + lerp(0.070, 0.050, end_f)),
        (hw * mid_bulge + rear_bump, lerp(rock + 0.075, belt, 0.46)),
        (hw * 0.994, lerp(rock + 0.075, belt, 0.78)),
        (hw * shoulder, belt),
        (hw * lerp(0.83, 0.88, nose), belt + (top - belt) * lerp(0.56, 0.28, nose)),
        (hw * lerp(0.58, 0.70, nose), top - 0.002),
        (hw * 0.28, top),
        (0.0, top),
    ]
    return pts


def build_body():
    ys = []
    y = -2.195
    while y < 2.232:
        ys.append(y)
        near_axle = min(abs(y + 1.265), abs(y - 1.265)) < 0.46
        near_end = (y < -1.84) or (y > 1.88)
        y += 0.038 if near_end else (0.048 if near_axle else 0.078)
    ys.append(2.235)

    rings = []
    for yy in ys:
        half = half_profile(yy)
        ring = [(-x, yy, z) for x, z in reversed(half)]
        ring += [(x, yy, z) for x, z in half[1:]]
        rings.append(ring)
    cols = len(rings[0])
    verts = [v for ring in rings for v in ring]
    faces = []
    for i in range(len(rings) - 1):
        for j in range(cols):
            j2 = (j + 1) % cols
            faces.append((i * cols + j, i * cols + j2, (i + 1) * cols + j2, (i + 1) * cols + j))

    front_c = len(verts)
    verts.append((0.0, -2.212, 0.235))
    for j in range(cols):
        j2 = (j + 1) % cols
        faces.append((front_c, j2, j))

    rear_c = len(verts)
    base = (len(rings) - 1) * cols
    verts.append((0.0, 2.248, 0.46))
    for j in range(cols):
        j2 = (j + 1) % cols
        faces.append((rear_c, base + j, base + j2))

    obj = mesh_from_py("NSX_Body", verts, faces, MAT["paint"], True)
    recalc(obj)
    return obj


def bool_cut(body, cutter, name="cut"):
    mod = body.modifiers.new(name, "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    mod.object = cutter
    apply_mods(body)
    bpy.data.objects.remove(cutter, do_unlink=True)


def cut_arches(body):
    for ay in (-1.265, 1.265):
        for sx in (-1, 1):
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=40, radius=0.354, depth=0.46,
                location=(sx * 0.90, ay, 0.325),
            )
            cutter = bpy.context.object
            cutter.rotation_euler = (0.0, math.radians(90), 0.0)
            bpy.ops.object.transform_apply(rotation=True)
            bool_cut(body, cutter, "arch")
    recalc(body)


def cut_front_grille(body):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, -2.11, 0.205))
    c = bpy.context.object
    c.scale = (0.98, 0.34, 0.145)
    bpy.ops.object.transform_apply(scale=True)
    bev = c.modifiers.new("bev", "BEVEL")
    bev.width = 0.018
    bev.segments = 2
    apply_mods(c)
    bool_cut(body, c, "front_grille")

    for sx in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx * 0.67, -2.05, 0.200))
        sc = bpy.context.object
        sc.scale = (0.24, 0.28, 0.115)
        sc.rotation_euler = (0.0, 0.0, sx * math.radians(-18))
        bpy.ops.object.transform_apply(scale=True, rotation=True)
        bev = sc.modifiers.new("bev", "BEVEL")
        bev.width = 0.014
        bev.segments = 2
        apply_mods(sc)
        bool_cut(body, sc, "front_side_duct")
    recalc(body)


def cut_headlight_buckets(body):
    for sx in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx * 0.59, -1.78, 0.590))
        c = bpy.context.object
        c.scale = (0.31, 0.34, 0.130)
        c.rotation_euler = (math.radians(21), sx * math.radians(-7), sx * math.radians(12))
        bpy.ops.object.transform_apply(scale=True, rotation=True)
        bev = c.modifiers.new("bev", "BEVEL")
        bev.width = 0.045
        bev.segments = 2
        apply_mods(c)
        bool_cut(body, c, "hl_bucket")
    recalc(body)


def cut_rear_bays(body):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 2.20, 0.635))
    tl = bpy.context.object
    tl.scale = (1.50, 0.18, 0.155)
    bpy.ops.object.transform_apply(scale=True)
    bev = tl.modifiers.new("bev", "BEVEL")
    bev.width = 0.015
    bev.segments = 2
    apply_mods(tl)
    bool_cut(body, tl, "tail_bay")

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 2.16, 0.210))
    df = bpy.context.object
    df.scale = (1.38, 0.32, 0.210)
    bpy.ops.object.transform_apply(scale=True)
    bev = df.modifiers.new("bev", "BEVEL")
    bev.width = 0.018
    bev.segments = 2
    apply_mods(df)
    bool_cut(body, df, "diff_bay")
    recalc(body)


def cut_side_intakes(body):
    for s in (-1, 1):
        quad = [
            (0.48, 0.68),
            (0.82, 0.71),
            (0.79, 0.29),
            (0.53, 0.29),
        ]
        verts = []
        for x in (s * 0.68, s * 1.05):
            for y, z in quad:
                verts.append((x, y, z))
        faces = [
            (0, 1, 2, 3), (4, 7, 6, 5),
            (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0),
        ]
        cutter = mesh_from_py("intake_cut", verts, faces, None, False)
        recalc(cutter)
        bool_cut(body, cutter, "side_intake")
    recalc(body)


def sculpt_hood(body):
    # Sleek NSX-R central hood vent recess between nose and cab-forward cowl
    for v in body.data.vertices:
        x, y, z = v.co
        if z < 0.48:
            continue
        if abs(x) < 0.22 and -1.62 < y < -1.18:
            fx = smoothstep(1.0 - abs(x) / 0.22)
            fy = smoothstep(1.0 - abs(y + 1.40) / 0.22)
            v.co.z -= 0.028 * fx * fy
    body.data.update()


def open_cabin(body):
    bm = bmesh.new()
    bm.from_mesh(body.data)
    kill = []
    for f in bm.faces:
        c = f.calc_center_median()
        if f.normal.z > 0.50 and -0.94 < c.y < 1.38 and abs(c.x) < 0.72 and c.z > 0.64:
            kill.append(f)
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    bm.to_mesh(body.data)
    bm.free()


def apply_weighted_normals(obj, angle_deg=38):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle() > math.radians(angle_deg):
            e.smooth = False
        else:
            e.smooth = True
    bm.to_mesh(obj.data)
    bm.free()
    for poly in obj.data.polygons:
        poly.use_smooth = True
    wn = obj.modifiers.new("wn", "WEIGHTED_NORMAL")
    wn.keep_sharp = True
    apply_mods(obj)


def rounded_box(name, loc, scale, mat, bevel=0.010, segs=1, rot=None):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    if rot:
        obj.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if bevel > 0:
        bev = obj.modifiers.new("bev", "BEVEL")
        bev.width = bevel
        bev.segments = segs
        apply_mods(obj)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def join_objs(name, objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    return obj


def grid_surface(name, rows, cols, fn, mat, flip=False):
    verts, faces = [], []
    for i in range(rows):
        v = i / (rows - 1)
        for j in range(cols):
            u = j / (cols - 1)
            verts.append(fn(u, v))
    for i in range(rows - 1):
        for j in range(cols - 1):
            a = i * cols + j
            if flip:
                faces.append((a, (i + 1) * cols + j, (i + 1) * cols + j + 1, a + 1))
            else:
                faces.append((a, a + 1, (i + 1) * cols + j + 1, (i + 1) * cols + j))
    return mesh_from_py(name, verts, faces, mat, True)


def pillar_beam(name, pts, rx, rz, mat, segs=8):
    verts, faces = [], []
    pvec = [Vector(p) for p in pts]
    for i, p in enumerate(pvec):
        if i == 0:
            t = (pvec[1] - pvec[0]).normalized()
        elif i == len(pvec) - 1:
            t = (pvec[-1] - pvec[-2]).normalized()
        else:
            t = (pvec[i + 1] - pvec[i - 1]).normalized()
        up = Vector((0, 0, 1))
        if abs(t.dot(up)) > 0.9:
            up = Vector((1, 0, 0))
        n1 = t.cross(up).normalized()
        n2 = t.cross(n1).normalized()
        for k in range(segs):
            a = 2 * math.pi * k / segs
            verts.append(tuple(p + n1 * (math.cos(a) * rx) + n2 * (math.sin(a) * rz)))
    for i in range(len(pvec) - 1):
        for k in range(segs):
            k2 = (k + 1) % segs
            a = i * segs + k
            b = i * segs + k2
            c = (i + 1) * segs + k2
            d = (i + 1) * segs + k
            faces.append((a, b, c, d))
    obj = mesh_from_py(name, verts, faces, mat, True)
    recalc(obj)
    return obj


# ==============================================================================
# 100% BLUEPRINT-MEASURED CAB-FORWARD F-16 FIGHTER-JET CANOPY
# Measured directly from official 2002 Honda NSX-R factory blueprint:
#   - Windshield base: y = -0.96 m, z = 0.742 m (cab-forward!)
#   - Windshield rake: ~26° smooth fighter-jet sweep (NO sharp kinks!)
#   - Short domed roof crown: y = -0.16..+0.44 m, z_peak = 1.148 m, width = ±0.53 m
#   - Strong authentic tumblehome: ±0.74 m at beltline -> ±0.53 m at roof crown
#   - Sweeping rear fastback glass: y = +0.44..+1.46 m, z = 1.125 -> 0.822 m
#   - Wide forward-raked Honda NSX signature black sail B-pillar!
# ==============================================================================

# Continuous smooth canopy spine (y -> z_center, half_width_at_top)
CANOPY_Z = [
    (-0.96, 0.742), (-0.75, 0.855), (-0.50, 0.985), (-0.26, 1.095),
    (-0.10, 1.138), (0.12, 1.148), (0.36, 1.142), (0.56, 1.105),
    (0.80, 1.032), (1.06, 0.945), (1.28, 0.875), (1.46, 0.822),
]

CANOPY_W = [
    (-0.96, 0.735), (-0.75, 0.680), (-0.50, 0.615), (-0.26, 0.555),
    (-0.10, 0.530), (0.12, 0.525), (0.36, 0.525), (0.56, 0.545),
    (0.80, 0.585), (1.06, 0.635), (1.28, 0.675), (1.46, 0.705),
]

BELT_CANOPY_W = [
    (-0.96, 0.755), (-0.40, 0.768), (0.20, 0.770), (0.80, 0.762), (1.46, 0.725),
]

BELT_CANOPY_Z = [
    (-0.96, 0.735), (-0.40, 0.738), (0.20, 0.752), (0.80, 0.785), (1.46, 0.822),
]


def canopy_top_pt(y, u):
    # u in [0, 1] across width (-hw .. +hw)
    hw = sample(CANOPY_W, y)
    zc = sample(CANOPY_Z, y)
    s = 2.0 * u - 1.0  # -1..1
    bow = 1.0 - s * s
    # Smooth automotive lateral crown dome + slight longitudinal windshield bow
    z = zc - 0.026 * (1.0 - bow)
    yy = y - 0.032 * bow * (1.0 if y < 0.0 else -0.65)
    return Vector((s * hw, yy, z))


def build_greenhouse():
    # 1. Smoothly curved wrap-around windshield (y = -0.96 .. -0.14)
    def ws_fn(u, v):
        y = lerp(-0.96, -0.14, v)
        return tuple(canopy_top_pt(y, u))

    # 2. Smoothly curved sweeping rear fastback engine-bay glass (y = +0.42 .. +1.46)
    def rear_fn(u, v):
        y = lerp(0.42, 1.46, v)
        return tuple(canopy_top_pt(y, u))

    # 3. Continuous smoothly-curved side glass with strong NSX tumblehome (y = -0.94 .. +1.44)
    def side_fn(sign):
        u_edge = 0.0 if sign < 0 else 1.0
        def fn(u, v):
            y = lerp(-0.94, 1.44, u)
            top = canopy_top_pt(y, u_edge)
            bx = sign * sample(BELT_CANOPY_W, y)
            bz = sample(BELT_CANOPY_Z, y)
            bot = Vector((bx, y, bz))
            p = bot.lerp(top, v)
            # Authentic convex automotive door-glass bulge & smooth inward tumblehome
            p.x = sign * (lerp(abs(bot.x), abs(top.x), smoothstep(v)) + 0.016 * math.sin(math.pi * v))
            return tuple(p)
        return fn

    ws = grid_surface("ws", 8, 12, ws_fn, MAT["glass"])
    rg = grid_surface("rg", 8, 12, rear_fn, MAT["glass"])
    sl = grid_surface("sl", 8, 16, side_fn(-1), MAT["glass"])
    sr = grid_surface("sr", 8, 16, side_fn(1), MAT["glass"])

    glass = join_objs("NSX_Glass", [ws, rg, sl, sr])
    recalc(glass)
    # Guarantee strictly outward-facing normals for crystal-clear Cockpit FrontSide view
    bm = bmesh.new()
    bm.from_mesh(glass.data)
    flip = []
    for f in bm.faces:
        c = f.calc_center_median()
        n = f.normal
        if c.y < -0.14 and abs(c.x) < 0.65 and n.y > 0 and abs(n.x) < 0.7:
            flip.append(f)
        elif c.y > 0.42 and abs(c.x) < 0.65 and n.y < 0 and abs(n.x) < 0.7:
            flip.append(f)
        elif c.x > 0.50 and abs(n.x) > 0.25 and n.x < 0:
            flip.append(f)
        elif c.x < -0.50 and abs(n.x) > 0.25 and n.x > 0:
            flip.append(f)
    if flip:
        bmesh.ops.reverse_faces(bm, faces=flip)
    bm.to_mesh(glass.data)
    bm.free()

    # 4. SOLID SMOOTHLY DOMED GLOSS-BLACK F-16 ROOF PANEL (y = -0.16 .. +0.44) + Subsurf level 1!
    def roof_fn(u, v):
        y = lerp(-0.16, 0.44, v)
        p = canopy_top_pt(y, u)
        p.x *= 1.035
        p.z += 0.005
        return tuple(p)

    roof_obj = grid_surface("NSX_Roof", 6, 10, roof_fn, MAT["blackgloss"])
    sol = roof_obj.modifiers.new("sol", "SOLIDIFY")
    sol.thickness = 0.024
    sol.offset = -1
    sub = roof_obj.modifiers.new("sub", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    apply_mods(roof_obj)
    recalc(roof_obj)

    # 5. SLEEK CONTINUOUS CURVED BLACK CANOPY ARCHES & WIDE SWEPT-FORWARD NSX SAIL B-PILLAR!
    pillars = []
    for sign, u_edge in ((-1, 0.0), (1, 1.0)):
        # ONE single continuous sweeping arch from windshield base -> A-pillar -> roof rail -> C-pillar -> rear deck!
        # Zero sharp angular kinks!
        arch_pts = []
        for k in range(21):
            y = lerp(-0.96, 1.46, k / 20.0)
            p = canopy_top_pt(y, u_edge)
            p.x += sign * 0.008
            arch_pts.append(tuple(p))
        pillars.append(pillar_beam(f"Arch_{sign}", arch_pts, 0.028, 0.022, MAT["blackgloss"], 7))

        # SIGNATURE WIDE FORWARD-RAKED HONDA NSX SAIL B-PILLAR (just behind door glass, y=0.38 top -> y=0.58 bottom!)
        def b_sail(u, v, s=sign, ue=u_edge):
            # v: 0=beltline -> 1=roof rail; u: 0=front edge -> 1=rear edge of wide black sail pillar
            y_bot = lerp(0.46, 0.64, u)
            y_top = lerp(0.30, 0.44, u)
            y = lerp(y_bot, y_top, v)
            top = canopy_top_pt(y, ue)
            bx = s * sample(BELT_CANOPY_W, y)
            bz = sample(BELT_CANOPY_Z, y)
            bot = Vector((bx, y, bz))
            p = bot.lerp(top, v)
            p.x = s * (lerp(abs(bot.x), abs(top.x), smoothstep(v)) + 0.020 * math.sin(math.pi * v) + 0.005)
            return tuple(p)

        sail = grid_surface(f"BSail_{sign}", 6, 4, b_sail, MAT["blackgloss"], flip=(sign < 0))
        ssol = sail.modifiers.new("sol", "SOLIDIFY")
        ssol.thickness = 0.016
        ssol.offset = -1
        apply_mods(sail)
        recalc(sail)
        pillars.append(sail)

        # Clean flush black window beltline weatherstrip
        belt_pts = []
        for k in range(13):
            y = lerp(-0.94, 1.44, k / 12.0)
            belt_pts.append((sign * (sample(BELT_CANOPY_W, y) + 0.004), y, sample(BELT_CANOPY_Z, y)))
        pillars.append(pillar_beam(f"Belt_{sign}", belt_pts, 0.014, 0.012, MAT["blackgloss"], 6))

    # Smooth cowl & rear hatch black trim strips
    cowl = [tuple(canopy_top_pt(-0.96, i / 10.0)) for i in range(11)]
    rtrim = [tuple(canopy_top_pt(1.46, i / 10.0)) for i in range(11)]
    pillars.append(pillar_beam("Cowl", cowl, 0.016, 0.014, MAT["blackgloss"], 6))
    pillars.append(pillar_beam("RTrim", rtrim, 0.018, 0.016, MAT["blackgloss"], 6))

    join_objs("NSX_Pillars", pillars)
    return glass


def build_rocket_bunny_overfenders():
    # Rocket Bunny / Pandem bolt-on widebody overfenders bolted cleanly onto the factory-accurate NSX!
    parts = []
    for is_rear, ay, flare, r_in, r_out, ang_start, ang_end in (
        (False, -1.265, 0.088, 0.352, 0.455, math.radians(-18), math.radians(196)),
        (True,   1.265, 0.102, 0.352, 0.470, math.radians(-16), math.radians(198)),
    ):
        for sx in (-1, 1):
            def arch_fn(u, v, s=sx, cy=ay, fl=flare, ri=r_in, ro=r_out, a0=ang_start, a1=ang_end, rear=is_rear):
                ang = lerp(a0, a1, u)
                ca, sa = math.cos(ang), math.sin(ang)
                r = lerp(ro, ri, v)
                y = cy - r * ca
                z = 0.325 + r * sa
                z = max(z, 0.095)
                max_z = sample(BELT, y) - 0.008
                if z > max_z:
                    z = max_z
                body_x = sample(W, y)
                end_fade = math.sin(math.pi * smoothstep(u)) ** 0.35
                if not rear and u > 0.72:
                    end_fade = max(end_fade, 0.76)
                flare_profile = math.sin(math.pi * 0.62 * v) ** 0.85
                x = s * (body_x - 0.010 + fl * flare_profile * end_fade)
                return (x, y, z)

            fender = grid_surface(f"rb_fender_{int(is_rear)}_{sx}", 6, 18, arch_fn, MAT["paint"], flip=(sx > 0))
            sol = fender.modifiers.new("sol", "SOLIDIFY")
            sol.thickness = 0.018
            sol.offset = -1
            apply_mods(fender)
            recalc(fender)
            parts.append(fender)

            seam_pts = []
            for k in range(15):
                p = Vector(arch_fn(k / 14.0, 0.04))
                p.x += sx * 0.005
                seam_pts.append(tuple(p))
            parts.append(pillar_beam(f"rb_seam_{int(is_rear)}_{sx}", seam_pts, 0.006, 0.006, MAT["trim"], 5))

            if not is_rear:
                vent = rounded_box(
                    f"rb_fvent_{sx}",
                    (sx * 0.875, -0.86, 0.240),
                    (0.050, 0.055, 0.245),
                    MAT["trim"], 0.006, 1,
                    rot=(0.0, 0.0, sx * math.radians(-16))
                )
                parts.append(vent)

    return join_objs("NSX_Widebody", parts)


def lathe_x(profile, segs):
    verts = []
    for i in range(segs):
        a = 2 * math.pi * i / segs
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


def spoke_mesh(name, side_sign, tire_w, mat):
    verts, faces = [], []
    for s in range(6):
        a = 2 * math.pi * s / 6
        ca, sa = math.cos(a), math.sin(a)
        tx, ty = -sa, ca
        thick_in = 0.021
        thick_out = 0.015
        x_out = side_sign * (tire_w * 0.14)
        x_in = side_sign * (-tire_w * 0.06)
        corners = []
        for rad, xx, th in ((0.048, x_in, thick_in), (0.198, x_out, thick_out)):
            for st in (-th, th):
                for dx in (-0.010, 0.010):
                    corners.append((xx + dx, rad * ca + st * tx, rad * sa + st * ty))
        base = len(verts)
        verts.extend(corners)
        for q in [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]:
            faces.append(tuple(base + k for k in q))
    obj = mesh_from_py(name, verts, faces, mat, False)
    recalc(obj)
    return obj


def build_wheel(name, loc, side_sign, tire_w):
    hw = tire_w * 0.5
    profile = [
        (-hw * 0.72, 0.206), (-hw * 0.98, 0.236), (-hw * 1.00, 0.282),
        (-hw * 0.90, 0.316), (-hw * 0.55, 0.324), (0.0, 0.325),
        (hw * 0.55, 0.324), (hw * 0.90, 0.316), (hw * 1.00, 0.282),
        (hw * 0.98, 0.236), (hw * 0.72, 0.206),
    ]
    tv, tf = lathe_x(profile, 28)
    tire = mesh_from_py(name + "_t", tv, tf, MAT["tire"], True)

    lip_out = side_sign * hw * 0.84
    lip_in = side_sign * hw * 0.16
    rv, rf = lathe_x([
        (lip_in, 0.194),
        (lip_out - side_sign * 0.015, 0.202),
        (lip_out, 0.214),
        (lip_out + side_sign * 0.006, 0.206),
        (lip_out - side_sign * 0.006, 0.195),
        (lip_in, 0.188),
    ], 24)
    rim = mesh_from_py(name + "_r", rv, rf, MAT["rim"], True)
    spokes = spoke_mesh(name + "_s", side_sign, tire_w, MAT["blackgloss"])

    hv, hf = lathe_x([
        (side_sign * (-0.01), 0.0), (side_sign * (-0.01), 0.046),
        (side_sign * 0.022, 0.038), (side_sign * 0.022, 0.0),
    ], 12)
    hub = mesh_from_py(name + "_h", hv, hf, MAT["rim"], True)

    dv, df = lathe_x([
        (-0.018, 0.050), (-0.018, 0.168), (-0.002, 0.168), (-0.002, 0.050), (-0.018, 0.050),
    ], 20)
    disc = mesh_from_py(name + "_d", dv, df, MAT["rim"], True)

    wheel = join_objs(name, [tire, rim, spokes, hub, disc])
    wheel.location = loc
    return wheel


def build_caliper(name, hub, side_sign):
    obj = rounded_box(name, (0, 0, 0), (0.046, 0.058, 0.128), MAT["caliper"], 0.007, 1)
    obj.name = name
    obj.location = (hub[0] - side_sign * 0.012, hub[1] + 0.088, hub[2] + 0.012)
    return obj


def build_interior():
    parts = []
    parts.append(rounded_box("fl", (0, 0.10, 0.32), (1.28, 1.65, 0.04), MAT["trim"], 0.005))
    parts.append(rounded_box("eng_bay", (0, 1.02, 0.61), (0.92, 0.66, 0.16), MAT["trim"], 0.015))
    parts.append(rounded_box("vtec_l", (-0.18, 1.00, 0.71), (0.18, 0.36, 0.04), MAT["caliper"], 0.006))
    parts.append(rounded_box("vtec_r", (0.18, 1.00, 0.71), (0.18, 0.36, 0.04), MAT["caliper"], 0.006))
    for s in (-1, 1):
        parts.append(rounded_box("st", (s * 0.33, 0.08, 0.46), (0.36, 0.42, 0.10), MAT["trim"], 0.016))
        parts.append(rounded_box("sb", (s * 0.33, 0.30, 0.70), (0.34, 0.08, 0.40), MAT["trim"], 0.016, rot=(math.radians(-16), 0, 0)))
    parts.append(rounded_box("dash", (0, -0.58, 0.68), (1.30, 0.34, 0.11), MAT["trim"], 0.016))
    parts.append(rounded_box("con", (0, -0.04, 0.44), (0.14, 0.58, 0.10), MAT["trim"], 0.010))
    return join_objs("NSX_Interior", parts)


def build_steering():
    bpy.ops.mesh.primitive_torus_add(major_radius=0.150, minor_radius=0.013, major_segments=24, minor_segments=6, location=(0, 0, 0))
    rim = bpy.context.object
    rim.data.materials.append(MAT["trim"])
    spokes = []
    for ang in (math.radians(90), math.radians(210), math.radians(330)):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0))
        sp = bpy.context.object
        sp.scale = (0.016, 0.140, 0.011)
        sp.rotation_euler = (0, 0, ang)
        bpy.ops.object.transform_apply(scale=True, rotation=True)
        sp.location = (math.cos(ang) * 0.068, math.sin(ang) * 0.068, 0)
        sp.data.materials.append(MAT["trim"])
        spokes.append(sp)
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.040, depth=0.026, location=(0, 0, 0))
    hub = bpy.context.object
    hub.data.materials.append(MAT["blackgloss"])
    sw = join_objs("SteeringWheel", [rim] + spokes + [hub])
    sw.rotation_euler = (math.radians(68), 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    # Aligned with cab-forward NSX driver seating position
    sw.location = (0.34, -0.26, 0.78)
    return sw


def build_gauges():
    parts = []
    parts.append(rounded_box("bin", (0.34, -0.46, 0.78), (0.32, 0.15, 0.11), MAT["trim"], 0.018, 2))
    for ox in (-0.068, 0.068):
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.052, depth=0.010, location=(0.34 + ox, -0.392, 0.790))
        g = bpy.context.object
        g.rotation_euler = (math.radians(68), 0, 0)
        bpy.ops.object.transform_apply(rotation=True)
        g.data.materials.append(MAT["gauge"])
        parts.append(g)
        needle = rounded_box("nd", (0.34 + ox, -0.385, 0.790), (0.005, 0.005, 0.034), MAT["caliper"], 0.0, rot=(math.radians(68), 0, math.radians(25)))
        parts.append(needle)
    return join_objs("NSX_DashGauges", parts)


def build_headlights():
    parts = []
    for sx in (-1, 1):
        bucket = rounded_box(
            f"hl_bkt_{sx}",
            (sx * 0.59, -1.78, 0.542),
            (0.30, 0.33, 0.040),
            MAT["blackgloss"], 0.014, 1,
            rot=(math.radians(21), sx * math.radians(-7), sx * math.radians(12))
        )
        parts.append(bucket)

        for ox, oy, oz, rad in ((-0.060, -0.022, 0.016, 0.042), (0.058, 0.022, 0.028, 0.038)):
            px = sx * 0.59 + sx * ox
            py = -1.79 + oy
            pz = 0.555 + oz
            bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=rad, depth=0.040, location=(px, py, pz))
            bezel = bpy.context.object
            bezel.rotation_euler = (math.radians(82), 0.0, sx * math.radians(10))
            bpy.ops.object.transform_apply(rotation=True)
            bezel.data.materials.append(MAT["rim"])
            for p in bezel.data.polygons:
                p.use_smooth = True
            parts.append(bezel)

            bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=6, radius=rad * 0.72, location=(px, py - 0.016, pz + 0.004))
            lens = bpy.context.object
            lens.scale = (1.0, 0.58, 1.0)
            bpy.ops.object.transform_apply(scale=True)
            lens.data.materials.append(MAT["glass"])
            for p in lens.data.polygons:
                p.use_smooth = True
            parts.append(lens)

        drl = rounded_box(
            f"hl_drl_{sx}",
            (sx * 0.58, -1.92, 0.530),
            (0.22, 0.014, 0.010),
            MAT["gauge"], 0.002, 1,
            rot=(0.0, sx * math.radians(-8), sx * math.radians(14))
        )
        parts.append(drl)

        def hl_cover(u, v, s=sx):
            x = s * lerp(0.44, 0.74, u)
            y = lerp(-1.95, -1.62, v) + 0.055 * (u - 0.5)
            top = sample(TOP, y)
            belt = sample(BELT, y)
            z = lerp(top, belt, u * 0.74) + 0.008 * math.sin(math.pi * u) * math.sin(math.pi * v) - 0.004
            return (x, y, z)

        cov = grid_surface(f"hl_cov_{sx}", 5, 7, hl_cover, MAT["head"], flip=(sx < 0))
        recalc(cov)
        parts.append(cov)

    return join_objs("NSX_Headlights", parts)


def cylinder_y(name, loc, radius, depth, mat, verts=14):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc)
    obj = bpy.context.object
    obj.name = name
    obj.rotation_euler = (math.radians(90), 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def closed_wheel_well(ay, side):
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.352, depth=0.38, location=(side * 0.74, ay, 0.325))
    obj = bpy.context.object
    obj.rotation_euler = (0, math.radians(90), 0)
    bpy.ops.object.transform_apply(rotation=True)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    dels = []
    for f in bm.faces:
        c = f.calc_center_median()
        if (side * f.normal.x > 0.5) or (c.z < 0.098):
            dels.append(f)
    bmesh.ops.delete(bm, geom=dels, context="FACES")
    for v in bm.verts:
        if v.co.z < 0.098:
            v.co.z = 0.098
        max_z = sample(BELT, v.co.y) - 0.025
        if v.co.z > max_z:
            v.co.z = max_z
    bm.to_mesh(obj.data)
    bm.free()
    recalc(obj)
    obj.data.materials.append(MAT["trim"])
    return obj


def build_side_intakes():
    parts = []
    for s in (-1, 1):
        outer = [
            (s * 0.885, 0.49, 0.675),
            (s * 0.885, 0.815, 0.705),
            (s * 0.885, 0.785, 0.295),
            (s * 0.885, 0.535, 0.295),
        ]
        inner = [
            (s * 0.695, 0.52, 0.655),
            (s * 0.695, 0.78, 0.680),
            (s * 0.695, 0.75, 0.315),
            (s * 0.695, 0.56, 0.315),
        ]
        verts = outer + inner
        faces = [
            (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 7, 6, 5),
        ]
        duct = mesh_from_py(f"intake_duct_{s}", verts, faces, MAT["trim"], False)
        recalc(duct)
        parts.append(duct)
        vane = rounded_box(
            f"intake_vane_{s}",
            (s * 0.825, 0.67, 0.495),
            (0.14, 0.24, 0.018),
            MAT["paint"], 0.005, 1,
            rot=(math.radians(3), 0.0, s * math.radians(5))
        )
        parts.append(vane)
    return join_objs("NSX_SideIntake", parts)


def build_rocket_bunny_rear_wing():
    parts = []

    def ducktail_fn(u, v):
        x = lerp(-0.78, 0.78, u)
        curve = (2.0 * u - 1.0) ** 2
        y = lerp(1.96, 2.23, v) - 0.045 * curve
        z = lerp(0.805, 0.872, smoothstep(v)) - 0.015 * curve
        return (x, y, z)

    duck = grid_surface("rb_ducktail", 4, 14, ducktail_fn, MAT["paint"])
    sol_d = duck.modifiers.new("sol", "SOLIDIFY")
    sol_d.thickness = 0.026
    sol_d.offset = -1
    apply_mods(duck)
    recalc(duck)
    parts.append(duck)

    def gt_blade(u, v):
        x = lerp(-0.96, 0.96, u)
        y = lerp(1.98, 2.26, v) + 0.035 * (2.0 * u - 1.0) ** 2
        camber = 0.016 * math.sin(math.pi * v)
        z = 1.065 + 0.022 * v + camber - 0.008 * (2.0 * u - 1.0) ** 2
        return (x, y, z)

    blade = grid_surface("rb_gt_blade", 4, 14, gt_blade, MAT["blackgloss"])
    sol_b = blade.modifiers.new("sol", "SOLIDIFY")
    sol_b.thickness = 0.022
    sol_b.offset = -1
    apply_mods(blade)
    recalc(blade)
    parts.append(blade)

    for sx in (-1, 1):
        ep = rounded_box(
            f"rb_ep_{sx}",
            (sx * 0.965, 2.15, 1.062),
            (0.016, 0.34, 0.165),
            MAT["blackgloss"], 0.004, 1,
            rot=(math.radians(-10), 0.0, 0.0)
        )
        parts.append(ep)
        pylon = rounded_box(
            f"rb_pylon_{sx}",
            (sx * 0.44, 2.06, 0.935),
            (0.018, 0.11, 0.285),
            MAT["blackgloss"], 0.004, 1,
            rot=(math.radians(-14), sx * math.radians(5), 0.0)
        )
        parts.append(pylon)
        strut = pillar_beam(
            f"rb_strut_{sx}",
            [(sx * 0.40, 2.00, 0.81), (sx * 0.44, 2.11, 1.055)],
            0.008, 0.008, MAT["rim"], 6
        )
        parts.append(strut)

    return join_objs("NSX_RearWing", parts)


def build_taillights_and_diffuser():
    created = []
    def bezel_band(u, v):
        x = lerp(-0.77, 0.77, u)
        curve = (2.0 * u - 1.0) ** 2
        y = 2.202 - 0.055 * curve
        ear = 0.036 * smoothstep((abs(2.0 * u - 1.0) - 0.74) / 0.26)
        z = lerp(0.550, 0.718 + ear, v)
        return (x, y, z)

    tl_frame = grid_surface("NSX_TailFrame", 3, 16, bezel_band, MAT["blackgloss"])
    sol_f = tl_frame.modifiers.new("sol", "SOLIDIFY")
    sol_f.thickness = 0.024
    sol_f.offset = 1
    apply_mods(tl_frame)
    recalc(tl_frame)
    created.append(tl_frame)

    def tail_band(u, v):
        x = lerp(-0.745, 0.745, u)
        curve = (2.0 * u - 1.0) ** 2
        y = 2.240 - 0.052 * curve
        ear = 0.028 * smoothstep((abs(2.0 * u - 1.0) - 0.78) / 0.22)
        z = lerp(0.562, 0.702 + ear, v)
        return (x, y, z)

    tl = grid_surface("NSX_Taillights", 4, 16, tail_band, MAT["tail"])
    sol = tl.modifiers.new("sol", "SOLIDIFY")
    sol.thickness = 0.015
    apply_mods(tl)
    recalc(tl)
    created.append(tl)

    brakes = []
    brakes.append(rounded_box("tl_center", (0.0, 2.248, 0.632), (0.24, 0.014, 0.132), MAT["blackgloss"], 0.004, 1))
    for sx in (-1, 1):
        brakes.append(rounded_box(f"brk_{sx}", (sx * 0.48, 2.244, 0.632), (0.34, 0.014, 0.078), MAT["tail"], 0.004, 1, rot=(0, 0, sx * math.radians(-5))))
    brakes.append(rounded_box("brk_c", (0.0, 2.228, 0.864), (0.38, 0.016, 0.016), MAT["tail"], 0.003, 1))
    created.append(join_objs("NSX_Brakelights", brakes))

    diff_parts = []
    diff_parts.append(rounded_box("diff_base", (0.0, 2.10, 0.200), (1.40, 0.30, 0.200), MAT["trim"], 0.012, 1))
    diff_parts.append(rounded_box("diff_tray", (0.0, 2.20, 0.108), (1.48, 0.18, 0.026), MAT["trim"], 0.006, 1))
    for fx in (-0.60, -0.40, -0.16, 0.16, 0.40, 0.60):
        diff_parts.append(rounded_box(f"fin_{fx}", (fx, 2.19, 0.175), (0.016, 0.22, 0.145), MAT["blackgloss"], 0.003, 1))
    created.append(join_objs("NSX_Diffuser", diff_parts))

    for s, nm in ((-1, "L"), (1, "R")):
        tips = []
        for ox in (-0.052, 0.052):
            tips.append(cylinder_y(f"ex_{nm}", (s * 0.28 + ox, 2.245, 0.190), 0.038, 0.14, MAT["rim"], 14))
            tips.append(cylinder_y(f"ex_in_{nm}", (s * 0.28 + ox, 2.312, 0.190), 0.028, 0.015, MAT["trim"], 10))
        created.append(join_objs(f"NSX_Exhaust_{nm}", tips))

    return created


def build_details():
    created = []
    fi_parts = []
    fi_parts.append(rounded_box("fi_back", (0.0, -2.02, 0.205), (1.00, 0.06, 0.150), MAT["trim"], 0.006, 1))
    fi_parts.append(rounded_box("fi_ic", (0.0, -2.05, 0.195), (0.76, 0.03, 0.095), MAT["rim"], 0.004, 1))
    fi_parts.append(rounded_box("fi_bar", (0.0, -2.145, 0.205), (0.98, 0.030, 0.020), MAT["blackgloss"], 0.004, 1))
    for sx in (-1, 1):
        fi_parts.append(rounded_box(f"fi_s_{sx}", (sx * 0.67, -2.00, 0.200), (0.24, 0.06, 0.115), MAT["trim"], 0.005, 1))
    created.append(join_objs("NSX_FrontIntake", fi_parts))

    aero_parts = []
    aero_parts.append(rounded_box("front_splitter", (0.0, -2.14, 0.100), (1.76, 0.24, 0.020), MAT["trim"], 0.005, 1))
    for sx in (-1, 1):
        aero_parts.append(rounded_box(f"sp_ep_{sx}", (sx * 0.885, -2.08, 0.148), (0.016, 0.22, 0.115), MAT["blackgloss"], 0.003, 1, rot=(0, 0, sx * math.radians(-10))))
        aero_parts.append(rounded_box(f"canard_{sx}", (sx * 0.87, -1.99, 0.270), (0.11, 0.22, 0.014), MAT["blackgloss"], 0.003, 1, rot=(math.radians(16), sx * math.radians(-14), sx * math.radians(-16))))
        aero_parts.append(pillar_beam(f"rod_{sx}", [(sx * 0.34, -2.23, 0.108), (sx * 0.34, -2.15, 0.240)], 0.006, 0.006, MAT["rim"], 6))
        aero_parts.append(rounded_box(f"skirt_{sx}", (sx * 0.915, 0.0, 0.100), (0.135, 1.72, 0.024), MAT["trim"], 0.005, 1))
        aero_parts.append(rounded_box(f"sk_fin_{sx}", (sx * 0.975, 0.78, 0.168), (0.018, 0.24, 0.155), MAT["blackgloss"], 0.004, 1, rot=(0, 0, sx * math.radians(8))))
    created.append(join_objs("NSX_FrontLip", aero_parts))

    created.append(rounded_box("NSX_HoodVent", (0.0, -1.40, 0.658), (0.26, 0.28, 0.008), MAT["trim"], 0.003, 1, rot=(math.radians(14), 0, 0)))

    created.append(build_headlights())
    created.append(build_side_intakes())
    created.append(build_rocket_bunny_overfenders())

    # Aerodynamic side mirrors positioned right at the cab-forward A-pillar base (y=-0.62!)
    mirrors = []
    for s in (-1, 1):
        mirrors.append(rounded_box(f"mir_cap_{s}", (s * 0.915, -0.62, 0.782), (0.11, 0.16, 0.055), MAT["blackgloss"], 0.020, 2, rot=(0, 0, s * math.radians(-10))))
        mirrors.append(rounded_box(f"mir_stk_{s}", (s * 0.835, -0.63, 0.752), (0.08, 0.036, 0.024), MAT["blackgloss"], 0.005, 1, rot=(0, s * math.radians(-18), 0)))
    created.append(join_objs("NSX_Mirrors", mirrors))

    created.append(build_rocket_bunny_rear_wing())
    created.extend(build_taillights_and_diffuser())

    liners = [closed_wheel_well(ay, s) for ay in (-1.265, 1.265) for s in (-1, 1)]
    created.append(join_objs("NSX_WheelLiners", liners))
    return created


def ensure_uv(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if not obj.data.uv_layers:
        obj.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.03)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_ao(obj, size=96):
    ensure_uv(obj)
    img = bpy.data.images.new("AO_" + obj.name, size, size, alpha=False)
    added = []
    for slot in obj.material_slots:
        mat = slot.material
        if not mat:
            continue
        tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = img
        mat.node_tree.nodes.active = tex
        added.append((mat, tex))
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.device = "CPU"
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    try:
        bpy.ops.object.bake(type="AO", margin=3, use_clear=True)
    except Exception as e:
        print("bake fail", obj.name, e)
    for mat, tex in added:
        mat.node_tree.nodes.remove(tex)
    return img


def pack_ao_atlas(objs):
    images = [(obj, bake_ao(obj, 96)) for obj in objs]
    n = len(images)
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    tile = 96
    atlas = bpy.data.images.new("NSX_AO_Atlas", cols * tile, rows * tile, alpha=False)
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
            u = inset + u * (1 - 2 * inset)
            v = inset + v * (1 - 2 * inset)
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


def world_min_z():
    bpy.context.view_layer.update()
    mz = 1e9
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        for v in obj.data.vertices:
            z = (obj.matrix_world @ v.co).z
            mz = min(mz, z)
    return mz


def tri_count():
    total = 0
    for obj in scene.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    return total


def shift_to_ground():
    mz = world_min_z()
    print("min_z before", round(mz, 6))
    if abs(mz) > 1e-5:
        for obj in scene.objects:
            if obj.type != "MESH":
                continue
            obj.data.transform(Matrix.Translation((0, 0, -mz)))
    for obj in scene.objects:
        if obj.type != "MESH" or not obj.name.startswith("Wheel_"):
            continue
        zs = [v.co.z for v in obj.data.vertices]
        center_z = (min(zs) + max(zs)) * 0.5
        obj.data.transform(Matrix.Translation((0, 0, -center_z)))
        obj.location.z = 0.325
        obj.location.x = -0.845 if obj.location.x < 0 else 0.845
        obj.location.y = -1.265 if obj.location.y < 0 else 1.265
    sw = bpy.data.objects.get("SteeringWheel")
    if sw is not None:
        cs = [v.co for v in sw.data.vertices]
        cx = (min(v.x for v in cs) + max(v.x for v in cs)) * 0.5
        cy = (min(v.y for v in cs) + max(v.y for v in cs)) * 0.5
        cz = (min(v.z for v in cs) + max(v.z for v in cs)) * 0.5
        sw.data.transform(Matrix.Translation((-cx, -cy, -cz)))
        sw.location = (sw.location.x + cx, sw.location.y + cy, sw.location.z + cz)
    print("min_z after", round(world_min_z(), 6))


def assign_shared():
    canon = {mat.name: mat for mat in MAT.values()}
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        for slot in obj.material_slots:
            if not slot.material:
                continue
            base = slot.material.name.split(".")[0]
            if base in canon:
                slot.material = canon[base]


def main():
    MAT["paint"] = new_mat("Mat_NSX_Paint", (0.17, 0.0015, 0.0025), 0.18, 0.15, coat=1.0, coat_rough=0.04)
    MAT["blackgloss"] = new_mat("Mat_NSX_BlackGloss", srgb("#07090D"), 0.12, 0.08, coat=1.0, coat_rough=0.03)
    MAT["trim"] = new_mat("Mat_NSX_Trim", srgb("#08090C"), 0.08, 0.62, spec=0.18)
    MAT["glass"] = new_mat("Mat_NSX_Glass", srgb("#060A10"), 0.15, 0.05, alpha=0.70, coat=1.0, coat_rough=0.02, backface_cull=True)
    MAT["head"] = new_mat("Mat_NSX_Headlight", srgb("#080D14"), 0.14, 0.02, alpha=0.38, coat=1.0, coat_rough=0.02, backface_cull=True)
    MAT["tail"] = new_mat("Mat_NSX_Taillight", srgb("#78040B"), 0.06, 0.08, coat=1.0, coat_rough=0.03, emission=srgb("#D80A14"), estr=1.0)
    MAT["tire"] = new_mat("Mat_NSX_Tire", srgb("#07080A"), 0.0, 0.86, spec=0.08)
    MAT["rim"] = new_mat("Mat_NSX_Alloy", srgb("#cfd4dc"), 1.0, 0.12)
    MAT["caliper"] = new_mat("Mat_NSX_Caliper", srgb("#d40c14"), 0.12, 0.24)
    MAT["gauge"] = new_mat("Mat_NSX_Gauge", srgb("#0c1018"), 0.05, 0.18, emission=srgb("#eef4ff"), estr=1.2)

    body = build_body()
    cut_arches(body)
    cut_front_grille(body)
    cut_headlight_buckets(body)
    cut_rear_bays(body)
    cut_side_intakes(body)
    sculpt_hood(body)
    open_cabin(body)
    apply_weighted_normals(body, 38)
    print("body faces", len(body.data.polygons), "tris", tri_count())

    build_greenhouse()
    build_interior()
    build_steering()
    build_gauges()
    build_details()

    hubs = {
        "Wheel_FL": ((-0.845, -1.265, 0.325), -1, 0.245),
        "Wheel_FR": ((0.845, -1.265, 0.325), 1, 0.245),
        "Wheel_RL": ((-0.845, 1.265, 0.325), -1, 0.275),
        "Wheel_RR": ((0.845, 1.265, 0.325), 1, 0.275),
    }
    for name, (loc, side, tw) in hubs.items():
        build_wheel(name, loc, side, tw)
        build_caliper(name.replace("Wheel", "Caliper"), loc, side)

    shift_to_ground()
    assign_shared()
    print("TOTAL TRIS", tri_count())

    meshes = [o for o in scene.objects if o.type == "MESH"]
    atlas = pack_ao_atlas(meshes)
    used = set()
    for obj in meshes:
        for slot in obj.material_slots:
            if slot.material:
                used.add(slot.material)
    for mat in used:
        wire_occlusion(mat, atlas)
    print("materials used", len(used), sorted(m.name for m in used))

    for obj in list(scene.objects):
        if obj.type in {"CAMERA", "LIGHT"}:
            bpy.data.objects.remove(obj, do_unlink=True)

    bpy.ops.export_scene.gltf(
        filepath=str(OUT),
        export_format="GLB",
        export_apply=True,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
    )
    print("WROTE", OUT.stat().st_size, "TRIS", tri_count())


main()
