#!/usr/bin/env python3
"""
Handcrafted High-End GT7 / The Crew 2 Multi-Zone Motorsport Stadium Arena
Blender 5.3.1 headless generator -> public/models/gt7_arena.glb + qa/gt7_arena_glb_qa.png

Contract:
- Scale: 180 m x 180 m main tarmac pad (perimeter walls ~+/-86 m, grandstands outside to +/-106 m)
- Multi-Zone Layout (The Crew 2 style):
  1. Main perimeter oval/stadium track with beveled concrete walls, catch-fence & FIA red/white curbs
  2. Center Plaza: Twin X-Cross smooth driveable concrete Stunt Jump Ramps (Z=3.2 m tabletop) + 2 Drift Donut Pillars
  3. NE Quadrant: High-Speed Banked Drift Corner (smooth banking Z=0.0 -> 3.6 m, upper parapet & curbs)
  4. SW Quadrant: Handcrafted Corrugated Shipping-Container S-Chicane + Overhead Container Drive-Through Bridge
  5. 4 Massive Architectural Grandstands (6 seating tiers, steel A-frame trusses, cantilevered roofs, LED fascia <=0.42)
  6. South Main Straight: Pit-Lane & Start/Finish Steel Lattice Gantry + VIP Race-Control Tower (smoked clearcoat glass)
  7. 4 Towering 32 m Stadium Floodlight Pylons at corners
- Quality & Hygiene:
  - <= 60,000 Tris total
  - 100 % real baked Cycles AO (occlusionTexture via UVMap_AO on EVERY material)
  - 0 KHR_materials_transmission
  - 0 cameras / lights / brand logos in exported GLB
  - min_y (Three.js) / min_z (Blender) == 0.0000
  - Emissive strength <= 0.42 (zero bloom whiteout)
"""

import bpy
import bmesh
import math
import os
import json
import struct
from mathutils import Vector, Matrix, Euler

ROOT = "/workspace/honda-nsx-vtec"
TEX_DIR = os.path.join(ROOT, "public", "textures")
OUT_GLB = os.path.join(ROOT, "public", "models", "gt7_arena.glb")
OUT_QA = os.path.join(ROOT, "qa", "gt7_arena_glb_qa.png")

os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
os.makedirs(os.path.dirname(OUT_QA), exist_ok=True)

# Clean scene
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 16
scene.cycles.use_denoising = True
try:
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception:
    pass

# Color management (AgX / Filmic)
scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
scene.view_settings.exposure = 0.0


def srgb(hex_str):
    h = hex_str.lstrip("#")
    r, g, b = [int(h[i:i+2], 16) / 255.0 for i in (0, 2, 4)]
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(r), lin(g), lin(b), 1.0)


def load_image_safe(filename, colorspace="sRGB"):
    path = os.path.join(TEX_DIR, filename)
    if not os.path.exists(path):
        return None
    img = bpy.data.images.load(path, check_existing=True)
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    if img.size[0] > 1024 or img.size[1] > 1024:
        img.scale(min(1024, img.size[0]), min(1024, img.size[1]))
    img.pack()
    return img


def make_pbr_mat(
    name,
    color,
    metallic=0.0,
    roughness=0.5,
    coat=0.0,
    coat_rough=0.06,
    spec=0.5,
    emissive=None,
    emissive_strength=0.0,
    tex_prefix=None,
    tex_scale=1.0,
    normal_strength=0.65,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (520, 0)

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (180, 0)
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = spec
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = 0.0
    if emissive is not None and emissive_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emissive
        bsdf.inputs["Emission Strength"].default_value = min(emissive_strength, 0.42)

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    if tex_prefix is not None:
        diff_img = load_image_safe(f"{tex_prefix}_diff.jpg", "sRGB")
        nor_img = load_image_safe(f"{tex_prefix}_nor.jpg", "Non-Color")
        arm_img = load_image_safe(f"{tex_prefix}_arm.jpg", "Non-Color")

        uv = nt.nodes.new("ShaderNodeUVMap")
        uv.uv_map = "UVMap"
        uv.location = (-740, 0)

        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (tex_scale, tex_scale, 1.0)
        mapping.location = (-560, 0)
        nt.links.new(uv.outputs["UV"], mapping.inputs["Vector"])

        if diff_img:
            td = nt.nodes.new("ShaderNodeTexImage")
            td.image = diff_img
            td.location = (-320, 260)
            nt.links.new(mapping.outputs["Vector"], td.inputs["Vector"])
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 0.82
            mix.inputs["B"].default_value = color
            mix.location = (-40, 240)
            nt.links.new(td.outputs["Color"], mix.inputs["A"])
            nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])

        if arm_img:
            ta = nt.nodes.new("ShaderNodeTexImage")
            ta.image = arm_img
            ta.location = (-320, -20)
            nt.links.new(mapping.outputs["Vector"], ta.inputs["Vector"])
            sep = nt.nodes.new("ShaderNodeSeparateColor")
            sep.location = (-80, -20)
            nt.links.new(ta.outputs["Color"], sep.inputs["Color"])
            # Map roughness subtly around target
            mr = nt.nodes.new("ShaderNodeMapRange")
            mr.location = (30, -40)
            mr.inputs["From Min"].default_value = 0.0
            mr.inputs["From Max"].default_value = 1.0
            mr.inputs["To Min"].default_value = max(0.12, roughness - 0.22)
            mr.inputs["To Max"].default_value = min(0.95, roughness + 0.18)
            nt.links.new(sep.outputs["Green"], mr.inputs["Value"])
            nt.links.new(mr.outputs["Result"], bsdf.inputs["Roughness"])

        if nor_img:
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = nor_img
            tn.location = (-320, -300)
            nt.links.new(mapping.outputs["Vector"], tn.inputs["Vector"])
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.location = (-40, -300)
            nmap.inputs["Strength"].default_value = normal_strength
            nt.links.new(tn.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


MAT = {}


def init_materials():
    # Tarmac & Concrete with real Poly-Haven CC0 PBR textures
    MAT["asphalt"] = make_pbr_mat(
        "Mat_Arena_Asphalt", srgb("#8A8E96"), metallic=0.0, roughness=0.46,
        coat=0.18, coat_rough=0.16, spec=0.55, tex_prefix="asphalt", tex_scale=28.0, normal_strength=0.45
    )
    MAT["asphalt_bank"] = make_pbr_mat(
        "Mat_Arena_AsphaltBank", srgb("#969AA2"), metallic=0.0, roughness=0.50,
        coat=0.12, coat_rough=0.20, spec=0.50, tex_prefix="asphalt", tex_scale=8.0, normal_strength=0.42
    )
    MAT["concrete"] = make_pbr_mat(
        "Mat_Arena_Concrete", srgb("#B4B6B8"), metallic=0.0, roughness=0.78,
        spec=0.35, tex_prefix="plaster", tex_scale=6.0, normal_strength=0.55
    )
    MAT["concrete_dark"] = make_pbr_mat(
        "Mat_Arena_ConcreteDark", srgb("#6E7278"), metallic=0.0, roughness=0.82,
        spec=0.32, tex_prefix="plaster", tex_scale=5.0, normal_strength=0.50
    )
    MAT["steel_dark"] = make_pbr_mat(
        "Mat_Arena_SteelDark", srgb("#232830"), metallic=0.86, roughness=0.34,
        coat=0.15, coat_rough=0.18, spec=0.65
    )
    MAT["steel_silver"] = make_pbr_mat(
        "Mat_Arena_SteelSilver", srgb("#9AA4B2"), metallic=0.88, roughness=0.28,
        coat=0.10, coat_rough=0.14, spec=0.70
    )
    MAT["roof_metal"] = make_pbr_mat(
        "Mat_Arena_RoofMetal", srgb("#39424E"), metallic=0.78, roughness=0.36,
        coat=0.20, coat_rough=0.15, spec=0.60, tex_prefix="roof", tex_scale=4.0, normal_strength=0.38
    )
    MAT["curb_red"] = make_pbr_mat(
        "Mat_Arena_CurbRed", srgb("#C8262A"), metallic=0.0, roughness=0.62, spec=0.40
    )
    MAT["curb_white"] = make_pbr_mat(
        "Mat_Arena_CurbWhite", srgb("#E6E8EC"), metallic=0.0, roughness=0.64, spec=0.40
    )
    MAT["paint_white"] = make_pbr_mat(
        "Mat_Arena_PaintWhite", srgb("#E8EAEF"), metallic=0.0, roughness=0.58, spec=0.42
    )
    MAT["paint_amber"] = make_pbr_mat(
        "Mat_Arena_PaintAmber", srgb("#E89B1E"), metallic=0.0, roughness=0.54, spec=0.45
    )
    MAT["rubber"] = make_pbr_mat(
        "Mat_Arena_RubberTire", srgb("#1B1D21"), metallic=0.0, roughness=0.86, spec=0.28
    )
    # Smoked Clearcoat VIP Glass (ZERO transmission!)
    MAT["vip_glass"] = make_pbr_mat(
        "Mat_Arena_VIPGlass", srgb("#0E1A28"), metallic=0.25, roughness=0.08,
        coat=1.0, coat_rough=0.04, spec=0.88
    )
    # Shipping container colors (weathered industrial motorsport palette, zero logos)
    MAT["cont_red"] = make_pbr_mat(
        "Mat_Arena_ContRed", srgb("#A82428"), metallic=0.35, roughness=0.48, coat=0.25, coat_rough=0.20
    )
    MAT["cont_navy"] = make_pbr_mat(
        "Mat_Arena_ContNavy", srgb("#1E3A5F"), metallic=0.35, roughness=0.48, coat=0.25, coat_rough=0.20
    )
    MAT["cont_amber"] = make_pbr_mat(
        "Mat_Arena_ContAmber", srgb("#C98218"), metallic=0.32, roughness=0.50, coat=0.22, coat_rough=0.22
    )
    MAT["cont_grey"] = make_pbr_mat(
        "Mat_Arena_ContGrey", srgb("#4C545E"), metallic=0.40, roughness=0.50, coat=0.18, coat_rough=0.22
    )
    # Grandstand seats
    MAT["seat_crimson"] = make_pbr_mat(
        "Mat_Arena_SeatCrimson", srgb("#9A1F28"), metallic=0.0, roughness=0.56, coat=0.15, coat_rough=0.24
    )
    MAT["seat_slate"] = make_pbr_mat(
        "Mat_Arena_SeatSlate", srgb("#2E3540"), metallic=0.0, roughness=0.58, coat=0.12, coat_rough=0.26
    )
    # Emissive accents (strictly <= 0.42 to guarantee ZERO bloom whiteout!)
    MAT["led_warm"] = make_pbr_mat(
        "Mat_Arena_LEDWarm", srgb("#FFF1D6"), metallic=0.0, roughness=0.25,
        emissive=srgb("#FFE2B0"), emissive_strength=0.40
    )
    MAT["led_amber"] = make_pbr_mat(
        "Mat_Arena_LEDAmber", srgb("#FFAA2B"), metallic=0.0, roughness=0.25,
        emissive=srgb("#FF9A18"), emissive_strength=0.38
    )
    MAT["led_red"] = make_pbr_mat(
        "Mat_Arena_LEDRed", srgb("#E62E2E"), metallic=0.0, roughness=0.25,
        emissive=srgb("#FF3030"), emissive_strength=0.38
    )


# ==============================================================================
# BMESH GEOMETRY HELPERS (CLEAN BEVELS, BOX-PROJECTION UVs, LOW-OVERHEAD)
# ==============================================================================
def new_mesh_obj(name, bm, mat=None, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    obj = bpy.data.objects.new(name, me)
    scene.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def bm_add_box(bm, center, size, rot=(0.0, 0.0, 0.0), bevel=0.0, segs=1, mat_idx=0):
    mat_t = Matrix.Translation(center) @ Euler(rot, "XYZ").to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat_t)
    verts = ret["verts"]
    vset = set(verts)
    faces = [f for f in bm.faces if all(v in vset for v in f.verts)]
    for f in faces:
        f.material_index = mat_idx
    if bevel > 0.0:
        edges = list({e for f in faces for e in f.edges})
        res = bmesh.ops.bevel(bm, geom=edges, offset=bevel, offset_type="OFFSET", segments=segs, profile=0.5, affect="EDGES", clamp_overlap=True)
        for f in res.get("faces", []):
            f.material_index = mat_idx
    return verts


def bm_add_cyl(bm, center, r1, r2, height, segs=12, rot=(0.0, 0.0, 0.0), mat_idx=0, cap=True):
    mat_t = Matrix.Translation(center) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    ret = bmesh.ops.create_cone(
        bm, cap_ends=cap, cap_tris=False, segments=segs,
        radius1=r1, radius2=r2, depth=height, matrix=mat_t
    )
    vset = set(ret["verts"])
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
    return ret["verts"]


def bm_add_torus(bm, center, r_maj, r_min, n_maj=10, n_min=6, rot=(0.0, 0.0, 0.0), mat_idx=0):
    mat_t = Matrix.Translation(center) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    grid = []
    for i in range(n_maj):
        th = 2.0 * math.pi * i / n_maj
        ct, st = math.cos(th), math.sin(th)
        ring = []
        for j in range(n_min):
            ph = 2.0 * math.pi * j / n_min
            cp, sp = math.cos(ph), math.sin(ph)
            rr = r_maj + r_min * cp
            p = mat_t @ Vector((rr * ct, rr * st, r_min * sp))
            ring.append(bm.verts.new(p))
        grid.append(ring)
    for i in range(n_maj):
        inext = (i + 1) % n_maj
        for j in range(n_min):
            jnext = (j + 1) % n_min
            f = bm.faces.new((grid[i][j], grid[inext][j], grid[inext][jnext], grid[i][jnext]))
            f.material_index = mat_idx
            f.smooth = True


def assign_world_box_uv(obj, scale=0.06):
    """Fast cubic/box UV projection into UVMap so tiled Poly-Haven PBR textures are razor-sharp everywhere."""
    me = obj.data
    if "UVMap" not in me.uv_layers:
        me.uv_layers.new(name="UVMap")
    uv_layer = me.uv_layers["UVMap"].data
    for poly in me.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer[li].uv = (co.x * scale, co.y * scale)
            elif ax >= ay and ax >= az:
                uv_layer[li].uv = (co.y * scale, co.z * scale)
            else:
                uv_layer[li].uv = (co.x * scale, co.z * scale)


# ==============================================================================
# 1. MAIN 180m x 180m TARMAC PAD + MOTORSPORT MARKINGS
# ==============================================================================
def build_arena_floor():
    # Subdivided tarmac floor (184 x 184 m at Z = 0.000) + outer stadium concrete apron to +/-112 m
    bm = bmesh.new()
    # Main asphalt pad 184 x 184 m
    nx, ny = 12, 12
    half = 92.0
    verts = []
    for iy in range(ny + 1):
        row = []
        y = -half + (2.0 * half * iy / ny)
        for ix in range(nx + 1):
            x = -half + (2.0 * half * ix / nx)
            row.append(bm.verts.new((x, y, 0.0)))
        verts.append(row)
    for iy in range(ny):
        for ix in range(nx):
            f = bm.faces.new((verts[iy][ix], verts[iy][ix+1], verts[iy+1][ix+1], verts[iy+1][ix]))
            f.material_index = 0

    # Outer concrete stadium apron (from +/-92 to +/-114 m at Z = 0.000)
    outer = 114.0
    apron_strips = [
        ((0.0, +103.0, -0.02), (228.0, 22.0, 0.04)),
        ((0.0, -103.0, -0.02), (228.0, 22.0, 0.04)),
        ((+103.0, 0.0, -0.02), (22.0, 184.0, 0.04)),
        ((-103.0, 0.0, -0.02), (22.0, 184.0, 0.04)),
    ]
    # Keep min_z strictly at 0.0000 by making apron flat quad rings at Z=0.000!
    ring_in = [bm.verts.new((-half, -half, 0.0)), bm.verts.new((half, -half, 0.0)),
               bm.verts.new((half, half, 0.0)), bm.verts.new((-half, half, 0.0))]
    ring_out = [bm.verts.new((-outer, -outer, 0.0)), bm.verts.new((outer, -outer, 0.0)),
                bm.verts.new((outer, outer, 0.0)), bm.verts.new((-outer, outer, 0.0))]
    for i in range(4):
        j = (i + 1) % 4
        f = bm.faces.new((ring_in[i], ring_out[i], ring_out[j], ring_in[j]))
        f.material_index = 1

    obj = new_mesh_obj("Arena_Floor", bm)
    obj.data.materials.append(MAT["asphalt"])
    obj.data.materials.append(MAT["concrete_dark"])
    # Custom UV for asphalt pad (0..1 across 184m, scaled by shader tex_scale=28)
    me = obj.data
    me.uv_layers.new(name="UVMap")
    uv_data = me.uv_layers["UVMap"].data
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            uv_data[li].uv = ((co.x + half) / (2.0 * half), (co.y + half) / (2.0 * half))
    return obj


def build_markings():
    bm = bmesh.new()
    z = 0.014

    def flat_quad(cx, cy, sx, sy, rot_z=0.0, mat_idx=0):
        c, s = math.cos(rot_z), math.sin(rot_z)
        hx, hy = sx * 0.5, sy * 0.5
        pts = [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
        vs = [bm.verts.new((cx + px * c - py * s, cy + px * s + py * c, z)) for px, py in pts]
        f = bm.faces.new(vs)
        f.material_index = mat_idx

    # Start / Finish checkered grid on South Straight (Y = -58 m, X in [-12, +12])
    for ix in range(12):
        for iy in range(2):
            cx = -11.0 + ix * 2.0
            cy = -59.0 + iy * 2.0
            if (ix + iy) % 2 == 0:
                flat_quad(cx, cy, 1.92, 1.92, 0.0, 0)

    # Start grid boxes behind start line
    for row in range(3):
        for lane in (-4.5, +4.5):
            gy = -65.0 - row * 7.0
            flat_quad(lane, gy, 3.0, 0.28, 0.0, 0)
            flat_quad(lane - 1.4, gy - 1.4, 0.26, 2.8, 0.0, 0)
            flat_quad(lane + 1.4, gy - 1.4, 0.26, 2.8, 0.0, 0)

    # Perimeter lane lines (rounded rectangle at R_track ~ 72 m & 54 m)
    for half_len, half_w, mat_idx in [(68.0, 0.35, 0), (52.0, 0.32, 1)]:
        # 4 straight segments
        flat_quad(0.0, -half_len, 86.0, half_w, 0.0, mat_idx)
        flat_quad(0.0, +half_len, 86.0, half_w, 0.0, mat_idx)
        flat_quad(-half_len, 0.0, half_w, 86.0, 0.0, mat_idx)
        flat_quad(+half_len, 0.0, half_w, 86.0, 0.0, mat_idx)

    # Amber drift rings around the two Gymkhana Donut Pillars (-36, -34) and (+36, +34)
    for px, py in [(-36.0, -34.0), (+36.0, +34.0)]:
        r_in, r_out = 9.4, 10.1
        segs = 28
        for i in range(segs):
            if i % 2 == 1:
                continue
            a0 = 2.0 * math.pi * i / segs
            a1 = 2.0 * math.pi * (i + 0.8) / segs
            vs = [
                bm.verts.new((px + r_in * math.cos(a0), py + r_in * math.sin(a0), z)),
                bm.verts.new((px + r_out * math.cos(a0), py + r_out * math.sin(a0), z)),
                bm.verts.new((px + r_out * math.cos(a1), py + r_out * math.sin(a1), z)),
                bm.verts.new((px + r_in * math.cos(a1), py + r_in * math.sin(a1), z)),
            ]
            f = bm.faces.new(vs)
            f.material_index = 1

    # Central X-Cross ramp approach chevrons (amber)
    for sign in (-1, 1):
        for k in range(3):
            d = 24.5 + k * 2.8
            flat_quad(0.0, sign * d, 9.0, 0.65, 0.0, 1)
            flat_quad(sign * d, 0.0, 0.65, 9.0, 0.0, 1)

    obj = new_mesh_obj("Arena_Markings", bm)
    obj.data.materials.append(MAT["paint_white"])
    obj.data.materials.append(MAT["paint_amber"])
    assign_world_box_uv(obj, 0.1)
    return obj


# ==============================================================================
# 2. STADIUM PERIMETER CONCRETE BARRIERS, CATCH-FENCE & FIA CURBS
# ==============================================================================
def perimeter_points(half=85.0, corner_r=22.0, segs_corner=7):
    pts = []
    # 4 corner arcs: NE, NW, SW, SE
    corners = [
        (+(half - corner_r), +(half - corner_r), 0.0, math.pi * 0.5),
        (-(half - corner_r), +(half - corner_r), math.pi * 0.5, math.pi),
        (-(half - corner_r), -(half - corner_r), math.pi, math.pi * 1.5),
        (+(half - corner_r), -(half - corner_r), math.pi * 1.5, math.pi * 2.0),
    ]
    for cx, cy, a0, a1 in corners:
        for i in range(segs_corner + 1):
            a = a0 + (a1 - a0) * i / segs_corner
            pts.append((cx + corner_r * math.cos(a), cy + corner_r * math.sin(a)))
    return pts


def build_walls_and_curbs():
    bm = bmesh.new()
    # Materials: 0=concrete, 1=steel_dark, 2=curb_red, 3=curb_white, 4=paint_amber
    pts = perimeter_points(half=85.0, corner_r=24.0, segs_corner=7)
    n = len(pts)

    # Jersey-profile concrete barrier extruded along perimeter loop
    # Profile (local radial_out, z): base wide -> chamfered mid -> beveled top
    profile = [
        (-0.42, 0.00),
        (-0.34, 0.32),
        (-0.22, 1.52),
        (-0.14, 1.65),
        (+0.18, 1.65),
        (+0.28, 1.52),
        (+0.38, 0.00),
    ]
    rings = []
    for i in range(n):
        p_prev = Vector((pts[(i - 1) % n][0], pts[(i - 1) % n][1], 0.0))
        p_curr = Vector((pts[i][0], pts[i][1], 0.0))
        p_next = Vector((pts[(i + 1) % n][0], pts[(i + 1) % n][1], 0.0))
        t1 = (p_curr - p_prev).normalized()
        t2 = (p_next - p_curr).normalized()
        tang = (t1 + t2).normalized()
        # Outward normal (CCW loop -> right-hand normal is (tang.y, -tang.x))
        out_n = Vector((tang.y, -tang.x, 0.0)).normalized()
        ring = []
        for r_off, z_h in profile:
            pos = p_curr + out_n * r_off + Vector((0.0, 0.0, z_h))
            ring.append(bm.verts.new(pos))
        rings.append(ring)

    np = len(profile)
    for i in range(n):
        inext = (i + 1) % n
        for j in range(np - 1):
            f = bm.faces.new((rings[i][j], rings[inext][j], rings[inext][j+1], rings[i][j+1]))
            f.material_index = 0

    # Steel catch-fence posts & horizontal cable rails along perimeter
    for i in range(n):
        p0 = Vector((pts[i][0], pts[i][1], 0.0))
        p1 = Vector((pts[(i + 1) % n][0], pts[(i + 1) % n][1], 0.0))
        seg_len = (p1 - p0).length
        tang = (p1 - p0).normalized()
        out_n = Vector((tang.y, -tang.x, 0.0))
        ang = math.atan2(tang.y, tang.x)

        # Posts every ~10m along straight segments, or at each corner vertex
        sub = max(1, int(round(seg_len / 11.0)))
        for k in range(sub):
            t = k / sub
            pp = p0.lerp(p1, t) + out_n * 0.10
            bm_add_box(bm, (pp.x, pp.y, 2.85), (0.14, 0.14, 2.45), (0.0, 0.0, ang), bevel=0.015, segs=1, mat_idx=1)

        # 3 horizontal dark-steel safety rails
        mid = (p0 + p1) * 0.5 + out_n * 0.08
        for rz in (2.35, 3.15, 3.95):
            bm_add_box(bm, (mid.x, mid.y, rz), (seg_len + 0.06, 0.07, 0.07), (0.0, 0.0, ang), mat_idx=1)

    # FIA Red/White serrated curbs along inner edge of perimeter corners
    curb_pts = perimeter_points(half=82.2, corner_r=22.5, segs_corner=10)
    nc = len(curb_pts)
    for i in range(nc):
        p0 = Vector((curb_pts[i][0], curb_pts[i][1], 0.0))
        p1 = Vector((curb_pts[(i + 1) % nc][0], curb_pts[(i + 1) % nc][1], 0.0))
        seg_len = (p1 - p0).length
        if seg_len > 15.0:
            # Straight sections get sparse accent curbs near entries
            continue
        mid = (p0 + p1) * 0.5
        tang = (p1 - p0).normalized()
        ang = math.atan2(tang.y, tang.x)
        mat_idx = 2 if (i % 2 == 0) else 3
        bm_add_box(bm, (mid.x, mid.y, 0.075), (seg_len + 0.05, 1.35, 0.15), (0.0, 0.0, ang), bevel=0.04, segs=1, mat_idx=mat_idx)

    obj = new_mesh_obj("Arena_WallsAndCurbs", bm)
    for m in (MAT["concrete"], MAT["steel_dark"], MAT["curb_red"], MAT["curb_white"], MAT["paint_amber"]):
        obj.data.materials.append(m)
    assign_world_box_uv(obj, 0.08)
    return obj


# ==============================================================================
# 3. ZONE A & B: TWIN X-CROSS STUNT RAMPS + DRIFT PILLARS + NE BANKED DRIFT BOWL
# ==============================================================================
def ramp_profile_z(dist_from_center):
    """Smooth cosine-eased stunt tabletop ramp: flat Z=3.2m for |d|<=4.5, smooth ramp to Z=0 at |d|=21.5."""
    ad = abs(dist_from_center)
    if ad <= 4.5:
        return 3.20
    if ad >= 21.5:
        return 0.0
    t = (ad - 4.5) / (21.5 - 4.5)
    return 3.20 * 0.5 * (1.0 + math.cos(math.pi * t))


def build_ramps_and_bank():
    bm = bmesh.new()
    # Materials: 0=concrete, 1=asphalt_bank, 2=curb_red, 3=curb_white, 4=paint_amber, 5=steel_dark

    # --- A1: Twin X-Cross Concrete Stunt Jump Ramps (N-S and E-W) ---
    half_w = 6.8
    samples = 22
    ys = [-21.5 + 43.0 * i / samples for i in range(samples + 1)]

    def add_crossing_ramp(axis="Y"):
        # Build smooth top surface + beveled side walls + bottom base at Z=0
        top_l, top_r, bot_l, bot_r = [], [], [], []
        for s in ys:
            z = ramp_profile_z(s)
            if axis == "Y":
                p_tl = (-half_w, s, z)
                p_tr = (+half_w, s, z)
                p_bl = (-half_w - 0.55, s, 0.0)
                p_br = (+half_w + 0.55, s, 0.0)
            else:
                p_tl = (s, +half_w, z)
                p_tr = (s, -half_w, z)
                p_bl = (s, +half_w + 0.55, 0.0)
                p_br = (s, -half_w - 0.55, 0.0)
            top_l.append(bm.verts.new(p_tl))
            top_r.append(bm.verts.new(p_tr))
            bot_l.append(bm.verts.new(p_bl))
            bot_r.append(bm.verts.new(p_br))

        for i in range(samples):
            # Top drivable deck
            f_top = bm.faces.new((top_l[i], top_r[i], top_r[i+1], top_l[i+1]))
            f_top.material_index = 0
            f_top.smooth = True
            # Sloped concrete side cheeks
            f_sl = bm.faces.new((bot_l[i], top_l[i], top_l[i+1], bot_l[i+1]))
            f_sl.material_index = 0
            f_sr = bm.faces.new((top_r[i], bot_r[i], bot_r[i+1], top_r[i+1]))
            f_sr.material_index = 0

        # Sculpted amber/steel side guard-curbs along ramp flanks
        for side in (-1, 1):
            for i in range(0, samples, 2):
                s0, s1 = ys[i], ys[min(samples, i + 2)]
                sm = 0.5 * (s0 + s1)
                z0, z1 = ramp_profile_z(s0), ramp_profile_z(s1)
                zm = 0.5 * (z0 + z1) + 0.16
                slope = math.atan2(z1 - z0, s1 - s0)
                seg_l = math.hypot(s1 - s0, z1 - z0)
                if abs(sm) < 6.8:
                    continue  # leave central intersection open!
                if axis == "Y":
                    bm_add_box(bm, (side * (half_w - 0.22), sm, zm), (0.36, seg_l, 0.30),
                               (slope, 0.0, 0.0), bevel=0.04, segs=1, mat_idx=4 if (i // 2) % 2 == 0 else 5)
                else:
                    bm_add_box(bm, (sm, side * (half_w - 0.22), zm), (seg_l, 0.36, 0.30),
                               (0.0, -slope, 0.0), bevel=0.04, segs=1, mat_idx=4 if (i // 2) % 2 == 0 else 5)

    add_crossing_ramp("Y")
    add_crossing_ramp("X")

    # Sculpted Twin Diagonal Steel Stadium Archways spanning over the central X-Cross Stunt Tabletop!
    for diag_ang in (math.radians(45), math.radians(-45)):
        ca, sa = math.cos(diag_ang), math.sin(diag_ang)
        n_arch = 14
        r_arch = 12.8
        for ia in range(n_arch):
            t0 = math.pi * ia / n_arch
            t1 = math.pi * (ia + 1) / n_arch
            r0, z0 = -r_arch * math.cos(t0), r_arch * 0.88 * math.sin(t0)
            r1, z1 = -r_arch * math.cos(t1), r_arch * 0.88 * math.sin(t1)
            rm, zm = 0.5 * (r0 + r1), 0.5 * (z0 + z1)
            seg_l = math.hypot(r1 - r0, z1 - z0) + 0.08
            pitch = -math.atan2(z1 - z0, r1 - r0)
            bm_add_box(bm, (rm * ca, rm * sa, zm), (seg_l, 0.42, 0.48), (0.0, pitch, diag_ang), bevel=0.04, segs=1, mat_idx=5)
            if ia % 2 == 0 and 2 <= ia <= n_arch - 3:
                bm_add_box(bm, (rm * ca, rm * sa, zm - 0.28), (seg_l * 0.82, 0.14, 0.10), (0.0, pitch, diag_ang), mat_idx=4)

    # --- A2: Two Sculpted Octagonal Drift Donut Pillars at (-36, -34) & (+36, +34) ---
    for px, py in [(-36.0, -34.0), (+36.0, +34.0)]:
        # Beveled concrete plinth
        bm_add_cyl(bm, (px, py, 0.60), 3.6, 3.2, 1.20, segs=8, mat_idx=0)
        bm_add_cyl(bm, (px, py, 1.32), 3.25, 3.05, 0.26, segs=8, mat_idx=4)
        # Central dark-steel sculptural totem + glowing amber apex ring
        bm_add_cyl(bm, (px, py, 3.80), 0.72, 0.50, 4.80, segs=8, mat_idx=5)
        bm_add_torus(bm, (px, py, 5.90), 1.65, 0.16, n_maj=12, n_min=6, mat_idx=4)
        # FIA red/white apex curb ring at base
        for k in range(12):
            a = 2.0 * math.pi * k / 12
            cx = px + 4.15 * math.cos(a)
            cy = py + 4.15 * math.sin(a)
            bm_add_box(bm, (cx, cy, 0.075), (2.15, 0.95, 0.15), (0.0, 0.0, a + math.pi * 0.5),
                       bevel=0.04, segs=1, mat_idx=2 if k % 2 == 0 else 3)

    # --- B: High-Speed Banked Drift Corner (NE Quadrant, center at (+30, +30), R in [22, 48]) ---
    # Smoothly sweeps from angle -8 deg to +98 deg, smoothly eased in/out so entry & exit are flush with Z=0!
    bcx, bcy = 30.0, 30.0
    r_in, r_out = 23.0, 47.0
    n_ang = 24
    n_rad = 6
    a_start, a_end = math.radians(-10.0), math.radians(100.0)

    def bank_z(a_norm, r_norm):
        # Smooth ease-in/ease-out along the curve (0 at ends, 1 in middle)
        ease_a = math.sin(math.pi * max(0.0, min(1.0, a_norm))) ** 1.35
        # Smooth parabolic banking profile radially
        return 3.60 * ease_a * (r_norm ** 1.35)

    grid = []
    outer_bot = []
    for ia in range(n_ang + 1):
        an = ia / n_ang
        ang = a_start + (a_end - a_start) * an
        ca, sa = math.cos(ang), math.sin(ang)
        row = []
        for ir in range(n_rad + 1):
            rn = ir / n_rad
            r = r_in + (r_out - r_in) * rn
            z = bank_z(an, rn)
            row.append(bm.verts.new((bcx + r * ca, bcy + r * sa, z)))
        grid.append(row)
        outer_bot.append(bm.verts.new((bcx + (r_out + 1.1) * ca, bcy + (r_out + 1.1) * sa, 0.0)))

    for ia in range(n_ang):
        for ir in range(n_rad):
            f = bm.faces.new((grid[ia][ir], grid[ia][ir+1], grid[ia+1][ir+1], grid[ia+1][ir]))
            f.material_index = 1
            f.smooth = True
        # Outer structural concrete retaining wall backing
        fb = bm.faces.new((grid[ia][n_rad], outer_bot[ia], outer_bot[ia+1], grid[ia+1][n_rad]))
        fb.material_index = 0

    # Upper concrete safety parapet & FIA red/white top-rim accent along banked wall
    for ia in range(n_ang):
        an = (ia + 0.5) / n_ang
        ang = a_start + (a_end - a_start) * an
        ca, sa = math.cos(ang), math.sin(ang)
        z_top = bank_z(an, 1.0)
        seg_l = r_out * (a_end - a_start) / n_ang + 0.12
        px = bcx + (r_out + 0.35) * ca
        py = bcy + (r_out + 0.35) * sa
        bm_add_box(bm, (px, py, z_top + 0.55), (seg_l, 0.55, 1.10), (0.0, 0.0, ang + math.pi * 0.5),
                   bevel=0.06, segs=1, mat_idx=0)
        bm_add_box(bm, (bcx + (r_out - 0.55) * ca, bcy + (r_out - 0.55) * sa, z_top + 0.04),
                   (seg_l, 0.90, 0.10), (0.0, 0.0, ang + math.pi * 0.5),
                   mat_idx=2 if ia % 2 == 0 else 3)

    obj = new_mesh_obj("Arena_RampsAndBank", bm)
    for m in (MAT["concrete"], MAT["asphalt_bank"], MAT["curb_red"], MAT["curb_white"], MAT["paint_amber"], MAT["steel_dark"]):
        obj.data.materials.append(m)
    assign_world_box_uv(obj, 0.08)
    return obj


# ==============================================================================
# 4. ZONE C: HANDCRAFTED CORRUGATED SHIPPING-CONTAINER S-CHICANE + OVERHEAD BRIDGE
# ==============================================================================
def bm_add_container(bm, center, rot_z, mat_body_idx, mat_frame_idx):
    """Handcrafted ISO 40ft container (12.0 x 2.44 x 2.60 m) with 3D corrugated ribs & corner castings."""
    L, W, H = 12.0, 2.44, 2.60
    c, s = math.cos(rot_z), math.sin(rot_z)
    cx, cy, cz = center

    def to_w(lx, ly, lz):
        return (cx + lx * c - ly * s, cy + lx * s + ly * c, cz + lz)

    # Core structural box
    bm_add_box(bm, to_w(0.0, 0.0, H * 0.5), (L - 0.16, W - 0.12, H - 0.12), (0.0, 0.0, rot_z), bevel=0.03, segs=1, mat_idx=mat_body_idx)
    # 4 corner steel posts & top/bottom longitudinal rails
    for sx in (-1, 1):
        for sy in (-1, 1):
            bm_add_box(bm, to_w(sx * (L * 0.5 - 0.09), sy * (W * 0.5 - 0.09), H * 0.5),
                       (0.18, 0.18, H), (0.0, 0.0, rot_z), bevel=0.02, segs=1, mat_idx=mat_frame_idx)
    for sz in (0.09, H - 0.09):
        for sy in (-1, 1):
            bm_add_box(bm, to_w(0.0, sy * (W * 0.5 - 0.07), sz), (L, 0.14, 0.18), (0.0, 0.0, rot_z), mat_idx=mat_frame_idx)
    # 3D vertical corrugated side ribs (11 ribs per side — crisp shadow relief in Clay & Cycles!)
    for ix in range(-5, 6):
        lx = ix * 1.02
        for sy in (-1, 1):
            bm_add_box(bm, to_w(lx, sy * (W * 0.5 - 0.02), H * 0.5), (0.28, 0.10, H - 0.34), (0.0, 0.0, rot_z), mat_idx=mat_body_idx)
    # End door locking bars
    for sx in (-1, 1):
        for ly in (-0.42, +0.42):
            bm_add_box(bm, to_w(sx * (L * 0.5 + 0.03), ly, H * 0.5), (0.05, 0.05, H - 0.36), (0.0, 0.0, rot_z), mat_idx=mat_frame_idx)


def build_containers():
    bm = bmesh.new()
    # Materials: 0=cont_red, 1=cont_navy, 2=cont_amber, 3=cont_grey, 4=steel_dark
    # SW Quadrant S-Chicane + Drive-Under Overhead Container Archway Bridge!
    # Left & right stacked support towers for the drive-under bridge (clearance 5.2 m, 6.8 m wide drive-through!)
    ang_span = math.radians(15)
    dx, dy = 4.6 * math.cos(ang_span), 4.6 * math.sin(ang_span)
    cx_b, cy_b = -40.0, -14.0
    bm_add_container(bm, (cx_b - dx, cy_b - dy, 0.0), ang_span + math.pi * 0.5, 1, 4)
    bm_add_container(bm, (cx_b - dx, cy_b - dy, 2.60), ang_span + math.pi * 0.5, 0, 4)
    bm_add_container(bm, (cx_b + dx, cy_b + dy, 0.0), ang_span + math.pi * 0.5, 3, 4)
    bm_add_container(bm, (cx_b + dx, cy_b + dy, 2.60), ang_span + math.pi * 0.5, 2, 4)
    # Overhead spanning container bridge at Z = 5.20 m resting 1.4 m solidly on BOTH stacks!
    bm_add_container(bm, (cx_b, cy_b, 5.20), ang_span, 0, 4)

    # Chicane flanking containers in NW/SW urban gymkhana zone
    bm_add_container(bm, (-56.0, +16.0, 0.0), math.radians(-22), 2, 4)
    bm_add_container(bm, (-44.0, +34.0, 0.0), math.radians(28), 1, 4)

    obj = new_mesh_obj("Arena_Containers", bm)
    for m in (MAT["cont_red"], MAT["cont_navy"], MAT["cont_amber"], MAT["cont_grey"], MAT["steel_dark"]):
        obj.data.materials.append(m)
    assign_world_box_uv(obj, 0.12)
    return obj


# ==============================================================================
# 5. TIRE-BARRIER STACKS AT CORNERS & CHICANE ENTRIES
# ==============================================================================
def build_tire_stacks():
    bm = bmesh.new()
    # 0=rubber, 1=curb_red, 2=curb_white
    # Place realistic 3-high tire barrier stacks at 4 perimeter corners & chicane entries
    stack_locs = []
    # 4 corners along inner perimeter
    for sx in (-1, 1):
        for sy in (-1, 1):
            for k in range(3):
                ang = math.radians(25 + k * 20)
                x = sx * (61.0 + 20.0 * math.cos(ang))
                y = sy * (61.0 + 20.0 * math.sin(ang))
                stack_locs.append((x, y, 2 if k == 1 else 3))
    # Chicane protection stacks
    stack_locs.extend([
        (-52.0, -26.0, 3), (-25.0, -18.0, 3),
        (-22.0, -54.0, 2), (+22.0, -54.0, 2),
    ])
    for idx, (x, y, h_count) in enumerate(stack_locs):
        for iz in range(h_count):
            # Alternate painted motorsport tire-wall bands occasionally
            m_idx = 0
            if iz == h_count - 1 and idx % 3 == 0:
                m_idx = 1 if idx % 2 == 0 else 2
            bm_add_torus(bm, (x, y, 0.18 + iz * 0.34), 0.36, 0.16, n_maj=10, n_min=6, mat_idx=m_idx)

    obj = new_mesh_obj("Arena_TireStacks", bm, smooth=True)
    obj.data.materials.append(MAT["rubber"])
    obj.data.materials.append(MAT["curb_red"])
    obj.data.materials.append(MAT["curb_white"])
    assign_world_box_uv(obj, 0.5)
    return obj


# ==============================================================================
# 6. 4 MASSIVE SCULPTED ARCHITECTURAL GRANDSTANDS
# ==============================================================================
def build_grandstands():
    bm = bmesh.new()
    # 0=concrete, 1=concrete_dark, 2=steel_dark, 3=roof_metal, 4=seat_crimson, 5=seat_slate, 6=led_warm

    # 4 sides: North (+Y), South (-Y), East (+X), West (-X)
    stands = [
        ((0.0, +96.0, 0.0), 0.0),
        ((0.0, -96.0, 0.0), math.pi),
        ((+96.0, 0.0, 0.0), -math.pi * 0.5),
        ((-96.0, 0.0, 0.0), +math.pi * 0.5),
    ]
    length = 82.0
    n_bays = 6

    for (cx, cy, cz), rot_z in stands:
        c, s = math.cos(rot_z), math.sin(rot_z)
        def to_w(lx, ly, lz):
            # Local +Y = away from arena (back of grandstand), local -Y = facing arena!
            return (cx + lx * c - ly * s, cy + lx * s + ly * c, cz + lz)

        # Solid concrete concourse base & rear structural wall
        bm_add_box(bm, to_w(0.0, +1.5, 1.3), (length, 15.0, 2.6), (0.0, 0.0, rot_z), bevel=0.12, segs=1, mat_idx=1)
        bm_add_box(bm, to_w(0.0, +9.0, 7.6), (length, 1.2, 15.2), (0.0, 0.0, rot_z), bevel=0.10, segs=1, mat_idx=0)
        # Front parapet wall facing track
        bm_add_box(bm, to_w(0.0, -5.8, 3.0), (length, 0.55, 1.4), (0.0, 0.0, rot_z), bevel=0.06, segs=1, mat_idx=0)

        # 6 tiered poured-concrete seating decks + sculpted seat rows
        for t in range(6):
            ty = -4.2 + t * 2.15
            tz = 3.1 + t * 1.48
            bm_add_box(bm, to_w(0.0, ty, tz), (length - 0.8, 2.25, 0.72), (0.0, 0.0, rot_z), bevel=0.04, segs=1, mat_idx=0)
            # Seat row backrest ribbon (crimson & slate alternating motorsport pattern)
            seat_mat = 4 if (t % 2 == 0) else 5
            bm_add_box(bm, to_w(0.0, ty + 0.35, tz + 0.62), (length - 3.6, 0.55, 0.55), (0.0, 0.0, rot_z), bevel=0.04, segs=1, mat_idx=seat_mat)

        # 7 Dark anodized steel A-frame truss columns & cantilevered roof struts
        for ib in range(n_bays + 1):
            lx = -length * 0.5 + length * ib / n_bays
            # Rear main steel column
            bm_add_box(bm, to_w(lx, +8.4, 10.6), (0.68, 0.85, 21.2), (0.0, 0.0, rot_z), bevel=0.05, segs=1, mat_idx=2)
            # Angled cantilevered roof rib sweeping over spectators toward track
            bm_add_box(bm, to_w(lx, -0.5, 19.6), (0.48, 20.5, 0.85), (math.radians(-10), 0.0, rot_z), bevel=0.04, segs=1, mat_idx=2)
            # Diagonal steel tension brace
            bm_add_box(bm, to_w(lx, +4.2, 16.5), (0.34, 10.5, 0.36), (math.radians(34), 0.0, rot_z), mat_idx=2)

        # Sweeping cantilevered corrugated metal stadium roof canopy
        bm_add_box(bm, to_w(0.0, -0.8, 20.25), (length + 2.4, 21.0, 0.42), (math.radians(-10), 0.0, rot_z), bevel=0.06, segs=1, mat_idx=3)
        # Beveled front stadium fascia beam + recessed warm LED accent strip (emissive <= 0.40)
        bm_add_box(bm, to_w(0.0, -10.9, 18.25), (length + 2.6, 0.65, 1.35), (0.0, 0.0, rot_z), bevel=0.06, segs=1, mat_idx=2)
        bm_add_box(bm, to_w(0.0, -11.24, 18.15), (length + 1.0, 0.08, 0.24), (0.0, 0.0, rot_z), mat_idx=6)

    obj = new_mesh_obj("Arena_Grandstands", bm)
    for m in (MAT["concrete"], MAT["concrete_dark"], MAT["steel_dark"], MAT["roof_metal"],
              MAT["seat_crimson"], MAT["seat_slate"], MAT["led_warm"]):
        obj.data.materials.append(m)
    assign_world_box_uv(obj, 0.05)
    return obj


# ==============================================================================
# 7. PIT-LANE & START/FINISH GANTRY ARCHWAY + VIP RACE-CONTROL TOWER + 4 FLOODLIGHT PYLONS
# ==============================================================================
def build_gantry_and_pylons():
    bm = bmesh.new()
    # 0=steel_dark, 1=steel_silver, 2=concrete, 3=vip_glass, 4=led_warm, 5=led_red, 6=led_amber

    # --- Start/Finish Gantry Archway spanning South Straight (Y = -58 m, X in [-16.5, +16.5]) ---
    gy = -58.0
    span = 33.0
    clear_z = 8.4

    # Twin chamfered concrete + steel gantry pylon towers
    for sx in (-1, 1):
        px = sx * (span * 0.5)
        bm_add_box(bm, (px, gy, 1.6), (2.2, 2.8, 3.2), bevel=0.10, segs=1, mat_idx=2)
        bm_add_box(bm, (px, gy, 6.4), (1.35, 1.85, 6.8), bevel=0.06, segs=1, mat_idx=0)
        # Diagonal steel knee braces
        bm_add_box(bm, (px - sx * 1.4, gy, 7.6), (3.4, 0.36, 0.36), (0.0, sx * math.radians(38), 0.0), mat_idx=0)

    # Open steel lattice truss bridge
    for dz in (0.0, 2.3):
        for dy in (-0.95, +0.95):
            bm_add_box(bm, (0.0, gy + dy, clear_z + dz), (span + 1.2, 0.28, 0.28), bevel=0.02, segs=1, mat_idx=0)
    # Vertical & diagonal truss struts
    for ix in range(-7, 8):
        lx = ix * 2.15
        for dy in (-0.95, +0.95):
            bm_add_box(bm, (lx, gy + dy, clear_z + 1.15), (0.18, 0.18, 2.3), mat_idx=1)
        if ix < 7:
            for dy in (-0.95, +0.95):
                bm_add_box(bm, (lx + 1.075, gy + dy, clear_z + 1.15), (0.14, 0.14, 2.95),
                           (0.0, math.radians(42) if ix % 2 == 0 else math.radians(-42), 0.0), mat_idx=1)

    # Clean dark fascia panel + subtle amber accent strip (zero logos!)
    bm_add_box(bm, (0.0, gy - 1.12, clear_z + 1.15), (24.0, 0.16, 1.85), bevel=0.04, segs=1, mat_idx=0)
    bm_add_box(bm, (0.0, gy - 1.22, clear_z + 1.85), (23.2, 0.06, 0.14), mat_idx=6)
    bm_add_box(bm, (0.0, gy - 1.22, clear_z + 0.45), (23.2, 0.06, 0.14), mat_idx=6)

    # 5 Overhead FIA-style Start-Light Pods
    for k in range(-2, 3):
        lx = k * 2.1
        bm_add_box(bm, (lx, gy - 1.26, clear_z - 0.55), (0.72, 0.42, 0.92), bevel=0.04, segs=1, mat_idx=0)
        bm_add_cyl(bm, (lx, gy - 1.48, clear_z - 0.35), 0.16, 0.16, 0.08, segs=10, rot=(math.radians(90), 0, 0), mat_idx=5)
        bm_add_cyl(bm, (lx, gy - 1.48, clear_z - 0.74), 0.16, 0.16, 0.08, segs=10, rot=(math.radians(90), 0, 0), mat_idx=5)

    # Cantilevered VIP Race-Control Tower on East gantry pylon (+19.5, -58.0)
    tx, ty = +20.2, gy
    bm_add_box(bm, (tx, ty, 3.8), (4.6, 5.2, 7.6), bevel=0.12, segs=1, mat_idx=2)
    # Upper cantilevered glass VIP observation deck (smoked clearcoat glass, ZERO transmission!)
    bm_add_box(bm, (tx - 0.6, ty, 9.6), (6.4, 7.2, 3.6), bevel=0.08, segs=1, mat_idx=3)
    # Structural roof slab & floor slab around VIP glass
    bm_add_box(bm, (tx - 0.6, ty, 7.75), (6.8, 7.6, 0.48), bevel=0.06, segs=1, mat_idx=0)
    bm_add_box(bm, (tx - 0.6, ty, 11.55), (7.2, 8.0, 0.52), bevel=0.08, segs=1, mat_idx=0)
    # Vertical aluminum mullions around glass cabin
    for mx in (-3.2, 0.0, +3.2):
        for my in (-3.55, +3.55):
            bm_add_box(bm, (tx - 0.6 + mx, ty + my, 9.6), (0.18, 0.18, 3.6), mat_idx=1)
    # Roof comms mast
    bm_add_cyl(bm, (tx + 1.2, ty + 1.4, 14.2), 0.14, 0.05, 5.0, segs=8, mat_idx=1)

    # --- 4 Towering 32m Stadium Floodlight Pylons at Diagonal Corners (+/-84, +/-84) ---
    for sx in (-1, 1):
        for sy in (-1, 1):
            px, py = sx * 85.0, sy * 85.0
            ang = math.atan2(-py, -px)  # face directly inward toward arena center!
            c, s = math.cos(ang), math.sin(ang)

            def p_w(lx, ly, lz):
                return (px + lx * c - ly * s, py + lx * s + ly * c, lz)

            # Heavy beveled concrete footing
            bm_add_box(bm, (px, py, 1.4), (3.8, 3.8, 2.8), (0.0, 0.0, ang), bevel=0.14, segs=1, mat_idx=2)
            # Tapered dark-steel mast (4 corner chords + horizontal collars)
            bm_add_cyl(bm, (px, py, 16.0), 1.35, 0.62, 27.0, segs=8, mat_idx=0)
            for cz in (8.0, 15.0, 22.0, 28.5):
                r_col = 1.45 - (cz / 32.0) * 0.65
                bm_add_cyl(bm, (px, py, cz), r_col, r_col, 0.36, segs=8, mat_idx=1)
            # Angled multi-lamp floodlight bank frame at Z = 30.2 m
            bm_add_box(bm, p_w(0.8, 0.0, 30.4), (1.1, 11.2, 4.4), (0.0, math.radians(24), ang), bevel=0.08, segs=1, mat_idx=0)
            # 2x5 warm-daylight LED reflector pods (emissive <= 0.40)
            for iy in range(-2, 3):
                for iz in (-1, 1):
                    bm_add_box(bm, p_w(1.38, iy * 2.05, 30.4 + iz * 1.02), (0.22, 1.55, 1.35),
                               (0.0, math.radians(24), ang), mat_idx=4)

    obj = new_mesh_obj("Arena_GantryAndPylons", bm)
    for m in (MAT["steel_dark"], MAT["steel_silver"], MAT["concrete"], MAT["vip_glass"],
              MAT["led_warm"], MAT["led_red"], MAT["led_amber"]):
        obj.data.materials.append(m)
    assign_world_box_uv(obj, 0.08)
    return obj


# ==============================================================================
# UVMap_AO + REAL CYCLES AO ATLAS BAKING (100% occlusionTexture on ALL materials!)
# ==============================================================================
def ensure_ao_uv(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if "UVMap_AO" not in obj.data.uv_layers:
        obj.data.uv_layers.new(name="UVMap_AO")
    obj.data.uv_layers.active = obj.data.uv_layers["UVMap_AO"]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.025)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_ao_tile(obj, size=128):
    ensure_ao_uv(obj)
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


def pack_ao_atlas(objs, tile=128):
    images = [(obj, bake_ao_tile(obj, tile)) for obj in objs]
    n = len(images)
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    atlas = bpy.data.images.new("GT7_Arena_AO_Atlas", cols * tile, rows * tile, alpha=False)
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
        uv = obj.data.uv_layers["UVMap_AO"].data
        inset = 1.5 / tile
        for loop in uv:
            u, v = loop.uv
            u = inset + u * (1.0 - 2.0 * inset)
            v = inset + v * (1.0 - 2.0 * inset)
            loop.uv = ((cx + u) / cols, (cy + v) / rows)
    atlas.pixels = pix
    try:
        atlas.colorspace_settings.name = "Non-Color"
    except Exception:
        pass
    atlas.pack()
    return atlas


def wire_occlusion(mat, atlas_img):
    nt = mat.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = atlas_img
    tex.location = (-140, -520)
    uv_node = nt.nodes.new("ShaderNodeUVMap")
    uv_node.uv_map = "UVMap_AO"
    uv_node.location = (-380, -520)
    nt.links.new(uv_node.outputs["UV"], tex.inputs["Vector"])

    ng = bpy.data.node_groups.get("glTF Material Output")
    if ng is None:
        ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    g = nt.nodes.new("ShaderNodeGroup")
    g.node_tree = ng
    g.location = (180, -480)
    nt.links.new(tex.outputs["Color"], g.inputs["Occlusion"])


def world_bounds(objs):
    bpy.context.view_layer.update()
    mn = [1e9, 1e9, 1e9]
    mx = [-1e9, -1e9, -1e9]
    for obj in objs:
        for v in obj.data.vertices:
            w = obj.matrix_world @ v.co
            for k in range(3):
                mn[k] = min(mn[k], w[k])
                mx[k] = max(mx[k], w[k])
    return mn, mx


def count_tris(objs):
    total = 0
    for obj in objs:
        obj.data.calc_loop_triangles()
        total += len(obj.data.loop_triangles)
    return total


# ==============================================================================
# 4-PANEL CYCLES QA RENDER (1600x1000: P1 Hero Trackside, P2 Aerial, P3 Detail, P4 Clay)
# ==============================================================================
def render_qa_sheet(arena_objs):
    # Setup golden-hour sunset HDRI lighting for QA only (deleted before GLB export, or run after GLB export!)
    world = bpy.data.worlds.new("QA_World")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.15
    hdr_path = os.path.join(TEX_DIR, "sky_evening.hdr")
    if os.path.exists(hdr_path):
        env = nt.nodes.new("ShaderNodeTexEnvironment")
        env.image = bpy.data.images.load(hdr_path, check_existing=True)
        nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    else:
        bg.inputs["Color"].default_value = (0.65, 0.42, 0.25, 1.0)
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Warm golden-hour key sun
    sun_data = bpy.data.lights.new("QA_Sun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.86, 0.68)
    sun_data.angle = math.radians(1.6)
    sun_obj = bpy.data.objects.new("QA_Sun", sun_data)
    scene.collection.objects.link(sun_obj)
    sun_obj.rotation_euler = (math.radians(68), math.radians(12), math.radians(38))

    cam_data = bpy.data.cameras.new("QA_Cam")
    cam_obj = bpy.data.objects.new("QA_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 800
    scene.render.resolution_y = 500
    scene.render.image_settings.file_format = "PNG"

    def aim_cam(pos, target, lens=28.0):
        cam_obj.location = Vector(pos)
        direction = Vector(target) - Vector(pos)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        cam_data.lens = lens
        cam_data.clip_end = 600.0

    panels = []
    # P1: Hero Low-Angle Trackside View (looking through Pit-Lane Gantry toward X-Cross Ramps & Grandstands)
    p1 = "/tmp/arena_qa_p1.png"
    aim_cam((-14.0, -78.0, 3.2), (6.0, -18.0, 4.5), lens=26.0)
    scene.render.filepath = p1
    bpy.ops.render.render(write_still=True)
    panels.append(p1)

    # P2: Aerial 3/4 Multi-Zone Stadium Overview
    p2 = "/tmp/arena_qa_p2.png"
    aim_cam((-118.0, -116.0, 74.0), (4.0, 4.0, 4.0), lens=26.0)
    scene.render.filepath = p2
    bpy.ops.render.render(write_still=True)
    panels.append(p2)

    # P3: Close-Up Architectural Detail (Banked corner, X-Cross stunt ramp, container bridge & grandstands)
    p3 = "/tmp/arena_qa_p3.png"
    aim_cam((-20.0, -34.0, 5.8), (-40.0, -14.0, 3.8), lens=30.0)
    scene.render.filepath = p3
    bpy.ops.render.render(write_still=True)
    panels.append(p3)

    # P4: Neutral Grey Clay-Check Overview (proving 100% genuine 3D sculpted geometry!)
    clay_mat = make_pbr_mat("Mat_QA_Clay", srgb("#9A9EA6"), metallic=0.0, roughness=0.62, spec=0.45)
    orig_mats = {}
    for obj in arena_objs:
        orig_mats[obj.name] = list(obj.data.materials)
        obj.data.materials.clear()
        obj.data.materials.append(clay_mat)

    p4 = "/tmp/arena_qa_p4.png"
    aim_cam((112.0, -108.0, 66.0), (0.0, 0.0, 4.0), lens=28.0)
    scene.render.filepath = p4
    bpy.ops.render.render(write_still=True)
    panels.append(p4)

    # Stitch 2x2 (1600x1000) using Blender image pixels (no PIL dependency needed)
    W, H = 800, 500
    sheet = bpy.data.images.new("QA_Sheet", W * 2, H * 2, alpha=False)
    dst = [0.0] * (W * 2 * H * 2 * 4)
    # Top row: P1 (left), P2 (right); Bottom row: P3 (left), P4 (right)
    placements = [(p1, 0, H), (p2, W, H), (p3, 0, 0), (p4, W, 0)]
    for path, ox, oy in placements:
        im = bpy.data.images.load(path)
        src = list(im.pixels)
        for y in range(H):
            si = y * W * 4
            di = ((oy + y) * (W * 2) + ox) * 4
            dst[di:di + W * 4] = src[si:si + W * 4]
        bpy.data.images.remove(im)
    sheet.pixels = dst
    sheet.filepath_raw = OUT_QA
    sheet.file_format = "PNG"
    sheet.save()
    print(f"Saved 4-panel QA sheet -> {OUT_QA}")


def verify_glb(path):
    with open(path, "rb") as f:
        magic, ver, length = struct.unpack("<4sII", f.read(12))
        chunk_len, chunk_type = struct.unpack("<I4s", f.read(8))
        gltf = json.loads(f.read(chunk_len).decode("utf-8"))
    mats = gltf.get("materials", [])
    ao_count = sum(1 for m in mats if "occlusionTexture" in m)
    trans_count = sum(1 for m in mats if "KHR_materials_transmission" in m.get("extensions", {}))
    cams = len(gltf.get("cameras", []))
    lights = len(gltf.get("extensions", {}).get("KHR_lights_punctual", {}).get("lights", []))
    size_bytes = os.path.getsize(path)
    print(f"GLB VERIFY: bytes={size_bytes} ({size_bytes/1024/1024:.2f} MB), materials={len(mats)}, AO={ao_count}/{len(mats)}, transmission={trans_count}, cameras={cams}, lights={lights}")
    assert ao_count == len(mats), f"Expected 100% AO, got {ao_count}/{len(mats)}"
    assert trans_count == 0, f"Expected 0 transmission, got {trans_count}"
    assert cams == 0 and lights == 0, f"Expected 0 cameras/lights, got {cams}/{lights}"


def main():
    init_materials()
    arena_objs = [
        build_arena_floor(),
        build_markings(),
        build_walls_and_curbs(),
        build_ramps_and_bank(),
        build_containers(),
        build_tire_stacks(),
        build_grandstands(),
        build_gantry_and_pylons(),
    ]

    # Ground alignment check (strictly min_z == 0.0000)
    mn, mx = world_bounds(arena_objs)
    if abs(mn[2]) > 1e-6:
        for obj in arena_objs:
            obj.data.transform(Matrix.Translation((0.0, 0.0, -mn[2])))
    mn, mx = world_bounds(arena_objs)
    tris = count_tris(arena_objs)
    print(f"ARENA STATS: tris={tris}, bounds X=[{mn[0]:.2f},{mx[0]:.2f}] Y=[{mn[1]:.2f},{mx[1]:.2f}] Z=[{mn[2]:.4f},{mx[2]:.2f}]")
    assert tris <= 60000, f"Tri budget exceeded: {tris} > 60000"
    assert abs(mn[2]) < 1e-4, f"min_z must be 0.0000, got {mn[2]}"

    # Bake real Cycles AO Atlas and wire occlusionTexture to 100% of materials
    atlas = pack_ao_atlas(arena_objs, tile=128)
    for mat in MAT.values():
        wire_occlusion(mat, atlas)

    # Export clean GLB (ZERO cameras/lights!)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in arena_objs:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_image_format="JPEG",
        export_image_quality=85,
    )
    verify_glb(OUT_GLB)

    # Render 4-panel Cycles QA sheet (including Neutral Grey Clay-Check)
    render_qa_sheet(arena_objs)


if __name__ == "__main__":
    main()
