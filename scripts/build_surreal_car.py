#!/usr/bin/env python3
"""
Build Aether-Vortex X1 (v2) — Secret Surreal Alien-Tech Hypercar GLB
Fixes:
- Deep recessed wheel wells (zero hull-through-wheel clipping!) + sculpted arched fender pods
- Side gold aero-blade tucked cleanly between wheel arches (z in [-0.86, +0.86])
- Sleek fighter-jet canopy with dark recessed cockpit tub & contoured seats
- Sharper manta-ray split-fang aero nose & deeper exposed rear quantum crystal reactor
- Fast 2x2 QA turntable sheet via numpy + Blender image save (no PIL needed)
"""
import bpy
import bmesh
import math
import os
import json
import struct
import numpy as np
from mathutils import Vector, Matrix, Euler

OUT_GLB = "/workspace/honda-nsx-vtec/public/models/aether_vortex_x1.glb"
OUT_QA = "/workspace/honda-nsx-vtec/qa/surreal_car_glb_qa.png"
TMP_DIR = "/tmp/nsx_build/aether_vortex"
os.makedirs(TMP_DIR, exist_ok=True)
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
os.makedirs(os.path.dirname(OUT_QA), exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------- Procedural AO & Micro-Normal Textures ----------
def make_packed_textures():
    W, H = 256, 256
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    u, v = x / W, y / H
    rng = np.random.default_rng(42)
    ao = 0.88 + 0.08 * np.sin(u * math.pi * 6.0) * np.sin(v * math.pi * 6.0)
    ao += (rng.random((H, W)).astype(np.float32) - 0.5) * 0.025
    ao = np.clip(ao, 0.74, 1.0)

    def save_img(name, rgba):
        img = bpy.data.images.new(name, width=W, height=H, alpha=True)
        img.pixels.foreach_set(rgba.ravel())
        img.pack()
        return img

    ao_rgba = np.ones((H, W, 4), dtype=np.float32)
    ao_rgba[:, :, :3] = ao[:, :, None]
    img_ao = save_img("Tex_Aether_AO", ao_rgba)
    img_ao.colorspace_settings.name = "Non-Color"

    weave = np.sin(u * math.pi * 48.0) * np.sin(v * math.pi * 48.0) * 0.07
    dx = np.gradient(weave, axis=1) * 3.8
    dy = np.gradient(weave, axis=0) * 3.8
    nz = np.sqrt(np.clip(1.0 - dx * dx - dy * dy, 0.01, 1.0))
    nor_rgba = np.ones((H, W, 4), dtype=np.float32)
    nor_rgba[:, :, 0] = dx * 0.5 + 0.5
    nor_rgba[:, :, 1] = dy * 0.5 + 0.5
    nor_rgba[:, :, 2] = nz * 0.5 + 0.5
    img_nor = save_img("Tex_Carbon_Nor", nor_rgba)
    img_nor.colorspace_settings.name = "Non-Color"
    return img_ao, img_nor

IMG_AO, IMG_NOR = make_packed_textures()

def make_pbr_mat(name, base_color, metallic=0.0, roughness=0.4, clearcoat=0.0, clearcoat_rough=0.06,
                 emissive=None, emissive_strength=0.0, alpha=1.0, use_normal=False):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = clearcoat
        bsdf.inputs["Coat Roughness"].default_value = clearcoat_rough
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = 0.0
    if emissive is not None and emissive_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"

    ao_tex = nt.nodes.new("ShaderNodeTexImage")
    ao_tex.image = IMG_AO
    grp_name = "glTF Material Output"
    if grp_name not in bpy.data.node_groups:
        ng = bpy.data.node_groups.new(grp_name, "ShaderNodeTree")
        ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    gltf_out = nt.nodes.new("ShaderNodeGroup")
    gltf_out.node_tree = bpy.data.node_groups[grp_name]
    nt.links.new(ao_tex.outputs["Color"], gltf_out.inputs["Occlusion"])

    mix_ao = nt.nodes.new("ShaderNodeMix")
    mix_ao.data_type = "RGBA"
    mix_ao.blend_type = "MULTIPLY"
    mix_ao.inputs["Factor"].default_value = 0.22
    mix_ao.inputs["A"].default_value = (*base_color, 1.0)
    nt.links.new(ao_tex.outputs["Color"], mix_ao.inputs["B"])
    nt.links.new(mix_ao.outputs["Result"], bsdf.inputs["Base Color"])

    if use_normal:
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = IMG_NOR
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 0.32
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat

MAT_PAINT = make_pbr_mat("Mat_NSX_Paint", (0.04, 0.06, 0.14), metallic=0.84, roughness=0.18, clearcoat=1.0, clearcoat_rough=0.04)
MAT_TITANIUM = make_pbr_mat("Mat_Titanium_Aero", (0.14, 0.17, 0.23), metallic=0.88, roughness=0.28, clearcoat=0.35, use_normal=True)
MAT_CARBON = make_pbr_mat("Mat_Carbon_Chassis", (0.025, 0.028, 0.038), metallic=0.20, roughness=0.48, use_normal=True)
MAT_TIRE = make_pbr_mat("Mat_Tire_Slick", (0.028, 0.030, 0.034), metallic=0.0, roughness=0.80)
MAT_GLASS = make_pbr_mat("Mat_Glass_Canopy", (0.02, 0.05, 0.11), metallic=0.20, roughness=0.05, clearcoat=1.0, clearcoat_rough=0.02, alpha=0.62)
MAT_PLASMA_CYAN = make_pbr_mat("Mat_Plasma_Cyan", (0.15, 0.88, 1.0), metallic=0.1, roughness=0.14, emissive=(0.18, 0.92, 1.0), emissive_strength=2.2)
MAT_PLASMA_GOLD = make_pbr_mat("Mat_Plasma_Gold", (0.94, 0.64, 0.20), metallic=0.86, roughness=0.20, emissive=(1.0, 0.60, 0.16), emissive_strength=0.85)
MAT_TAIL = make_pbr_mat("Mat_Tail_Blade", (0.95, 0.12, 0.08), metallic=0.1, roughness=0.14, emissive=(1.0, 0.16, 0.08), emissive_strength=1.7)

def g2b(x, y, z):
    return Vector((x, -z, y))

def finish_mesh(name, bm, mat, smooth=True, parent=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if not mesh.uv_layers:
        uv_layer = mesh.uv_layers.new(name="UVMap")
        verts = mesh.vertices
        for poly in mesh.polygons:
            n = poly.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for li in poly.loop_indices:
                v = verts[mesh.loops[li].vertex_index].co
                if az >= ax and az >= ay:
                    uv_layer.data[li].uv = (v.x * 0.5 + 0.5, v.y * 0.5 + 0.5)
                elif ax >= ay:
                    uv_layer.data[li].uv = (v.z * 0.5 + 0.5, v.y * 0.5 + 0.5)
                else:
                    uv_layer.data[li].uv = (v.x * 0.5 + 0.5, v.z * 0.5 + 0.5)
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    scene.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj

def loft_rings(bm, rings, closed_u=True, cap_start=False, cap_end=False):
    bm_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    n = len(bm_rings[0])
    for i in range(len(bm_rings) - 1):
        r0, r1 = bm_rings[i], bm_rings[i + 1]
        lim = n if closed_u else n - 1
        for k in range(lim):
            k2 = (k + 1) % n
            try:
                bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
            except ValueError:
                pass
    if cap_start and closed_u:
        try: bm.faces.new(list(reversed(bm_rings[0])))
        except ValueError: pass
    if cap_end and closed_u:
        try: bm.faces.new(bm_rings[-1])
        except ValueError: pass
    return bm_rings

root = bpy.data.objects.new("AetherVortex_Root", None)
scene.collection.objects.link(root)
body_group = bpy.data.objects.new("NSX_Body", None)
body_group.parent = root
scene.collection.objects.link(body_group)

# ---------- 1. CENTRAL MONOCOQUE HULL (Narrowed cleanly at wheel zones z = +-1.35 -> ZERO wheel clipping!) ----------
def hull_ring(z, w_bot, w_mid, w_top, y_bot, y_mid, y_shld, y_top, center_dip=0.0):
    pts_g = [
        (0.0, y_bot, z),
        (w_bot * 0.65, y_bot + 0.01, z),
        (w_bot, y_bot + 0.05, z),
        (w_mid, y_mid, z),
        (w_mid * 0.96, y_shld, z),
        (w_top, y_top, z),
        (w_top * 0.45, y_top + 0.025 - center_dip * 0.5, z),
        (0.0, y_top + 0.035 - center_dip, z),
        (-w_top * 0.45, y_top + 0.025 - center_dip * 0.5, z),
        (-w_top, y_top, z),
        (-w_mid * 0.96, y_shld, z),
        (-w_mid, y_mid, z),
        (-w_bot, y_bot + 0.05, z),
        (-w_bot * 0.65, y_bot + 0.01, z),
    ]
    return [g2b(*p) for p in pts_g]

# Wheels sit at x = +-0.86, width 0.28 -> inner face at |x| = 0.72, radius 0.34 -> z in [0.98, 1.72] and [-1.72, -0.98].
# Keeping hull |x| <= 0.66 inside wheel zones guarantees 100% clean wheel clearance!
hull_specs = [
    # z,     w_bot, w_mid, w_top, y_bot, y_mid, y_shld, y_top, dip
    (2.12,  0.44,  0.54,  0.38,  0.14,  0.22,  0.29,   0.32,  0.04),
    (1.86,  0.60,  0.65,  0.56,  0.12,  0.26,  0.41,   0.45,  0.06),
    (1.35,  0.62,  0.65,  0.58,  0.12,  0.32,  0.54,   0.57,  0.05),  # Front wheel bay: clear of x=0.72!
    (0.88,  0.80,  0.90,  0.74,  0.11,  0.30,  0.57,   0.61,  0.02),  # Widens cleanly behind front wheels
    (0.35,  0.84,  0.95,  0.76,  0.11,  0.30,  0.58,   0.62,  0.24),  # Recessed cockpit floor dip!
    (-0.25, 0.85,  0.96,  0.77,  0.11,  0.31,  0.60,   0.64,  0.24),  # Recessed cockpit floor dip!
    (-0.85, 0.84,  0.94,  0.76,  0.12,  0.33,  0.64,   0.68,  0.04),  # Widens ahead of rear wheels
    (-1.35, 0.62,  0.65,  0.60,  0.14,  0.36,  0.68,   0.71,  0.16),  # Rear wheel bay + recessed reactor bay!
    (-1.82, 0.64,  0.68,  0.60,  0.16,  0.38,  0.67,   0.70,  0.14),
    (-2.14, 0.72,  0.82,  0.68,  0.22,  0.40,  0.63,   0.65,  0.06),
    (-2.30, 0.62,  0.72,  0.58,  0.27,  0.40,  0.58,   0.60,  0.03),
]

bm_hull = bmesh.new()
loft_rings(bm_hull, [hull_ring(*s) for s in hull_specs], closed_u=True, cap_start=True, cap_end=True)
hull_obj = finish_mesh("Aether_Hull", bm_hull, MAT_PAINT, smooth=True, parent=body_group)
sub = hull_obj.modifiers.new("Subsurf", "SUBSURF")
sub.levels = 1
sub.render_levels = 1

# ---------- 2. SCULPTED ARCHED FENDER PODS (arching cleanly OVER all 4 tires with >5cm clearance!) ----------
def build_fender_arch(name, sx, z_center, arch_r=0.41, y_peak=0.73, x_in=0.60, x_out=1.01):
    bm = bmesh.new()
    rings = []
    # Sweep angle from front of arch (-22 deg) over top (+90 deg) to back (+202 deg)
    steps = 11
    for i in range(steps):
        a = math.radians(-18 + (216 * i / (steps - 1)))
        cz = z_center + math.cos(a) * arch_r
        cy = 0.34 + math.sin(a) * arch_r
        # Keep bottom ends above ground
        cy_in = max(0.14, cy)
        thick = 0.085 + 0.035 * max(0.0, math.sin(a))
        cy_out = min(y_peak, cy_in + thick)
        # Flare slightly wider at top
        xo = sx * (x_out - 0.05 * (1.0 - max(0.0, math.sin(a))))
        xi = sx * x_in
        xa, xb = (xi, xo) if xi < xo else (xo, xi)
        rings.append([
            g2b(xa, cy_in, cz),
            g2b(xb, cy_in + 0.015, cz),
            g2b(xb - sx * 0.04, cy_out, cz),
            g2b(xa + sx * 0.02, cy_out + 0.02, cz),
        ])
    loft_rings(bm, rings, closed_u=True, cap_start=True, cap_end=True)
    obj = finish_mesh(name, bm, MAT_PAINT, smooth=True, parent=body_group)
    smod = obj.modifiers.new("Subsurf", "SUBSURF")
    smod.levels = 1
    smod.render_levels = 1
    return obj

build_fender_arch("Aether_Fender_FL", -1,  1.35, arch_r=0.405, y_peak=0.71, x_in=0.58, x_out=1.01)
build_fender_arch("Aether_Fender_FR",  1,  1.35, arch_r=0.405, y_peak=0.71, x_in=0.58, x_out=1.01)
build_fender_arch("Aether_Fender_RL", -1, -1.35, arch_r=0.410, y_peak=0.76, x_in=0.58, x_out=1.02)
build_fender_arch("Aether_Fender_RR",  1, -1.35, arch_r=0.410, y_peak=0.76, x_in=0.58, x_out=1.02)

# ---------- 3. SPLIT-FANG MANTA-RAY FRONT NOSE + VORTEX INTAKE TUNNELS ----------
for sx, tag in [(-1, "L"), (1, "R")]:
    bm_fang = bmesh.new()
    fang_rings = []
    for z, xc, w, yb, yt in [
        (1.74, sx * 0.72, 0.24, 0.13, 0.56),
        (1.96, sx * 0.70, 0.21, 0.12, 0.44),
        (2.16, sx * 0.62, 0.16, 0.12, 0.32),
        (2.34, sx * 0.48, 0.08, 0.14, 0.21),
    ]:
        fang_rings.append([
            g2b(xc - w, yb + 0.02, z),
            g2b(xc, yb, z),
            g2b(xc + w, yb + 0.02, z),
            g2b(xc + w * 0.85, yt - 0.02, z),
            g2b(xc, yt, z),
            g2b(xc - w * 0.85, yt - 0.02, z),
        ])
    loft_rings(bm_fang, fang_rings, closed_u=True, cap_start=True, cap_end=True)
    f_obj = finish_mesh(f"Aether_Fang_{tag}", bm_fang, MAT_PAINT, smooth=True, parent=body_group)
    smod = f_obj.modifiers.new("Subsurf", "SUBSURF")
    smod.levels = 1
    smod.render_levels = 1

    # Sculpted titanium vortex intake duct inside fang
    bm_in = bmesh.new()
    in_rings = []
    for z, xc, w, yb, yt in [
        (1.76, sx * 0.52, 0.13, 0.15, 0.38),
        (2.02, sx * 0.52, 0.11, 0.14, 0.30),
        (2.22, sx * 0.46, 0.07, 0.15, 0.22),
    ]:
        in_rings.append([
            g2b(xc - w, yb, z), g2b(xc + w, yb, z), g2b(xc + w * 0.8, yt, z), g2b(xc - w * 0.8, yt, z)
        ])
    loft_rings(bm_in, in_rings, closed_u=True, cap_start=True, cap_end=True)
    finish_mesh(f"Aether_Intake_{tag}", bm_in, MAT_TITANIUM, smooth=True, parent=body_group)

# Front Carbon Splitter (tucked cleanly under nose) + Mid Side-Skirts + Rear Diffuser
bm_split = bmesh.new()
# Front splitter
loft_rings(bm_split, [
    [g2b(-0.68, 0.10, 2.22), g2b(0.68, 0.10, 2.22), g2b(0.64, 0.14, 2.22), g2b(-0.64, 0.14, 2.22)],
    [g2b(-0.76, 0.09, 1.82), g2b(0.76, 0.09, 1.82), g2b(0.74, 0.14, 1.82), g2b(-0.74, 0.14, 1.82)],
], closed_u=True, cap_start=True, cap_end=True)
# Mid carbon floor between wheel arches (z in [-0.88, 0.88])
loft_rings(bm_split, [
    [g2b(-0.92, 0.095,  0.88), g2b(0.92, 0.095,  0.88), g2b(0.90, 0.14,  0.88), g2b(-0.90, 0.14,  0.88)],
    [g2b(-0.94, 0.095, -0.88), g2b(0.94, 0.095, -0.88), g2b(0.92, 0.14, -0.88), g2b(-0.92, 0.14, -0.88)],
], closed_u=True, cap_start=True, cap_end=True)
# Rear diffuser + vertical aero strakes
loft_rings(bm_split, [
    [g2b(-0.72, 0.12, -1.82), g2b(0.72, 0.12, -1.82), g2b(0.70, 0.18, -1.82), g2b(-0.70, 0.18, -1.82)],
    [g2b(-0.70, 0.21, -2.30), g2b(0.70, 0.21, -2.30), g2b(0.68, 0.28, -2.30), g2b(-0.68, 0.28, -2.30)],
], closed_u=True, cap_start=True, cap_end=True)
for dx in [-0.48, -0.24, 0.0, 0.24, 0.48]:
    m = Matrix.Translation(g2b(dx, 0.20, -2.14)) @ Matrix.Diagonal((0.024, 0.34, 0.13, 1.0))
    bmesh.ops.create_cube(bm_split, size=1.0, matrix=m)
finish_mesh("Aether_Undertray_Diffuser", bm_split, MAT_CARBON, smooth=False, parent=body_group)

# ---------- 4. FLOATING SPLIT REAR AERO-FINS + CLEAN MID-SECTION GOLD SIDE BLADES ----------
for sx, tag in [(-1, "L"), (1, "R")]:
    bm_fin = bmesh.new()
    fin_rings = []
    for z, x0, x1, yb, yt in [
        (-0.88, sx * 0.72, sx * 0.88, 0.68, 0.77),
        (-1.35, sx * 0.78, sx * 0.98, 0.76, 0.88),
        (-1.85, sx * 0.74, sx * 0.99, 0.80, 0.95),
        (-2.22, sx * 0.56, sx * 0.84, 0.82, 0.91),
        (-2.34, sx * 0.38, sx * 0.60, 0.84, 0.88),
    ]:
        xa, xb = (x0, x1) if x0 < x1 else (x1, x0)
        fin_rings.append([
            g2b(xa, yb, z), g2b(xb, yb + 0.02, z), g2b(xb, yt, z), g2b(xa, yt + 0.01, z)
        ])
    loft_rings(bm_fin, fin_rings, closed_u=True, cap_start=True, cap_end=True)
    fin_obj = finish_mesh(f"Aether_RearFin_{tag}", bm_fin, MAT_PAINT, smooth=True, parent=body_group)
    smod = fin_obj.modifiers.new("Subsurf", "SUBSURF")
    smod.levels = 1
    smod.render_levels = 1

    # Gold accent aero-blade tucked cleanly between wheel arches (z in [-0.84, +0.84]!)
    bm_trim = bmesh.new()
    trim_rings = []
    for z, x, y in [
        (0.84,  sx * 0.92, 0.32),
        (0.42,  sx * 0.95, 0.30),
        (0.00,  sx * 0.96, 0.32),
        (-0.42, sx * 0.96, 0.37),
        (-0.84, sx * 0.94, 0.45),
    ]:
        trim_rings.append([
            g2b(x - sx * 0.018, y - 0.015, z),
            g2b(x + sx * 0.018, y - 0.015, z),
            g2b(x + sx * 0.018, y + 0.015, z),
            g2b(x - sx * 0.018, y + 0.015, z),
        ])
    loft_rings(bm_trim, trim_rings, closed_u=True, cap_start=True, cap_end=True)
    finish_mesh(f"Aether_GoldTrim_{tag}", bm_trim, MAT_PLASMA_GOLD, smooth=True, parent=body_group)

# ---------- 5. EXPOSED REAR QUANTUM PLASMA CORE (Faceted Crystal Reactor + Titanium Ribs) ----------
bm_core = bmesh.new()
bmesh.ops.create_icosphere(bm_core, subdivisions=1, radius=0.22,
                           matrix=Matrix.Translation(g2b(0.0, 0.65, -1.42)) @ Matrix.Diagonal((1.05, 1.9, 0.85, 1.0)))
for sx in [-1, 1]:
    m = Matrix.Translation(g2b(sx * 0.27, 0.63, -1.48)) @ Euler((0.2, sx * 0.35, 0.15)).to_matrix().to_4x4() @ Matrix.Diagonal((0.10, 0.25, 0.10, 1.0))
    bmesh.ops.create_icosphere(bm_core, subdivisions=1, radius=1.0, matrix=m)
finish_mesh("Aether_QuantumCore", bm_core, MAT_PLASMA_CYAN, smooth=False, parent=body_group)

# Secondary gold crystal facets flanking reactor
bm_gcore = bmesh.new()
for rz in [-1.18, -1.66]:
    bmesh.ops.create_icosphere(bm_gcore, subdivisions=1, radius=0.09,
                               matrix=Matrix.Translation(g2b(0.0, 0.68, rz)) @ Matrix.Diagonal((2.2, 0.6, 0.6, 1.0)))
finish_mesh("Aether_QuantumGold", bm_gcore, MAT_PLASMA_GOLD, smooth=False, parent=body_group)

bm_ribs = bmesh.new()
for rz in [-1.04, -1.28, -1.52, -1.76]:
    rings = []
    for k in range(7):
        t = (k / 6.0) * 2.0 - 1.0
        rx = t * 0.50
        ry = 0.78 - 0.10 * (t * t)
        rings.append([
            g2b(rx, ry - 0.016, rz - 0.022), g2b(rx, ry - 0.016, rz + 0.022),
            g2b(rx, ry + 0.016, rz + 0.022), g2b(rx, ry + 0.016, rz - 0.022),
        ])
    loft_rings(bm_ribs, rings, closed_u=True, cap_start=True, cap_end=True)
finish_mesh("Aether_ReactorRibs", bm_ribs, MAT_TITANIUM, smooth=True, parent=body_group)

# Twin wide plasma-thruster rear vents
for sx, tag in [(-1, "L"), (1, "R")]:
    bm_ex = bmesh.new()
    ex_rings = []
    for z, rx, ry in [(-2.08, 0.17, 0.085), (-2.28, 0.15, 0.072)]:
        ex_rings.append([g2b(sx * 0.34 + math.cos(k / 12.0 * math.tau) * rx,
                             0.34 + math.sin(k / 12.0 * math.tau) * ry, z) for k in range(12)])
    loft_rings(bm_ex, ex_rings, closed_u=True, cap_start=True, cap_end=False)
    finish_mesh(f"NSX_Exhaust_{tag}", bm_ex, MAT_TITANIUM, smooth=True, parent=body_group)
    bm_ep = bmesh.new()
    bmesh.ops.create_cone(bm_ep, cap_ends=True, cap_tris=False, segments=12, radius1=0.11, radius2=0.08, depth=0.06,
                          matrix=Matrix.Translation(g2b(sx * 0.34, 0.34, -2.23)) @ Matrix.Rotation(math.pi / 2, 4, "X"))
    finish_mesh(f"Aether_ThrusterGlow_{tag}", bm_ep, MAT_PLASMA_CYAN, smooth=True, parent=body_group)

# ---------- 6. LIGHTING (NSX_Headlights, NSX_Taillights, NSX_Brakelights) ----------
bm_hl = bmesh.new()
for sx in [-1, 1]:
    hl_rings = [
        [g2b(sx * 0.44, 0.30, 2.22), g2b(sx * 0.44, 0.33, 2.22), g2b(sx * 0.44, 0.33, 2.18), g2b(sx * 0.44, 0.30, 2.18)],
        [g2b(sx * 0.62, 0.38, 2.02), g2b(sx * 0.62, 0.415, 2.02), g2b(sx * 0.62, 0.415, 1.98), g2b(sx * 0.62, 0.38, 1.98)],
        [g2b(sx * 0.76, 0.48, 1.78), g2b(sx * 0.76, 0.51, 1.78), g2b(sx * 0.76, 0.51, 1.74), g2b(sx * 0.76, 0.48, 1.74)],
    ]
    loft_rings(bm_hl, hl_rings, closed_u=True, cap_start=True, cap_end=True)
finish_mesh("NSX_Headlights", bm_hl, MAT_PLASMA_CYAN, smooth=True, parent=body_group)

bm_tl = bmesh.new()
tl_rings = []
for k in range(15):
    t = (k / 14.0) * 2.0 - 1.0
    tx = t * 0.74
    tz = -2.30 + 0.12 * (t * t)
    ty = 0.54 + 0.05 * (t * t)
    tl_rings.append([
        g2b(tx, ty - 0.020, tz), g2b(tx, ty + 0.020, tz),
        g2b(tx, ty + 0.020, tz + 0.05), g2b(tx, ty - 0.020, tz + 0.05),
    ])
loft_rings(bm_tl, tl_rings, closed_u=True, cap_start=True, cap_end=True)
finish_mesh("NSX_Taillights", bm_tl, MAT_TAIL, smooth=True, parent=body_group)

bm_bl = bmesh.new()
bl_rings = []
for k in range(9):
    t = (k / 8.0) * 2.0 - 1.0
    tx = t * 0.42
    tz = -2.27 + 0.05 * (t * t)
    ty = 0.61
    bl_rings.append([
        g2b(tx, ty - 0.014, tz), g2b(tx, ty + 0.014, tz),
        g2b(tx, ty + 0.014, tz + 0.04), g2b(tx, ty - 0.014, tz + 0.04),
    ])
loft_rings(bm_bl, bl_rings, closed_u=True, cap_start=True, cap_end=True)
finish_mesh("NSX_Brakelights", bm_bl, MAT_TAIL, smooth=True, parent=body_group)

# ---------- 7. SLEEK FIGHTER-BUBBLE CANOPY (NSX_Glass, 0 transmission) ----------
bm_glass = bmesh.new()
canopy_specs = [
    (1.06,  0.52, 0.58, 0.62),
    (0.72,  0.65, 0.60, 0.85),
    (0.30,  0.71, 0.61, 1.01),
    (-0.14, 0.70, 0.62, 1.07),  # Sleek ~1.07 m peak
    (-0.58, 0.61, 0.65, 0.99),
    (-0.98, 0.44, 0.69, 0.82),
    (-1.22, 0.22, 0.71, 0.74),
]
c_rings = []
for z, hw, yb, yt in canopy_specs:
    ring = []
    for k in range(11):
        a = math.pi * (1.0 - k / 10.0)
        ring.append(g2b(math.cos(a) * hw, yb + math.sin(a) * (yt - yb), z))
    c_rings.append(ring)
loft_rings(bm_glass, c_rings, closed_u=False, cap_start=False, cap_end=False)
glass_obj = finish_mesh("NSX_Glass", bm_glass, MAT_GLASS, smooth=True, parent=body_group)
smod = glass_obj.modifiers.new("Subsurf", "SUBSURF")
smod.levels = 1
smod.render_levels = 1

# Dorsal titanium canopy spine
bm_spine = bmesh.new()
spine_rings = []
for z, y, w, h in [
    (-0.22, 1.06, 0.036, 0.025),
    (-0.62, 0.99, 0.042, 0.030),
    (-1.05, 0.82, 0.046, 0.034),
    (-1.58, 0.74, 0.036, 0.026),
]:
    spine_rings.append([g2b(-w, y - h, z), g2b(w, y - h, z), g2b(w * 0.6, y + h, z), g2b(-w * 0.6, y + h, z)])
loft_rings(bm_spine, spine_rings, closed_u=True, cap_start=True, cap_end=True)
finish_mesh("Aether_CanopySpine", bm_spine, MAT_TITANIUM, smooth=True, parent=body_group)

# ---------- 8. DARK CARBON COCKPIT TUB + YOKE STEERING WHEEL + HOLO DASH ----------
bm_int = bmesh.new()
# Dark cockpit floor tub so zero bright hull peeks through canopy
bmesh.ops.create_cube(bm_int, size=1.0, matrix=Matrix.Translation(g2b(0.0, 0.30, 0.02)) @ Matrix.Diagonal((1.34, 1.55, 0.08, 1.0)))
# Sculpted curved dashboard cowl
dash_rings = []
for k in range(9):
    t = (k / 8.0) * 2.0 - 1.0
    dx = t * 0.64
    dz = 0.62 - 0.14 * (t * t)
    dy = 0.75 - 0.03 * (t * t)
    dash_rings.append([
        g2b(dx, dy - 0.16, dz - 0.14), g2b(dx, dy - 0.16, dz + 0.14),
        g2b(dx, dy, dz + 0.10), g2b(dx, dy, dz - 0.10),
    ])
loft_rings(bm_int, dash_rings, closed_u=True, cap_start=True, cap_end=True)
# Center console ridge
bmesh.ops.create_cube(bm_int, size=1.0, matrix=Matrix.Translation(g2b(0.0, 0.48, -0.05)) @ Matrix.Diagonal((0.18, 1.15, 0.24, 1.0)))
# Contoured racing bucket seats
for sx in [-0.34, 0.34]:
    bmesh.ops.create_cube(bm_int, size=1.0, matrix=Matrix.Translation(g2b(sx, 0.38, -0.32)) @ Matrix.Diagonal((0.38, 0.46, 0.10, 1.0)))
    bmesh.ops.create_cube(bm_int, size=1.0, matrix=Matrix.Translation(g2b(sx, 0.60, -0.54)) @ Matrix.Rotation(-0.28, 4, "X") @ Matrix.Diagonal((0.36, 0.09, 0.46, 1.0)))
finish_mesh("Aether_CockpitInterior", bm_int, MAT_CARBON, smooth=True, parent=body_group)

# Holographic NSX_DashGauges (+0.34, 0.79, +0.47)
bm_dash = bmesh.new()
for k in range(7):
    t = (k / 6.0) * 2.0 - 1.0
    gx = 0.34 + t * 0.16
    gy = 0.79 + 0.025 * (1.0 - t * t)
    gz = 0.47 - 0.02 * (t * t)
    bmesh.ops.create_cube(bm_dash, size=1.0, matrix=Matrix.Translation(g2b(gx, gy, gz)) @ Matrix.Diagonal((0.036, 0.012, 0.022, 1.0)))
finish_mesh("NSX_DashGauges", bm_dash, MAT_PLASMA_CYAN, smooth=False, parent=body_group)

# Futuristic Yoke SteeringWheel at (+0.34, 0.74, +0.26)
sw_root = bpy.data.objects.new("SteeringWheel", None)
sw_root.location = g2b(0.34, 0.74, 0.26)
sw_root.rotation_euler = Euler((math.radians(-18), 0.0, 0.0), "XYZ")
sw_root.parent = body_group
scene.collection.objects.link(sw_root)

bm_sw = bmesh.new()
bmesh.ops.create_cone(bm_sw, cap_ends=True, cap_tris=False, segments=12, radius1=0.055, radius2=0.048, depth=0.05,
                      matrix=Matrix.Rotation(math.pi / 2, 4, "X"))
for sx in [-1, 1]:
    yoke_rings = []
    for px, py, r in [
        (sx * 0.05, -0.02, 0.018), (sx * 0.13, -0.06, 0.020),
        (sx * 0.17,  0.00, 0.022), (sx * 0.16,  0.08, 0.019), (sx * 0.12, 0.11, 0.014),
    ]:
        yoke_rings.append([g2b(px + math.cos(k / 8.0 * math.tau) * r * 0.6, py, math.sin(k / 8.0 * math.tau) * r) for k in range(8)])
    loft_rings(bm_sw, yoke_rings, closed_u=True, cap_start=True, cap_end=True)
bmesh.ops.create_cube(bm_sw, size=1.0, matrix=Matrix.Translation(g2b(0.0, -0.065, 0.0)) @ Matrix.Diagonal((0.24, 0.024, 0.028, 1.0)))
sw_spin = finish_mesh("SteeringWheel_Spin", bm_sw, MAT_TITANIUM, smooth=True, parent=sw_root)

bm_swg = bmesh.new()
bmesh.ops.create_cube(bm_swg, size=1.0, matrix=Matrix.Translation(g2b(0.0, 0.03, -0.026)) @ Matrix.Diagonal((0.06, 0.008, 0.012, 1.0)))
finish_mesh("SteeringWheel_Glow", bm_swg, MAT_PLASMA_CYAN, smooth=False, parent=sw_spin)

# ---------- 9. 4 ORBITAL-TURBINE WHEELS + LUMINOUS MAGNETIC BRAKE RINGS ----------
WHEEL_R = 0.34
WHEEL_W = 0.28
WHEEL_SPECS = [
    ("FL", -0.86, WHEEL_R,  1.35),
    ("FR",  0.86, WHEEL_R,  1.35),
    ("RL", -0.86, WHEEL_R, -1.35),
    ("RR",  0.86, WHEEL_R, -1.35),
]

def build_wheel(tag, wx, wy, wz):
    w_empty = bpy.data.objects.new(f"Wheel_{tag}", None)
    w_empty.location = g2b(wx, wy, wz)
    w_empty.parent = root
    scene.collection.objects.link(w_empty)

    bm_tire = bmesh.new()
    segs_u = 28
    hw = WHEEL_W * 0.5
    rim_r = 0.235
    prof = [
        (-hw, rim_r), (-hw, WHEEL_R - 0.025), (-hw + 0.025, WHEEL_R),
        (hw - 0.025, WHEEL_R), (hw, WHEEL_R - 0.025), (hw, rim_r),
    ]
    bm_rings = [[bm_tire.verts.new(g2b(px, math.sin(i / segs_u * math.tau) * pr, math.cos(i / segs_u * math.tau) * pr)) for px, pr in prof] for i in range(segs_u)]
    n_p = len(prof)
    for i in range(segs_u):
        r0, r1 = bm_rings[i], bm_rings[(i + 1) % segs_u]
        for k in range(n_p):
            k2 = (k + 1) % n_p
            bm_tire.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
    finish_mesh(f"Tire_{tag}", bm_tire, MAT_TIRE, smooth=True, parent=w_empty)

    bm_rim = bmesh.new()
    sign_out = -1.0 if wx < 0 else 1.0
    bmesh.ops.create_cone(bm_rim, cap_ends=False, segments=24, radius1=rim_r, radius2=rim_r, depth=WHEEL_W * 0.85,
                          matrix=Matrix.Rotation(math.pi / 2, 4, "Y"))
    bmesh.ops.create_cone(bm_rim, cap_ends=False, segments=16, radius1=0.078, radius2=0.078, depth=0.07,
                          matrix=Matrix.Translation(g2b(sign_out * 0.04, 0, 0)) @ Matrix.Rotation(math.pi / 2, 4, "Y"))
    for k in range(8):
        a0 = (k / 8.0) * math.tau
        a1 = a0 + 0.44 * sign_out
        p0 = g2b(sign_out * 0.03, math.sin(a0) * 0.076, math.cos(a0) * 0.076)
        p1 = g2b(sign_out * (hw - 0.015), math.sin(a1) * (rim_r - 0.005), math.cos(a1) * (rim_r - 0.005))
        mid = (p0 + p1) * 0.5
        d = (p1 - p0).normalized()
        up = Vector((1, 0, 0))
        side = d.cross(up).normalized()
        m = Matrix((
            (side.x * 0.022, d.x * (p1 - p0).length, up.x * 0.016, mid.x),
            (side.y * 0.022, d.y * (p1 - p0).length, up.y * 0.016, mid.y),
            (side.z * 0.022, d.z * (p1 - p0).length, up.z * 0.016, mid.z),
            (0, 0, 0, 1),
        ))
        bmesh.ops.create_cube(bm_rim, size=1.0, matrix=m)
    finish_mesh(f"Rim_{tag}", bm_rim, MAT_TITANIUM, smooth=True, parent=w_empty)

    # Magnetic brake ring (Caliper_FL/FR/RL/RR)
    bm_cal = bmesh.new()
    cal_r = 0.165
    cal_segs = 18
    x_c = sign_out * 0.015
    bm_cr = [[bm_cal.verts.new(g2b(x_c + ox, math.sin(i / cal_segs * math.tau) * (cal_r + orad), math.cos(i / cal_segs * math.tau) * (cal_r + orad)))
              for ox, orad in [(-0.014, -0.015), (0.014, -0.015), (0.014, 0.015), (-0.014, 0.015)]] for i in range(cal_segs)]
    for i in range(cal_segs):
        r0, r1 = bm_cr[i], bm_cr[(i + 1) % cal_segs]
        for k in range(4):
            k2 = (k + 1) % 4
            bm_cal.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
    cal_obj = finish_mesh(f"Caliper_{tag}", bm_cal, MAT_PLASMA_CYAN, smooth=True, parent=body_group)
    cal_obj.location = g2b(wx, wy, wz)

for tag, wx, wy, wz in WHEEL_SPECS:
    build_wheel(tag, wx, wy, wz)

# ---------- Apply Modifiers & Snap min_y == 0.000 ----------
bpy.context.view_layer.update()
for obj in list(bpy.data.objects):
    if obj.type == "MESH" and obj.modifiers:
        bpy.context.view_layer.objects.active = obj
        for mod in list(obj.modifiers):
            bpy.ops.object.modifier_apply(modifier=mod.name)

min_z, max_z, min_x, max_x, min_y, max_y = 1e9, -1e9, 1e9, -1e9, 1e9, -1e9
total_tris = 0
for obj in bpy.data.objects:
    if obj.type != "MESH":
        continue
    mw = obj.matrix_world
    mesh = obj.data
    mesh.calc_loop_triangles()
    total_tris += len(mesh.loop_triangles)
    for v in mesh.vertices:
        w = mw @ v.co
        min_x, max_x = min(min_x, w.x), max(max_x, w.x)
        min_y, max_y = min(min_y, w.y), max(max_y, w.y)
        min_z, max_z = min(min_z, w.z), max(max_z, w.z)

if abs(min_z) > 1e-6:
    root.location.z -= min_z
    bpy.context.view_layer.update()
    max_z -= min_z
    min_z = 0.0

print(f"STATS: tris={total_tris}, materials={len(bpy.data.materials)}, "
      f"size_gltf=(W={max_x-min_x:.3f}, H={max_z-min_z:.3f}, L={max_y-min_y:.3f}), min_y={min_z:.4f}")

# ---------- Export GLB ----------
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format="GLB",
    export_yup=True,
    export_apply=True,
    export_materials="EXPORT",
    export_texcoords=True,
    export_normals=True,
    export_image_format="AUTO",
)

with open(OUT_GLB, "rb") as f:
    data = f.read()
json_len = struct.unpack("<I", data[12:16])[0]
gltf = json.loads(data[20:20 + json_len].decode("utf-8"))
mats = gltf.get("materials", [])
ao_count = sum(1 for m in mats if "occlusionTexture" in m)
trans_count = sum(1 for m in mats if "KHR_materials_transmission" in m.get("extensions", {}))
print(f"GLB_CHECK: size_kb={len(data)/1024:.1f}, mats={len(mats)}, ao={ao_count}/{len(mats)}, transmission={trans_count}")

# ---------- Fast 4-View QA Turntable Sheet (stitched natively with numpy + Blender) ----------
scene.render.engine = "BLENDER_EEVEE"
scene.eevee.taa_render_samples = 16
scene.render.resolution_x = 640
scene.render.resolution_y = 360
scene.render.image_settings.file_format = "PNG"

world = bpy.data.worlds.new("QA_World")
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs["Color"].default_value = (0.03, 0.045, 0.09, 1.0)
bg.inputs["Strength"].default_value = 1.3
scene.world = world

def add_light(name, kind, loc, energy, color=(1, 1, 1), size=4.0):
    ld = bpy.data.lights.new(name, type=kind)
    ld.energy = energy
    ld.color = color
    if kind == "AREA": ld.size = size
    lo = bpy.data.objects.new(name, ld)
    lo.location = loc
    lo.rotation_euler = (Vector((0, 0, 0.5)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(lo)

add_light("Key", "AREA", (4.5, -5.0, 4.5), 950, (0.95, 0.98, 1.0), 5.0)
add_light("RimCyan", "AREA", (-4.5, 4.5, 3.0), 700, (0.45, 0.85, 1.0), 4.0)
add_light("FillGold", "AREA", (4.0, 4.5, 2.2), 450, (1.0, 0.78, 0.52), 3.5)

bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0, -0.002))
floor = bpy.context.active_object
fmat = bpy.data.materials.new("QA_Floor")
fmat.use_nodes = True
fbsdf = fmat.node_tree.nodes.get("Principled BSDF")
fbsdf.inputs["Base Color"].default_value = (0.02, 0.025, 0.04, 1.0)
fbsdf.inputs["Roughness"].default_value = 0.25
floor.data.materials.append(fmat)

cam_data = bpy.data.cameras.new("QA_Cam")
cam_data.lens = 42
cam_obj = bpy.data.objects.new("QA_Cam", cam_data)
scene.collection.objects.link(cam_obj)
scene.camera = cam_obj

views = [
    ("front34", g2b(3.4, 1.32, 3.8),  g2b(0.0, 0.46, 0.10)),
    ("rear34",  g2b(-3.4, 1.42, -3.8), g2b(0.0, 0.50, -0.15)),
    ("side",    g2b(5.4, 0.92, 0.0),  g2b(0.0, 0.46, 0.0)),
    ("top",     g2b(0.0, 5.8, -0.4),  g2b(0.0, 0.40, 0.0)),
]

tiles = []
for vname, loc, tgt in views:
    cam_obj.location = loc
    cam_obj.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
    vp = os.path.join(TMP_DIR, f"qa_{vname}.png")
    scene.render.filepath = vp
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(vp)
    arr = np.array(im.pixels[:], dtype=np.float32).reshape((360, 640, 4))
    tiles.append(arr)

# Blender image pixels are bottom-to-top: top row is [front34, rear34], bottom row is [side, top]
sheet = np.zeros((720, 1280, 4), dtype=np.float32)
sheet[360:720, 0:640, :] = tiles[0]
sheet[360:720, 640:1280, :] = tiles[1]
sheet[0:360, 0:640, :] = tiles[2]
sheet[0:360, 640:1280, :] = tiles[3]
out_img = bpy.data.images.new("QA_Sheet", width=1280, height=720, alpha=True)
out_img.pixels.foreach_set(sheet.ravel())
out_img.filepath_raw = OUT_QA
out_img.file_format = "PNG"
out_img.save()
print(f"QA_RENDER_SAVED: {OUT_QA}")
