# Honda Prelude 2.2 VTEC (5th Gen BB6, 1997-2001) — GT7 / FH5 Photoreal Hero GLB (v3)
# Blueprint-measured 1:1 from 1997 Honda Prelude Mk5 (BB5/BB6) 4-view orthographic blueprint:
#   Total Length : 4.520 m (nose y = -2.260 m, tail y = +2.260 m)
#   Total Width  : 1.750 m (body half-width 0.858 m, mirrors ±0.875 m => BBox ~1.750 m)
#   Total Height : 1.315 m (z = 0.000 .. 1.315 m)
#   Wheelbase    : 2.585 m (front axle y = -1.2925 m, rear axle y = +1.2925 m)
# Blender Z-up, nose toward -Y => glTF (+Y up) faces +Z, min_y = 0.000.
# Zero brand logos / zero text / 0 KHR_materials_transmission / 100% occlusionTexture AO.
# Real 3D carved panel seams, deep 3D BB6 headlight/taillight pockets, 3D honeycomb grilles,
# 3D window frames, flared wheel-arch lips, deeply concave 5-spoke alloys + slotted brake rotors.

import bpy
import bmesh
import math
import numpy as np
from mathutils import Vector, Matrix, Euler
from mathutils.bvhtree import BVHTree
from pathlib import Path

OUT = Path("/workspace/honda-nsx-vtec/public/models/honda_prelude_22.glb")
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


MAT = {}


def make_image_from_rgba(name, rgba_float32, colorspace="sRGB"):
    h, w, _ = rgba_float32.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(rgba_float32.ravel())
    img.pack()
    return img


def build_honeycomb_pbr_textures(size=512):
    # Procedural 512x512 crisp Hex-Honeycomb Grille PBR (BaseColor + Normal + AO)
    y = np.linspace(0.0, 1.0, size, dtype=np.float32)
    x = np.linspace(0.0, 1.0, size, dtype=np.float32)
    xx, yy = np.meshgrid(x, y)

    # Tileable hex grid (ratio sqrt(3) in Y vs X)
    scale_x = 18.0
    scale_y = scale_x / math.sqrt(3.0)
    px = xx * scale_x
    py = yy * scale_y

    # Two offset grids for hex centers
    gx1 = np.floor(px) + 0.5
    gy1 = np.floor(py) + 0.5
    dx1 = (px - gx1)
    dy1 = (py - gy1) * math.sqrt(3.0)

    gx2 = np.floor(px + 0.5)
    gy2 = np.floor(py + 0.5)
    dx2 = (px - gx2)
    dy2 = (py - gy2) * math.sqrt(3.0)

    d1 = dx1 * dx1 + dy1 * dy1
    d2 = dx2 * dx2 + dy2 * dy2
    use1 = d1 < d2
    dx = np.where(use1, dx1, dx2)
    dy = np.where(use1, dy1, dy2)

    # Hex distance (flat-top hex)
    adx = np.abs(dx)
    ady = np.abs(dy)
    hex_d = np.maximum(adx, adx * 0.5 + ady * (math.sqrt(3.0) * 0.5))

    # Rib mask: 0 inside hole, 1 on hex rib wall
    edge = 0.375
    bevel_w = 0.055
    height = np.clip((hex_d - edge) / bevel_w, 0.0, 1.0)
    height = height * height * (3.0 - 2.0 * height)

    # BaseColor: deep satin charcoal ribs (#1E222B) vs pitch-black holes (#030406)
    bc = np.ones((size, size, 4), dtype=np.float32)
    bc[..., 0] = 0.012 + height * 0.115
    bc[..., 1] = 0.015 + height * 0.128
    bc[..., 2] = 0.022 + height * 0.155

    # Normal map from height gradient
    gy_grad, gx_grad = np.gradient(height)
    strength = 4.5
    nx = -gx_grad * strength
    ny = -gy_grad * strength
    nz = np.ones_like(nx)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nrm = np.ones((size, size, 4), dtype=np.float32)
    nrm[..., 0] = (nx * inv_len) * 0.5 + 0.5
    nrm[..., 1] = (ny * inv_len) * 0.5 + 0.5
    nrm[..., 2] = (nz * inv_len) * 0.5 + 0.5

    # AO map: bright on ribs (0.95), deep dark inside cells (0.12)
    ao = np.ones((size, size, 4), dtype=np.float32)
    ao_v = 0.12 + height * 0.84
    ao[..., 0] = ao_v
    ao[..., 1] = ao_v
    ao[..., 2] = ao_v

    return (
        make_image_from_rgba("Tex_Honeycomb_BC", bc, "sRGB"),
        make_image_from_rgba("Tex_Honeycomb_NRM", nrm, "Non-Color"),
        make_image_from_rgba("Tex_Honeycomb_AO", ao, "Non-Color"),
    )


def build_slotted_rotor_pbr_textures(size=512):
    # Procedural 512x512 Slotted Performance Brake Rotor PBR (BaseColor + Normal + AO)
    coords = np.linspace(-1.0, 1.0, size, dtype=np.float32)
    xx, yy = np.meshgrid(coords, coords)
    r = np.sqrt(xx * xx + yy * yy)
    ang = np.arctan2(yy, xx)

    # Radial zones: center hat (r < 0.44), friction ring (0.44..0.95), outer edge (>0.95)
    ring_mask = ((r >= 0.44) & (r <= 0.96)).astype(np.float32)
    hat_mask = (r < 0.44).astype(np.float32)

    # Fine concentric brushed steel machining rings
    brushed = 0.5 + 0.5 * np.sin(r * 210.0) * 0.5 + 0.5 * np.sin(r * 470.0) * 0.35

    # 8 curved diagonal cooling slots across the friction ring
    num_slots = 8.0
    curved_ang = ang - r * 0.62
    slot_phase = np.abs(np.sin(curved_ang * (num_slots * 0.5)))
    slot_radial = ((r >= 0.48) & (r <= 0.92)).astype(np.float32)
    slot_depth = np.clip((0.068 - slot_phase) / 0.025, 0.0, 1.0) * slot_radial

    # Subtle hat flange step
    hat_ring = np.clip(1.0 - np.abs(r - 0.44) / 0.022, 0.0, 1.0)

    # Height field for crisp normal map
    height = 0.65 * ring_mask + 0.06 * brushed * ring_mask - 0.55 * slot_depth + 0.20 * hat_mask - 0.25 * hat_ring

    # BaseColor: bright machined steel on friction ring, dark charcoal on slots & hat
    steel_val = 0.54 + 0.14 * brushed
    bc = np.ones((size, size, 4), dtype=np.float32)
    val = (
        ring_mask * (steel_val * (1.0 - 0.85 * slot_depth) + 0.03 * slot_depth)
        + hat_mask * (0.09 + 0.03 * np.sin(r * 40.0))
        + (1.0 - ring_mask - hat_mask) * 0.12
    )
    bc[..., 0] = np.clip(val * 0.97, 0.02, 0.95)
    bc[..., 1] = np.clip(val * 0.99, 0.02, 0.96)
    bc[..., 2] = np.clip(val * 1.04, 0.02, 0.98)

    # Normal map
    gy_grad, gx_grad = np.gradient(height)
    strength = 5.5
    nx = -gx_grad * strength
    ny = -gy_grad * strength
    nz = np.ones_like(nx)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nrm = np.ones((size, size, 4), dtype=np.float32)
    nrm[..., 0] = (nx * inv_len) * 0.5 + 0.5
    nrm[..., 1] = (ny * inv_len) * 0.5 + 0.5
    nrm[..., 2] = (nz * inv_len) * 0.5 + 0.5

    # AO map: dark inside slots & hat seam
    ao = np.ones((size, size, 4), dtype=np.float32)
    ao_v = np.clip(0.92 - 0.74 * slot_depth - 0.35 * hat_ring - 0.15 * hat_mask, 0.12, 0.96)
    ao[..., 0] = ao_v
    ao[..., 1] = ao_v
    ao[..., 2] = ao_v

    return (
        make_image_from_rgba("Tex_Rotor_BC", bc, "sRGB"),
        make_image_from_rgba("Tex_Rotor_NRM", nrm, "Non-Color"),
        make_image_from_rgba("Tex_Rotor_AO", ao, "Non-Color"),
    )


def wire_pbr_textures(mat, bc_img, nrm_img, ao_img, uv_layer_name=None, normal_strength=1.0):
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")

    uv_node = None
    if uv_layer_name:
        uv_node = nt.nodes.new("ShaderNodeUVMap")
        uv_node.uv_map = uv_layer_name

    # BaseColor
    tex_bc = nt.nodes.new("ShaderNodeTexImage")
    tex_bc.image = bc_img
    if uv_node:
        nt.links.new(uv_node.outputs["UV"], tex_bc.inputs["Vector"])
    nt.links.new(tex_bc.outputs["Color"], bsdf.inputs["Base Color"])

    # Normal Map
    tex_nrm = nt.nodes.new("ShaderNodeTexImage")
    tex_nrm.image = nrm_img
    if uv_node:
        nt.links.new(uv_node.outputs["UV"], tex_nrm.inputs["Vector"])
    nrm_node = nt.nodes.new("ShaderNodeNormalMap")
    nrm_node.inputs["Strength"].default_value = normal_strength
    nt.links.new(tex_nrm.outputs["Color"], nrm_node.inputs["Color"])
    nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    # Occlusion -> glTF Material Output
    tex_ao = nt.nodes.new("ShaderNodeTexImage")
    tex_ao.image = ao_img
    if uv_node:
        nt.links.new(uv_node.outputs["UV"], tex_ao.inputs["Vector"])
    ng = bpy.data.node_groups.get("glTF Material Output")
    if ng is None:
        ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    g = nt.nodes.new("ShaderNodeGroup")
    g.node_tree = ng
    nt.links.new(tex_ao.outputs["Color"], g.inputs["Occlusion"])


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


def apply_weighted_normals(obj):
    recalc(obj)
    for p in obj.data.polygons:
        p.use_smooth = True
    mod = obj.modifiers.new("WN", "WEIGHTED_NORMAL")
    mod.keep_sharp = True
    mod.weight = 50
    apply_mods(obj)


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


def join_objs(objs, name):
    objs = [o for o in objs if o is not None]
    if not objs:
        return None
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


def add_box(name, center, size, mat, bevel=0.0, segs=1, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=segs, affect="EDGES", clamp_overlap=True)
    if any(rot):
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Euler(rot, "XYZ").to_matrix(), verts=bm.verts)
    bmesh.ops.translate(bm, vec=center, verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = link_obj(name, mesh)
    obj.data.materials.append(mat)
    for p in mesh.polygons:
        p.use_smooth = True
    return obj


def add_cyl(name, center, radius, depth, segs, mat, rot=(0, 0, 0), cap=True, radius2=None):
    bm = bmesh.new()
    r2 = radius if radius2 is None else radius2
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=segs,
                          radius1=radius, radius2=r2, depth=depth)
    if any(rot):
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Euler(rot, "XYZ").to_matrix(), verts=bm.verts)
    bmesh.ops.translate(bm, vec=center, verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = link_obj(name, mesh)
    obj.data.materials.append(mat)
    for p in mesh.polygons:
        p.use_smooth = True
    return obj


def bool_cut(target, cutter, solver="FLOAT"):
    mod = target.modifiers.new("BoolCut", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.object = cutter
    try:
        mod.solver = solver
    except Exception:
        pass
    apply_mods(target)
    bpy.data.objects.remove(cutter, do_unlink=True)


def center_pivot(obj):
    if obj is None or obj.type != "MESH":
        return
    cs = [v.co for v in obj.data.vertices]
    cx = (min(v.x for v in cs) + max(v.x for v in cs)) * 0.5
    cy = (min(v.y for v in cs) + max(v.y for v in cs)) * 0.5
    cz = (min(v.z for v in cs) + max(v.z for v in cs)) * 0.5
    obj.data.transform(Matrix.Translation((-cx, -cy, -cz)))
    obj.location = (obj.location.x + cx, obj.location.y + cy, obj.location.z + cz)


# ==============================================================================
# BLUEPRINT-MEASURED 1997-2001 HONDA PRELUDE BB6 (5th GEN) CURVES
#   Length = 4.520 m  (y in [-2.260, +2.260])
#   Width  = 1.750 m  (body half-width 0.858 m; mirrors to ±0.875 m => BBox 1.750 m)
#   Height = 1.315 m  (z in [0.000, 1.315])
#   Wheelbase = 2.585 m (front axle y = -1.2925, rear axle y = +1.2925)
# ==============================================================================
AXLE_F = -1.2925
AXLE_R = +1.2925
WHEEL_R = 0.312
WHEEL_X = 0.750

W_BODY = [
    (-2.256, 0.440), (-2.215, 0.635), (-2.125, 0.755), (-1.955, 0.822),
    (-1.695, 0.852), (-1.2925, 0.858), (-0.850, 0.850), (-0.300, 0.848),
    (+0.300, 0.852), (+0.850, 0.856), (+1.2925, 0.860), (+1.680, 0.846),
    (+1.960, 0.812), (+2.140, 0.750), (+2.220, 0.625), (+2.256, 0.470),
]

TOP_BODY = [
    (-2.256, 0.485), (-2.175, 0.595), (-2.040, 0.665), (-1.840, 0.715),
    (-1.580, 0.752), (-1.2925, 0.788), (-0.950, 0.822), (-0.750, 0.828),
    (-0.200, 0.838), (+0.450, 0.862), (+1.050, 0.898), (+1.480, 0.938),
    (+1.720, 0.956), (+1.980, 0.958), (+2.155, 0.946), (+2.225, 0.898),
    (+2.256, 0.795),
]

BELT_BODY = [
    (-2.256, 0.455), (-2.155, 0.560), (-1.970, 0.648), (-1.670, 0.712),
    (-1.2925, 0.756), (-0.850, 0.802), (-0.200, 0.824), (+0.450, 0.850),
    (+1.050, 0.885), (+1.550, 0.924), (+1.900, 0.938), (+2.140, 0.928),
    (+2.225, 0.880), (+2.256, 0.770),
]

ROCK_BODY = [
    (-2.256, 0.240), (-2.155, 0.206), (-1.900, 0.204), (-1.550, 0.202),
    (-1.2925, 0.194), (-0.900, 0.174), (0.000, 0.172), (+0.900, 0.174),
    (+1.2925, 0.194), (+1.680, 0.212), (+1.960, 0.222), (+2.155, 0.248),
    (+2.256, 0.295),
]

UNDER_Z = 0.170


def half_profile(y):
    hw = sample(W_BODY, y)
    top = sample(TOP_BODY, y)
    belt = min(sample(BELT_BODY, y), top - 0.008)
    rock = sample(ROCK_BODY, y)

    nose_f = smoothstep((-1.75 - y) / 0.506) if y < -1.75 else 0.0
    tail_f = smoothstep((y - 1.78) / 0.476) if y > 1.78 else 0.0
    end_f = max(nose_f, tail_f)

    # Crisp BB6 flat hood with subtle center power-bulge ridge
    hood_crown = 0.015 * (1.0 - smoothstep(abs(y + 1.48) / 0.76)) if y < -0.78 else 0.005
    trunk_crown = 0.007 if y > 1.55 else 0.0

    lower_tuck = lerp(0.922, 0.905, end_f)
    mid_bulge = lerp(1.006, 0.988, end_f)
    # Sharper BB6 shoulder crease below beltline (eliminates soap-bar roundness!)
    shoulder_crease = lerp(1.002, 0.985, end_f)
    shoulder_w = lerp(0.946, 0.962, end_f)
    under = max(UNDER_Z, rock - 0.010)

    return [
        (0.0, under),
        (hw * 0.55, under),
        (hw * 0.84, under + 0.008),
        (hw * lower_tuck, rock),
        (hw * lerp(0.982, 0.958, end_f), rock + lerp(0.082, 0.058, end_f)),
        (hw * mid_bulge, lerp(rock + 0.082, belt, 0.46)),
        (hw * shoulder_crease, lerp(rock + 0.082, belt, 0.86)),
        (hw * shoulder_w, belt),
        (hw * 0.83, lerp(belt, top, 0.62)),
        (hw * 0.46, top - 0.004 + hood_crown * 0.75 + trunk_crown * 0.7),
        (0.0, top + hood_crown + trunk_crown),
    ]


def build_body():
    ys = [
        -2.256, -2.230, -2.180, -2.095, -1.955, -1.780, -1.580,
        -1.420, -1.2925, -1.150, -0.950, -0.720, -0.350,
        0.000, +0.420, +0.860, +1.140, +1.2925, +1.450,
        +1.660, +1.850, +2.020, +2.150, +2.222, +2.256,
    ]
    verts, rings = [], []
    for y in ys:
        hp = half_profile(y)
        ring_pts = list(hp) + [(-x, z) for (x, z) in reversed(hp[1:-1])]
        base = len(verts)
        for x, z in ring_pts:
            verts.append((x, y, z))
        rings.append((base, len(ring_pts)))

    faces = []
    for i in range(len(rings) - 1):
        b0, n = rings[i]
        b1, _ = rings[i + 1]
        for j in range(n):
            jn = (j + 1) % n
            faces.append((b0 + j, b0 + jn, b1 + jn, b1 + j))

    # Front & rear caps
    for idx_r, y_off, flip in ((0, -0.004, True), (-1, +0.004, False)):
        br, n = rings[idx_r]
        cx = sum(verts[br + j][0] for j in range(n)) / n
        cz = sum(verts[br + j][2] for j in range(n)) / n
        ci = len(verts)
        verts.append((cx, ys[idx_r] + y_off, cz))
        for j in range(n):
            jn = (j + 1) % n
            faces.append((br + jn, br + j, ci) if flip else (br + j, br + jn, ci))

    body = mesh_from_py("Prelude_Body", verts, faces, MAT["paint"], smooth=True)
    recalc(body)
    sub = body.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    apply_mods(body)
    return body


# ==============================================================================
# REAL 3D CARVED PANEL LINES (Physical recessed 3D grooves on Prelude_Body!)
# ==============================================================================
def make_seam_tube_strip(bvh, pts, half_w=0.0042, depth_in=0.009, depth_out=0.008):
    # Project polyline points onto body surface via BVH, build watertight rectangular-tube cutter
    surf_pts = []
    surf_nrms = []
    for p in pts:
        loc, nrm, _, _ = bvh.find_nearest(Vector(p))
        if loc is not None:
            surf_pts.append(loc)
            surf_nrms.append(nrm.normalized())

    if len(surf_pts) < 2:
        return [], []

    vs, fs = [], []
    n_pts = len(surf_pts)
    for i in range(n_pts):
        p = surf_pts[i]
        n = surf_nrms[i]
        if i == 0:
            t = (surf_pts[1] - surf_pts[0]).normalized()
        elif i == n_pts - 1:
            t = (surf_pts[-1] - surf_pts[-2]).normalized()
        else:
            t = (surf_pts[i + 1] - surf_pts[i - 1]).normalized()
        b = n.cross(t)
        if b.length < 1e-6:
            b = Vector((1, 0, 0))
        else:
            b.normalize()

        # 4 corners of rectangular cross-section: outer-left, outer-right, inner-right, inner-left
        p_out = p + n * depth_out
        p_in = p - n * depth_in
        vs.append(p_out - b * half_w)
        vs.append(p_out + b * half_w)
        vs.append(p_in + b * half_w)
        vs.append(p_in - b * half_w)

    for i in range(n_pts - 1):
        a = i * 4
        b = (i + 1) * 4
        for k in range(4):
            kn = (k + 1) % 4
            fs.append((a + k, a + kn, b + kn, b + k))
    # End caps
    fs.append((0, 3, 2, 1))
    last = (n_pts - 1) * 4
    fs.append((last, last + 1, last + 2, last + 3))
    return vs, fs


def carve_3d_panel_lines(body):
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(body, depsgraph)

    cutters = []

    def add_seam_curve(name, pts, half_w=0.0040, depth_in=0.009):
        vs, fs = make_seam_tube_strip(bvh, pts, half_w=half_w, depth_in=depth_in)
        if vs:
            o = mesh_from_py(name, vs, fs, MAT["seam"], smooth=False)
            recalc(o)
            cutters.append(o)

    # 1. Long BB6 Hood longitudinal seams (L & R) from headlight inner corner to A-pillar cowl
    for sx in (-1, 1):
        hood_pts = []
        for i in range(12):
            t = i / 11.0
            y = lerp(-2.17, -0.84, t)
            x = sx * lerp(0.36, 0.65, smoothstep(t))
            z = sample(TOP_BODY, y) + 0.03
            hood_pts.append((x, y, z))
        add_seam_curve(f"Seam_Hood_{sx}", hood_pts, half_w=0.0042)

    # 2. Hood front leading edge seam above upper grille
    hood_front = []
    for i in range(9):
        t = i / 8.0
        x = lerp(-0.36, +0.36, t)
        y = -2.185 + 0.015 * (x * x)
        z = sample(TOP_BODY, y) + 0.02
        hood_front.append((x, y, z))
    add_seam_curve("Seam_HoodFront", hood_front, half_w=0.0042)

    # 3. Long 2-Door Coupe Shutlines (Front door edge, Rear door edge, Lower door seam)
    for sx in (-1, 1):
        # Front door shutline (behind front wheel arch, y = -0.80)
        fd_pts = []
        for i in range(8):
            t = i / 7.0
            z = lerp(0.215, 0.810, t)
            y = -0.80 + 0.025 * smoothstep(t)
            fd_pts.append((sx * 0.90, y, z))
        add_seam_curve(f"Seam_DoorF_{sx}", fd_pts, half_w=0.0042)

        # Rear door shutline (long coupe door, y = +0.58)
        rd_pts = []
        for i in range(8):
            t = i / 7.0
            z = lerp(0.215, 0.865, t)
            y = +0.58 - 0.030 * smoothstep(t)
            rd_pts.append((sx * 0.90, y, z))
        add_seam_curve(f"Seam_DoorR_{sx}", rd_pts, half_w=0.0042)

        # Lower door sill seam connecting front & rear door shutlines
        ds_pts = []
        for i in range(9):
            t = i / 8.0
            y = lerp(-0.80, +0.58, t)
            ds_pts.append((sx * 0.90, y, 0.232))
        add_seam_curve(f"Seam_DoorLow_{sx}", ds_pts, half_w=0.0038)

        # Front bumper-to-fender seam (wheel arch to headlight outer corner)
        fb_pts = []
        for i in range(6):
            t = i / 5.0
            y = lerp(-1.60, -2.02, t)
            z = lerp(0.455, 0.505, t)
            fb_pts.append((sx * 0.90, y, z))
        add_seam_curve(f"Seam_BumperF_{sx}", fb_pts, half_w=0.0038)

        # Rear bumper-to-quarter seam (authentic horizontal BB6 seam from arch to rear corner)
        rb_pts = []
        for i in range(6):
            t = i / 5.0
            y = lerp(+1.62, +2.16, t)
            z = lerp(0.545, 0.565, t)
            rb_pts.append((sx * 0.90, y, z))
        add_seam_curve(f"Seam_BumperR_{sx}", rb_pts, half_w=0.0038)

        # Trunk lid side seam (rear window corner -> taillight inner edge -> rear fascia)
        tr_pts = []
        for i in range(7):
            t = i / 6.0
            y = lerp(+1.66, +2.18, t)
            x = sx * lerp(0.62, 0.34, t * 0.45)
            z = sample(TOP_BODY, y) + 0.03
            tr_pts.append((x, y, z))
        add_seam_curve(f"Seam_TrunkSide_{sx}", tr_pts, half_w=0.0040)

    # 4. Rear bumper horizontal trunk shutline across rear panel (z = 0.65)
    tr_rear = []
    for i in range(9):
        t = i / 8.0
        x = lerp(-0.56, +0.56, t)
        tr_rear.append((x, +2.30, 0.655))
    add_seam_curve("Seam_TrunkRear", tr_rear, half_w=0.0040)

    # 5. Fuel filler flap on left rear quarter panel (y = +1.36, z = 0.76)
    fuel_pts = [
        (-0.90, +1.29, 0.71), (-0.90, +1.43, 0.71),
        (-0.90, +1.43, 0.81), (-0.90, +1.29, 0.81),
        (-0.90, +1.29, 0.71),
    ]
    add_seam_curve("Seam_FuelFlap", fuel_pts, half_w=0.0032, depth_in=0.007)

    # Apply all seam cutters cleanly in ONE boolean difference (automatically assigns MAT["seam"] inside grooves!)
    if cutters:
        seam_cutter = join_objs(cutters, "AllSeamCutters")
        bool_cut(body, seam_cutter, solver="FLOAT")


def make_upper_arch_liner(name, cx, cy, cz, r, width, segs=16):
    vs, fs = [], []
    hw = width * 0.5
    for i in range(segs + 1):
        ang = -0.15 + (math.pi + 0.30) * i / segs
        yy = cy + r * math.cos(ang)
        zz = max(0.20, cz + r * math.sin(ang))
        vs.append((cx - hw, yy, zz))
        vs.append((cx + hw, yy, zz))
    for i in range(segs):
        a = 2 * i
        fs.append((a, a + 1, a + 3, a + 2))
    side = -1 if cx < 0 else 1
    bx = cx - side * hw
    c_idx = len(vs)
    vs.append((bx, cy, max(0.22, cz + 0.02)))
    for i in range(segs):
        p0 = 2 * i + (0 if side > 0 else 1)
        p1 = 2 * (i + 1) + (0 if side > 0 else 1)
        fs.append((p0, p1, c_idx) if side > 0 else (p1, p0, c_idx))
    o = mesh_from_py(name, vs, fs, MAT["trim"], smooth=True)
    recalc(o)
    return o


def make_arch_flare_lip(name, side, cy, cz, r_in, r_out, x_outer, segs=14):
    # Real 3D sculpted fender wheel-arch lip hugging the body arch (reads crisply in Clay & Paint!)
    vs, fs = [], []
    for i in range(segs + 1):
        ang = -0.10 + (math.pi + 0.20) * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        y_in = cy + r_in * ca
        z_in = max(0.195, cz + r_in * sa)
        y_out = cy + r_out * ca
        z_out = max(0.195, cz + r_out * sa)
        # 4-point cross-section around the arch lip: inner-back, inner-front, outer-front, outer-back
        vs.append((side * (x_outer - 0.032), y_in, z_in))
        vs.append((side * (x_outer + 0.008), y_in, z_in))
        vs.append((side * (x_outer + 0.004), y_out, z_out))
        vs.append((side * (x_outer - 0.022), y_out, z_out))
    for i in range(segs):
        a = i * 4
        b = (i + 1) * 4
        for k in range(4):
            kn = (k + 1) % 4
            fs.append((a + k, a + kn, b + kn, b + k) if side > 0 else (a + kn, a + k, b + k, b + kn))
    o = mesh_from_py(name, vs, fs, MAT["paint"], smooth=True)
    recalc(o)
    return o


def apply_class_a_normals(body, clean_guide):
    # Industry-standard GT7/FH5 Class-A normal transfer: outer paint vertices inherit glass-smooth
    # normals from the uncut guide body, while recessed 3D groove walls keep crisp sharp 90-deg edges!
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bvh_clean = BVHTree.FromObject(clean_guide, depsgraph)

    vg = body.vertex_groups.new(name="OuterPaint")
    outer_indices = []
    for v in body.data.vertices:
        loc, _, _, dist = bvh_clean.find_nearest(v.co)
        if loc is not None and dist < 0.0022:
            outer_indices.append(v.index)
    if outer_indices:
        vg.add(outer_indices, 1.0, "REPLACE")

    for p in body.data.polygons:
        p.use_smooth = True

    dt = body.modifiers.new("ClassANormals", "DATA_TRANSFER")
    dt.object = clean_guide
    dt.use_loop_data = True
    dt.data_types_loops = {"CUSTOM_NORMAL"}
    dt.loop_mapping = "POLYINTERP_NEAREST"
    dt.vertex_group = "OuterPaint"
    apply_mods(body)
    bpy.data.objects.remove(clean_guide, do_unlink=True)


def cut_arches_and_openings(body):
    # Duplicate clean uncut body as Class-A normal guide BEFORE boolean cuts!
    clean_guide = body.copy()
    clean_guide.data = body.data.copy()
    clean_guide.name = "Prelude_Body_CleanGuide"
    scene.collection.objects.link(clean_guide)
    liners = []
    flares = []
    arch_r = WHEEL_R + 0.038
    for ay in (AXLE_F, AXLE_R):
        for sx in (-1, 1):
            cutter = add_cyl("ArchCut", (sx * 0.72, ay, WHEEL_R + 0.006),
                             arch_r, 0.54, 24, MAT["trim"], rot=(0, math.radians(90), 0))
            bool_cut(body, cutter)
            liners.append(make_upper_arch_liner(f"Liner_{sx}_{ay:.1f}", sx * 0.71, ay, WHEEL_R + 0.006, arch_r - 0.006, 0.28))
            flares.append(make_arch_flare_lip(f"Flare_{sx}_{ay:.1f}", sx, ay, WHEEL_R + 0.006, arch_r - 0.002, arch_r + 0.028, 0.854))
    join_objs(liners, "Prelude_WheelLiners")
    fl = join_objs(flares, "Prelude_ArchLips")
    apply_weighted_normals(fl)

    # Cabin tub cutout
    cabin_cut = add_box("CabinCut", (0.0, +0.18, 0.96), (1.28, 1.84, 0.42), MAT["trim"], bevel=0.05, segs=1)
    bool_cut(body, cabin_cut)

    # Deep front lower bumper intake + narrow BB6 upper grille
    bool_cut(body, add_box("LowerGrilleCut", (0.0, -2.23, 0.295), (1.06, 0.20, 0.125), MAT["trim"], bevel=0.016, segs=1))
    bool_cut(body, add_box("UpperGrilleCut", (0.0, -2.21, 0.505), (0.64, 0.18, 0.068), MAT["trim"], bevel=0.012, segs=1))

    # Deep iconic LARGE rectangular-trapezoidal BB6 Headlight pockets + Bumper Signal/Fog pockets + Wide Taillight pockets
    for sx in (-1, 1):
        # LARGE BB6 Headlight pocket flush inside upper front fascia/fender contour!
        bool_cut(body, add_box(f"HLCut_{sx}", (sx * 0.525, -2.150, 0.522), (0.365, 0.300, 0.124),
                               MAT["lamp_house"], bevel=0.012, segs=1,
                               rot=(math.radians(10), math.radians(sx * 4), math.radians(+sx * 20))))
        # Separate bumper signal / fog light pocket flush in lower front bumper flanks
        bool_cut(body, add_box(f"FogCut_{sx}", (sx * 0.615, -2.125, 0.302), (0.190, 0.150, 0.054),
                               MAT["lamp_house"], bevel=0.006, segs=1,
                               rot=(0, 0, math.radians(+sx * 20))))
        # WIDE iconic BB6 rectangular Taillight pocket
        bool_cut(body, add_box(f"TLCut_{sx}", (sx * 0.505, +2.200, 0.805), (0.430, 0.220, 0.132),
                               MAT["lamp_house"], bevel=0.012, segs=1,
                               rot=(math.radians(-4), 0, math.radians(-sx * 16))))

    # Rear blank license plate recess
    bool_cut(body, add_box("PlateCut", (0.0, +2.255, 0.535), (0.38, 0.10, 0.155), MAT["trim"], bevel=0.012, segs=1))

    # Carve ALL real 3D physical panel lines into the body!
    carve_3d_panel_lines(body)
    apply_weighted_normals(body)
    apply_class_a_normals(body, clean_guide)


# ==============================================================================
# SEAMLESS FLUSH 2-DOOR BB6 COUPE GREENHOUSE (Real 3D Stepped Window Frames!)
# ==============================================================================
def build_greenhouse():
    WS = [
        (-0.88, 0.812, 0.735, 0.052, 0.022),
        (-0.62, 0.962, 0.680, 0.045, 0.022),
        (-0.32, 1.118, 0.616, 0.036, 0.022),
        (-0.02, 1.242, 0.552, 0.026, 0.022),
    ]
    ROOF = [
        (-0.02, 1.242, 0.552, 0.026, 0.022),
        (+0.20, 1.292, 0.548, 0.018, 0.022),
        (+0.44, 1.315, 0.545, 0.012, 0.022),
        (+0.68, 1.300, 0.540, 0.004, 0.022),
        (+0.86, 1.268, 0.532, -0.020, 0.022),
    ]
    RW = [
        (+0.86, 1.268, 0.532, -0.020, 0.022),
        (+1.14, 1.178, 0.592, -0.034, 0.022),
        (+1.42, 1.068, 0.650, -0.044, 0.022),
        (+1.68, 0.952, 0.695, -0.048, 0.020),
    ]

    def eval_pt(row, u):
        y, zc, hw, cy, cz = row
        return (u * hw, y + cy * (u * u), zc - cz * (u * u))

    def make_patch(name, rows, u_min, u_max, cols, mat, solidify=0.0):
        vs, fs = [], []
        for r in rows:
            for j in range(cols + 1):
                u = lerp(u_min, u_max, j / cols)
                vs.append(eval_pt(r, u))
        nr = len(rows)
        nc = cols + 1
        for i in range(nr - 1):
            for j in range(cols):
                a = i * nc + j
                b = (i + 1) * nc + j
                fs.append((a, a + 1, b + 1, b))
        o = mesh_from_py(name, vs, fs, mat, smooth=True)
        recalc(o)
        if abs(solidify) > 1e-6:
            sol = o.modifiers.new("Sol", "SOLIDIFY")
            sol.thickness = abs(solidify)
            sol.offset = -1.0 if solidify < 0 else 1.0
            apply_mods(o)
            recalc(o)
        return o

    # 1. Painted Roof Panel
    roof = make_patch("Prelude_Roof", ROOF, -0.97, +0.97, 8, MAT["paint"], solidify=-0.022)
    apply_weighted_normals(roof)

    # 2. Curved Flush Glass (Windshield, Rear Glass, Side Windows)
    glass_parts = [
        make_patch("Windshield", WS, -0.91, +0.91, 8, MAT["glass"]),
        make_patch("RearGlass", RW, -0.89, +0.89, 8, MAT["glass"]),
    ]

    side_ys = [-0.66, -0.34, -0.02, +0.26, +0.52, +0.78, +1.06, +1.36]
    def side_top_pt(y, sx):
        if y <= -0.02:
            t = (y - (-0.88)) / (-0.02 - (-0.88))
            idx = min(2, int(t * 3))
            lt = max(0.0, min(1.0, t * 3 - idx))
            p0 = eval_pt(WS[idx], sx * 0.96)
            p1 = eval_pt(WS[idx + 1], sx * 0.96)
            return tuple(lerp(p0[k], p1[k], lt) for k in range(3))
        elif y <= +0.86:
            t = (y - (-0.02)) / (0.86 - (-0.02))
            idx = min(3, int(t * 4))
            lt = max(0.0, min(1.0, t * 4 - idx))
            p0 = eval_pt(ROOF[idx], sx * 0.96)
            p1 = eval_pt(ROOF[idx + 1], sx * 0.96)
            return tuple(lerp(p0[k], p1[k], lt) for k in range(3))
        else:
            t = (y - 0.86) / (1.68 - 0.86)
            idx = min(2, int(t * 3))
            lt = max(0.0, min(1.0, t * 3 - idx))
            p0 = eval_pt(RW[idx], sx * 0.96)
            p1 = eval_pt(RW[idx + 1], sx * 0.96)
            return tuple(lerp(p0[k], p1[k], lt) for k in range(3))

    for sx in (-1, 1):
        vs, fs = [], []
        for y in side_ys:
            tx, ty, tz = side_top_pt(y, sx)
            bz = sample(BELT_BODY, y) - 0.008
            bx = sx * (sample(W_BODY, y) * 0.935)
            mx = lerp(bx, tx, 0.5) + sx * 0.014
            mz = lerp(bz, tz, 0.5)
            vs.extend([(bx, y, bz), (mx, y, mz), (tx, ty, tz)])
        for i in range(len(side_ys) - 1):
            a = i * 3
            b = (i + 1) * 3
            if sx > 0:
                fs.append((a, b, b + 1, a + 1))
                fs.append((a + 1, b + 1, b + 2, a + 2))
            else:
                fs.append((a, a + 1, b + 1, b))
                fs.append((a + 1, a + 2, b + 2, b + 1))
        sg = mesh_from_py(f"SideGlass_{sx}", vs, fs, MAT["glass"], smooth=True)
        recalc(sg)
        glass_parts.append(sg)

    join_objs(glass_parts, "Prelude_Glass")

    # 3. Real 3D Stepped Window Frames, A/B/C Pillars, Beltline Molding & Roof Rails!
    pillars = []
    # Top windshield & rear glass header moldings (crisp 3D stepped trim)
    pillars.append(make_patch("WS_TopTrim", [WS[-1], ROOF[0]], -0.98, +0.98, 6, MAT["blackgloss"], solidify=+0.014))
    pillars.append(make_patch("WS_BotCowl", [(-0.92, 0.798, 0.745, 0.052, 0.022), WS[0]], -0.98, +0.98, 6, MAT["trim"], solidify=+0.016))
    pillars.append(make_patch("RW_TopTrim", [ROOF[-1], RW[0]], -0.98, +0.98, 6, MAT["blackgloss"], solidify=+0.014))

    for sx in (-1, 1):
        # 3D Stepped A-pillar (painted outer + black inner window frame)
        u0, u1 = (0.91, 1.02) if sx > 0 else (-1.02, -0.91)
        pillars.append(make_patch(f"APillar_{sx}", WS, u0, u1, 2, MAT["paint"], solidify=-0.026))
        u0b, u1b = (0.88, 0.93) if sx > 0 else (-0.93, -0.88)
        pillars.append(make_patch(f"WS_Frame_{sx}", WS, u0b, u1b, 1, MAT["blackgloss"], solidify=+0.012))

        # 3D Stepped C-pillar (painted outer + black inner window frame)
        u0c, u1c = (0.88, 1.04) if sx > 0 else (-1.04, -0.88)
        pillars.append(make_patch(f"CPillar_{sx}", RW, u0c, u1c, 2, MAT["paint"], solidify=-0.032))
        u0r, u1r = (0.85, 0.90) if sx > 0 else (-0.90, -0.85)
        pillars.append(make_patch(f"RW_Frame_{sx}", RW, u0r, u1r, 1, MAT["blackgloss"], solidify=+0.012))

        # Crisp 3D recessed B-pillar vertical divider
        bp_vs, bp_fs = [], []
        for dy in (-0.038, +0.038):
            y = +0.52 + dy
            tx, ty, tz = side_top_pt(y, sx)
            bz = sample(BELT_BODY, y) - 0.005
            bx = sx * (sample(W_BODY, y) * 0.940)
            bp_vs.extend([(bx + sx * 0.006, y, bz), (tx + sx * 0.006, ty, tz)])
        bp_fs.append((0, 2, 3, 1) if sx > 0 else (0, 1, 3, 2))
        bp = mesh_from_py(f"BPillar_{sx}", bp_vs, bp_fs, MAT["blackgloss"], smooth=False)
        sol = bp.modifiers.new("Sol", "SOLIDIFY")
        sol.thickness = 0.014
        apply_mods(bp)
        recalc(bp)
        pillars.append(bp)

        # Crisp 3D Side Window Beltline Weatherstrip Molding (runs along bottom of side glass)
        ws_vs, ws_fs = [], []
        for i, y in enumerate(side_ys):
            bz = sample(BELT_BODY, y)
            bx = sx * (sample(W_BODY, y) * 0.945)
            ws_vs.extend([
                (bx - sx * 0.006, y, bz - 0.012),
                (bx + sx * 0.010, y, bz - 0.010),
                (bx + sx * 0.010, y, bz + 0.010),
                (bx - sx * 0.006, y, bz + 0.012),
            ])
        for i in range(len(side_ys) - 1):
            a = i * 4
            b = (i + 1) * 4
            for k in range(4):
                kn = (k + 1) % 4
                ws_fs.append((a + k, a + kn, b + kn, b + k) if sx > 0 else (a + kn, a + k, b + k, b + kn))
        wstrip = mesh_from_py(f"BeltMold_{sx}", ws_vs, ws_fs, MAT["blackgloss"], smooth=True)
        recalc(wstrip)
        pillars.append(wstrip)

        # 3D Stepped black roof-rail weatherstrip
        ru0, ru1 = (0.96, 1.02) if sx > 0 else (-1.02, -0.96)
        pillars.append(make_patch(f"Rail_{sx}", ROOF, ru0, ru1, 2, MAT["blackgloss"], solidify=-0.014))

    pil_obj = join_objs(pillars, "Prelude_Pillars")
    apply_weighted_normals(pil_obj)


# ==============================================================================
# ICONIC LARGE BB6 HEADLIGHTS, WIDE TAILLIGHTS, BRAKELIGHTS (Mandatory Nodes!)
# ==============================================================================
def build_lights():
    # 1. HEADLIGHTS ("Headlights"): Iconic LARGE rectangular-trapezoidal BB6 lamps!
    #    Deep dark metallic housing + crisp outer bezel + TWIN large chrome projector bowls +
    #    amber outer corner blinker + separate bumper signal/fog lamps + glossy cover glass (0 transmission!)
    hl_parts = []
    for sx in (-1, 1):
        rot_hl = (math.radians(10), math.radians(sx * 4), math.radians(+sx * 20))
        R_mat = Euler(rot_hl, "XYZ").to_matrix()
        base_c = Vector((sx * 0.525, -2.120, 0.522))

        def loc_off(dx, dy, dz):
            return base_c + R_mat @ Vector((sx * dx, dy, dz))

        # Deep dark reflector housing backing (100% flush inside fender/fascia pocket!)
        hl_parts.append(add_box(f"HL_House_{sx}", loc_off(0.0, +0.018, 0.0), (0.346, 0.072, 0.118),
                                MAT["lamp_house"], bevel=0.008, segs=1, rot=rot_hl))
        # Crisp 3D outer housing bezel frame flush with pocket rim
        hl_parts.append(add_box(f"HL_BezT_{sx}", loc_off(0.0, -0.024, +0.055), (0.354, 0.044, 0.013),
                                MAT["blackgloss"], bevel=0.003, segs=1, rot=rot_hl))
        hl_parts.append(add_box(f"HL_BezB_{sx}", loc_off(0.0, -0.024, -0.055), (0.354, 0.044, 0.013),
                                MAT["blackgloss"], bevel=0.003, segs=1, rot=rot_hl))
        hl_parts.append(add_box(f"HL_BezIn_{sx}", loc_off(-0.172, -0.024, 0.0), (0.015, 0.044, 0.118),
                                MAT["blackgloss"], bevel=0.003, segs=1, rot=rot_hl))
        hl_parts.append(add_box(f"HL_BezOut_{sx}", loc_off(+0.172, -0.024, 0.0), (0.015, 0.044, 0.118),
                                MAT["blackgloss"], bevel=0.003, segs=1, rot=rot_hl))

        # TWIN LARGE CHROME PROJECTOR BOWLS + GLOWING LENSES
        hl_parts.append(add_cyl(f"HL_BowlOut_{sx}", loc_off(+0.022, -0.008, 0.0), 0.044, 0.036, 14,
                                MAT["chrome"], rot=(math.radians(90) + rot_hl[0], rot_hl[1], rot_hl[2]), radius2=0.028))
        hl_parts.append(add_cyl(f"HL_EmitOut_{sx}", loc_off(+0.022, -0.020, 0.0), 0.030, 0.016, 12,
                                MAT["head_emit"], rot=(math.radians(90) + rot_hl[0], rot_hl[1], rot_hl[2])))
        hl_parts.append(add_cyl(f"HL_BowlIn_{sx}", loc_off(-0.084, -0.008, 0.0), 0.038, 0.034, 14,
                                MAT["chrome"], rot=(math.radians(90) + rot_hl[0], rot_hl[1], rot_hl[2]), radius2=0.024))
        hl_parts.append(add_cyl(f"HL_EmitIn_{sx}", loc_off(-0.084, -0.020, 0.0), 0.026, 0.014, 12,
                                MAT["head_emit"], rot=(math.radians(90) + rot_hl[0], rot_hl[1], rot_hl[2])))

        # AMBER CORNER TURN-SIGNAL REFLECTOR (outer edge of BB6 headlight!)
        hl_parts.append(add_box(f"HL_Amber_{sx}", loc_off(+0.126, -0.010, 0.0), (0.068, 0.030, 0.094),
                                MAT["amber"], bevel=0.007, segs=1, rot=rot_hl))

        # Crystal-clear glossy cover glass recessed cleanly inside bezel!
        hl_parts.append(add_box(f"HL_Lens_{sx}", loc_off(0.0, -0.036, 0.0), (0.340, 0.012, 0.104),
                                MAT["head_lens"], bevel=0.005, segs=1, rot=rot_hl))

        # Distinct BB6 Front Bumper Signal + Fog Lamp Unit (100% flush recessed in lower bumper!)
        rot_fg = (0.0, 0.0, math.radians(+sx * 20))
        R_fg = Euler(rot_fg, "XYZ").to_matrix()
        fg_c = Vector((sx * 0.615, -2.125, 0.302))
        hl_parts.append(add_box(f"Fog_House_{sx}", fg_c + R_fg @ Vector((0, +0.016, 0)), (0.180, 0.044, 0.048),
                                MAT["lamp_house"], bevel=0.005, segs=1, rot=rot_fg))
        hl_parts.append(add_box(f"Fog_Amber_{sx}", fg_c + R_fg @ Vector((sx * 0.042, -0.002, 0)), (0.072, 0.020, 0.036),
                                MAT["amber"], bevel=0.004, segs=1, rot=rot_fg))
        hl_parts.append(add_box(f"Fog_Clear_{sx}", fg_c + R_fg @ Vector((-sx * 0.040, -0.002, 0)), (0.076, 0.020, 0.036),
                                MAT["head_emit"], bevel=0.004, segs=1, rot=rot_fg))
        hl_parts.append(add_box(f"Fog_Lens_{sx}", fg_c + R_fg @ Vector((0, -0.014, 0)), (0.174, 0.008, 0.040),
                                MAT["head_lens"], bevel=0.003, segs=1, rot=rot_fg))
    hl = join_objs(hl_parts, "Headlights")

    # 2. TAILLIGHTS ("Taillights"): Wide iconic BB6 rectangular tail lamps!
    tl_parts = []
    for sx in (-1, 1):
        rot_tl = (math.radians(-4), 0, math.radians(-sx * 16))
        R_tl = Euler(rot_tl, "XYZ").to_matrix()
        tl_c = Vector((sx * 0.505, +2.168, 0.805))

        def tl_off(dx, dy, dz):
            return tl_c + R_tl @ Vector((sx * dx, dy, dz))

        # Deep housing + crisp outer frame
        tl_parts.append(add_box(f"TL_Frame_{sx}", tl_off(0.0, -0.006, 0.0), (0.422, 0.076, 0.126),
                                MAT["blackgloss"], bevel=0.010, segs=1, rot=rot_tl))
        # Upper red tail light chamber
        tl_parts.append(add_box(f"TL_Red_{sx}", tl_off(0.0, +0.020, +0.024), (0.402, 0.032, 0.062),
                                MAT["tail"], bevel=0.006, segs=1, rot=rot_tl))
        # Crisp chrome horizontal divider bar
        tl_parts.append(add_box(f"TL_Div_{sx}", tl_off(0.0, +0.026, -0.010), (0.404, 0.020, 0.008),
                                MAT["chrome"], rot=rot_tl))
        # Lower inner white reverse strip + lower outer amber turn signal!
        tl_parts.append(add_box(f"TL_Rev_{sx}", tl_off(-0.072, +0.020, -0.034), (0.245, 0.030, 0.038),
                                MAT["reverse"], bevel=0.005, segs=1, rot=rot_tl))
        tl_parts.append(add_box(f"TL_Amb_{sx}", tl_off(+0.128, +0.020, -0.034), (0.135, 0.030, 0.038),
                                MAT["amber"], bevel=0.005, segs=1, rot=rot_tl))
        # Glossy cover glass (0 transmission!)
        tl_parts.append(add_box(f"TL_Lens_{sx}", tl_off(0.0, +0.038, 0.0), (0.412, 0.012, 0.116),
                                MAT["head_lens"], bevel=0.006, segs=1, rot=rot_tl))
    tl = join_objs(tl_parts, "Taillights")

    # 3. BRAKELIGHTS ("Brakelights"): inner glowing brake modules + flush high-mount 3rd brake light
    bl_parts = []
    for sx in (-1, 1):
        rot_tl = (math.radians(-4), 0, math.radians(-sx * 16))
        R_tl = Euler(rot_tl, "XYZ").to_matrix()
        tl_c = Vector((sx * 0.505, +2.168, 0.805))
        bl_parts.append(add_box(f"BL_Mod_{sx}", tl_c + R_tl @ Vector((-sx * 0.055, +0.028, +0.024)),
                                (0.210, 0.024, 0.050), MAT["brake"], bevel=0.006, segs=1, rot=rot_tl))
    bl_parts.append(add_box("BL_Center", (0.0, +1.740, 0.962), (0.280, 0.036, 0.022),
                            MAT["brake"], bevel=0.005, segs=1))
    bl = join_objs(bl_parts, "Brakelights")
    return hl, tl, bl


# ==============================================================================
# 3D HONEYCOMB GRILLES, SHARP FRONT LIP, MIRRORS, SPOILER, TWIN EXHAUST
# ==============================================================================
def make_uv_plane_box(name, center, size, mat, uv_scale=(3.0, 1.0)):
    # Box with clean planar front-facing UVs so 512x512 Honeycomb PBR maps razor-sharp!
    obj = add_box(name, center, size, mat, bevel=0.0, segs=1)
    mesh = obj.data
    uv_layer = mesh.uv_layers.new(name="UVMap")
    cx, cy, cz = center
    sx, sy, sz = size
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            u = ((v.x - (cx - sx * 0.5)) / max(sx, 1e-5)) * uv_scale[0]
            w = ((v.z - (cz - sz * 0.5)) / max(sz, 1e-5)) * uv_scale[1]
            uv_layer.data[li].uv = (u, w)
    return obj


def build_details():
    # 1. Dedicated 512x512 Honeycomb PBR Grille Backing Mesh (keeps its own clean UVs!)
    hc_parts = [
        make_uv_plane_box("UpperGrilleHC", (0.0, -2.192, 0.505), (0.61, 0.018, 0.058), MAT["honeycomb"], uv_scale=(3.2, 0.45)),
        make_uv_plane_box("LowerGrilleHC", (0.0, -2.198, 0.295), (1.03, 0.018, 0.114), MAT["honeycomb"], uv_scale=(5.2, 0.85)),
    ]
    join_objs(hc_parts, "Prelude_GrilleMesh")

    # 2. Real 3D Grille Perimeter Bezels, 3D Cross-Bars & Sharp Front Chin Splitter (crisp in Clay!)
    grilles = [
        # Upper grille 3D bezel frame + center slat + vertical fins
        add_box("UG_Top", (0.0, -2.212, 0.536), (0.64, 0.055, 0.012), MAT["blackgloss"], bevel=0.003, segs=1),
        add_box("UG_Bot", (0.0, -2.212, 0.474), (0.64, 0.055, 0.012), MAT["blackgloss"], bevel=0.003, segs=1),
        add_box("UG_Slat", (0.0, -2.208, 0.505), (0.61, 0.022, 0.010), MAT["blackgloss"], bevel=0.002, segs=1),
        # Lower grille 3D bezel frame + 3D horizontal slats + vertical ribs (reads super crisp in Clay!)
        add_box("LG_Top", (0.0, -2.215, 0.355), (1.06, 0.062, 0.014), MAT["blackgloss"], bevel=0.004, segs=1),
        add_box("LG_Bot", (0.0, -2.215, 0.235), (1.06, 0.062, 0.014), MAT["blackgloss"], bevel=0.004, segs=1),
        add_box("LG_Bar1", (0.0, -2.210, 0.315), (1.03, 0.024, 0.009), MAT["blackgloss"]),
        add_box("LG_Bar2", (0.0, -2.210, 0.275), (1.03, 0.024, 0.009), MAT["blackgloss"]),
    ]
    for vx in (-0.36, -0.18, 0.0, +0.18, +0.36):
        grilles.append(add_box(f"LG_Rib_{vx:.2f}", (vx, -2.208, 0.295), (0.010, 0.024, 0.114), MAT["blackgloss"]))
    for vx in (-0.18, 0.0, +0.18):
        grilles.append(add_box(f"UG_Rib_{vx:.2f}", (vx, -2.206, 0.505), (0.009, 0.020, 0.056), MAT["blackgloss"]))

    # Sharp Sporty Front Chin Lip / Splitter + Side Winglets
    grilles.extend([
        add_box("FrontLipMain", (0.0, -2.148, 0.194), (1.46, 0.220, 0.022), MAT["blackgloss"], bevel=0.007, segs=1),
        add_box("FrontLipEdge", (0.0, -2.242, 0.186), (1.36, 0.048, 0.014), MAT["blackgloss"], bevel=0.004, segs=1),
        add_box("FrontLipWingL", (-0.72, -2.085, 0.205), (0.026, 0.160, 0.042), MAT["blackgloss"], bevel=0.005, segs=1),
        add_box("FrontLipWingR", (+0.72, -2.085, 0.205), (0.026, 0.160, 0.042), MAT["blackgloss"], bevel=0.005, segs=1),
    ])
    join_objs(grilles, "Prelude_FrontGrille")

    # Aerodynamic Side Mirrors (outer tip at ±0.875 m => exact 1.750 m width!)
    mirrors = []
    for sx in (-1, 1):
        mirrors.append(add_box(f"MirStalk_{sx}", (sx * 0.790, -0.585, 0.842), (0.072, 0.052, 0.036),
                               MAT["blackgloss"], bevel=0.008, segs=1))
        mirrors.append(add_box(f"MirCap_{sx}", (sx * 0.830, -0.562, 0.858), (0.088, 0.112, 0.074),
                               MAT["paint"], bevel=0.022, segs=2, rot=(0, 0, math.radians(-sx * 12))))
        mirrors.append(add_box(f"MirGlass_{sx}", (sx * 0.828, -0.510, 0.858), (0.074, 0.010, 0.056),
                               MAT["alloy"], bevel=0.003, segs=1, rot=(0, 0, math.radians(-sx * 12))))
    join_objs(mirrors, "Prelude_Mirrors")

    # Flush Door Handles + Sculpted Side Skirts + Crisp Body-Side Molding
    side_trim = []
    for sx in (-1, 1):
        side_trim.append(add_box(f"HandleBezel_{sx}", (sx * 0.850, +0.28, 0.768), (0.018, 0.148, 0.048),
                                 MAT["blackgloss"], bevel=0.006, segs=1))
        side_trim.append(add_box(f"HandlePull_{sx}", (sx * 0.858, +0.28, 0.768), (0.016, 0.118, 0.026),
                                 MAT["paint"], bevel=0.006, segs=1))
        side_trim.append(add_box(f"SideSkirt_{sx}", (sx * 0.832, 0.0, 0.184), (0.068, 1.86, 0.046),
                                 MAT["paint"], bevel=0.010, segs=1))
        side_trim.append(add_box(f"SideSkirtLip_{sx}", (sx * 0.846, 0.0, 0.168), (0.042, 1.84, 0.014),
                                 MAT["blackgloss"], bevel=0.004, segs=1))
    join_objs(side_trim, "Prelude_SideTrim")

    # Sleek OEM BB6 Low Rear Trunk Wing
    wing_parts = [
        add_box("WingBlade", (0.0, +2.065, 0.996), (1.36, 0.148, 0.022), MAT["paint"], bevel=0.008, segs=1,
                rot=(math.radians(-4), 0, 0)),
        add_box("WingLegL", (-0.56, +2.065, 0.964), (0.052, 0.124, 0.058), MAT["paint"], bevel=0.008, segs=1),
        add_box("WingLegR", (+0.56, +2.065, 0.964), (0.052, 0.124, 0.058), MAT["paint"], bevel=0.008, segs=1),
    ]
    join_objs(wing_parts, "Prelude_RearSpoiler")

    # Hollow-Bore Twin Chrome Exhaust Tips + Rear Diffuser Valance + Blank License Plate + Wipers
    exhaust = [
        add_box("RearValance", (0.0, +2.175, 0.238), (1.34, 0.125, 0.066), MAT["trim"], bevel=0.012, segs=1),
        add_box("RearDiffuserLip", (0.0, +2.222, 0.212), (1.26, 0.045, 0.016), MAT["blackgloss"], bevel=0.004, segs=1),
        add_box("PlateBacking", (0.0, +2.214, 0.535), (0.33, 0.012, 0.120), MAT["blackgloss"], bevel=0.004, segs=1),
        add_box("WiperL", (+0.26, -0.84, 0.822), (0.48, 0.018, 0.014), MAT["trim"], rot=(0, 0, math.radians(-8))),
        add_box("WiperR", (-0.28, -0.85, 0.820), (0.46, 0.018, 0.014), MAT["trim"], rot=(0, 0, math.radians(-10))),
    ]
    # Twin thick-walled hollow chrome exhaust tips (outer stainless ring + deep black inner bore!)
    for idx, ex_x in enumerate((-0.44, -0.34)):
        # Outer chrome pipe (open-ended cylinder with thick lip ring!)
        exhaust.append(add_cyl(f"ExPipe_{idx}", (ex_x, +2.160, 0.230), 0.040, 0.180, 18,
                               MAT["chrome"], rot=(math.radians(90), 0, 0), cap=False))
        # Rolled stainless front lip torus/ring
        r_maj, r_min = 0.037, 0.0045
        vs_t, fs_t = [], []
        nm, nn = 14, 6
        for i in range(nm):
            th = 2.0 * math.pi * i / nm
            ct, st = math.cos(th), math.sin(th)
            for j in range(nn):
                ph = 2.0 * math.pi * j / nn
                cp, sp = math.cos(ph), math.sin(ph)
                rr = r_maj + r_min * cp
                vs_t.append((ex_x + rr * ct, +2.248 + r_min * sp, 0.230 + rr * st))
        for i in range(nm):
            inext = (i + 1) % nm
            for j in range(nn):
                jnext = (j + 1) % nn
                fs_t.append((i * nn + j, inext * nn + j, inext * nn + jnext, i * nn + jnext))
        tip = mesh_from_py(f"ExTip_{idx}", vs_t, fs_t, MAT["chrome"], smooth=True)
        recalc(tip)
        exhaust.append(tip)
        # Deep dark hollow bore inside pipe
        exhaust.append(add_cyl(f"ExBore_{idx}", (ex_x, +2.185, 0.230), 0.033, 0.110, 14,
                               MAT["seam"], rot=(math.radians(90), 0, 0), cap=True))

    join_objs(exhaust, "Prelude_ExhaustAndValance")


# ==============================================================================
# AUTHENTIC BB6 COUPE INTERIOR + SteeringWheel + DashGauges
# ==============================================================================
def build_interior():
    parts = [
        add_box("IntFloor", (0.0, +0.20, 0.30), (1.26, 1.82, 0.05), MAT["interior"]),
        add_box("IntRearShelf", (0.0, +1.18, 0.78), (1.22, 0.44, 0.05), MAT["interior"]),
        add_box("IntConsole", (0.0, +0.02, 0.50), (0.22, 1.24, 0.26), MAT["interior"], bevel=0.025, segs=1),
        add_cyl("ShifterShaft", (0.0, -0.22, 0.67), 0.010, 0.12, 8, MAT["chrome"]),
        add_cyl("ShifterKnob", (0.0, -0.22, 0.74), 0.024, 0.042, 10, MAT["blackgloss"]),
        add_box("IntDashMain", (0.0, -0.66, 0.74), (1.34, 0.44, 0.24), MAT["interior"], bevel=0.035, segs=1),
        add_box("IntBinnacle", (+0.355, -0.58, 0.842), (0.38, 0.24, 0.14), MAT["interior"], bevel=0.028, segs=1),
        add_cyl("SteerCol", (+0.355, -0.45, 0.795), 0.032, 0.26, 10, MAT["trim"], rot=(math.radians(68), 0, 0)),
    ]
    for sx in (-1, 1):
        cx = sx * 0.355
        parts.extend([
            add_box(f"SeatBase_{sx}", (cx, +0.16, 0.43), (0.44, 0.48, 0.11), MAT["interior"], bevel=0.035, segs=1),
            add_box(f"SeatBack_{sx}", (cx, +0.44, 0.72), (0.42, 0.12, 0.52), MAT["interior"], bevel=0.035, segs=1,
                    rot=(math.radians(-18), 0, 0)),
            add_box(f"SeatHead_{sx}", (cx, +0.52, 1.02), (0.22, 0.09, 0.16), MAT["interior"], bevel=0.030, segs=1,
                    rot=(math.radians(-10), 0, 0)),
        ])
    join_objs(parts, "Prelude_Interior")

    # DashGauges (Mandatory Named Node!)
    dg_parts = [
        add_box("DG_Panel", (0.0, 0.0, 0.0), (0.32, 0.016, 0.105), MAT["gauge"], bevel=0.004, segs=1),
        add_cyl("DG_Tach", (-0.072, +0.010, 0.0), 0.040, 0.008, 14, MAT["chrome"], rot=(math.radians(90), 0, 0)),
        add_cyl("DG_Speed", (+0.072, +0.010, 0.0), 0.040, 0.008, 14, MAT["chrome"], rot=(math.radians(90), 0, 0)),
    ]
    dg = join_objs(dg_parts, "DashGauges")
    dg.location = (+0.355, -0.475, 0.835)

    # SteeringWheel (exact local pivot on rotation axis!)
    R_rim, r_tube = 0.168, 0.017
    n_maj, n_min = 16, 6
    vs, fs = [], []
    for i in range(n_maj):
        th = 2.0 * math.pi * i / n_maj
        ct, st = math.cos(th), math.sin(th)
        for j in range(n_min):
            ph = 2.0 * math.pi * j / n_min
            cp, sp = math.cos(ph), math.sin(ph)
            vs.append(((R_rim + r_tube * cp) * ct, r_tube * sp, (R_rim + r_tube * cp) * st))
    for i in range(n_maj):
        inext = (i + 1) % n_maj
        for j in range(n_min):
            jnext = (j + 1) % n_min
            fs.append((i * n_min + j, inext * n_min + j, inext * n_min + jnext, i * n_min + jnext))
    sw_rim = mesh_from_py("SW_Rim", vs, fs, MAT["trim"], smooth=True)
    recalc(sw_rim)
    sw_parts = [
        sw_rim,
        add_cyl("SW_Hub", (0, 0.010, 0), 0.056, 0.042, 14, MAT["blackgloss"], rot=(math.radians(90), 0, 0)),
        add_box("SW_SpokeL", (-0.105, 0.004, 0.0), (0.125, 0.020, 0.028), MAT["trim"], bevel=0.004, segs=1),
        add_box("SW_SpokeR", (+0.105, 0.004, 0.0), (0.125, 0.020, 0.028), MAT["trim"], bevel=0.004, segs=1),
        add_box("SW_SpokeB", (0.0, 0.004, -0.105), (0.032, 0.020, 0.125), MAT["trim"], bevel=0.004, segs=1),
    ]
    sw = join_objs(sw_parts, "SteeringWheel")
    sw.data.transform(Euler((math.radians(-22), 0, 0), "XYZ").to_matrix().to_4x4())
    sw.location = (+0.355, -0.335, 0.822)


# ==============================================================================
# DEEPLY CONCAVE 5-SPOKE ALLOY WHEELS + SLOTTED BRAKE ROTORS + RED CALIPERS
# ==============================================================================
def make_concave_spoke(name, side, ang, r_hub, r_rim, x_hub, x_rim, mat):
    # Sculpted tapered 3D concave spoke sweeping deeply inward from outer rim lip to recessed hub!
    ca, sa = math.cos(ang), math.sin(ang)
    # Tangent perpendicular to spoke in YZ plane
    ty, tz = -sa, ca

    # 3 stations along spoke: hub root, mid concave bend, outer rim lip
    stations = [
        (r_hub, x_hub, 0.022, 0.016),
        (lerp(r_hub, r_rim, 0.52), lerp(x_hub, x_rim, 0.40), 0.019, 0.015),
        (r_rim, x_rim, 0.026, 0.014),
    ]
    vs, fs = [], []
    for r, x_c, hw_t, hx in stations:
        yc, zc = r * ca, r * sa
        # 4 corners: outer-left, outer-right, inner-right, inner-left
        vs.append((x_c + side * hx, yc - ty * hw_t, zc - tz * hw_t))
        vs.append((x_c + side * hx, yc + ty * hw_t, zc + tz * hw_t))
        vs.append((x_c - side * hx, yc + ty * (hw_t * 0.82), zc + tz * (hw_t * 0.82)))
        vs.append((x_c - side * hx, yc - ty * (hw_t * 0.82), zc - tz * (hw_t * 0.82)))

    for i in range(len(stations) - 1):
        a = i * 4
        b = (i + 1) * 4
        for k in range(4):
            kn = (k + 1) % 4
            fs.append((a + k, a + kn, b + kn, b + k) if side > 0 else (a + kn, a + k, b + k, b + kn))
    # Cap ends
    fs.append((0, 3, 2, 1) if side > 0 else (0, 1, 2, 3))
    last = (len(stations) - 1) * 4
    fs.append((last, last + 1, last + 2, last + 3) if side > 0 else (last, last + 3, last + 2, last + 1))

    o = mesh_from_py(name, vs, fs, mat, smooth=True)
    recalc(o)
    return o


def make_slotted_rotor_mesh(name, side, r_rotor=0.165, thickness=0.020, x_pos=0.004, segs=20):
    # Slotted brake disc with dedicated planar UV_Rotor so 512x512 slotted steel PBR maps razor-sharp!
    obj = add_cyl(name, (side * x_pos, 0, 0), r_rotor, thickness, segs, MAT["rotor"], rot=(0, math.radians(90), 0), cap=True)
    mesh = obj.data
    uv_rotor = mesh.uv_layers.new(name="UV_Rotor")
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            u = 0.5 + (v.y / (2.0 * r_rotor))
            w = 0.5 + (v.z / (2.0 * r_rotor))
            uv_rotor.data[li].uv = (u, w)
    return obj


def build_wheel(name, loc, side, tire_w=0.210):
    R = WHEEL_R
    Rr = 0.222
    hw = tire_w * 0.5
    segs = 24

    # Sculpted performance tire profile with crisp sidewall shoulder
    prof = [
        (-hw * 0.90, Rr - 0.010),
        (-hw * 1.00, Rr + 0.028),
        (-hw * 0.99, R - 0.020),
        (-hw * 0.87, R),
        (+hw * 0.87, R),
        (+hw * 0.99, R - 0.020),
        (+hw * 1.00, Rr + 0.028),
        (+hw * 0.90, Rr - 0.010),
    ]
    vs, fs = [], []
    np_ = len(prof)
    for i in range(segs):
        th = 2.0 * math.pi * i / segs
        ct, st = math.cos(th), math.sin(th)
        for px, pr in prof:
            vs.append((px, pr * ct, pr * st))
    for i in range(segs):
        inext = (i + 1) % segs
        for j in range(np_ - 1):
            fs.append((i * np_ + j, inext * np_ + j, inext * np_ + j + 1, i * np_ + j + 1))
    tire = mesh_from_py(f"{name}_Tire", vs, fs, MAT["tire"], smooth=True)
    recalc(tire)

    # Stepped Deep-Dish Alloy Rim Barrel (revolved profile for real outer lip & deep dish!)
    lip_prof = [
        (-side * hw * 0.82, Rr - 0.018),
        (-side * hw * 0.82, Rr),
        (+side * hw * 0.88, Rr),
        (+side * hw * 0.92, Rr - 0.008),
        (+side * hw * 0.86, Rr - 0.016),
        (+side * hw * 0.72, Rr - 0.018),
        (+side * hw * 0.68, Rr - 0.028),
        (-side * hw * 0.78, Rr - 0.024),
    ]
    vs_r, fs_r = [], []
    nrp = len(lip_prof)
    r_segs = 26
    for i in range(r_segs):
        th = 2.0 * math.pi * i / r_segs
        ct, st = math.cos(th), math.sin(th)
        for px, pr in lip_prof:
            vs_r.append((px, pr * ct, pr * st))
    for i in range(r_segs):
        inext = (i + 1) % r_segs
        for j in range(nrp - 1):
            a0, a1 = i * nrp + j, inext * nrp + j
            b0, b1 = i * nrp + j + 1, inext * nrp + j + 1
            fs_r.append((a0, a1, b1, b0) if side > 0 else (a1, a0, b0, b1))
    barrel = mesh_from_py(f"{name}_Barrel", vs_r, fs_r, MAT["alloy"], smooth=True)
    recalc(barrel)

    # Deeply recessed center hub + center cap + back shield + slotted brake rotor
    x_hub = side * 0.026
    x_rim = side * (hw * 0.76)
    rim_parts = [
        barrel,
        add_cyl(f"{name}_Back", (-side * 0.068, 0, 0), Rr - 0.024, 0.012, 16, MAT["trim"], rot=(0, math.radians(90), 0)),
        add_cyl(f"{name}_Hub", (x_hub, 0, 0), 0.056, 0.032, 16, MAT["alloy"], rot=(0, math.radians(90), 0)),
        add_cyl(f"{name}_Cap", (x_hub + side * 0.016, 0, 0), 0.024, 0.010, 12, MAT["blackgloss"], rot=(0, math.radians(90), 0)),
        make_slotted_rotor_mesh(f"{name}_Rotor", side, r_rotor=0.165, thickness=0.020, x_pos=-0.008, segs=24),
    ]

    # 5 Deeply Concave Sculpted Spokes + 5 Recessed Chrome Lug Nuts!
    for k in range(5):
        ang = 2.0 * math.pi * k / 5.0
        rim_parts.append(make_concave_spoke(
            f"{name}_Spoke{k}", side, ang,
            r_hub=0.048, r_rim=Rr - 0.020,
            x_hub=x_hub + side * 0.004, x_rim=x_rim,
            mat=MAT["alloy"]
        ))
        ly_ = math.cos(ang + 0.314) * 0.036
        lz_ = math.sin(ang + 0.314) * 0.036
        rim_parts.append(add_cyl(f"{name}_Lug{k}", (x_hub + side * 0.020, ly_, lz_), 0.008, 0.016, 6,
                                 MAT["chrome"], rot=(0, math.radians(90), 0)))

    # Ensure UV_Rotor exists on all parts before join so join preserves UV_Rotor on rotor faces!
    for o in [tire] + rim_parts:
        if "UV_Rotor" not in o.data.uv_layers:
            o.data.uv_layers.new(name="UV_Rotor")
        if "UVMap" not in o.data.uv_layers:
            o.data.uv_layers.new(name="UVMap")
        o.data.uv_layers.active = o.data.uv_layers["UVMap"]

    wheel = join_objs([tire] + rim_parts, name)
    wheel.data.uv_layers.active = wheel.data.uv_layers["UVMap"]
    wheel.location = loc
    return wheel


def build_caliper(name, loc, side):
    # Sculpted Brembo-style red brake caliper gripping outer rotor edge (clearly visible through concave 5-spokes!)
    cx = loc[0] - side * 0.006
    cy = loc[1] + (0.128 if loc[1] < 0 else -0.128)
    cz = loc[2] + 0.028
    parts = [
        add_box(f"{name}_Body", (0, 0, 0), (0.056, 0.078, 0.132), MAT["caliper"], bevel=0.012, segs=1),
        add_box(f"{name}_Bridge", (side * 0.022, 0, 0), (0.018, 0.062, 0.095), MAT["caliper"], bevel=0.006, segs=1),
    ]
    cal = join_objs(parts, name)
    cal.location = (cx, cy, cz)
    return cal


# ==============================================================================
# UV + REAL CYCLES AO ATLAS BAKING (100% occlusionTexture on ALL materials!)
# ==============================================================================
def ensure_uv(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if "UVMap" not in obj.data.uv_layers:
        obj.data.uv_layers.new(name="UVMap")
    obj.data.uv_layers.active = obj.data.uv_layers["UVMap"]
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
        print("AO bake warning:", obj.name, e)
    for mat, tex in added:
        mat.node_tree.nodes.remove(tex)
    return img


def pack_ao_atlas(objs):
    images = [(obj, bake_ao(obj, 96)) for obj in objs]
    n = len(images)
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    tile = 96
    atlas = bpy.data.images.new("Prelude_AO_Atlas", cols * tile, rows * tile, alpha=False)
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
        uv = obj.data.uv_layers["UVMap"].data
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
    uv_node = nt.nodes.new("ShaderNodeUVMap")
    uv_node.uv_map = "UVMap"
    nt.links.new(uv_node.outputs["UV"], tex.inputs["Vector"])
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


def align_ground_and_pivots():
    mn, mx = world_bounds()
    mz = mn[2]
    print(f"Pre-align min_z={mz:.6f}, size X={mx[0]-mn[0]:.4f} Y={mx[1]-mn[1]:.4f} Z={mx[2]-mn[2]:.4f}")
    if abs(mz) > 1e-6:
        for obj in scene.objects:
            if obj.type != "MESH":
                continue
            if obj.name.startswith("Wheel_") or obj.name in {"SteeringWheel", "DashGauges"} or obj.name.startswith("Caliper_"):
                obj.location.z -= mz
            else:
                obj.data.transform(Matrix.Translation((0, 0, -mz)))
    for nm in ("Headlights", "Taillights", "Brakelights"):
        o = bpy.data.objects.get(nm)
        if o:
            center_pivot(o)
    mn2, mx2 = world_bounds()
    print(f"Post-align min_z={mn2[2]:.6f}, size X={mx2[0]-mn2[0]:.4f} Y={mx2[1]-mn2[1]:.4f} Z={mx2[2]-mn2[2]:.4f}")


def main():
    # Deep Metallic Sapphire Blue (#0B2559) with GT7 clearcoat!
    MAT["paint"] = new_mat("Mat_Prelude_SapphireBlue", srgb("#0B2559"), 0.76, 0.14, coat=1.0, coat_rough=0.035, spec=0.65)
    MAT["seam"] = new_mat("Mat_Prelude_PanelSeam", srgb("#04060B"), 0.05, 0.85, spec=0.05)
    MAT["blackgloss"] = new_mat("Mat_Prelude_BlackGloss", srgb("#080A0F"), 0.18, 0.08, coat=1.0, coat_rough=0.03)
    MAT["trim"] = new_mat("Mat_Prelude_Trim", srgb("#0A0C10"), 0.08, 0.58, spec=0.18)
    MAT["interior"] = new_mat("Mat_Prelude_Interior", srgb("#14171D"), 0.04, 0.72, spec=0.12)
    MAT["glass"] = new_mat("Mat_Prelude_Glass", srgb("#060B14"), 0.18, 0.04, alpha=0.72, coat=1.0, coat_rough=0.02, backface_cull=True)
    MAT["lamp_house"] = new_mat("Mat_Prelude_LampHousing", srgb("#0C1018"), 0.65, 0.22, spec=0.6)
    MAT["head_lens"] = new_mat("Mat_Prelude_HeadLens", srgb("#F0F6FF"), 0.08, 0.02, alpha=0.14, coat=1.0, coat_rough=0.01, spec=0.85, backface_cull=True)
    MAT["head_emit"] = new_mat("Mat_Prelude_HeadEmit", srgb("#F4F8FF"), 0.05, 0.06, emission=srgb("#FFF9EE"), estr=2.8)
    MAT["amber"] = new_mat("Mat_Prelude_Amber", srgb("#E86A00"), 0.18, 0.12, coat=1.0, coat_rough=0.03, emission=srgb("#FF7800"), estr=0.85)
    MAT["tail"] = new_mat("Mat_Prelude_Tail", srgb("#A80A12"), 0.12, 0.10, coat=1.0, coat_rough=0.03, emission=srgb("#CC0B14"), estr=0.65)
    MAT["brake"] = new_mat("Mat_Prelude_Brake", srgb("#E00E16"), 0.10, 0.08, coat=1.0, coat_rough=0.03, emission=srgb("#FF121C"), estr=2.2)
    MAT["reverse"] = new_mat("Mat_Prelude_Reverse", srgb("#E8EEF6"), 0.12, 0.10, coat=1.0, coat_rough=0.03, emission=srgb("#EEF5FF"), estr=0.28)
    MAT["tire"] = new_mat("Mat_Prelude_Tire", srgb("#0A0B0E"), 0.0, 0.84, spec=0.08)
    MAT["alloy"] = new_mat("Mat_Prelude_Alloy", srgb("#D8DEE6"), 0.96, 0.14, coat=0.5, coat_rough=0.06)
    MAT["chrome"] = new_mat("Mat_Prelude_Chrome", srgb("#E8EDF4"), 1.0, 0.06)
    MAT["caliper"] = new_mat("Mat_Prelude_Caliper", srgb("#D4111A"), 0.25, 0.22, coat=0.8, coat_rough=0.05)
    MAT["gauge"] = new_mat("Mat_Prelude_Gauge", srgb("#0E1420"), 0.05, 0.16, emission=srgb("#E8F2FF"), estr=1.2)

    # Procedural 512x512 Honeycomb Grille & Slotted Brake Rotor PBR Materials!
    MAT["honeycomb"] = new_mat("Mat_Prelude_Honeycomb", srgb("#161A22"), 0.25, 0.45, spec=0.35)
    hc_bc, hc_nrm, hc_ao = build_honeycomb_pbr_textures(512)
    wire_pbr_textures(MAT["honeycomb"], hc_bc, hc_nrm, hc_ao, uv_layer_name="UVMap", normal_strength=1.2)

    MAT["rotor"] = new_mat("Mat_Prelude_BrakeRotor", srgb("#B8C0CC"), 0.92, 0.26, spec=0.65)
    rt_bc, rt_nrm, rt_ao = build_slotted_rotor_pbr_textures(512)
    wire_pbr_textures(MAT["rotor"], rt_bc, rt_nrm, rt_ao, uv_layer_name="UV_Rotor", normal_strength=1.35)

    body = build_body()
    cut_arches_and_openings(body)
    build_greenhouse()
    build_lights()
    build_details()
    build_interior()

    hubs = {
        "Wheel_FL": ((-WHEEL_X, AXLE_F, WHEEL_R), -1, 0.210),
        "Wheel_FR": ((+WHEEL_X, AXLE_F, WHEEL_R), +1, 0.210),
        "Wheel_RL": ((-WHEEL_X, AXLE_R, WHEEL_R), -1, 0.215),
        "Wheel_RR": ((+WHEEL_X, AXLE_R, WHEEL_R), +1, 0.215),
    }
    for name, (loc, side, tw) in hubs.items():
        build_wheel(name, loc, side, tw)
        build_caliper(name.replace("Wheel", "Caliper"), loc, side)

    align_ground_and_pivots()
    for obj in scene.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            print(f"  OBJ {obj.name:28s}: {len(obj.data.loop_triangles):5d} tris")
    print("TOTAL TRIS BEFORE EXPORT:", tri_count())

    # Bake Cycles AO atlas for all meshes EXCEPT Prelude_GrilleMesh (which has its own 512x512 AO!)
    dedicated_mats = {MAT["honeycomb"], MAT["rotor"]}
    atlas_meshes = [o for o in scene.objects if o.type == "MESH" and o.name != "Prelude_GrilleMesh"]
    atlas = pack_ao_atlas(atlas_meshes)
    used = set()
    for obj in scene.objects:
        if obj.type == "MESH":
            for slot in obj.material_slots:
                if slot.material and slot.material not in dedicated_mats:
                    used.add(slot.material)
    for mat in used:
        wire_occlusion(mat, atlas)
    print("Materials wired with AO atlas:", len(used), "+ dedicated 512x512 PBR AO:", len(dedicated_mats))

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
    print("WROTE:", OUT, "BYTES:", OUT.stat().st_size, "TRIS:", tri_count())


if __name__ == "__main__":
    main()
