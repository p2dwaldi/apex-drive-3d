#!/usr/bin/env python3
"""
1997 Honda Civic Hatchback (EK9 Type-R Style, No Brand Logos) — GT7 Hero GLB Builder v3
Blueprint-measured from official 1997 EK9 factory drawing:
  Length    = 4.180 m  (Blender Y: -2.090 nose -> +2.090 tail => glTF +Z forward)
  Width     = 1.695 m  (body half-width 0.8475 m, track 1.480 m)
  Height    = 1.360 m  (Blender Z: 0.000 ground -> 1.360 roof/spoiler => glTF min_y = 0.000)
  Wheelbase = 2.620 m  (front axle Y = -1.245, rear axle Y = +1.375)

GT7 / FH5 Photorealism Upgrades (v3):
  - Deep Championship White Clearcoat (#F2EFE6, metallic 0.10, rough 0.14, coat 1.0/0.04, spec 0.65)
  - True 3D recessed panel-line grooves (hood, doors, fenders/bumpers, rear hatch, fuel door, roof rails)
  - Deep 3D recessed headlight buckets + chrome reflectors + projectors + amber corners + BLEND clearcoat glass
  - Deep 3D recessed upper & lower Type-R grilles with 3D lattice ribs + 512x512 Hex-Honeycomb PBR (Base/Normal/AO)
  - 3D flared wheel arch lips + deep wheel-well liners + 3D proud window frames with recessed glass
  - Deep concave 5-spoke EK9 alloy wheels + 5 chrome lug nuts + 512x512 slotted/drilled brake rotors + curved red calipers
"""

import bpy
import bmesh
import math
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
from pathlib import Path

OUT_GLB = Path("/workspace/honda-nsx-vtec/public/models/honda_civic_ek9.glb")
OUT_GLB.parent.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"

L_TOTAL = 4.180
Y_NOSE = -2.090
Y_TAIL = 2.090
W_BODY = 1.695
HALF_W = W_BODY * 0.5
H_TOTAL = 1.360
WHEELBASE = 2.620
Y_FRONT_AXLE = -1.245
Y_REAR_AXLE = Y_FRONT_AXLE + WHEELBASE
TRACK_HALF = 0.740
WHEEL_RADIUS = 0.300
TIRE_WIDTH = 0.198

MAT = {}
TEX = {}

def srgb(hexcol):
    h = hexcol.lstrip("#")
    rgb = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(lin(c) for c in rgb)

def make_blender_image(name, rgba_np, colorspace="sRGB"):
    h, w, _ = rgba_np.shape
    tmp_dir = Path("/tmp/lena_civic_ek9_gt7")
    tmp_dir.mkdir(parents=True, exist_ok=True)
    img_path = tmp_dir / f"{name}.png"
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    img.pixels.foreach_set(np.clip(rgba_np, 0.0, 1.0).astype(np.float32).ravel())
    img.filepath_raw = str(img_path)
    img.file_format = "PNG"
    img.save()
    img.reload()
    img.colorspace_settings.name = colorspace
    img.pack()
    return img

def generate_procedural_textures():
    # 1. 512x512 Global AO Atlas (subtle studio contact/crevice gradient)
    sz = 512
    u = np.linspace(0.0, 1.0, sz, dtype=np.float32)
    v = np.linspace(0.0, 1.0, sz, dtype=np.float32)
    uu, vv = np.meshgrid(u, v)
    ao = 0.88 + 0.12 * (0.5 + 0.5 * np.sin(uu * math.pi) * np.sin(vv * math.pi))
    rgba = np.stack([ao, ao, ao, np.ones_like(ao)], axis=-1)
    TEX["ao_atlas"] = make_blender_image("EK9_AO_Atlas", rgba, "Non-Color")

    # 2. 512x512 High-Contrast Hex-Honeycomb Grille PBR (BaseColor, Normal, AO)
    sz = 512
    y_idx, x_idx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    # Hex grid tiling: ~18 cells across
    scale = 18.0 / sz
    px = x_idx * scale
    py = y_idx * scale
    # Axial hex distance
    s3 = math.sqrt(3.0)
    # Fold into fundamental hex cell
    rx = 1.0
    ry = s3
    gx1 = np.mod(px, rx) - rx * 0.5
    gy1 = np.mod(py, ry) - ry * 0.5
    gx2 = np.mod(px + rx * 0.5, rx) - rx * 0.5
    gy2 = np.mod(py + ry * 0.5, ry) - ry * 0.5
    d1 = gx1 * gx1 + gy1 * gy1
    d2 = gx2 * gx2 + gy2 * gy2
    use1 = d1 < d2
    hx = np.where(use1, np.abs(gx1), np.abs(gx2))
    hy = np.where(use1, np.abs(gy1), np.abs(gy2))
    # Hex edge distance (max of 3 axes)
    hex_dist = np.maximum(hx, hx * 0.5 + hy * (s3 * 0.5))
    # Rib profile: cell interior < 0.36, beveled wall 0.36..0.44, rib top > 0.44
    h_field = np.clip((hex_dist - 0.35) / 0.10, 0.0, 1.0)
    h_field = h_field * h_field * (3.0 - 2.0 * h_field)
    # BaseColor: deep pitch black inside cells (#030405), gunmetal grey on ribs (#2C313A)
    base_r = 0.010 + 0.145 * h_field
    base_g = 0.011 + 0.155 * h_field
    base_b = 0.014 + 0.175 * h_field
    hc_base = np.stack([base_r, base_g, base_b, np.ones_like(h_field)], axis=-1)
    TEX["hc_base"] = make_blender_image("EK9_Honeycomb_Base", hc_base, "sRGB")
    # AO: deep dark inside cells (0.12), bright on ribs (0.96)
    hc_ao_v = 0.12 + 0.84 * h_field
    hc_ao = np.stack([hc_ao_v, hc_ao_v, hc_ao_v, np.ones_like(h_field)], axis=-1)
    TEX["hc_ao"] = make_blender_image("EK9_Honeycomb_AO", hc_ao, "Non-Color")
    # Normal map from height gradient
    gy_grad, gx_grad = np.gradient(h_field * 4.0)
    nx = -gx_grad
    ny = -gy_grad
    nz = np.ones_like(h_field)
    nlen = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    hc_nor = np.stack([(nx / nlen) * 0.5 + 0.5, (ny / nlen) * 0.5 + 0.5, (nz / nlen) * 0.5 + 0.5, np.ones_like(h_field)], axis=-1)
    TEX["hc_nor"] = make_blender_image("EK9_Honeycomb_Normal", hc_nor, "Non-Color")

    # 3. 512x512 Slotted & Cross-Drilled Brake Rotor PBR (BaseColor, Normal, AO)
    sz = 512
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    cx = (xx / (sz - 1)) * 2.0 - 1.0
    cy = (yy / (sz - 1)) * 2.0 - 1.0
    rr = np.sqrt(cx * cx + cy * cy)
    ang = np.arctan2(cy, cx)
    # Brushed steel concentric grooves on friction ring (0.44 < r < 0.96)
    in_ring = (rr >= 0.44) & (rr <= 0.97)
    in_hat = rr < 0.44
    brushed = 0.5 + 0.5 * np.sin(rr * 240.0) * 0.35 + 0.25 * np.sin(rr * 580.0)
    # 8 Curved J-Slots
    slot_mask = np.zeros_like(rr)
    n_slots = 8
    for k in range(n_slots):
        a0 = (k / n_slots) * 2.0 * math.pi
        # Curved spiral angle as a function of radius
        da = np.arctan2(np.sin(ang - (a0 + (rr - 0.48) * 0.85)), np.cos(ang - (a0 + (rr - 0.48) * 0.85)))
        arc_dist = np.abs(da) * np.maximum(rr, 0.2)
        in_s = (rr >= 0.50) & (rr <= 0.93) & (arc_dist < 0.022)
        s_val = np.clip(1.0 - arc_dist / 0.022, 0.0, 1.0) * ((rr >= 0.50) & (rr <= 0.93))
        slot_mask = np.maximum(slot_mask, s_val)
    # Cross-drilled holes (8 sets of 3 angled holes between slots)
    hole_mask = np.zeros_like(rr)
    for k in range(n_slots):
        a_base = ((k + 0.5) / n_slots) * 2.0 * math.pi
        for j, hr in enumerate((0.57, 0.71, 0.85)):
            ha = a_base + j * 0.11
            hx0 = math.cos(ha) * hr
            hy0 = math.sin(ha) * hr
            hd = np.sqrt((cx - hx0) ** 2 + (cy - hy0) ** 2)
            hv = np.clip(1.0 - hd / 0.028, 0.0, 1.0)
            hole_mask = np.maximum(hole_mask, hv)
    # Heightfield: 1.0 on friction face, 0.0 inside slots/holes, 0.65 on center hat
    r_height = np.where(in_ring, 0.92 + 0.08 * brushed, np.where(in_hat, 0.55, 0.40))
    r_height = np.clip(r_height - 0.88 * np.maximum(slot_mask, hole_mask), 0.0, 1.0)
    # BaseColor: bright brushed metallic steel on friction face, dark charcoal in slots/holes & center hat
    cut = np.maximum(slot_mask, hole_mask)
    steel_val = 0.78 + 0.16 * brushed
    col_r = np.where(in_ring, steel_val * (1.0 - 0.85 * cut) + 0.03 * cut, np.where(in_hat, 0.08, 0.20))
    col_g = np.where(in_ring, (steel_val * 1.01) * (1.0 - 0.85 * cut) + 0.03 * cut, np.where(in_hat, 0.09, 0.21))
    col_b = np.where(in_ring, (steel_val * 1.04) * (1.0 - 0.85 * cut) + 0.035 * cut, np.where(in_hat, 0.10, 0.23))
    rot_base = np.stack([col_r, col_g, col_b, np.ones_like(rr)], axis=-1)
    TEX["rotor_base"] = make_blender_image("EK9_Rotor_Base", rot_base, "sRGB")
    # Rotor AO
    rot_ao_v = np.where(in_ring, 0.96 - 0.82 * cut, np.where(in_hat, 0.55, 0.65))
    rot_ao = np.stack([rot_ao_v, rot_ao_v, rot_ao_v, np.ones_like(rr)], axis=-1)
    TEX["rotor_ao"] = make_blender_image("EK9_Rotor_AO", rot_ao, "Non-Color")
    # Rotor Normal
    gy_r, gx_r = np.gradient(r_height * 5.0)
    nx_r = -gx_r
    ny_r = -gy_r
    nz_r = np.ones_like(rr)
    nl_r = np.sqrt(nx_r * nx_r + ny_r * ny_r + nz_r * nz_r) + 1e-6
    rot_nor = np.stack([(nx_r / nl_r) * 0.5 + 0.5, (ny_r / nl_r) * 0.5 + 0.5, (nz_r / nl_r) * 0.5 + 0.5, np.ones_like(rr)], axis=-1)
    TEX["rotor_nor"] = make_blender_image("EK9_Rotor_Normal", rot_nor, "Non-Color")

def new_mat(name, color, metallic, roughness, alpha=1.0, coat=0.0, coat_rough=0.05,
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
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = 0.0
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = estr
    if alpha < 0.999:
        mat.blend_method = "BLEND"
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        mat.use_backface_culling = backface_cull
    return mat

def new_textured_mat(name, base_img, nor_img, ao_img, metallic, roughness, coat=0.0, coat_rough=0.05, spec=0.5):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = spec
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = 0.0
    t_base = nt.nodes.new("ShaderNodeTexImage")
    t_base.image = base_img
    nt.links.new(t_base.outputs["Color"], bsdf.inputs["Base Color"])
    t_nor = nt.nodes.new("ShaderNodeTexImage")
    t_nor.image = nor_img
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 1.15
    nt.links.new(t_nor.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    wire_occlusion(mat, ao_img)
    return mat

def link_obj(name, mesh):
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj

def mesh_from_py(name, verts, faces, mat=None, smooth=True, uvs=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    mesh.update()
    obj = link_obj(name, mesh)
    if mat is not None:
        obj.data.materials.append(mat)
    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    if uvs is not None:
        uv_layer = mesh.uv_layers.new(name="UVMap")
        for poly in mesh.polygons:
            for li in poly.loop_indices:
                vi = mesh.loops[li].vertex_index
                uv_layer.data[li].uv = uvs[vi]
    return obj

def recalc_normals(obj):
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
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for p in obj.data.polygons:
        p.use_smooth = True
    mod = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
    mod.keep_sharp = True
    mod.weight = 50
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)

def join_objs(name, objs):
    valid = [o for o in objs if o is not None]
    if not valid:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for o in valid:
        o.select_set(True)
    bpy.context.view_layer.objects.active = valid[0]
    if len(valid) > 1:
        bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = name
    res.select_set(False)
    return res

def rounded_box(name, loc, dims, mat, bevel=0.01, segs=2, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
    obj = bpy.context.object
    obj.name = name
    obj.scale = dims
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0.0:
        b = obj.modifiers.new("Bevel", "BEVEL")
        b.width = bevel
        b.segments = segs
        b.limit_method = "NONE"
        apply_mods(obj)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    obj.rotation_euler = rot
    obj.location = loc
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.select_set(False)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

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

def grid_surface(name, nu, nv, fn, mat, flip=False, uv_scale=(1.0, 1.0)):
    verts = []
    uvs = []
    for iv in range(nv):
        v = iv / (nv - 1)
        for iu in range(nu):
            u = iu / (nu - 1)
            verts.append(fn(u, v))
            uvs.append((u * uv_scale[0], v * uv_scale[1]))
    faces = []
    for iv in range(nv - 1):
        for iu in range(nu - 1):
            a = iv * nu + iu
            b = a + 1
            c = a + nu + 1
            d = a + nu
            faces.append((a, d, c, b) if flip else (a, b, c, d))
    return mesh_from_py(name, verts, faces, mat=mat, smooth=True, uvs=uvs)

# ==============================================================================
# BLUEPRINT-MEASURED EK9 PROFILE CURVES (Blender Y: -2.090 nose -> +2.090 tail)
# ==============================================================================
TOP_Z = [
    (-2.090, 0.500),
    (-2.020, 0.635),
    (-1.920, 0.718),
    (-1.750, 0.775),
    (-1.550, 0.825),
    (-1.250, 0.880),
    (-0.920, 0.915),
    (-0.720, 0.995),
    (-0.450, 1.155),
    (-0.180, 1.298),
    ( 0.050, 1.348),
    ( 0.350, 1.362),
    ( 0.750, 1.360),
    ( 1.150, 1.342),
    ( 1.380, 1.318),
    ( 1.620, 1.175),
    ( 1.850, 1.025),
    ( 1.980, 0.910),
    ( 2.040, 0.660),
    ( 2.090, 0.520),
]

BOT_Z = [
    (-2.090, 0.360),
    (-2.020, 0.195),
    (-1.900, 0.180),
    (-1.550, 0.180),
    (-1.245, 0.185),
    (-0.900, 0.185),
    ( 0.000, 0.185),
    ( 1.050, 0.185),
    ( 1.375, 0.190),
    ( 1.680, 0.215),
    ( 1.920, 0.255),
    ( 2.040, 0.300),
    ( 2.090, 0.360),
]

BELT_Z = [
    (-2.090, 0.490),
    (-1.950, 0.650),
    (-1.650, 0.745),
    (-1.245, 0.805),
    (-0.880, 0.840),
    (-0.300, 0.862),
    ( 0.400, 0.888),
    ( 1.100, 0.915),
    ( 1.550, 0.935),
    ( 1.900, 0.945),
    ( 2.040, 0.820),
    ( 2.090, 0.520),
]

HALF_W_CURVE = [
    (-2.090, 0.540),
    (-2.010, 0.735),
    (-1.860, 0.818),
    (-1.600, 0.844),
    (-1.245, 0.8520),
    (-0.850, 0.836),
    ( 0.000, 0.834),
    ( 0.850, 0.838),
    ( 1.375, 0.8520),
    ( 1.720, 0.835),
    ( 1.940, 0.805),
    ( 2.040, 0.740),
    ( 2.090, 0.560),
]

ROOF_W_CURVE = [
    (-2.090, 0.420),
    (-1.850, 0.680),
    (-1.245, 0.735),
    (-0.900, 0.745),
    (-0.500, 0.670),
    (-0.150, 0.575),
    ( 0.350, 0.565),
    ( 0.950, 0.560),
    ( 1.350, 0.550),
    ( 1.680, 0.635),
    ( 1.940, 0.715),
    ( 2.090, 0.480),
]

def arch_cut_z(y):
    arch_r = WHEEL_RADIUS + 0.044
    zc = WHEEL_RADIUS + 0.012
    best = 0.0
    for ay in (Y_FRONT_AXLE, Y_REAR_AXLE):
        dy = y - ay
        if abs(dy) < arch_r:
            az = zc + math.sqrt(max(0.0, arch_r * arch_r - dy * dy))
            if az > best:
                best = az
    return best

def build_body_quad_cage():
    ys = [
        -2.090, -2.055, -2.005, -1.930, -1.830, -1.700,
        -1.595, -1.530, -1.430, -1.320, -1.245, -1.160, -1.050, -0.950, -0.890,
        -0.780, -0.620, -0.440, -0.260, -0.100,
         0.100,  0.350,  0.620,  0.880,  1.020,
         1.095,  1.180,  1.280,  1.375,  1.470,  1.570,  1.660,  1.730,
         1.820,  1.910,  1.985,  2.040,  2.075,  2.090
    ]
    verts = []
    n_sec = 10
    n_y = len(ys)
    for iy, y in enumerate(ys):
        z_bot = sample_curve(BOT_Z, y)
        z_belt = sample_curve(BELT_Z, y)
        z_top = sample_curve(TOP_Z, y)
        hw = sample_curve(HALF_W_CURVE, y)
        rw = sample_curve(ROOF_W_CURVE, y)
        az = arch_cut_z(y)
        in_arch = az > z_bot + 0.015
        z_sill = max(z_bot, az) if in_arch else z_bot
        if iy == 0 or iy == n_y - 1:
            for k in range(n_sec):
                t = k / (n_sec - 1)
                z = lerp(z_bot + 0.02, z_top - 0.02, t)
                verts.append((0.0, y, z))
            continue
        crown = 0.022 if (-0.15 <= y <= 1.35) else (0.018 if y < -0.90 else 0.012)
        belt_hw = hw * 0.962
        sill_hw = hw * (0.975 if in_arch else 0.940)
        mid_z = lerp(z_sill, z_belt, 0.48)
        upper_z = lerp(z_belt, z_top, 0.52)
        upper_hw = lerp(belt_hw, rw, 0.50)
        pts = [
            (0.0,                y, z_bot),
            (sill_hw * 0.72,     y, z_bot + 0.005),
            (sill_hw,            y, z_sill),
            (hw * 0.992,         y, lerp(z_sill, mid_z, 0.55)),
            (hw,                 y, mid_z),
            (belt_hw,            y, z_belt),
            (lerp(belt_hw, upper_hw, 0.45), y, lerp(z_belt, upper_z, 0.45)),
            (upper_hw,           y, upper_z),
            (rw,                 y, z_top - crown),
            (0.0,                y, z_top),
        ]
        verts.extend(pts)
    faces = []
    for iy in range(n_y - 1):
        for k in range(n_sec - 1):
            a = iy * n_sec + k
            b = a + 1
            c = (iy + 1) * n_sec + (k + 1)
            d = (iy + 1) * n_sec + k
            faces.append((a, b, c, d))
    body = mesh_from_py("Civic_Body", verts, faces, mat=MAT["paint"], smooth=True)
    recalc_normals(body)
    mir = body.modifiers.new("Mirror", "MIRROR")
    mir.use_axis[0] = True
    mir.use_clip = True
    mir.merge_threshold = 0.002
    sub = body.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    apply_mods(body)

    # PHYSICAL 3D RECESSING ON BODY MESH:
    # Carve deep 3D cavities for Headlights, Upper Type-R Grille, and Lower Bumper Air Intake!
    for v in body.data.vertices:
        x, y, z = v.co.x, v.co.y, v.co.z
        ax = abs(x)
        # 1. Deep 3D Headlight Buckets (front corners — watertight, zero holes!)
        if y < -1.78 and 0.35 < ax < 0.78 and 0.51 < z < 0.70:
            wx = smoothstep(1.0 - abs(ax - 0.565) / 0.215)
            wz = smoothstep(1.0 - abs(z - 0.605) / 0.095)
            wy = smoothstep((-1.78 - y) / 0.20)
            recess = 0.115 * wx * wz * wy
            v.co.y += recess
            v.co.x -= math.copysign(recess * 0.28, x)
        # 2. Deep 3D Upper Type-R Grille Cavity (watertight, recessed cleanly behind honeycomb!)
        if y < -1.92 and ax < 0.32 and 0.50 < z < 0.66:
            wx = smoothstep(1.0 - ax / 0.32)
            wz = smoothstep(1.0 - abs(z - 0.584) / 0.080)
            wy = smoothstep((-1.92 - y) / 0.10)
            v.co.y += 0.095 * wx * wz * wy
        # 3. Deep 3D Lower Bumper Intake Cavity (watertight, recessed cleanly behind honeycomb!)
        if y < -1.94 and ax < 0.48 and 0.21 < z < 0.39:
            wx = smoothstep(1.0 - ax / 0.48)
            wz = smoothstep(1.0 - abs(z - 0.306) / 0.090)
            wy = smoothstep((-1.94 - y) / 0.10)
            v.co.y += 0.095 * wx * wz * wy

    # OPEN CABIN GREENHOUSE: delete white paint faces cleanly inside windshield, side windows, and rear hatch glass!
    # Keep slightly tighter bounds so thick 3D black window frames completely cover the cut edges from ALL views (incl. Top View!)
    bm = bmesh.new()
    bm.from_mesh(body.data)
    to_del = []
    for f in bm.faces:
        c = f.calc_center_median()
        zb = sample_curve(BELT_Z, c.y)
        zt = sample_curve(TOP_Z, c.y)
        rw = sample_curve(ROOF_W_CURVE, c.y)
        # Front windshield opening
        if -0.84 < c.y < -0.18 and c.z > zb + 0.04 and abs(c.x) < rw - 0.045:
            to_del.append(f)
            continue
        # Side windows opening (cleanly inside roof rail & beltline)
        if -0.68 < c.y < 1.24 and (zb + 0.055) < c.z < (zt - 0.075) and abs(c.x) > rw - 0.02:
            to_del.append(f)
            continue
        # Rear hatch glass opening
        if 1.46 < c.y < 1.88 and c.z > zb + 0.04 and abs(c.x) < rw - 0.05:
            to_del.append(f)
            continue

    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context="FACES")
    bm.to_mesh(body.data)
    bm.free()
    recalc_normals(body)
    apply_weighted_normals(body)
    return body

def build_3d_panel_grooves(body_obj):
    """
    Build TRUE 3D sculpted recessed panel-line channels (beveled paint lips + deep recessed dark V-groove)
    snapped directly onto Civic_Body via BVHTree so they cast crisp 3D shadows even in pure #808080 Clay!
    """
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(body_obj, depsgraph)

    groove_objs = []

    def add_groove_curve(name, pts, half_w=0.0042, lip_w=0.0055, depth=0.0042, proud_lip=0.0028, closed=False):
        """
        Cross-section of 6 vertices per sample point along the curve:
        0: outer left paint blend (flush, 0.0)
        1: left raised beveled paint lip (+proud_lip)
        2: left recessed groove bottom (-depth, dark gap mat)
        3: right recessed groove bottom (-depth, dark gap mat)
        4: right raised beveled paint lip (+proud_lip)
        5: outer right paint blend (flush, 0.0)
        """
        snapped = []
        normals = []
        for p in pts:
            loc, nor, idx, dist = bvh.find_nearest(Vector(p))
            if loc is None:
                continue
            snapped.append(loc)
            normals.append(nor.normalized())
        n = len(snapped)
        if n < 2:
            return
        verts = []
        for i in range(n):
            p = snapped[i]
            nor = normals[i]
            if i == 0:
                tang = (snapped[1] - snapped[0]).normalized() if not closed else (snapped[1] - snapped[-1]).normalized()
            elif i == n - 1:
                tang = (snapped[-1] - snapped[-2]).normalized() if not closed else (snapped[0] - snapped[-2]).normalized()
            else:
                tang = (snapped[i + 1] - snapped[i - 1]).normalized()
            side = tang.cross(nor)
            if side.length < 1e-6:
                side = Vector((1, 0, 0))
            else:
                side.normalize()
            # 4 crisp profile vertices (steep 3D recessed trough with raised beveled lips!)
            v0 = p - side * (half_w + lip_w * 0.55) + nor * proud_lip
            v1 = p - side * (half_w * 0.55) - nor * depth
            v2 = p + side * (half_w * 0.55) - nor * depth
            v3 = p + side * (half_w + lip_w * 0.55) + nor * proud_lip
            verts.extend([v0, v1, v2, v3])

        mesh = bpy.data.meshes.new(name)
        faces = []
        mat_indices = []
        n_segs = n if closed else (n - 1)
        for i in range(n_segs):
            ni = (i + 1) % n
            b0 = i * 4
            b1 = ni * 4
            # 3 quad strips: 0-1 (left dark wall), 1-2 (dark bottom), 2-3 (right dark wall)
            for k, mi in ((0, 1), (1, 1), (2, 1)):
                faces.append((b0 + k, b0 + k + 1, b1 + k + 1, b1 + k))
                mat_indices.append(mi)
        mesh.from_pydata([tuple(v) for v in verts], [], faces)
        mesh.update()
        obj = link_obj(name, mesh)
        obj.data.materials.append(MAT["paint"])
        obj.data.materials.append(MAT["panel_gap"])
        for pi, poly in enumerate(mesh.polygons):
            poly.material_index = mat_indices[pi]
            poly.use_smooth = False  # Crisp faceted bevel edges catch razor-sharp GT7 & Clay highlights!
        groove_objs.append(obj)

    # 1. HOOD FRONT LEADING EDGE SEAM (across nose above grille & headlights)
    hood_front = []
    for i in range(15):
        t = i / 14.0
        x = lerp(-0.62, 0.62, t)
        y = -1.965 + 0.055 * (x / 0.62) ** 2
        z = sample_curve(TOP_Z, y) - 0.015
        hood_front.append((x, y, z))
    add_groove_curve("seam_hood_front", hood_front, half_w=0.0045, lip_w=0.006, depth=0.0045, proud_lip=0.0032)

    # 2. HOOD SIDE SEAMS (left & right, from headlight inner corner to cowl/A-pillar)
    for sx in (-1, 1):
        pts = []
        for i in range(12):
            t = i / 11.0
            y = lerp(-1.91, -0.92, t)
            x = sx * lerp(0.615, 0.720, t)
            z = sample_curve(TOP_Z, y) - 0.018
            pts.append((x, y, z))
        add_groove_curve(f"seam_hood_side_{sx}", pts, half_w=0.0042, lip_w=0.0055, depth=0.0042, proud_lip=0.0030)

    # 3. DOOR SEAMS (EK9 3-door long front doors: front vertical, rear vertical at B-pillar, bottom horizontal)
    for sx in (-1, 1):
        # Front vertical door cut (y = -0.76)
        pts_df = []
        for i in range(10):
            t = i / 9.0
            z = lerp(0.225, 0.840, t)
            y = -0.765 - 0.015 * smoothstep(t)
            x = sx * (sample_curve(HALF_W_CURVE, y) + 0.02)
            pts_df.append((x, y, z))
        add_groove_curve(f"seam_door_front_{sx}", pts_df, half_w=0.0045, lip_w=0.006, depth=0.0045, proud_lip=0.0032)

        # Rear vertical door cut (y = +0.415, aligned with B-pillar)
        pts_dr = []
        for i in range(10):
            t = i / 9.0
            z = lerp(0.225, 0.885, t)
            y = 0.415 - 0.018 * math.sin(t * math.pi)
            x = sx * (sample_curve(HALF_W_CURVE, y) + 0.02)
            pts_dr.append((x, y, z))
        add_groove_curve(f"seam_door_rear_{sx}", pts_dr, half_w=0.0045, lip_w=0.006, depth=0.0045, proud_lip=0.0032)

        # Bottom horizontal door seam along rocker/skirt
        pts_db = []
        for i in range(10):
            t = i / 9.0
            y = lerp(-0.765, 0.415, t)
            z = 0.228
            x = sx * (sample_curve(HALF_W_CURVE, y) + 0.02)
            pts_db.append((x, y, z))
        add_groove_curve(f"seam_door_bot_{sx}", pts_db, half_w=0.0040, lip_w=0.0055, depth=0.0040, proud_lip=0.0028)

        # 4. FRONT FENDER / BUMPER SEAM (wheel arch leading edge -> headlight outer corner)
        pts_fb = []
        for i in range(8):
            t = i / 7.0
            y = lerp(-1.585, -1.860, t)
            z = lerp(0.455, 0.565, t)
            x = sx * (sample_curve(HALF_W_CURVE, y) + 0.02)
            pts_fb.append((x, y, z))
        add_groove_curve(f"seam_fbumper_{sx}", pts_fb, half_w=0.0042, lip_w=0.0055, depth=0.0042, proud_lip=0.0030)

        # 5. REAR QUARTER / REAR BUMPER SEAM (rear wheel arch trailing edge -> taillight corner)
        pts_rb = []
        for i in range(8):
            t = i / 7.0
            y = lerp(1.715, 1.985, t)
            z = lerp(0.465, 0.625, t)
            x = sx * (sample_curve(HALF_W_CURVE, y) + 0.02)
            pts_rb.append((x, y, z))
        add_groove_curve(f"seam_rbumper_{sx}", pts_rb, half_w=0.0042, lip_w=0.0055, depth=0.0042, proud_lip=0.0030)

        # 6. ROOF RAIN-CHANNEL GROOVES
        pts_rc = []
        for i in range(10):
            t = i / 9.0
            y = lerp(-0.12, 1.32, t)
            x = sx * (sample_curve(ROOF_W_CURVE, y) - 0.045)
            z = sample_curve(TOP_Z, y) + 0.01
            pts_rc.append((x, y, z))
        add_groove_curve(f"seam_roof_{sx}", pts_rc, half_w=0.0040, lip_w=0.0050, depth=0.0040, proud_lip=0.0026)

    # 7. REAR HATCH PERIMETER SEAM (left side + bottom above bumper + right side)
    hatch_pts = []
    # Left descending
    for i in range(7):
        t = i / 6.0
        z = lerp(0.92, 0.51, t)
        y = lerp(1.945, 2.065, t)
        hatch_pts.append((-0.555, y, z))
    # Bottom across
    for i in range(1, 10):
        t = i / 10.0
        x = lerp(-0.555, 0.555, t)
        hatch_pts.append((x, 2.075, 0.51))
    # Right ascending
    for i in range(7):
        t = i / 6.0
        z = lerp(0.51, 0.92, t)
        y = lerp(2.065, 1.945, t)
        hatch_pts.append((0.555, y, z))
    add_groove_curve("seam_hatch", hatch_pts, half_w=0.0045, lip_w=0.006, depth=0.0045, proud_lip=0.0032)

    # 8. FUEL FILLER DOOR (Tankdeckel) on left rear quarter panel (x < 0)
    fuel_pts = []
    cy_f, cz_f = 1.48, 0.775
    ry_f, rz_f = 0.075, 0.062
    for i in range(16):
        ang = (i / 16.0) * 2.0 * math.pi
        # Superellipse rounded rectangle
        ca, sa = math.cos(ang), math.sin(ang)
        py = cy_f + math.copysign(abs(ca) ** 0.65, ca) * ry_f
        pz = cz_f + math.copysign(abs(sa) ** 0.65, sa) * rz_f
        px = -(sample_curve(HALF_W_CURVE, py) + 0.02)
        fuel_pts.append((px, py, pz))
    add_groove_curve("seam_fuel_door", fuel_pts, half_w=0.0035, lip_w=0.0045, depth=0.0038, proud_lip=0.0024, closed=True)

    return join_objs("Civic_PanelGrooves", groove_objs)

def build_greenhouse_and_trim():
    glass_parts = []
    trim_parts = []
    def surface_pt(y, z_frac, offset_out=0.008):
        z_belt = sample_curve(BELT_Z, y)
        z_top = sample_curve(TOP_Z, y)
        hw = sample_curve(HALF_W_CURVE, y) * 0.962
        rw = sample_curve(ROOF_W_CURVE, y)
        z = lerp(z_belt, z_top - 0.018, z_frac)
        x = lerp(hw, rw, z_frac) + offset_out
        return x, y, z

    def solidify_trim(obj, thickness=0.014, offset=-1.0):
        mod = obj.modifiers.new("Solidify", "SOLIDIFY")
        mod.thickness = thickness
        mod.offset = offset
        apply_mods(obj)
        return obj

    # 1. Front Windshield (recessed -0.006 inside 3D A-pillar frames, 0 transmission!)
    def ws_fn(u, v):
        y = lerp(-0.88, -0.13, v)
        rw = sample_curve(ROOF_W_CURVE, y)
        s = (u - 0.5) * 2.0
        x = s * (rw - 0.018)
        y_bow = y - 0.032 * (1.0 - s * s)
        z = sample_curve(TOP_Z, y) - 0.002 - 0.018 * (s * s)
        return (x, y_bow, z)
    ws = grid_surface("ws_glass", 8, 4, ws_fn, MAT["glass"], flip=False)
    recalc_normals(ws)
    glass_parts.append(ws)

    # Thick 3D A-pillar outer frames + top windshield header + cowl
    for sx in (-1, 1):
        def ap_fn(u, v, s=sx):
            y = lerp(-0.92, -0.08, v)
            rw = sample_curve(ROOF_W_CURVE, y)
            x = s * lerp(rw - 0.055, rw + 0.022, u)
            z = sample_curve(TOP_Z, y) + 0.012 - 0.020 * u
            return (x, y, z)
        ap = grid_surface(f"ap_{sx}", 3, 8, ap_fn, MAT["blacktrim"], flip=(sx < 0))
        recalc_normals(ap)
        solidify_trim(ap, 0.014)
        trim_parts.append(ap)
    trim_parts.append(rounded_box("ws_top_seal", (0.0, -0.12, 1.320), (1.14, 0.055, 0.024), MAT["blacktrim"], 0.006, 1, rot=(math.radians(24), 0, 0)))
    trim_parts.append(rounded_box("cowl", (0.0, -0.905, 0.905), (1.44, 0.12, 0.032), MAT["blacktrim"], 0.008, 1, rot=(math.radians(14), 0, 0)))
    # Front windshield wipers (3D detail!)
    for wx, wy in ((-0.26, -0.85), (0.28, -0.86)):
        trim_parts.append(rounded_box(f"fwiper_{wx:.2f}", (wx, wy, 0.935), (0.44, 0.016, 0.016), MAT["blacktrim"], 0.004, 1, rot=(math.radians(26), math.radians(-8), math.radians(-10))))

    # 2. Side Windows (recessed inside thick 3D black window frames + B-pillar + C-pillar surround)
    for sx in (-1, 1):
        def sw_fn(u, v, s=sx):
            y = lerp(-0.75, 1.32, u)
            zf_min = 0.05 + (0.24 * max(0.0, (-0.30 - y) / 0.46) ** 1.4 if y < -0.30 else 0.0)
            zf_max = 0.92 - (0.26 * max(0.0, (y - 0.95) / 0.38) ** 1.5 if y > 0.95 else 0.0)
            zf = lerp(zf_min, max(zf_min + 0.05, zf_max), v)
            x, yy, z = surface_pt(y, zf, offset_out=-0.006)
            return (s * x, yy, z)
        sw = grid_surface(f"sw_{sx}", 10, 4, sw_fn, MAT["glass"], flip=(sx > 0))
        recalc_normals(sw)
        glass_parts.append(sw)

        # Thick 3D bottom beltline black rubber seal strip
        def sw_bot_fn(u, v, s=sx):
            y = lerp(-0.82, 1.36, u)
            zf = lerp(-0.02, 0.08, v)
            x, yy, z = surface_pt(y, zf, offset_out=0.014)
            return (s * x, yy, z)
        sb = grid_surface(f"sb_{sx}", 10, 2, sw_bot_fn, MAT["blacktrim"], flip=(sx > 0))
        recalc_normals(sb)
        solidify_trim(sb, 0.016)
        trim_parts.append(sb)

        # Thick 3D top roofline black window frame arch (wider to cover roof rail cleanly from Top View!)
        def sw_top_fn(u, v, s=sx):
            y = lerp(-0.78, 1.36, u)
            zf_max = 1.02 - (0.22 * max(0.0, (y - 0.96) / 0.40) ** 1.5 if y > 0.96 else 0.0)
            zf = lerp(zf_max - 0.11, zf_max, v)
            x, yy, z = surface_pt(y, zf, offset_out=0.014)
            return (s * x, yy, z)
        st = grid_surface(f"st_{sx}", 10, 2, sw_top_fn, MAT["blacktrim"], flip=(sx > 0))
        recalc_normals(st)
        solidify_trim(st, 0.016)
        trim_parts.append(st)

        # Thick 3D vertical black B-pillar divider
        def bp_fn(u, v, s=sx):
            y = lerp(0.355, 0.460, u)
            zf = lerp(0.01, 0.99, v)
            x, yy, z = surface_pt(y, zf, offset_out=0.015)
            return (s * x, yy, z)
        bp = grid_surface(f"bp_{sx}", 3, 5, bp_fn, MAT["blacktrim"], flip=(sx > 0))
        recalc_normals(bp)
        solidify_trim(bp, 0.016)
        trim_parts.append(bp)

        # Thick 3D C-pillar rear quarter window seal
        def cp_fn(u, v, s=sx):
            y = lerp(1.26, 1.38, u)
            zf = lerp(0.01, 0.80, v)
            x, yy, z = surface_pt(y, zf, offset_out=0.014)
            return (s * x, yy, z)
        cp = grid_surface(f"cp_{sx}", 3, 4, cp_fn, MAT["blacktrim"], flip=(sx > 0))
        recalc_normals(cp)
        solidify_trim(cp, 0.016)
        trim_parts.append(cp)

        # Championship White side rub-strip (beveled)
        trim_parts.append(rounded_box(f"rub_{sx}", (sx * 0.836, 0.08, 0.545), (0.018, 1.78, 0.036), MAT["paint"], 0.006, 1))
        # Recessed dark finger-cup + sculpted 3D pull door handle!
        trim_parts.append(rounded_box(f"hdl_cup_{sx}", (sx * 0.818, 0.275, 0.785), (0.014, 0.145, 0.056), MAT["panel_gap"], 0.006, 1))
        trim_parts.append(rounded_box(f"hdl_pull_{sx}", (sx * 0.835, 0.275, 0.790), (0.018, 0.125, 0.026), MAT["paint"], 0.007, 1))

    # 3. Rear Hatch Glass (recessed inside 3D black frame)
    def rg_fn(u, v):
        y = lerp(1.42, 1.93, v)
        rw = sample_curve(ROOF_W_CURVE, y)
        s = (u - 0.5) * 2.0
        x = s * (rw - 0.032)
        y_bow = y + 0.020 * (1.0 - s * s)
        z = sample_curve(TOP_Z, y) - 0.002 - 0.014 * (s * s)
        return (x, y_bow, z)
    rg = grid_surface("rg_glass", 8, 4, rg_fn, MAT["glass"], flip=True)
    recalc_normals(rg)
    glass_parts.append(rg)

    # Rear hatch 3D black perimeter frame + lower seal + wiper
    for sx in (-1, 1):
        def rg_side_fn(u, v, s=sx):
            y = lerp(1.40, 1.95, v)
            rw = sample_curve(ROOF_W_CURVE, y)
            x = s * lerp(rw - 0.065, rw + 0.010, u)
            z = sample_curve(TOP_Z, y) + 0.010 - 0.014 * (1.0 - u)
            return (x, y, z)
        rgs = grid_surface(f"rg_s_{sx}", 2, 6, rg_side_fn, MAT["blacktrim"], flip=(sx > 0))
        recalc_normals(rgs)
        solidify_trim(rgs, 0.014)
        trim_parts.append(rgs)
    trim_parts.append(rounded_box("rg_bot_seal", (0.0, 1.945, 0.935), (1.38, 0.038, 0.034), MAT["blacktrim"], 0.008, 1))
    trim_parts.append(rounded_box("rwiper", (0.08, 1.952, 0.972), (0.34, 0.016, 0.016), MAT["blacktrim"], 0.004, 1, rot=(0, math.radians(-8), 0)))
    join_objs("Civic_Glass", glass_parts)
    join_objs("Civic_WindowTrim", trim_parts)

def build_ek9_aero_and_trim():
    aero = []

    # 1. SHARP SCULPTED EK9 TYPE-R FRONT CHIN LIP SPOILER (crisp beveled profile + dark lower splitter edge)
    def flip_fn(u, v):
        s = (u - 0.5) * 2.0
        ang = s * math.pi * 0.46
        x = math.sin(ang) * 0.828
        y_front = -2.092 + (1.0 - math.cos(ang)) * 0.28
        # Crisp stepped lip flare at v=0..0.35, then tuck up into bumper
        flare = 0.022 * (1.0 - v)
        y = y_front - flare + v * 0.12
        z = lerp(0.152, 0.238, v)
        return (x, y, z)
    fl = grid_surface("ek9_front_lip", 10, 3, flip_fn, MAT["paint"], flip=True)
    recalc_normals(fl)
    mod_fl = fl.modifiers.new("Solidify", "SOLIDIFY")
    mod_fl.thickness = 0.016
    mod_fl.offset = -1.0
    apply_mods(fl)
    aero.append(fl)
    # Dark underside splitter blade under front lip
    aero.append(rounded_box("front_splitter", (0.0, -2.045, 0.148), (1.52, 0.14, 0.014), MAT["blacktrim"], 0.004, 1))

    # 2. DEEP RECESSED EK9 TYPE-R UPPER HONEYCOMB GRILLE (true 3D surround frame + recessed honeycomb + 3D ribs!)
    # Outer Championship White OEM Type-R grille bezel surround (4 crisp beveled 3D bars framing the deep pocket!)
    gy = -2.018
    aero.append(rounded_box("ug_frame_top", (0.0, gy - 0.015, 0.642), (0.62, 0.055, 0.022), MAT["paint"], 0.006, 1, rot=(math.radians(-14), 0, 0)))
    aero.append(rounded_box("ug_frame_bot", (0.0, gy - 0.022, 0.526), (0.56, 0.055, 0.022), MAT["paint"], 0.006, 1, rot=(math.radians(-10), 0, 0)))
    for sx in (-1, 1):
        aero.append(rounded_box(f"ug_frame_s_{sx}", (sx * 0.295, gy - 0.018, 0.584), (0.026, 0.055, 0.125), MAT["paint"], 0.006, 1, rot=(math.radians(-12), sx * math.radians(-12), 0)))
    # Inner dark recess walls
    aero.append(rounded_box("ug_recess_in", (0.0, -1.975, 0.584), (0.56, 0.045, 0.105), MAT["panel_gap"], 0.006, 1, rot=(math.radians(-12), 0, 0)))
    # Recessed 512x512 Hex-Honeycomb PBR mesh plane (cleanly visible inside the 3D recessed bezel!)
    def ug_mesh_fn(u, v):
        x = lerp(-0.285, 0.285, u)
        z = lerp(0.528, 0.638, v)
        y = -2.012 + 0.014 * (x / 0.285) ** 2 + (z - 0.584) * 0.18
        return (x, y, z)
    ug_mesh = grid_surface("ug_honeycomb", 6, 3, ug_mesh_fn, MAT["honeycomb"], flip=True, uv_scale=(2.4, 0.75))
    aero.append(ug_mesh)
    # Real 3D recessed grille lattice slats (proud 6 mm in front of honeycomb for crisp Clay depth!)
    for gz in (0.556, 0.584, 0.612):
        aero.append(rounded_box(f"ug_rib_h_{gz:.3f}", (0.0, -2.020, gz), (0.55, 0.016, 0.007), MAT["darkmetal"], 0.0, 1))
    for gx in (-0.20, -0.10, 0.0, 0.10, 0.20):
        aero.append(rounded_box(f"ug_rib_v_{gx:.2f}", (gx, -2.018, 0.584), (0.007, 0.016, 0.102), MAT["darkmetal"], 0.0, 1, rot=(math.radians(-12), 0, 0)))

    # 3. DEEP RECESSED LOWER BUMPER AIR INTAKE (3D surround frame + 512x512 Honeycomb + 3D splitter fins!)
    aero.append(rounded_box("lg_frame_top", (0.0, -2.055, 0.376), (0.94, 0.052, 0.020), MAT["blacktrim"], 0.006, 1))
    aero.append(rounded_box("lg_frame_bot", (0.0, -2.058, 0.236), (0.90, 0.052, 0.020), MAT["blacktrim"], 0.006, 1))
    for sx in (-1, 1):
        aero.append(rounded_box(f"lg_frame_s_{sx}", (sx * 0.455, -2.052, 0.306), (0.026, 0.052, 0.150), MAT["blacktrim"], 0.006, 1, rot=(0, sx * math.radians(-8), 0)))
    aero.append(rounded_box("lg_recess_bk", (0.0, -2.012, 0.306), (0.88, 0.040, 0.130), MAT["panel_gap"], 0.004, 1))
    def lg_mesh_fn(u, v):
        x = lerp(-0.445, 0.445, u)
        z = lerp(0.238, 0.372, v)
        y = -2.048 + 0.018 * (x / 0.445) ** 2
        return (x, y, z)
    lg_mesh = grid_surface("lg_honeycomb", 8, 3, lg_mesh_fn, MAT["honeycomb"], flip=True, uv_scale=(3.6, 0.85))
    aero.append(lg_mesh)
    # 3D horizontal & vertical aero blades inside lower intake
    for gz in (0.272, 0.306, 0.340):
        aero.append(rounded_box(f"lg_rib_h_{gz:.3f}", (0.0, -2.058, gz), (0.88, 0.018, 0.008), MAT["darkmetal"], 0.0, 1))
    for gx in (-0.28, 0.0, 0.28):
        aero.append(rounded_box(f"lg_rib_v_{gx:.2f}", (gx, -2.056, 0.306), (0.010, 0.020, 0.132), MAT["darkmetal"], 0.0, 1))

    # Recessed EK9 side bumper brake-cooling ducts (left & right)
    for sx in (-1, 1):
        aero.append(rounded_box(f"duct_bezel_{sx}", (sx * 0.625, -2.008, 0.312), (0.21, 0.050, 0.105), MAT["blacktrim"], 0.010, 1, rot=(0, 0, sx * math.radians(24))))
        aero.append(rounded_box(f"duct_inner_{sx}", (sx * 0.618, -1.992, 0.312), (0.16, 0.030, 0.072), MAT["panel_gap"], 0.006, 1, rot=(0, 0, sx * math.radians(24))))
        aero.append(rounded_box(f"duct_fin_{sx}", (sx * 0.625, -2.018, 0.312), (0.17, 0.018, 0.009), MAT["darkmetal"], 0.0, 1, rot=(0, 0, sx * math.radians(24))))

    # 4. INTEGRATED EK9 SIDE SKIRTS
    for sx in (-1, 1):
        aero.append(rounded_box(f"skirt_{sx}", (sx * 0.785, 0.065, 0.184), (0.118, 1.82, 0.058), MAT["paint"], 0.014, 1))

    # 5. TRUE 3D FLARED WHEEL ARCH LIPS + DEEP WHEEL-WELL LINERS (crisp shadow line in Clay & Textured!)
    for ay in (Y_FRONT_AXLE, Y_REAR_AXLE):
        for sx in (-1, 1):
            r_lip_in = WHEEL_RADIUS + 0.044
            r_lip_out = r_lip_in + 0.038
            zc = WHEEL_RADIUS + 0.012
            hw_arch = sample_curve(HALF_W_CURVE, ay)
            # 3D Fender arch flare with inward return flange
            def arch_flare_fn(u, v, ay=ay, sx=sx, r0=r_lip_in, r1=r_lip_out, zc=zc, hw=hw_arch):
                ang = lerp(-0.08 * math.pi, 1.08 * math.pi, u)
                # v=0: inner wheel-well return (-0.032), v=0.35: sharp outer edge (+0.016), v=1.0: blended into fender (0.0)
                if v < 0.35:
                    t = v / 0.35
                    r = r0
                    x = sx * (hw - 0.036 + 0.052 * t)
                else:
                    t = (v - 0.35) / 0.65
                    r = lerp(r0, r1, t)
                    x = sx * (hw + 0.016 * (1.0 - smoothstep(t)))
                y = ay - math.cos(ang) * r
                z = max(0.195, zc + math.sin(ang) * r)
                return (x, y, z)
            af = grid_surface(f"arch_flare_{ay:.2f}_{sx}", 10, 4, arch_flare_fn, MAT["paint"], flip=(sx > 0))
            recalc_normals(af)
            aero.append(af)

            # Deep dark inner wheel-well liner arch
            r_wl = WHEEL_RADIUS + 0.042
            def wl_fn(u, v, ay=ay, sx=sx, r=r_wl, zc=zc):
                ang = lerp(-0.12 * math.pi, 1.12 * math.pi, u)
                x = sx * lerp(0.50, hw_arch - 0.025, v)
                y = ay - math.cos(ang) * r
                z = max(0.22, zc + math.sin(ang) * r)
                return (x, y, z)
            wl = grid_surface(f"wl_{ay:.1f}_{sx}", 8, 2, wl_fn, MAT["panel_gap"], flip=(sx < 0))
            recalc_normals(wl)
            aero.append(wl)
            aero.append(rounded_box(f"wl_bk_{ay:.1f}_{sx}", (sx * 0.50, ay, 0.44), (0.04, 0.66, 0.40), MAT["panel_gap"], 0.0, 1))

    # 6. ICONIC EK9 TYPE-R REAR ROOF SPOILER
    for sx in (-1, 1):
        aero.append(rounded_box(f"sp_leg_{sx}", (sx * 0.45, 1.385, 1.305), (0.075, 0.15, 0.058), MAT["paint"], 0.008, 1, rot=(math.radians(16), 0, 0)))
    aero.append(rounded_box("ek9_roof_spoiler", (0.0, 1.440, 1.320), (1.10, 0.240, 0.034), MAT["paint"], 0.011, 1, rot=(math.radians(10), 0, 0)))
    for sx in (-1, 1):
        aero.append(rounded_box(f"sp_end_{sx}", (sx * 0.545, 1.425, 1.308), (0.036, 0.25, 0.058), MAT["paint"], 0.010, 1, rot=(math.radians(10), 0, sx * math.radians(-5))))

    # 7. REAR BUMPER LIP + LICENSE PLATE RECESS + POLISHED SPORT EXHAUST
    aero.append(rounded_box("rear_lip", (0.0, 1.985, 0.252), (1.42, 0.15, 0.066), MAT["paint"], 0.016, 1))
    aero.append(rounded_box("plate_recess", (0.0, 2.055, 0.675), (0.38, 0.032, 0.165), MAT["blacktrim"], 0.008, 1))
    aero.append(rounded_box("plate_blank", (0.0, 2.066, 0.675), (0.32, 0.010, 0.125), MAT["paint"], 0.003, 1))
    bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.044, depth=0.16, location=(0.46, 1.995, 0.222))
    ex = bpy.context.object
    ex.rotation_euler = (math.radians(90), 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    ex.data.materials.append(MAT["chrome"])
    for p in ex.data.polygons: p.use_smooth = True
    aero.append(ex)
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.034, depth=0.024, location=(0.46, 2.072, 0.222))
    ex_in = bpy.context.object
    ex_in.rotation_euler = (math.radians(90), 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    ex_in.data.materials.append(MAT["panel_gap"])
    aero.append(ex_in)

    # 8. SCULPTED SIDE MIRRORS
    for sx in (-1, 1):
        aero.append(rounded_box(f"mir_base_{sx}", (sx * 0.785, -0.66, 0.915), (0.055, 0.10, 0.075), MAT["blacktrim"], 0.008, 1))
        aero.append(rounded_box(f"mir_cap_{sx}", (sx * 0.875, -0.62, 0.945), (0.145, 0.115, 0.088), MAT["paint"], 0.028, 1, rot=(0, 0, sx * math.radians(-10))))
        aero.append(rounded_box(f"mir_gls_{sx}", (sx * 0.875, -0.562, 0.945), (0.115, 0.008, 0.064), MAT["chrome"], 0.003, 1, rot=(0, 0, sx * math.radians(-10))))

    ensure_uvs(aero)
    join_objs("Civic_AeroAndTrim", aero)

def build_lights():
    # --- LARGE DETAILED EK9 GLASS HEADLIGHTS (true open 3D housing + unobstructed chrome reflector + projector + amber corner + clearcoat BLEND glass!) ---
    hl_parts = []
    for sx in (-1, 1):
        yaw = sx * math.radians(22)
        pitch = math.radians(8)
        roll = sx * math.radians(-4)
        # 1. Deep dark BACK wall of headlight cavity (set cleanly behind reflector so nothing clips through!)
        hl_parts.append(rounded_box(f"hl_back_{sx}", (sx * 0.565, -1.895, 0.610), (0.405, 0.036, 0.140), MAT["panel_gap"], 0.010, 1, rot=(pitch, roll, yaw)))
        # 2. Hollow 4-sided 3D Black Bezel Frame (top, bottom, inner, outer walls — completely OPEN in front!)
        hl_parts.append(rounded_box(f"hl_b_top_{sx}", (sx * 0.570, -1.965, 0.682), (0.415, 0.110, 0.018), MAT["blacktrim"], 0.005, 1, rot=(pitch, roll, yaw)))
        hl_parts.append(rounded_box(f"hl_b_bot_{sx}", (sx * 0.570, -1.978, 0.538), (0.415, 0.110, 0.018), MAT["blacktrim"], 0.005, 1, rot=(pitch, roll, yaw)))
        hl_parts.append(rounded_box(f"hl_b_in_{sx}",  (sx * 0.375, -2.015, 0.610), (0.020, 0.100, 0.145), MAT["blacktrim"], 0.005, 1, rot=(pitch, roll, yaw)))
        hl_parts.append(rounded_box(f"hl_b_out_{sx}", (sx * 0.768, -1.885, 0.612), (0.020, 0.100, 0.138), MAT["blacktrim"], 0.005, 1, rot=(pitch, roll, sx * math.radians(36))))
        # 3. Bright Multi-Faceted Chrome Reflector Backing + Vertical Divider (100% visible through clearcoat glass!)
        hl_parts.append(rounded_box(f"hl_ref_bk_{sx}", (sx * 0.525, -1.948, 0.610), (0.285, 0.030, 0.116), MAT["chrome"], 0.010, 1, rot=(pitch, roll, yaw)))
        hl_parts.append(rounded_box(f"hl_ref_top_{sx}", (sx * 0.525, -1.978, 0.664), (0.275, 0.068, 0.012), MAT["chrome"], 0.004, 1, rot=(pitch, roll, yaw)))
        hl_parts.append(rounded_box(f"hl_ref_bot_{sx}", (sx * 0.525, -1.988, 0.556), (0.275, 0.068, 0.012), MAT["chrome"], 0.004, 1, rot=(pitch, roll, yaw)))
        # Main Beam 3D Chrome Projector Shroud (crisp ring clearly visible in Clay & Textured!)
        bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.052, depth=0.055, location=(sx * 0.540, -1.978, 0.612))
        shroud = bpy.context.object
        shroud.rotation_euler = (math.radians(82), 0, sx * math.radians(20))
        bpy.ops.object.transform_apply(rotation=True)
        shroud.data.materials.append(MAT["chrome"])
        for p in shroud.data.polygons: p.use_smooth = True
        hl_parts.append(shroud)
        # Inner dark projector ring rim
        bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.042, depth=0.060, location=(sx * 0.540, -1.982, 0.612))
        pr_in = bpy.context.object
        pr_in.rotation_euler = (math.radians(82), 0, sx * math.radians(20))
        bpy.ops.object.transform_apply(rotation=True)
        pr_in.data.materials.append(MAT["darkmetal"])
        for p in pr_in.data.polygons: p.use_smooth = True
        hl_parts.append(pr_in)
        # 4. Round Projector / Halogen Bulb Lens Dome
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.036, location=(sx * 0.540, -1.998, 0.612))
        bulb = bpy.context.object
        bulb.scale = (1.0, 0.55, 1.0)
        bpy.ops.object.transform_apply(scale=True)
        bulb.data.materials.append(MAT["headlight"])
        for p in bulb.data.polygons: p.use_smooth = True
        hl_parts.append(bulb)
        # Inner High-Beam Chrome Bowl + Glowing Filament Cap
        bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.034, depth=0.045, location=(sx * 0.432, -2.008, 0.608))
        hb = bpy.context.object
        hb.rotation_euler = (math.radians(82), 0, sx * math.radians(15))
        bpy.ops.object.transform_apply(rotation=True)
        hb.data.materials.append(MAT["chrome"])
        for p in hb.data.polygons: p.use_smooth = True
        hl_parts.append(hb)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.018, location=(sx * 0.432, -2.022, 0.608))
        hb_b = bpy.context.object
        hb_b.data.materials.append(MAT["headlight"])
        for p in hb_b.data.polygons: p.use_smooth = True
        hl_parts.append(hb_b)
        # 5. Crisp Glossy Amber Corner Turn-Signal Chamber (nested cleanly inside outer corner of headlamp!)
        hl_parts.append(rounded_box(f"hl_amber_{sx}", (sx * 0.708, -1.922, 0.614), (0.110, 0.068, 0.110), MAT["amber"], 0.014, 1, rot=(math.radians(8), 0, sx * math.radians(32))))
        # 6. Sweeping Curved Glossy Clearcoat Outer Cover Glass (alphaMode: BLEND, 0 transmission!)
        def hl_glass_fn(u, v, s=sx):
            x = s * lerp(0.372, 0.770, u)
            z = lerp(0.542, 0.680, v)
            y = -2.044 + 0.165 * (u ** 1.55) + 0.032 * v - 0.010 * math.sin(u * math.pi) * math.sin(v * math.pi)
            return (x, y, z)
        hlg = grid_surface(f"hl_glass_{sx}", 6, 4, hl_glass_fn, MAT["head_glass"], flip=(sx > 0))
        hl_parts.append(hlg)
    join_objs("Headlights", hl_parts)

    # --- TAILLIGHTS (iconic EK9 tall vertical corner taillights with dark 3D bezel seals) ---
    tl_parts = []
    for sx in (-1, 1):
        tl_parts.append(rounded_box(f"tl_bezel_{sx}", (sx * 0.682, 1.976, 0.772), (0.228, 0.155, 0.275), MAT["blacktrim"], 0.018, 1, rot=(math.radians(-6), 0, sx * math.radians(-16))))
        tl_parts.append(rounded_box(f"tl_main_{sx}", (sx * 0.685, 1.988, 0.775), (0.205, 0.145, 0.132), MAT["taillight"], 0.016, 1, rot=(math.radians(-6), 0, sx * math.radians(-16))))
        tl_parts.append(rounded_box(f"tl_clr_{sx}", (sx * 0.688, 1.996, 0.682), (0.198, 0.138, 0.064), MAT["amber"], 0.014, 1, rot=(math.radians(-4), 0, sx * math.radians(-16))))
    join_objs("Taillights", tl_parts)

    # --- BRAKELIGHTS ---
    brk_parts = []
    for sx in (-1, 1):
        brk_parts.append(rounded_box(f"brk_{sx}", (sx * 0.678, 1.978, 0.875), (0.195, 0.132, 0.086), MAT["brakelight"], 0.015, 1, rot=(math.radians(-10), 0, sx * math.radians(-16))))
    brk_parts.append(rounded_box("brk_3rd", (0.0, 1.505, 1.300), (0.30, 0.025, 0.022), MAT["brakelight"], 0.005, 1))
    join_objs("Brakelights", brk_parts)

def build_interior():
    int_parts = []
    int_parts.append(rounded_box("cab_floor", (0.0, 0.25, 0.24), (1.36, 1.95, 0.06), MAT["blacktrim"], 0.01, 1))
    int_parts.append(rounded_box("cab_tunnel", (0.0, 0.05, 0.36), (0.20, 1.45, 0.20), MAT["blacktrim"], 0.02, 1))
    int_parts.append(rounded_box("dash_main", (0.0, -0.62, 0.78), (1.38, 0.42, 0.22), MAT["blacktrim"], 0.035, 1))
    int_parts.append(rounded_box("shift_boot", (0.0, -0.22, 0.49), (0.09, 0.11, 0.08), MAT["blacktrim"], 0.015, 1))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.025, location=(0.0, -0.22, 0.59))
    knob = bpy.context.object
    knob.data.materials.append(MAT["chrome"])
    for p in knob.data.polygons: p.use_smooth = True
    int_parts.append(knob)
    for sx in (-1, 1):
        cx = sx * 0.355
        int_parts.append(rounded_box(f"seat_b_{sx}", (cx, 0.12, 0.42), (0.46, 0.48, 0.11), MAT["seat_red"], 0.03, 1))
        for bx in (-0.21, 0.21):
            int_parts.append(rounded_box(f"seat_bl_{sx}_{bx:.2f}", (cx + bx, 0.12, 0.47), (0.08, 0.46, 0.12), MAT["seat_red"], 0.025, 1))
        int_parts.append(rounded_box(f"seat_bk_{sx}", (cx, 0.38, 0.77), (0.44, 0.12, 0.62), MAT["seat_red"], 0.035, 1, rot=(math.radians(-16), 0, 0)))
        int_parts.append(rounded_box(f"seat_hr_{sx}", (cx, 0.46, 1.11), (0.24, 0.10, 0.18), MAT["seat_red"], 0.03, 1, rot=(math.radians(-10), 0, 0)))
    int_parts.append(rounded_box("rear_bench_b", (0.0, 0.92, 0.46), (1.22, 0.44, 0.12), MAT["blacktrim"], 0.03, 1))
    int_parts.append(rounded_box("rear_bench_bk", (0.0, 1.16, 0.76), (1.20, 0.12, 0.48), MAT["blacktrim"], 0.03, 1, rot=(math.radians(-18), 0, 0)))
    join_objs("Civic_Interior", int_parts)

    dg_parts = []
    dg_parts.append(rounded_box("dg_hood", (-0.355, -0.58, 0.895), (0.34, 0.16, 0.13), MAT["blacktrim"], 0.022, 1))
    for ox, rad in ((-0.090, 0.044), (0.0, 0.052), (0.090, 0.040)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=rad, depth=0.010, location=(-0.355 + ox, -0.505, 0.895))
        dial = bpy.context.object
        dial.rotation_euler = (math.radians(74), 0, 0)
        bpy.ops.object.transform_apply(rotation=True)
        dial.data.materials.append(MAT["gauge"])
        dg_parts.append(dial)
        dg_parts.append(rounded_box(f"dg_nd_{ox:.2f}", (-0.355 + ox, -0.498, 0.895), (0.005, 0.005, rad * 0.72), MAT["caliper"], 0.0, 1, rot=(math.radians(74), 0, math.radians(-28))))
    join_objs("DashGauges", dg_parts)

    sw_parts = []
    bpy.ops.mesh.primitive_torus_add(major_segments=16, minor_segments=6, major_radius=0.165, minor_radius=0.016, location=(0, 0, 0))
    rim = bpy.context.object
    rim.data.materials.append(MAT["blacktrim"])
    for p in rim.data.polygons: p.use_smooth = True
    sw_parts.append(rim)
    for ang_deg in (0, 180, 270):
        ang = math.radians(ang_deg)
        sp = rounded_box(f"sw_sp_{ang_deg}", (math.cos(ang) * 0.082, math.sin(ang) * 0.082, -0.006), (0.145, 0.028, 0.014), MAT["darkmetal"], 0.003, 1, rot=(0, 0, ang))
        sw_parts.append(sp)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.048, depth=0.030, location=(0, 0, 0))
    hub = bpy.context.object
    hub.data.materials.append(MAT["blacktrim"])
    for p in hub.data.polygons: p.use_smooth = True
    sw_parts.append(hub)
    sw = join_objs("SteeringWheel", sw_parts)
    sw.rotation_euler = (math.radians(68), 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    sw.location = (-0.355, -0.350, 0.845)

def build_wheel_and_caliper(wheel_name, loc, side):
    parts = []
    n_seg = 24
    hw = TIRE_WIDTH * 0.5
    r_out = WHEEL_RADIUS
    r_rim = 0.208

    # 1. Smooth 24-seg Performance Tire with rounded shoulder
    prof = [
        (-hw * 0.86, r_rim),
        (-hw,        r_rim + 0.028),
        (-hw,        r_out - 0.024),
        (-hw * 0.80, r_out),
        ( 0.0,       r_out + 0.002),
        ( hw * 0.80, r_out),
        ( hw,        r_out - 0.024),
        ( hw,        r_rim + 0.028),
        ( hw * 0.86, r_rim),
    ]
    verts = []
    n_p = len(prof)
    for i in range(n_seg):
        a = (i / n_seg) * 2.0 * math.pi
        ca, sa = math.cos(a), math.sin(a)
        for px, pr in prof:
            verts.append((px, ca * pr, sa * pr))
    faces = []
    for i in range(n_seg):
        ni = (i + 1) % n_seg
        for k in range(n_p - 1):
            a = i * n_p + k
            b = a + 1
            c = ni * n_p + k + 1
            d = ni * n_p + k
            faces.append((a, b, c, d))
    tire = mesh_from_py(f"{wheel_name}_tire", verts, faces, mat=MAT["tire"], smooth=True)
    recalc_normals(tire)
    parts.append(tire)

    # 2. DEEP-DISH STEPPED RIM BARREL + OUTER LIP (revolved open barrel!)
    r_in = r_rim - 0.020
    rim_prof = [
        (side * (-hw * 0.80), r_in),
        (side * ( hw * 0.42), r_in),
        (side * ( hw * 0.56), r_rim - 0.012),
        (side * ( hw * 0.86), r_rim - 0.006),
        (side * ( hw * 0.90), r_rim + 0.005),
        (side * ( hw * 0.78), r_rim + 0.005),
        (side * (-hw * 0.80), r_rim),
    ]
    rverts = []
    nrp = len(rim_prof)
    for i in range(n_seg):
        a = (i / n_seg) * 2.0 * math.pi
        ca, sa = math.cos(a), math.sin(a)
        for px, pr in rim_prof:
            rverts.append((px, ca * pr, sa * pr))
    rfaces = []
    for i in range(n_seg):
        ni = (i + 1) % n_seg
        for k in range(nrp - 1):
            a = i * nrp + k
            b = a + 1
            c = ni * nrp + k + 1
            d = ni * nrp + k
            rfaces.append((a, b, c, d))
    rim_ring = mesh_from_py(f"{wheel_name}_rim", rverts, rfaces, mat=MAT["rim_white"], smooth=True)
    recalc_normals(rim_ring)
    parts.append(rim_ring)

    # Dark inner wheel backplate
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=r_in + 0.002, depth=0.010, location=(side * (-hw * 0.70), 0, 0))
    back = bpy.context.object
    back.rotation_euler = (0, math.radians(90), 0)
    bpy.ops.object.transform_apply(rotation=True)
    back.data.materials.append(MAT["panel_gap"])
    parts.append(back)

    # 3. DEEP CONCAVE 5-SPOKE FORGED ALLOY SPOKES (angled sharply inward from outer lip to recessed hub!)
    x_hub = side * 0.026
    x_lip = side * 0.072
    r_hub = 0.056
    r_sp_end = r_rim - 0.010
    for i in range(5):
        ang = (i / 5.0) * 2.0 * math.pi + 0.18
        ca, sa = math.cos(ang), math.sin(ang)
        ty, tz = -sa, ca  # tangential vector perpendicular to spoke axis
        # Build tapered concave 3D spoke bar (4 stations from hub to rim lip)
        s_verts = []
        stations = [
            (r_hub * 0.85, x_hub,                   0.020, 0.014),
            (r_hub * 1.45, lerp(x_hub, x_lip, 0.25), 0.019, 0.015),
            (r_sp_end * 0.72, lerp(x_hub, x_lip, 0.72), 0.016, 0.013),
            (r_sp_end,     x_lip,                   0.014, 0.011),
        ]
        for sr, sx_p, w_half, d_half in stations:
            cy_p, cz_p = ca * sr, sa * sr
            # 4 corners of spoke cross-section (front-left, front-right, back-right, back-left)
            s_verts.append((sx_p + side * d_half, cy_p - ty * w_half, cz_p - tz * w_half))
            s_verts.append((sx_p + side * d_half, cy_p + ty * w_half, cz_p + tz * w_half))
            s_verts.append((sx_p - side * d_half, cy_p + ty * w_half * 0.85, cz_p + tz * w_half * 0.85))
            s_verts.append((sx_p - side * d_half, cy_p - ty * w_half * 0.85, cz_p - tz * w_half * 0.85))
        s_faces = []
        for st_i in range(len(stations) - 1):
            b0 = st_i * 4
            b1 = (st_i + 1) * 4
            for k in range(4):
                nk = (k + 1) % 4
                s_faces.append((b0 + k, b0 + nk, b1 + nk, b1 + k))
        sp = mesh_from_py(f"{wheel_name}_sp_{i}", s_verts, s_faces, mat=MAT["rim_white"], smooth=True)
        recalc_normals(sp)
        parts.append(sp)

    # Recessed Center Hub Pocket + 5 Chrome Lug Nuts!
    bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.056, depth=0.022, location=(x_hub - side * 0.004, 0, 0))
    hub = bpy.context.object
    hub.rotation_euler = (0, math.radians(90), 0)
    bpy.ops.object.transform_apply(rotation=True)
    hub.data.materials.append(MAT["rim_white"])
    for p in hub.data.polygons: p.use_smooth = True
    parts.append(hub)
    # Center cap ring (no logo)
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.020, depth=0.026, location=(x_hub - side * 0.002, 0, 0))
    cap = bpy.context.object
    cap.rotation_euler = (0, math.radians(90), 0)
    bpy.ops.object.transform_apply(rotation=True)
    cap.data.materials.append(MAT["darkmetal"])
    for p in cap.data.polygons: p.use_smooth = True
    parts.append(cap)
    # 5 Metallic Chrome Lug Nuts arranged on 5-bolt PCD
    for i in range(5):
        ang = (i / 5.0) * 2.0 * math.pi + 0.18
        ly = math.cos(ang) * 0.036
        lz = math.sin(ang) * 0.036
        bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.0075, depth=0.020, location=(x_hub + side * 0.008, ly, lz))
        lug = bpy.context.object
        lug.rotation_euler = (0, math.radians(90), 0)
        bpy.ops.object.transform_apply(rotation=True)
        lug.data.materials.append(MAT["chrome"])
        parts.append(lug)

    # 4. METALLIC SLOTTED & CROSS-DRILLED BRAKE ROTOR DISC (with planar radial UV mapping for 512x512 Rotor PBR!)
    r_rot = 0.160
    x_rot = side * 0.018
    n_rot = 18
    rot_verts = [(x_rot + side * 0.009, 0.0, 0.0), (x_rot - side * 0.009, 0.0, 0.0)]
    rot_uvs = [(0.5, 0.5), (0.5, 0.5)]
    for i in range(n_rot):
        a = (i / n_rot) * 2.0 * math.pi
        ca, sa = math.cos(a), math.sin(a)
        rot_verts.append((x_rot + side * 0.009, ca * r_rot, sa * r_rot))
        rot_uvs.append((0.5 + 0.49 * ca, 0.5 + 0.49 * sa))
        rot_verts.append((x_rot - side * 0.009, ca * r_rot, sa * r_rot))
        rot_uvs.append((0.5 + 0.49 * ca, 0.5 + 0.49 * sa))
    rot_faces = []
    for i in range(n_rot):
        ni = (i + 1) % n_rot
        f0 = 2 + i * 2
        f1 = 2 + ni * 2
        b0 = f0 + 1
        b1 = f1 + 1
        rot_faces.append((0, f0, f1) if side > 0 else (0, f1, f0))
        rot_faces.append((1, b1, b0) if side > 0 else (1, b0, b1))
        rot_faces.append((f0, b0, b1, f1) if side > 0 else (f0, f1, b1, b0))
    rotor = mesh_from_py(f"{wheel_name}_rotor", rot_verts, rot_faces, mat=MAT["rotor"], smooth=False, uvs=rot_uvs)
    recalc_normals(rotor)
    parts.append(rotor)

    ensure_uvs(parts)
    wheel = join_objs(wheel_name, parts)
    wheel.location = loc

    # 5. SCULPTED CONTINUOUS CURVED RED BREMBO-STYLE BRAKE CALIPER (smooth arc prism hugging rotor!)
    cal_parts = []
    is_front = loc[1] < 0
    a_center = math.radians(15) if is_front else math.radians(165)
    n_arc = 6
    r_in_c, r_out_c = 0.112, 0.164
    x0_c = loc[0] + side * 0.004
    x1_c = loc[0] + side * 0.052
    c_verts = []
    for i in range(n_arc):
        t = (i / (n_arc - 1)) * 2.0 - 1.0
        a = a_center + t * math.radians(30)
        ca, sa = math.cos(a), math.sin(a)
        # Taper ends slightly for organic forged Brembo caliper silhouette
        taper = 1.0 - 0.18 * (t * t)
        xo = lerp(x0_c, x1_c, taper)
        c_verts.append((x0_c, loc[1] + ca * r_in_c,  loc[2] + sa * r_in_c))
        c_verts.append((xo,   loc[1] + ca * r_in_c,  loc[2] + sa * r_in_c))
        c_verts.append((xo,   loc[1] + ca * r_out_c, loc[2] + sa * r_out_c))
        c_verts.append((x0_c, loc[1] + ca * r_out_c, loc[2] + sa * r_out_c))
    c_faces = []
    for i in range(n_arc - 1):
        b0 = i * 4
        b1 = (i + 1) * 4
        for k in range(4):
            nk = (k + 1) % 4
            c_faces.append((b0 + k, b0 + nk, b1 + nk, b1 + k))
    # Cap both ends
    c_faces.append((0, 3, 2, 1))
    bl = (n_arc - 1) * 4
    c_faces.append((bl, bl + 1, bl + 2, bl + 3))
    cal_body = mesh_from_py(f"{wheel_name}_cal_arc", c_verts, c_faces, mat=MAT["caliper"], smooth=True)
    recalc_normals(cal_body)
    cal_parts.append(cal_body)
    # Metallic chrome center bridge plate on caliper face
    cy_m = loc[1] + math.cos(a_center) * 0.140
    cz_m = loc[2] + math.sin(a_center) * 0.140
    cal_parts.append(rounded_box("cal_pin", (loc[0] + side * 0.053, cy_m, cz_m), (0.008, 0.022, 0.052), MAT["chrome"], 0.002, 1, rot=(a_center, 0, 0)))
    cal = join_objs(wheel_name.replace("Wheel", "Caliper"), cal_parts)
    return wheel, cal

def wire_occlusion(mat, img):
    nt = mat.node_tree
    # Avoid double-wiring if already wired
    for n in nt.nodes:
        if n.type == "GROUP" and n.node_tree and n.node_tree.name == "glTF Material Output":
            return
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    ng = bpy.data.node_groups.get("glTF Material Output")
    if ng is None:
        ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    g = nt.nodes.new("ShaderNodeGroup")
    g.node_tree = ng
    nt.links.new(tex.outputs["Color"], g.inputs["Occlusion"])

def ensure_uvs(meshes):
    for obj in meshes:
        if not obj.data.uv_layers:
            uv_layer = obj.data.uv_layers.new(name="UVMap")
            for poly in obj.data.polygons:
                for li in poly.loop_indices:
                    v = obj.data.vertices[obj.data.loops[li].vertex_index].co
                    u = (v.x + 1.0) * 0.5
                    w = (v.z / 1.4)
                    uv_layer.data[li].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, w)))

def world_bounds():
    bpy.context.view_layer.update()
    mn = [1e9, 1e9, 1e9]
    mx = [-1e9, -1e9, -1e9]
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        for v in obj.data.vertices:
            w = obj.matrix_world @ v.co
            for i in range(3):
                mn[i] = min(mn[i], w[i])
                mx[i] = max(mx[i], w[i])
    return mn, mx

def tri_count():
    total = 0
    for obj in scene.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    return total

def shift_to_ground():
    mn, _ = world_bounds()
    mz = mn[2]
    print(f"min_z before shift: {mz:.6f}")
    if abs(mz) > 1e-6:
        for obj in scene.objects:
            if obj.type != "MESH":
                continue
            if obj.name.startswith("Wheel_") or obj.name == "SteeringWheel":
                obj.location.z -= mz
            else:
                obj.data.transform(Matrix.Translation((0, 0, -mz)))
    mn2, mx2 = world_bounds()
    print(f"min_z after shift:  {mn2[2]:.6f}")
    print(f"BBox Blender (X=W, Y=L, Z=H): W={mx2[0]-mn2[0]:.4f}m, L={mx2[1]-mn2[1]:.4f}m, H={mx2[2]-mn2[2]:.4f}m")

def main():
    generate_procedural_textures()

    # GT7 Materials (0 Transmission everywhere!)
    MAT["paint"] = new_mat("Mat_EK9_ChampionshipWhite", srgb("#F2EFE6"), 0.10, 0.14, coat=1.0, coat_rough=0.04, spec=0.65)
    MAT["panel_gap"] = new_mat("Mat_EK9_PanelGap", srgb("#07080A"), 0.0, 0.92, spec=0.04)
    MAT["blacktrim"] = new_mat("Mat_EK9_BlackTrim", srgb("#0D0F13"), 0.06, 0.44, spec=0.30)
    MAT["darkmetal"] = new_mat("Mat_EK9_DarkMetal", srgb("#1B1F26"), 0.72, 0.30, spec=0.55)
    MAT["glass"] = new_mat("Mat_EK9_Glass", srgb("#060B12"), 0.10, 0.03, alpha=0.66, coat=1.0, coat_rough=0.015, spec=0.75, backface_cull=True)
    MAT["head_glass"] = new_mat("Mat_EK9_HeadlightGlass", srgb("#EEF5FC"), 0.06, 0.02, alpha=0.22, coat=1.0, coat_rough=0.015, spec=0.80, backface_cull=True)
    MAT["headlight"] = new_mat("Mat_EK9_HeadlightBulb", srgb("#F6FAFF"), 0.10, 0.06, emission=srgb("#EEF5FF"), estr=1.45)
    MAT["amber"] = new_mat("Mat_EK9_AmberLens", srgb("#E07808"), 0.08, 0.10, coat=1.0, coat_rough=0.03, spec=0.65)
    MAT["taillight"] = new_mat("Mat_EK9_Taillight", srgb("#8A060E"), 0.06, 0.08, coat=1.0, coat_rough=0.03, emission=srgb("#D80A14"), estr=0.65)
    MAT["brakelight"] = new_mat("Mat_EK9_Brakelight", srgb("#A80810"), 0.06, 0.08, coat=1.0, coat_rough=0.03, emission=srgb("#FF1818"), estr=0.95)
    MAT["tire"] = new_mat("Mat_EK9_Tire", srgb("#0A0B0D"), 0.0, 0.84, spec=0.10)
    MAT["rim_white"] = new_mat("Mat_EK9_WheelWhite", srgb("#EFECE4"), 0.16, 0.14, coat=1.0, coat_rough=0.04, spec=0.65)
    MAT["chrome"] = new_mat("Mat_EK9_Chrome", srgb("#DCE2EA"), 0.98, 0.07, spec=0.80)
    MAT["caliper"] = new_mat("Mat_EK9_RedCaliper", srgb("#D80B14"), 0.16, 0.18, coat=1.0, coat_rough=0.05, spec=0.60)
    MAT["seat_red"] = new_mat("Mat_EK9_TypeRSeatRed", srgb("#9E0E18"), 0.0, 0.78, spec=0.15)
    MAT["gauge"] = new_mat("Mat_EK9_DashGauge", srgb("#F0F2F6"), 0.05, 0.18, emission=srgb("#FFE8C0"), estr=0.95)

    # 512x512 Textured PBR Materials (BaseColor + Normal + AO)
    MAT["honeycomb"] = new_textured_mat("Mat_EK9_Honeycomb", TEX["hc_base"], TEX["hc_nor"], TEX["hc_ao"], metallic=0.35, roughness=0.38, spec=0.45)
    MAT["rotor"] = new_textured_mat("Mat_EK9_SlottedRotor", TEX["rotor_base"], TEX["rotor_nor"], TEX["rotor_ao"], metallic=0.75, roughness=0.24, spec=0.75)

    body = build_body_quad_cage()
    build_3d_panel_grooves(body)
    build_greenhouse_and_trim()
    build_ek9_aero_and_trim()
    build_lights()
    build_interior()

    wheel_hubs = {
        "Wheel_FL": ((-TRACK_HALF, Y_FRONT_AXLE, WHEEL_RADIUS), -1),
        "Wheel_FR": (( TRACK_HALF, Y_FRONT_AXLE, WHEEL_RADIUS),  1),
        "Wheel_RL": ((-TRACK_HALF, Y_REAR_AXLE,  WHEEL_RADIUS), -1),
        "Wheel_RR": (( TRACK_HALF, Y_REAR_AXLE,  WHEEL_RADIUS),  1),
    }
    for wname, (wloc, wside) in wheel_hubs.items():
        build_wheel_and_caliper(wname, wloc, wside)

    shift_to_ground()

    meshes = [o for o in scene.objects if o.type == "MESH"]
    ensure_uvs(meshes)
    used_mats = set()
    for obj in meshes:
        for slot in obj.material_slots:
            if slot.material:
                used_mats.add(slot.material)
    for m in used_mats:
        wire_occlusion(m, TEX["ao_atlas"])

    for obj in list(scene.objects):
        if obj.type in {"CAMERA", "LIGHT"}:
            bpy.data.objects.remove(obj, do_unlink=True)

    print(f"TOTAL TRIS: {tri_count()} | MESHES: {len(meshes)} | MATS: {len(used_mats)}")
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_apply=True,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
    )
    print(f"EXPORTED: {OUT_GLB} ({OUT_GLB.stat().st_size:,} bytes)")

if __name__ == "__main__":
    main()
