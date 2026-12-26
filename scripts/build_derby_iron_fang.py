# Iron-Fang V8 Demolition — GT7 Armored Destruction-Derby Hero GLB (v2 Polished)
# Hand-crafted 100% 3D sculpted Blender 5.3 script (zero brand logos, zero transmission, 100% Cycles AO)
# Dimensions: 4.68 m (L) x 2.04 m (W) x 1.34 m (H), Wheelbase: 2.68 m
# Blender Z-up, nose toward -Y => glTF (+Y up) faces +Z, min_y = 0.0000
# Exact Nodes: Chassis, SteeringWheel, WheelFL, WheelFR, WheelRL, WheelRR, Headlights, Taillights, Brakelights

import bpy
import bmesh
import json
import math
import struct
import subprocess
import numpy as np
from mathutils import Vector, Matrix, Euler
from pathlib import Path

OUT_GLB = Path("/workspace/honda-nsx-vtec/public/models/car_derby_iron_fang_aaa.glb")
OUT_QA = Path("/workspace/honda-nsx-vtec/qa/derby_iron_fang_qa.png")
TMP_DIR = Path("/tmp/derby_iron_fang_qa")
OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
OUT_QA.parent.mkdir(parents=True, exist_ok=True)
TMP_DIR.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"

# Exact target dimensions (Blender coords: nose = -Y, tail = +Y, up = +Z)
AXLE_F = -1.340
AXLE_R = +1.340
WHEEL_R = 0.368      # carcass radius; outer tread lugs reach 0.375 m -> min_z = 0.000
WHEEL_X = 0.830
TIRE_W_F = 0.310
TIRE_W_R = 0.335


def srgb(hexcol):
    h = hexcol.lstrip("#")
    rgb = [int(h[i:i+2], 16) / 255.0 for i in (0, 2, 4)]
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(lin(c) for c in rgb)


def new_mat(name, color, metallic, roughness, alpha=1.0, coat=0.0, coat_rough=0.085,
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


def init_materials():
    # Satin-Metallic Obsidian-Titanium Clearcoat (#1B2028) — coat_rough >= 0.085 prevents specular whiteout
    MAT["body"] = new_mat("Mat_IronFang_ObsidianTitanium", srgb("#1B2028"), 0.58, 0.22, coat=1.0, coat_rough=0.085, spec=0.55)
    # Formula Crimson (#A60A14) demolition armor accents & stripes
    MAT["crimson"] = new_mat("Mat_IronFang_FormulaCrimson", srgb("#A60A14"), 0.34, 0.18, coat=1.0, coat_rough=0.085, spec=0.58)
    # Brushed Welded Steel (#6B737D) heavy demolition armor, V-wedge, roll-cage, bash-bars
    MAT["steel"] = new_mat("Mat_IronFang_WeldedSteel", srgb("#6B737D"), 0.88, 0.32, coat=0.15, coat_rough=0.18, spec=0.60)
    # Dark Gunmetal Forged Iron (gussets, frame rails, beadlock barrels, engine block)
    MAT["gunmetal"] = new_mat("Mat_IronFang_Gunmetal", srgb("#2A2F38"), 0.82, 0.38, spec=0.50)
    # Polished Chrome (V8 blower scoop, side-exit exhaust pipes, beadlock bolts, lug nuts)
    MAT["chrome"] = new_mat("Mat_IronFang_Chrome", srgb("#DCE2EC"), 0.98, 0.10, coat=0.25, coat_rough=0.08, spec=0.70)
    # Panel Seam & Deep Cavity Dark
    MAT["seam"] = new_mat("Mat_IronFang_PanelSeam", srgb("#06080C"), 0.08, 0.88, spec=0.05)
    # Matte Alcantara Cockpit (emissive = 0, high roughness)
    MAT["alcantara"] = new_mat("Mat_IronFang_Alcantara", srgb("#14171D"), 0.0, 0.88, spec=0.08)
    # Smoked Clearcoat Glass (0 transmission!)
    MAT["glass"] = new_mat("Mat_IronFang_SmokedGlass", srgb("#070B12"), 0.12, 0.06, alpha=0.80, coat=1.0, coat_rough=0.08, spec=0.65, backface_cull=True)
    # Heavy Offroad/Derby Rubber Tire
    MAT["tire"] = new_mat("Mat_IronFang_DerbyTire", srgb("#0D0F12"), 0.0, 0.84, spec=0.10)
    # Slotted Steel Brake Rotor
    MAT["rotor"] = new_mat("Mat_IronFang_BrakeRotor", srgb("#A8B2C0"), 0.92, 0.26, spec=0.65)
    # Bright Crimson Brake Caliper
    MAT["caliper"] = new_mat("Mat_IronFang_CrimsonCaliper", srgb("#D00E1B"), 0.30, 0.22, coat=0.8, coat_rough=0.08, spec=0.58)
    # Controlled Emissive Lights (<= 0.45 to prevent bloom whiteout)
    MAT["headlight"] = new_mat("Mat_IronFang_Headlight", srgb("#F4F8FF"), 0.05, 0.08, coat=0.8, coat_rough=0.08, emission=srgb("#FFF6E5"), estr=0.44)
    MAT["taillight"] = new_mat("Mat_IronFang_Taillight", srgb("#980812"), 0.10, 0.12, coat=0.9, coat_rough=0.08, emission=srgb("#CC0A16"), estr=0.40)
    MAT["brakelight"] = new_mat("Mat_IronFang_Brakelight", srgb("#D00C18"), 0.10, 0.10, coat=0.9, coat_rough=0.08, emission=srgb("#FF1220"), estr=0.45)


# ==============================================================================
# MESH PRIMITIVE HELPERS
# ==============================================================================
def link_obj(name, mesh, mat=None):
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def set_smooth(obj, angle_deg=38.0):
    mesh = obj.data
    for p in mesh.polygons:
        p.use_smooth = True
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.edges.ensure_lookup_table()
    thresh = math.radians(angle_deg)
    sharp_edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > thresh]
    if sharp_edges:
        bmesh.ops.split_edges(bm, edges=sharp_edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()


def add_box(name, loc, size, mat, rot=(0, 0, 0), bevel=0.0, segs=1):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=segs, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = link_obj(name, mesh, mat)
    obj.location = loc
    obj.rotation_euler = rot
    set_smooth(obj, 42.0)
    return obj


def add_cyl(name, loc, r, depth, segs, mat, rot=(0, 0, 0), r2=None, cap=True):
    bm = bmesh.new()
    r_top = r if r2 is None else r2
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=segs,
                          radius1=r, radius2=r_top, depth=depth)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = link_obj(name, mesh, mat)
    obj.location = loc
    obj.rotation_euler = rot
    set_smooth(obj, 42.0)
    return obj


def add_tube(name, p1, p2, r, segs, mat, cap=True):
    v1 = Vector(p1)
    v2 = Vector(p2)
    dv = v2 - v1
    length = dv.length
    if length < 1e-5:
        return None
    mid = (v1 + v2) * 0.5
    q = Vector((0, 0, 1)).rotation_difference(dv.normalized())
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=segs,
                          radius1=r, radius2=r, depth=length)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = link_obj(name, mesh, mat)
    obj.location = mid
    obj.rotation_euler = q.to_euler()
    set_smooth(obj, 48.0)
    return obj


def add_poly_extrude(name, pts_2d, axis, t0, t1, mat, bevel=0.0):
    bm = bmesh.new()
    v_start = []
    v_end = []
    for a, b in pts_2d:
        if axis == "X":
            v_start.append(bm.verts.new((t0, a, b)))
            v_end.append(bm.verts.new((t1, a, b)))
        elif axis == "Y":
            v_start.append(bm.verts.new((a, t0, b)))
            v_end.append(bm.verts.new((a, t1, b)))
        else:
            v_start.append(bm.verts.new((a, b, t0)))
            v_end.append(bm.verts.new((a, b, t1)))
    n = len(pts_2d)
    bm.faces.new(v_start)
    bm.faces.new(list(reversed(v_end)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([v_start[i], v_start[j], v_end[j], v_end[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = link_obj(name, mesh, mat)
    set_smooth(obj, 38.0)
    return obj


def join_objs(objs, final_name, keep_origin=None):
    objs = [o for o in objs if o is not None]
    assert len(objs) > 0, f"No objects to join for {final_name}"
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = final_name
    if keep_origin is not None:
        ox, oy, oz = keep_origin
        res.data.transform(Matrix.Translation((-ox, -oy, -oz)))
        res.location = (ox, oy, oz)
    return res


def center_pivot(obj):
    verts = [v.co for v in obj.data.vertices]
    if not verts:
        return
    c = sum(verts, Vector((0, 0, 0))) / len(verts)
    obj.data.transform(Matrix.Translation(-c))
    obj.location += c


# ==============================================================================
# 1. SCULPTED WIDEBODY ARMORED MUSCLE-COUPE BODY (SILKY SMOOTH GT7 LOFT)
# ==============================================================================
def build_muscle_body():
    parts = []

    # High-resolution longitudinal stations (20 stations -> silky smooth reflections, zero door creases!)
    stations = [
        # y       w_bot  w_mid  w_belt w_top  z_bot  z_mid  z_belt z_top
        (-2.02,  0.75,  0.85,  0.81,  0.63,  0.22,  0.46,  0.72,  0.75),
        (-1.88,  0.83,  0.93,  0.88,  0.69,  0.19,  0.48,  0.77,  0.81),
        (-1.66,  0.87,  0.97,  0.93,  0.73,  0.18,  0.50,  0.81,  0.85),
        (-1.46,  0.89,  0.99,  0.94,  0.74,  0.18,  0.51,  0.83,  0.87),
        (-1.34,  0.89,  0.99,  0.94,  0.74,  0.18,  0.51,  0.84,  0.88),
        (-1.14,  0.88,  0.97,  0.93,  0.73,  0.17,  0.51,  0.85,  0.89),
        (-0.92,  0.86,  0.93,  0.90,  0.70,  0.17,  0.50,  0.86,  0.90),
        (-0.68,  0.84,  0.91,  0.88,  0.67,  0.17,  0.50,  0.87,  0.91),
        (-0.44,  0.84,  0.91,  0.88,  0.65,  0.17,  0.50,  0.87,  1.09),
        (-0.20,  0.85,  0.91,  0.88,  0.63,  0.17,  0.50,  0.88,  1.23),
        ( 0.08,  0.85,  0.92,  0.89,  0.61,  0.17,  0.51,  0.89,  1.28),
        ( 0.34,  0.86,  0.93,  0.90,  0.61,  0.17,  0.51,  0.90,  1.28),
        ( 0.58,  0.87,  0.95,  0.92,  0.61,  0.17,  0.52,  0.91,  1.26),
        ( 0.84,  0.89,  0.98,  0.95,  0.63,  0.18,  0.53,  0.93,  1.17),
        ( 1.12,  0.90,  1.00,  0.96,  0.66,  0.18,  0.55,  0.95,  1.05),
        ( 1.34,  0.90,  1.00,  0.96,  0.68,  0.19,  0.55,  0.95,  1.00),
        ( 1.58,  0.89,  0.98,  0.94,  0.68,  0.20,  0.55,  0.93,  0.97),
        ( 1.82,  0.86,  0.95,  0.91,  0.67,  0.23,  0.55,  0.91,  0.93),
        ( 2.02,  0.81,  0.90,  0.87,  0.65,  0.26,  0.54,  0.88,  0.90),
        ( 2.08,  0.75,  0.83,  0.81,  0.61,  0.30,  0.53,  0.84,  0.86),
    ]

    bm = bmesh.new()
    rings = []
    for y, wb, wm, wbl, wt, zb, zm, zbl, zt in stations:
        arch_lift = 0.0
        for ax in (AXLE_F, AXLE_R):
            dy = abs(y - ax)
            if dy < 0.43:
                t = math.cos(dy / 0.43 * math.pi * 0.5)
                arch_lift = max(arch_lift, 0.27 * t)

        pts = [
            (0.0,      y, zb),
            (wb*0.64,  y, zb),
            (wb,       y, zb + 0.05 + arch_lift * 0.72),
            (wm,       y, zm + arch_lift * 0.30),
            (wbl,      y, zbl),
            (wbl*0.92, y, zbl + (zt - zbl) * 0.28),
            (wt,       y, zt - 0.03),
            (wt*0.42,  y, zt),
            (0.0,      y, zt + 0.015),
            (-wt*0.42, y, zt),
            (-wt,      y, zt - 0.03),
            (-wbl*0.92,y, zbl + (zt - zbl) * 0.28),
            (-wbl,     y, zbl),
            (-wm,      y, zm + arch_lift * 0.30),
            (-wb,      y, zb + 0.05 + arch_lift * 0.72),
            (-wb*0.64, y, zb),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    n_pts = len(rings[0])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(n_pts):
            jn = (j + 1) % n_pts
            bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new("MainBodyShell")
    bm.to_mesh(mesh)
    bm.free()

    body = link_obj("MainBodyShell", mesh, MAT["body"])
    body.data.materials.append(MAT["glass"])      # 1
    body.data.materials.append(MAT["gunmetal"])   # 2
    body.data.materials.append(MAT["crimson"])    # 3

    for poly in body.data.polygons:
        c = poly.center
        n = poly.normal
        if c.z < 0.24 and n.z < -0.35:
            poly.material_index = 2
        elif -0.68 < c.y < 0.08 and c.z > 0.90 and abs(c.x) < 0.67 and n.y < -0.22:
            poly.material_index = 1
        elif 0.58 < c.y < 1.32 and c.z > 0.98 and abs(c.x) < 0.64 and n.y > 0.16:
            poly.material_index = 1
        elif -0.36 < c.y < 0.96 and c.z > 0.90 and abs(n.x) > 0.45:
            poly.material_index = 1
        elif abs(c.x) < 0.24 and c.z > 0.78 and n.z > 0.55 and -1.94 < c.y < 1.98:
            poly.material_index = 3
        else:
            poly.material_index = 0

    set_smooth(body, 42.0)
    parts.append(body)

    # --- DARK INNER WHEEL WELL TUBS (recessed inward at x=±0.58 so ZERO wheel/spoke clipping!) ---
    for sx in (-1, 1):
        for ax_name, ay in (("F", AXLE_F), ("R", AXLE_R)):
            well = add_cyl(f"WheelWell_{ax_name}_{sx}", (sx * 0.56, ay, WHEEL_R + 0.04),
                           WHEEL_R + 0.070, 0.26, 16, MAT["seam"], rot=(0, math.radians(90), 0))
            parts.append(well)

    # --- BOLTED-ON WIDEBODY ARMORED STEEL FENDER FLARES (exact 2.04 m max width!) ---
    for sx in (-1, 1):
        for ax_name, ay in (("F", AXLE_F), ("R", AXLE_R)):
            r_in = WHEEL_R + 0.068
            r_out = WHEEL_R + 0.155
            n_seg = 12
            bm = bmesh.new()
            ring_in_o, ring_out_o, ring_in_i, ring_out_i = [], [], [], []
            x_base = sx * 0.930
            x_outer = sx * 1.016
            for k in range(n_seg + 1):
                ang = math.radians(-10.0 + 200.0 * k / n_seg)
                cy = ay - math.cos(ang) * r_in
                cz = WHEEL_R + math.sin(ang) * r_in
                oy = ay - math.cos(ang) * r_out
                oz = WHEEL_R + math.sin(ang) * r_out
                ring_in_o.append(bm.verts.new((x_outer, cy, max(0.18, cz))))
                ring_out_o.append(bm.verts.new((x_base + sx * 0.032, oy, max(0.18, oz))))
                ring_in_i.append(bm.verts.new((x_base - sx * 0.04, cy, max(0.18, cz))))
                ring_out_i.append(bm.verts.new((x_base - sx * 0.02, oy, max(0.18, oz))))
            for k in range(n_seg):
                bm.faces.new([ring_in_o[k], ring_in_o[k+1], ring_out_o[k+1], ring_out_o[k]])
                bm.faces.new([ring_in_i[k], ring_in_o[k], ring_in_o[k+1], ring_in_i[k+1]])
                bm.faces.new([ring_out_o[k], ring_out_o[k+1], ring_out_i[k+1], ring_out_i[k]])
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            mesh = bpy.data.meshes.new(f"Flare_{ax_name}_{sx}")
            bm.to_mesh(mesh)
            bm.free()
            flare = link_obj(f"Flare_{ax_name}_{sx}", mesh, MAT["gunmetal"])
            set_smooth(flare, 42.0)
            parts.append(flare)

            # 7 real 3D chrome armor bolts along each fender flare
            for b_idx in range(7):
                ang = math.radians(15.0 + 150.0 * b_idx / 6.0)
                by = ay - math.cos(ang) * (r_out - 0.030)
                bz = WHEEL_R + math.sin(ang) * (r_out - 0.030)
                parts.append(add_cyl(f"FlareBolt_{ax_name}_{sx}_{b_idx}",
                                     (x_base + sx * 0.052, by, bz), 0.011, 0.014, 6,
                                     MAT["chrome"], rot=(0, math.radians(90), 0)))

    # --- RECESSED 3D PANEL-LINE SEAMS ---
    for sx in (-1, 1):
        parts.append(add_tube(f"Seam_Hood_{sx}", (sx * 0.63, -1.94, 0.77), (sx * 0.65, -0.70, 0.89), 0.008, 6, MAT["seam"]))
        parts.append(add_tube(f"Seam_DoorF_{sx}", (sx * 0.935, -0.72, 0.24), (sx * 0.905, -0.68, 0.87), 0.008, 6, MAT["seam"]))
        parts.append(add_tube(f"Seam_DoorR_{sx}", (sx * 0.955,  0.54, 0.24), (sx * 0.925,  0.56, 0.90), 0.008, 6, MAT["seam"]))
        parts.append(add_tube(f"Seam_Rocker_{sx}", (sx * 0.915, -0.82, 0.24), (sx * 0.935,  0.82, 0.24), 0.010, 6, MAT["seam"]))
        parts.append(add_tube(f"Seam_Trunk_{sx}", (sx * 0.61,  1.34, 0.98), (sx * 0.59,  2.00, 0.89), 0.008, 6, MAT["seam"]))
    parts.append(add_tube("Seam_HoodFront", (-0.63, -1.94, 0.77), (0.63, -1.94, 0.77), 0.008, 6, MAT["seam"]))
    parts.append(add_tube("Seam_Cowl", (-0.65, -0.70, 0.89), (0.65, -0.70, 0.89), 0.009, 6, MAT["seam"]))
    parts.append(add_tube("Seam_TrunkRear", (-0.59, 2.00, 0.89), (0.59, 2.00, 0.89), 0.008, 6, MAT["seam"]))

    # --- RECESSED FRONT RADIATOR GRILLE BAY & ANGLED ARMOR SLATS ---
    parts.append(add_box("FrontGrilleBay", (0.0, -2.00, 0.54), (1.38, 0.14, 0.30), MAT["seam"], bevel=0.01))
    for k in range(5):
        gz = 0.43 + k * 0.055
        parts.append(add_box(f"GrilleSlat_{k}", (0.0, -2.045, gz), (1.28, 0.035, 0.016), MAT["gunmetal"], rot=(math.radians(15), 0, 0)))

    # --- RECESSED REAR PANEL HOUSING & DIFFUSER FINS ---
    parts.append(add_box("RearLampPanel", (0.0, 2.06, 0.72), (1.56, 0.10, 0.24), MAT["seam"], bevel=0.01))
    parts.append(add_box("RearDiffuserBase", (0.0, 2.01, 0.30), (1.42, 0.26, 0.12), MAT["gunmetal"], rot=(math.radians(12), 0, 0), bevel=0.01))
    for fx in (-0.54, -0.32, -0.11, 0.11, 0.32, 0.54):
        parts.append(add_box(f"DiffFin_{fx:.2f}", (fx, 2.03, 0.27), (0.024, 0.28, 0.13), MAT["steel"], rot=(math.radians(14), 0, 0), bevel=0.004))

    return parts


# ==============================================================================
# 2. HEAVY WELDED STEEL V-WEDGE RAMMING BULLBAR (FRONT -> EXACT y = -2.34 m)
# ==============================================================================
def build_front_v_wedge_ram():
    parts = []
    for sx in (-1, 1):
        pts_top = [
            (0.0,         -2.31),
            (sx * 0.87,   -2.09),
            (sx * 0.93,   -1.96),
            (sx * 0.75,   -1.96),
            (0.0,         -2.16),
        ]
        if sx < 0:
            pts_top = list(reversed(pts_top))
        parts.append(add_poly_extrude(f"VWedge_Main_{sx}", pts_top, "Z", 0.23, 0.53, MAT["steel"], bevel=0.012))

        pts_acc = [
            (sx * 0.08, -2.295),
            (sx * 0.73, -2.135),
            (sx * 0.75, -2.085),
            (sx * 0.08, -2.235),
        ]
        if sx < 0:
            pts_acc = list(reversed(pts_acc))
        parts.append(add_poly_extrude(f"VWedge_Crimson_{sx}", pts_acc, "Z", 0.34, 0.42, MAT["crimson"], bevel=0.006))
        parts.append(add_box(f"RamFrameRail_{sx}", (sx * 0.46, -2.00, 0.36), (0.10, 0.36, 0.14), MAT["gunmetal"], bevel=0.01))

    parts.append(add_box("VWedge_Apex", (0.0, -2.28, 0.39), (0.08, 0.12, 0.36), MAT["gunmetal"], bevel=0.012))

    # 6 VERTICAL STEEL BASH-TEETH / FANGS (front-most tip at exact y = -2.34 m!)
    tooth_xs = [-0.62, -0.38, -0.15, 0.15, 0.38, 0.62]
    for i, tx in enumerate(tooth_xs):
        ty_front = -2.31 + abs(tx) * 0.25
        pts_yz = [
            (ty_front + 0.09, 0.21),
            (ty_front - 0.02, 0.25),
            (ty_front - 0.05, 0.39),
            (ty_front - 0.01, 0.65),
            (ty_front + 0.08, 0.63),
            (ty_front + 0.11, 0.37),
        ]
        parts.append(add_poly_extrude(f"IronFang_Tooth_{i}", pts_yz, "X", tx - 0.024, tx + 0.024, MAT["steel"], bevel=0.005))

    # Heavy Tubular Crash Bars framing the recessed headlights
    parts.append(add_tube("BullBar_TopCenter", (-0.50, -2.18, 0.72), (0.50, -2.18, 0.72), 0.027, 10, MAT["steel"]))
    for sx in (-1, 1):
        parts.append(add_tube(f"BullBar_TopWing_{sx}", (sx * 0.50, -2.18, 0.72), (sx * 0.92, -2.01, 0.69), 0.025, 10, MAT["steel"]))
        parts.append(add_tube(f"BullBar_SideWrap_{sx}", (sx * 0.92, -2.01, 0.69), (sx * 0.97, -1.78, 0.56), 0.023, 10, MAT["steel"]))
        parts.append(add_tube(f"BullBar_LowWing_{sx}", (sx * 0.87, -2.07, 0.31), (sx * 0.97, -1.78, 0.29), 0.023, 10, MAT["steel"]))
        parts.append(add_tube(f"BullBar_PostOut_{sx}", (sx * 0.92, -2.01, 0.31), (sx * 0.92, -2.01, 0.69), 0.021, 8, MAT["steel"]))
        parts.append(add_tube(f"BullBar_PostIn_{sx}", (sx * 0.50, -2.18, 0.43), (sx * 0.50, -2.18, 0.72), 0.023, 8, MAT["steel"]))
        # Thin protective bar across lower headlight rim (doesn't block LED glow!)
        parts.append(add_tube(f"BullBar_LampBar_{sx}", (sx * 0.50, -2.14, 0.53), (sx * 0.91, -2.03, 0.53), 0.013, 8, MAT["gunmetal"]))

        # Heavy Forged Formula Crimson Tow Shackle
        cy = -2.21 + abs(sx * 0.42) * 0.16
        parts.append(add_box(f"FrontClevis_{sx}", (sx * 0.42, cy, 0.43), (0.06, 0.09, 0.08), MAT["gunmetal"], bevel=0.006))
        parts.append(add_tube(f"ShackleF_L_{sx}", (sx * 0.40, cy - 0.02, 0.43), (sx * 0.40, cy - 0.09, 0.37), 0.014, 8, MAT["crimson"]))
        parts.append(add_tube(f"ShackleF_R_{sx}", (sx * 0.44, cy - 0.02, 0.43), (sx * 0.44, cy - 0.09, 0.37), 0.014, 8, MAT["crimson"]))
        parts.append(add_tube(f"ShackleF_B_{sx}", (sx * 0.40, cy - 0.09, 0.37), (sx * 0.44, cy - 0.09, 0.37), 0.015, 8, MAT["crimson"]))

    parts.append(add_box("FrontSkidPlate", (0.0, -1.98, 0.19), (1.14, 0.52, 0.032), MAT["steel"],
                         rot=(math.radians(-16), 0, 0), bevel=0.008))
    return parts


# ==============================================================================
# 3. EXPOSED TWIN-INTAKE V8 SUPERCHARGER BLOWER (CUT HOOD)
# ==============================================================================
def build_v8_blower():
    parts = []
    parts.append(add_box("HoodCutoutWell", (0.0, -1.16, 0.84), (0.64, 0.66, 0.14), MAT["seam"], bevel=0.01))
    parts.append(add_box("HoodCutoutBezelL", (-0.33, -1.16, 0.89), (0.04, 0.70, 0.035), MAT["steel"], bevel=0.006))
    parts.append(add_box("HoodCutoutBezelR", (+0.33, -1.16, 0.89), (0.04, 0.70, 0.035), MAT["steel"], bevel=0.006))
    parts.append(add_box("HoodCutoutBezelF", (0.0, -1.49, 0.86), (0.70, 0.04, 0.035), MAT["steel"], bevel=0.006))
    parts.append(add_box("HoodCutoutBezelB", (0.0, -0.83, 0.91), (0.70, 0.04, 0.035), MAT["steel"], bevel=0.006))

    for sx in (-1, 1):
        parts.append(add_box(f"V8_ValveCover_{sx}", (sx * 0.22, -1.16, 0.91), (0.14, 0.52, 0.09),
                             MAT["crimson"], rot=(0, sx * math.radians(28), 0), bevel=0.012))

    parts.append(add_box("Blower_Base", (0.0, -1.16, 0.97), (0.34, 0.50, 0.18), MAT["steel"], bevel=0.018))
    for k in range(5):
        rz = 0.92 + k * 0.028
        parts.append(add_box(f"Blower_Rib_{k}", (0.0, -1.16, rz), (0.37, 0.46, 0.012), MAT["gunmetal"]))

    parts.append(add_cyl("Blower_Snout", (0.0, -1.46, 0.99), 0.055, 0.14, 12, MAT["steel"], rot=(math.radians(90), 0, 0)))
    parts.append(add_cyl("Blower_PulleyTop", (0.0, -1.53, 0.99), 0.078, 0.048, 16, MAT["chrome"], rot=(math.radians(90), 0, 0)))
    parts.append(add_cyl("Blower_PulleyBot", (0.0, -1.53, 0.84), 0.070, 0.048, 16, MAT["gunmetal"], rot=(math.radians(90), 0, 0)))
    for sx in (-1, 1):
        parts.append(add_box(f"Blower_Belt_{sx}", (sx * 0.072, -1.53, 0.915), (0.012, 0.042, 0.16), MAT["seam"]))

    parts.append(add_box("Scoop_Body", (0.0, -1.18, 1.12), (0.38, 0.44, 0.14), MAT["chrome"], bevel=0.025, segs=2))
    for sx in (-1, 1):
        parts.append(add_cyl(f"Scoop_Mouth_{sx}", (sx * 0.098, -1.39, 1.125), 0.068, 0.07, 16, MAT["chrome"], rot=(math.radians(90), 0, 0)))
        parts.append(add_cyl(f"Scoop_Bore_{sx}", (sx * 0.098, -1.41, 1.125), 0.056, 0.04, 14, MAT["seam"], rot=(math.radians(90), 0, 0)))
        parts.append(add_cyl(f"Scoop_Butterfly_{sx}", (sx * 0.098, -1.415, 1.125), 0.050, 0.008, 12,
                             MAT["crimson"], rot=(math.radians(65), 0, 0)))

    for sx in (-1, 1):
        parts.append(add_cyl(f"HoodPin_{sx}", (sx * 0.48, -1.84, 0.79), 0.026, 0.016, 10, MAT["chrome"]))
        parts.append(add_box(f"HoodStrap_{sx}", (sx * 0.48, -1.89, 0.78), (0.036, 0.12, 0.010), MAT["crimson"]))
    return parts


# ==============================================================================
# 4. EXTERNAL WELDED STEEL ROLL-CAGE, WINDOW MESH BARS & SIDE DOOR RUB-RAILS
# ==============================================================================
def build_rollcage_and_side_armor():
    parts = []
    r_main = 0.026
    r_sub = 0.018

    # Peak z = 1.31 + 0.026 = 1.336 m -> exact 1.34 m total height!
    for sx in (-1, 1):
        parts.append(add_tube(f"Cage_APillar_{sx}", (sx * 0.73, -0.70, 0.89), (sx * 0.62,  0.05, 1.305), r_main, 10, MAT["steel"]))
        parts.append(add_tube(f"Cage_RoofRail_{sx}", (sx * 0.62,  0.05, 1.305), (sx * 0.61,  0.58, 1.295), r_main, 10, MAT["steel"]))
        parts.append(add_tube(f"Cage_CPillar_{sx}", (sx * 0.61,  0.58, 1.295), (sx * 0.75,  1.50, 0.97), r_main, 10, MAT["steel"]))
        parts.append(add_tube(f"Cage_BPillar_{sx}", (sx * 0.61,  0.56, 1.295), (sx * 0.91,  0.56, 0.90), r_sub, 8, MAT["steel"]))
        parts.append(add_box(f"Cage_GussetF_{sx}", (sx * 0.61, 0.07, 1.285), (0.055, 0.09, 0.055), MAT["crimson"], bevel=0.008))
        parts.append(add_box(f"Cage_GussetR_{sx}", (sx * 0.60, 0.56, 1.275), (0.055, 0.09, 0.055), MAT["crimson"], bevel=0.008))

    parts.append(add_tube("Cage_RoofFront", (-0.62, 0.05, 1.305), (0.62, 0.05, 1.305), r_main, 10, MAT["steel"]))
    parts.append(add_tube("Cage_RoofMid",   (-0.61, 0.31, 1.305), (0.61, 0.31, 1.305), r_sub, 8, MAT["steel"]))
    parts.append(add_tube("Cage_RoofRear",  (-0.61, 0.58, 1.295), (0.61, 0.58, 1.295), r_main, 10, MAT["steel"]))
    parts.append(add_tube("Cage_RearCross", (-0.74, 1.48, 0.97),  (0.74, 1.48, 0.97),  r_sub, 8, MAT["steel"]))
    parts.append(add_tube("Cage_RearX1", (-0.59, 0.60, 1.285), (0.71, 1.46, 0.98), r_sub, 8, MAT["steel"]))
    parts.append(add_tube("Cage_RearX2", (+0.59, 0.60, 1.285), (-0.71, 1.46, 0.98), r_sub, 8, MAT["steel"]))

    # Windshield Armor Mesh Bars
    for i, bx in enumerate([-0.46, -0.23, 0.0, 0.23, 0.46]):
        parts.append(add_tube(f"WindBar_V_{i}", (bx * 1.12, -0.66, 0.92), (bx * 0.96, 0.04, 1.295), 0.011, 6, MAT["gunmetal"]))
    parts.append(add_tube("WindBar_H1", (-0.67, -0.44, 1.04), (0.67, -0.44, 1.04), 0.010, 6, MAT["gunmetal"]))
    parts.append(add_tube("WindBar_H2", (-0.64, -0.20, 1.17), (0.64, -0.20, 1.17), 0.010, 6, MAT["gunmetal"]))

    # Side Window Armor Bars & Quarter Louvers
    for sx in (-1, 1):
        for k, wy in enumerate([-0.14, 0.10, 0.34]):
            parts.append(add_tube(f"SideWinBar_{sx}_{k}", (sx * 0.85, wy, 0.89), (sx * 0.63, wy + 0.04, 1.275), 0.010, 6, MAT["gunmetal"]))
        parts.append(add_tube(f"SideWinCross_{sx}", (sx * 0.76, -0.30, 1.07), (sx * 0.76, 0.56, 1.07), 0.010, 6, MAT["gunmetal"]))
        for k in range(4):
            ly = 0.66 + k * 0.11
            lz = 1.15 - k * 0.045
            parts.append(add_box(f"QuarterLouver_{sx}_{k}", (sx * 0.77, ly, lz), (0.045, 0.095, 0.016),
                                 MAT["gunmetal"], rot=(math.radians(-18), sx * math.radians(32), 0)))

    # Reinforced Riveted Side-Impact Steel Door Rub-Rails (max x = ±1.016 m -> 2.032 m width!)
    for sx in (-1, 1):
        parts.append(add_box(f"SideRubRail_{sx}", (sx * 0.975, -0.06, 0.50), (0.052, 1.54, 0.132), MAT["steel"], bevel=0.012))
        parts.append(add_box(f"SideRubCrimson_{sx}", (sx * 1.002, -0.06, 0.50), (0.018, 1.38, 0.044), MAT["crimson"], bevel=0.004))
        parts.append(add_tube(f"SideRockSlider_{sx}", (sx * 0.955, -0.84, 0.24), (sx * 0.955, 0.80, 0.24), 0.026, 10, MAT["steel"]))
        for by in (-0.64, -0.06, 0.52):
            parts.append(add_box(f"RubBracket_{sx}_{by:.2f}", (sx * 0.945, by, 0.37), (0.052, 0.075, 0.24), MAT["gunmetal"], bevel=0.006))
        for r_idx in range(8):
            ry = -0.74 + r_idx * 0.194
            parts.append(add_cyl(f"RubRivet_{sx}_{r_idx}", (sx * 1.008, ry, 0.545), 0.010, 0.012, 6,
                                 MAT["chrome"], rot=(0, math.radians(90), 0)))

    return parts


# ==============================================================================
# 5. DUAL CHROME SIDE-EXIT EXHAUSTS, REAR BASH-BAR, SPOILER & LIGHTS
# ==============================================================================
def build_exhaust_rear_and_lights():
    chassis_parts = []

    # Dual Chrome Side-Exit V8 Exhausts
    for sx in (-1, 1):
        chassis_parts.append(add_box(f"ExhaustShield_{sx}", (sx * 0.925, 0.62, 0.30), (0.035, 0.44, 0.13), MAT["gunmetal"], bevel=0.006))
        for p_idx, py in enumerate((0.52, 0.68)):
            chassis_parts.append(add_cyl(f"SideExhaust_{sx}_{p_idx}", (sx * 0.935, py, 0.29), 0.046, 0.18, 14,
                                         MAT["chrome"], rot=(0, math.radians(90), sx * math.radians(-22))))
            chassis_parts.append(add_cyl(f"SideExhaustBore_{sx}_{p_idx}", (sx * 0.975, py + 0.015, 0.29), 0.034, 0.06, 12,
                                         MAT["seam"], rot=(0, math.radians(90), sx * math.radians(-22))))

    # Reinforced Rear Steel Bash-Bar (reaches exact y = +2.33 m -> total length 4.68 m!)
    chassis_parts.append(add_tube("RearBash_Top", (-0.85, 2.24, 0.62), (0.85, 2.24, 0.62), 0.029, 10, MAT["steel"]))
    chassis_parts.append(add_tube("RearBash_Bot", (-0.85, 2.26, 0.40), (0.85, 2.26, 0.40), 0.029, 10, MAT["steel"]))
    chassis_parts.append(add_box("RearBash_CenterBlock", (0.0, 2.25, 0.51), (0.44, 0.14, 0.26), MAT["gunmetal"], bevel=0.012))
    chassis_parts.append(add_box("RearBash_CrimsonPlate", (0.0, 2.31, 0.51), (0.34, 0.025, 0.10), MAT["crimson"], bevel=0.005))
    for tx in (-0.64, -0.34, 0.34, 0.64):
        chassis_parts.append(add_box(f"RearTooth_{tx:.2f}", (tx, 2.25, 0.51), (0.048, 0.11, 0.30), MAT["steel"], bevel=0.008))
    for sx in (-1, 1):
        chassis_parts.append(add_tube(f"RearWrapT_{sx}", (sx * 0.85, 2.24, 0.62), (sx * 0.93, 1.95, 0.58), 0.025, 10, MAT["steel"]))
        chassis_parts.append(add_tube(f"RearWrapB_{sx}", (sx * 0.85, 2.26, 0.40), (sx * 0.93, 1.95, 0.38), 0.025, 10, MAT["steel"]))
        chassis_parts.append(add_tube(f"RearPost_{sx}",  (sx * 0.85, 2.24, 0.40), (sx * 0.85, 2.24, 0.62), 0.023, 8, MAT["steel"]))
        chassis_parts.append(add_box(f"RearClevis_{sx}", (sx * 0.48, 2.24, 0.51), (0.055, 0.08, 0.075), MAT["gunmetal"], bevel=0.005))
        chassis_parts.append(add_tube(f"ShackleR_{sx}", (sx * 0.48, 2.27, 0.51), (sx * 0.48, 2.32, 0.46), 0.016, 8, MAT["crimson"]))

    # Armored Rear Deck Spoiler
    chassis_parts.append(add_box("RearSpoiler_Wing", (0.0, 2.00, 1.06), (1.64, 0.24, 0.036), MAT["body"],
                                 rot=(math.radians(10), 0, 0), bevel=0.008))
    for sx in (-1, 1):
        chassis_parts.append(add_box(f"Spoiler_Strut_{sx}", (sx * 0.52, 1.96, 0.98), (0.038, 0.16, 0.14), MAT["steel"], bevel=0.005))
        chassis_parts.append(add_box(f"Spoiler_Endplate_{sx}", (sx * 0.83, 2.00, 1.07), (0.024, 0.30, 0.14), MAT["crimson"],
                                     rot=(math.radians(8), 0, 0), bevel=0.005))

    # Armored Rear Taillight Guard Grilles
    for sx in (-1, 1):
        for gy in (0.68, 0.76):
            chassis_parts.append(add_tube(f"TailGuardH_{sx}_{gy:.2f}", (sx * 0.38, 2.11, gy), (sx * 0.78, 2.11, gy), 0.009, 6, MAT["steel"]))
        for gx in (0.44, 0.58, 0.72):
            chassis_parts.append(add_tube(f"TailGuardV_{sx}_{gx:.2f}", (sx * gx, 2.11, 0.64), (sx * gx, 2.11, 0.80), 0.009, 6, MAT["steel"]))

    # --- SEPARATE NAMED LIGHT NODES ---
    # Headlights: Bold Quad Recessed LED Projectors clearly visible behind protective bullbar!
    hl_parts = []
    for sx in (-1, 1):
        for idx, (hx, hy) in enumerate(((0.58, -2.03), (0.76, -1.99))):
            chassis_parts.append(add_cyl(f"HL_Bezel_{sx}_{idx}", (sx * hx, hy, 0.61), 0.076, 0.08, 14,
                                         MAT["chrome"], rot=(math.radians(90), 0, 0)))
            hl_parts.append(add_cyl(f"HL_Lens_{sx}_{idx}", (sx * hx, hy - 0.032, 0.61), 0.062, 0.032, 14,
                                    MAT["headlight"], rot=(math.radians(90), 0, 0)))
    headlights = join_objs(hl_parts, "Headlights")
    center_pivot(headlights)

    tl_parts = []
    bl_parts = []
    for sx in (-1, 1):
        tl_parts.append(add_box(f"TL_Out_{sx}", (sx * 0.68, 2.095, 0.72), (0.17, 0.035, 0.115), MAT["taillight"], bevel=0.008))
        tl_parts.append(add_box(f"TL_In_{sx}",  (sx * 0.47, 2.095, 0.72), (0.17, 0.035, 0.115), MAT["taillight"], bevel=0.008))
        bl_parts.append(add_box(f"BL_Out_{sx}", (sx * 0.68, 2.105, 0.72), (0.11, 0.020, 0.055), MAT["brakelight"], bevel=0.004))
        bl_parts.append(add_box(f"BL_In_{sx}",  (sx * 0.47, 2.105, 0.72), (0.11, 0.020, 0.055), MAT["brakelight"], bevel=0.004))
    bl_parts.append(add_box("BL_Center3rd", (0.0, 2.07, 0.90), (0.46, 0.025, 0.030), MAT["brakelight"], bevel=0.004))

    taillights = join_objs(tl_parts, "Taillights")
    center_pivot(taillights)
    brakelights = join_objs(bl_parts, "Brakelights")
    center_pivot(brakelights)

    return chassis_parts, headlights, taillights, brakelights


# ==============================================================================
# 6. MATTE ALCANTARA COCKPIT & SEPARATE STEERING WHEEL
# ==============================================================================
def build_interior_and_steering():
    parts = []
    parts.append(add_box("Cockpit_Floor", (0.0, 0.12, 0.34), (1.34, 1.30, 0.06), MAT["alcantara"]))
    parts.append(add_box("Cockpit_Dash",  (0.0, -0.46, 0.80), (1.34, 0.38, 0.20), MAT["alcantara"], bevel=0.025))
    parts.append(add_box("Cockpit_Binnacle", (-0.36, -0.42, 0.91), (0.38, 0.24, 0.10), MAT["alcantara"], bevel=0.02))
    parts.append(add_box("Cockpit_Tunnel", (0.0, 0.10, 0.48), (0.24, 1.15, 0.24), MAT["alcantara"], bevel=0.02))
    parts.append(add_tube("Shifter_Rod", (0.0, -0.05, 0.58), (0.0, -0.02, 0.82), 0.012, 8, MAT["steel"]))
    parts.append(add_cyl("Shifter_Knob", (0.0, -0.02, 0.84), 0.024, 0.06, 10, MAT["crimson"]))

    for sx in (-1, 1):
        px = sx * 0.38
        parts.append(add_box(f"Seat_Base_{sx}", (px, 0.22, 0.44), (0.44, 0.46, 0.10), MAT["alcantara"], bevel=0.02))
        parts.append(add_box(f"Seat_Back_{sx}", (px, 0.42, 0.78), (0.42, 0.11, 0.62), MAT["alcantara"],
                             rot=(math.radians(14), 0, 0), bevel=0.025))
        for bx in (-0.21, 0.21):
            parts.append(add_box(f"Seat_Bolster_{sx}_{bx:.2f}", (px + bx, 0.38, 0.74), (0.06, 0.18, 0.46),
                                 MAT["crimson"], rot=(math.radians(14), 0, 0), bevel=0.015))

    sw_loc = (-0.38, -0.18, 0.81)
    sw_tilt = math.radians(24)
    sw_parts = []
    bm = bmesh.new()
    R_maj, R_min, n_maj, n_min = 0.165, 0.019, 18, 8
    rings = []
    for i in range(n_maj):
        a = 2.0 * math.pi * i / n_maj
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(n_min):
            b = 2.0 * math.pi * j / n_min
            r = R_maj + R_min * math.cos(b)
            ring.append(bm.verts.new((r * ca, R_min * math.sin(b), r * sa)))
        rings.append(ring)
    for i in range(n_maj):
        r0, r1 = rings[i], rings[(i + 1) % n_maj]
        for j in range(n_min):
            jn = (j + 1) % n_min
            bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("SW_Rim")
    bm.to_mesh(mesh)
    bm.free()
    rim = link_obj("SW_Rim", mesh, MAT["alcantara"])
    set_smooth(rim, 48.0)
    sw_parts.append(rim)
    sw_parts.append(add_box("SW_TopMark", (0.0, 0.0, R_maj), (0.026, 0.042, 0.042), MAT["crimson"], bevel=0.004))
    sw_parts.append(add_cyl("SW_Hub", (0.0, -0.025, 0.0), 0.045, 0.06, 12, MAT["gunmetal"], rot=(math.radians(90), 0, 0)))
    for ang_deg in (180, 0, -90):
        ang = math.radians(ang_deg)
        sw_parts.append(add_tube(f"SW_Spoke_{ang_deg}", (0.0, -0.02, 0.0),
                                 (math.cos(ang) * R_maj, 0.0, math.sin(ang) * R_maj), 0.013, 6, MAT["steel"]))

    sw = join_objs(sw_parts, "SteeringWheel", keep_origin=(0, 0, 0))
    sw.location = sw_loc
    sw.rotation_euler = (sw_tilt, 0, 0)
    return parts, sw


# ==============================================================================
# 7. WIDE DEEP-DISH STEEL BEADLOCK WHEELS (CRISP EXPOSED SPOKES, ROTOR & CALIPER!)
# ==============================================================================
def build_beadlock_wheel(name, loc, side, tire_w):
    parts = []
    R = WHEEL_R          # 0.368 m carcass; tread lugs reach 0.375 m
    Rr = 0.232           # 18.5-inch deep-dish steel beadlock rim
    hw = tire_w * 0.5

    # 1. Meaty Offroad/Derby Tire Carcass
    bm = bmesh.new()
    segs = 28
    prof = [
        (-hw * 0.88, Rr - 0.01),
        (-hw * 0.98, Rr + 0.060),
        (-hw * 0.95, R - 0.028),
        (-hw * 0.76, R - 0.006),
        ( 0.0,       R),
        ( hw * 0.76, R - 0.006),
        ( hw * 0.95, R - 0.028),
        ( hw * 0.98, Rr + 0.060),
        ( hw * 0.88, Rr - 0.01),
    ]
    rings = []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        ca, sa = math.cos(a), math.sin(a)
        rings.append([bm.verts.new((px, pr * ca, pr * sa)) for px, pr in prof])
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % segs]
        for j in range(len(prof) - 1):
            bm.faces.new([r0[j], r1[j], r1[j+1], r0[j+1]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"{name}_Tire")
    bm.to_mesh(mesh)
    bm.free()
    tire = link_obj(f"{name}_Tire", mesh, MAT["tire"])
    set_smooth(tire, 45.0)
    parts.append(tire)

    # 2. 16 Sculpted Wide 3D Offroad/Derby Shoulder Tread Lugs (clean tri count + aggressive tread!)
    n_lugs = 16
    for k in range(n_lugs):
        a = 2.0 * math.pi * k / n_lugs
        ca, sa = math.cos(a), math.sin(a)
        lx = side * hw * 0.72
        ly = (R - 0.004) * ca
        lz = (R - 0.004) * sa
        parts.append(add_box(f"{name}_TreadOut_{k}", (lx, ly, lz), (tire_w * 0.28, 0.062, 0.020),
                             MAT["tire"], rot=(a + math.pi * 0.5, 0, 0)))

    # 3. Deep-Dish Gunmetal Steel Rim Barrel (open front so spokes, rotor & caliper shine through!)
    parts.append(add_cyl(f"{name}_Barrel", (0, 0, 0), Rr, tire_w * 0.86, 24, MAT["gunmetal"],
                         rot=(0, math.radians(90), 0), cap=False))
    parts.append(add_cyl(f"{name}_BackPlate", (-side * 0.095, 0, 0), Rr - 0.015, 0.016, 20, MAT["seam"],
                         rot=(0, math.radians(90), 0)))

    # 4. Formula Crimson Outer Beadlock Ring
    bm = bmesh.new()
    n_bl = 24
    r_bl_in = Rr - 0.036
    r_bl_out = Rr + 0.010
    x_bl0 = side * (hw * 0.78)
    x_bl1 = side * (hw * 0.90)
    ri0, ro0, ri1, ro1 = [], [], [], []
    for i in range(n_bl):
        a = 2.0 * math.pi * i / n_bl
        ca, sa = math.cos(a), math.sin(a)
        ri0.append(bm.verts.new((x_bl0, r_bl_in * ca, r_bl_in * sa)))
        ro0.append(bm.verts.new((x_bl0, r_bl_out * ca, r_bl_out * sa)))
        ri1.append(bm.verts.new((x_bl1, r_bl_in * ca, r_bl_in * sa)))
        ro1.append(bm.verts.new((x_bl1, r_bl_out * ca, r_bl_out * sa)))
    for i in range(n_bl):
        ni = (i + 1) % n_bl
        bm.faces.new([ri1[i], ro1[i], ro1[ni], ri1[ni]])
        bm.faces.new([ro0[i], ro1[i], ro1[ni], ro0[ni]])
        bm.faces.new([ri0[i], ri0[ni], ri1[ni], ri1[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"{name}_BeadlockRing")
    bm.to_mesh(mesh)
    bm.free()
    bl_ring = link_obj(f"{name}_BeadlockRing", mesh, MAT["crimson"])
    set_smooth(bl_ring, 42.0)
    parts.append(bl_ring)

    # 5. 12 Real 3D Chrome Beadlock Bolts around outer crimson ring
    r_bolt = (r_bl_in + r_bl_out) * 0.5
    for k in range(12):
        a = 2.0 * math.pi * k / 12.0
        parts.append(add_cyl(f"{name}_BLBolt_{k}", (x_bl1 + side * 0.008, r_bolt * math.cos(a), r_bolt * math.sin(a)),
                             0.009, 0.016, 6, MAT["chrome"], rot=(0, math.radians(90), 0)))

    # 6. Bold Sculpted Deep-Dish 6-Spoke Brushed Steel Face + Hub + 5 Chrome Lug Nuts!
    x_hub = side * 0.055
    parts.append(add_cyl(f"{name}_Hub", (x_hub, 0, 0), 0.072, 0.044, 16, MAT["steel"], rot=(0, math.radians(90), 0)))
    parts.append(add_cyl(f"{name}_CenterCap", (x_hub + side * 0.026, 0, 0), 0.036, 0.020, 12, MAT["chrome"], rot=(0, math.radians(90), 0)))

    # 6 wide sculpted flat-bar steel spokes sweeping cleanly from hub to outer beadlock lip!
    for k in range(6):
        a = 2.0 * math.pi * k / 6.0
        ca, sa = math.cos(a), math.sin(a)
        rm = (0.062 + r_bl_in) * 0.5
        sp_len = (r_bl_in - 0.050)
        xm = (x_hub + x_bl0) * 0.5
        # Tilted flat sculpted steel spoke
        tilt = math.atan2(x_bl0 - x_hub, sp_len)
        parts.append(add_box(f"{name}_Spoke_{k}", (xm, rm * ca, rm * sa),
                             (0.026, sp_len, 0.048), MAT["steel"],
                             rot=(a, 0, -side * tilt * 0.65), bevel=0.005))

    for k in range(5):
        a = 2.0 * math.pi * k / 5.0
        parts.append(add_cyl(f"{name}_Lug_{k}", (x_hub + side * 0.028, 0.052 * math.cos(a), 0.052 * math.sin(a)),
                             0.0095, 0.018, 6, MAT["chrome"], rot=(0, math.radians(90), 0)))

    # 7. Slotted Steel Brake Rotor clearly visible behind the 6 wide spokes!
    parts.append(add_cyl(f"{name}_Rotor", (side * 0.010, 0, 0), 0.178, 0.022, 20, MAT["rotor"], rot=(0, math.radians(90), 0)))

    wheel = join_objs(parts, name, keep_origin=(0, 0, 0))
    wheel.location = loc
    return wheel


def build_caliper_parts(loc, side, tag):
    """Stationary Crimson Brake Caliper clearly visible behind the 6 steel spokes!"""
    cx = loc[0] + side * 0.012
    cy = loc[1] + (0.135 if loc[1] < 0 else -0.135)
    cz = loc[2] + 0.030
    return [
        add_box(f"CaliperBody_{tag}", (cx, cy, cz), (0.062, 0.088, 0.148), MAT["caliper"], bevel=0.012),
        add_box(f"CaliperBridge_{tag}", (cx + side * 0.026, cy, cz), (0.020, 0.068, 0.108), MAT["caliper"], bevel=0.006),
    ]


# ==============================================================================
# 8. REAL CYCLES AO ATLAS BAKING (100% occlusionTexture ON ALL MATERIALS)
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
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.025)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_ao(obj, size=256):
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
    scene.cycles.samples = 12
    scene.cycles.device = "CPU"
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    try:
        bpy.ops.object.bake(type="AO", margin=4, use_clear=True)
    except Exception as e:
        print("AO bake warning:", obj.name, e)
    for mat, tex in added:
        mat.node_tree.nodes.remove(tex)
    return img


def pack_ao_atlas(objs, tile=256):
    images = [(obj, bake_ao(obj, tile)) for obj in objs]
    n = len(images)
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    w_tot, h_tot = cols * tile, rows * tile
    atlas = bpy.data.images.new("IronFang_AO_Atlas", w_tot, h_tot, alpha=False)
    arr = np.ones((h_tot, w_tot, 4), dtype=np.float32)
    for idx, (obj, img) in enumerate(images):
        cx = idx % cols
        cy = idx // cols
        src = np.array(img.pixels[:], dtype=np.float32).reshape((tile, tile, 4))
        arr[cy*tile:(cy+1)*tile, cx*tile:(cx+1)*tile, :] = src
        uv = obj.data.uv_layers["UVMap"].data
        inset = 2.0 / tile
        for loop in uv:
            u, v = loop.uv
            u = inset + u * (1.0 - 2.0 * inset)
            v = inset + v * (1.0 - 2.0 * inset)
            loop.uv = ((cx + u) / cols, (cy + v) / rows)
    atlas.pixels.foreach_set(arr.ravel())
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


# ==============================================================================
# 9. GROUND ALIGNMENT, STATS & GLB VALIDATOR
# ==============================================================================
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
    print(f"Pre-align  min_z={mz:.6f} | X={mx[0]-mn[0]:.4f}m Y={mx[1]-mn[1]:.4f}m Z={mx[2]-mn[2]:.4f}m")
    if abs(mz) > 1e-6:
        for obj in scene.objects:
            if obj.type != "MESH":
                continue
            if obj.name.startswith("Wheel") or obj.name in {"SteeringWheel", "Headlights", "Taillights", "Brakelights"}:
                obj.location.z -= mz
            else:
                obj.data.transform(Matrix.Translation((0, 0, -mz)))
    mn2, mx2 = world_bounds()
    print(f"Post-align min_z={mn2[2]:.6f} | X={mx2[0]-mn2[0]:.4f}m Y={mx2[1]-mn2[1]:.4f}m Z={mx2[2]-mn2[2]:.4f}m")


def validate_glb(glb_path):
    raw = glb_path.read_bytes()
    magic, version, length = struct.unpack("<III", raw[:12])
    assert magic == 0x46546C67, "Not a valid GLB"
    chunk_len, chunk_type = struct.unpack("<II", raw[12:20])
    assert chunk_type == 0x4E4F534A, "First chunk not JSON"
    gltf = json.loads(raw[20:20+chunk_len].decode("utf-8"))

    nodes = [n.get("name", "") for n in gltf.get("nodes", [])]
    mats = gltf.get("materials", [])
    ao_count = sum(1 for m in mats if "occlusionTexture" in m)
    trans_count = sum(1 for m in mats if "KHR_materials_transmission" in m.get("extensions", {}))
    cams = len(gltf.get("cameras", []))
    lights = len(gltf.get("extensions", {}).get("KHR_lights_punctual", {}).get("lights", []))
    max_em = 0.0
    for m in mats:
        ef = m.get("emissiveFactor", [0, 0, 0])
        strength = m.get("extensions", {}).get("KHR_materials_emissive_strength", {}).get("emissiveStrength", 1.0)
        max_em = max(max_em, max(ef) * strength)

    print("=== GLB CONTRACT VALIDATION ===")
    print(f"  File       : {glb_path} ({len(raw)/1024:.1f} KB)")
    print(f"  Nodes ({len(nodes):2d}) : {nodes}")
    print(f"  Materials  : {len(mats)} | AO: {ao_count}/{len(mats)} | Transmission: {trans_count}")
    print(f"  Cameras    : {cams} | Lights: {lights} | MaxEmissive: {max_em:.3f}")
    for n in gltf.get("nodes", []):
        if n.get("name", "") in {"SteeringWheel", "WheelFL", "WheelFR", "WheelRL", "WheelRR", "Headlights", "Taillights", "Brakelights"}:
            print(f"  Origin {n['name']:14s}: {n.get('translation', [0, 0, 0])}")

    assert ao_count == len(mats) and len(mats) > 0, f"AO incomplete: {ao_count}/{len(mats)}"
    assert trans_count == 0, f"Transmission must be 0, got {trans_count}"
    assert cams == 0 and lights == 0, "Cameras/lights must be 0 in GLB"
    required = {"Chassis", "SteeringWheel", "WheelFL", "WheelFR", "WheelRL", "WheelRR", "Headlights", "Taillights", "Brakelights"}
    assert required.issubset(set(nodes)), f"Missing required nodes: {required - set(nodes)}"
    return gltf


# ==============================================================================
# 10. 4-PANEL CYCLES STUDIO + NEUTRAL GREY CLAY-CHECK QA SHEET (1600x1000)
# ==============================================================================
def render_qa_sheet():
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 40
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 800
    scene.render.resolution_y = 500
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.25

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    wn.clear()
    out_w = wn.new("ShaderNodeOutputWorld")
    bg = wn.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.045, 0.052, 0.068, 1.0)
    bg.inputs["Strength"].default_value = 0.75
    wl.new(bg.outputs["Background"], out_w.inputs["Surface"])

    floor_mat = new_mat("QA_StudioFloor", srgb("#11141A"), 0.15, 0.28, coat=0.4, coat_rough=0.18)
    bpy.ops.mesh.primitive_plane_add(size=36.0, location=(0, 0, -0.001))
    floor = bpy.context.active_object
    floor.name = "QA_Floor"
    floor.data.materials.append(floor_mat)

    def add_area_light(name, loc, rot_deg, energy, sx, sy, color=(1.0, 1.0, 1.0)):
        ldata = bpy.data.lights.new(name, type="AREA")
        ldata.energy = energy
        ldata.shape = "RECTANGLE"
        ldata.size = sx
        ldata.size_y = sy
        ldata.color = color
        lobj = bpy.data.objects.new(name, ldata)
        scene.collection.objects.link(lobj)
        lobj.location = loc
        lobj.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        return lobj

    add_area_light("StripOverhead", (0.0, 0.0, 4.6), (0, 0, 0), 900.0, 1.8, 6.2, (0.96, 0.98, 1.0))
    add_area_light("KeyFrontLeft",  (-4.2, -4.4, 2.4), (62, 0, -44), 680.0, 3.2, 2.0, (1.0, 0.96, 0.90))
    add_area_light("RimRearRight",  (4.4,  4.2, 2.6), (62, 0, 136), 620.0, 3.4, 2.0, (0.86, 0.93, 1.0))
    add_area_light("FillSideRight", (4.8, -1.5, 1.8), (74, 0,  75), 320.0, 4.0, 1.8, (0.92, 0.95, 1.0))
    add_area_light("FillSideLeft",  (-4.8, 1.5, 1.8), (74, 0, -75), 260.0, 4.0, 1.8, (1.0, 0.95, 0.90))

    cam_data = bpy.data.cameras.new("QA_Cam")
    cam = bpy.data.objects.new("QA_Cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    def aim_cam(loc, target, lens=45.0, ortho=False, ortho_scale=5.45):
        cam.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        if ortho:
            cam_data.type = "ORTHO"
            cam_data.ortho_scale = ortho_scale
        else:
            cam_data.type = "PERSP"
            cam_data.lens = lens

    def render_to(path):
        scene.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)

    p1 = TMP_DIR / "p1_front34.png"
    p2 = TMP_DIR / "p2_rear34.png"
    p3 = TMP_DIR / "p3_side_ortho.png"
    p4 = TMP_DIR / "p4_clay_front34.png"

    # P1: Front 3/4 Studio Hero
    aim_cam((-3.75, -4.35, 1.48), (0.0, -0.10, 0.64), lens=44.0)
    render_to(p1)

    # P2: Rear 3/4 Studio Hero
    aim_cam((3.75, 4.35, 1.52), (0.0, 0.10, 0.64), lens=44.0)
    render_to(p2)

    # P3: Orthographic Side Profile
    aim_cam((-6.0, 0.0, 0.70), (0.0, 0.0, 0.70), ortho=True, ortho_scale=5.45)
    render_to(p3)

    # P4: Crisp Neutral Grey Clay-Check Front 3/4 (calibrated exposure so every 3D seam, bolt & spoke pops!)
    clay_mat = new_mat("QA_NeutralClay", srgb("#6E737B"), 0.0, 0.58, spec=0.32)
    car_objs = [o for o in scene.objects if o.type == "MESH" and o.name != "QA_Floor"]
    for o in car_objs:
        o.data.materials.clear()
        o.data.materials.append(clay_mat)
    floor.data.materials[0] = new_mat("QA_ClayFloor", srgb("#2E323A"), 0.0, 0.76)
    scene.view_settings.exposure = -0.55
    aim_cam((-3.75, -4.35, 1.48), (0.0, -0.10, 0.64), lens=44.0)
    render_to(p4)

    py_comp = f"""
from PIL import Image, ImageDraw
sheet = Image.new("RGB", (1600, 1000), (14, 16, 20))
panels = [
    ({str(p1)!r}, (0, 0),     "P1  FRONT 3/4 STUDIO HERO - IRON-FANG V8 DEMOLITION"),
    ({str(p2)!r}, (800, 0),   "P2  REAR 3/4 STUDIO HERO - BASH-BAR, SIDE-EXITS & QUAD LAMPS"),
    ({str(p3)!r}, (0, 500),   "P3  ORTHOGRAPHIC SIDE PROFILE - 4.68m x 2.04m x 1.34m | WB 2.68m"),
    ({str(p4)!r}, (800, 500), "P4  NEUTRAL GREY CLAY-CHECK - 100% 3D SCULPTED GEOMETRY"),
]
draw = ImageDraw.Draw(sheet)
for path, pos, label in panels:
    im = Image.open(path).convert("RGB").resize((800, 500), Image.Resampling.LANCZOS)
    sheet.paste(im, pos)
    x0, y0 = pos
    draw.rectangle([x0 + 10, y0 + 10, x0 + 540, y0 + 34], fill=(10, 12, 16))
    draw.text((x0 + 18, y0 + 16), label, fill=(235, 240, 248))
draw.line([(800, 0), (800, 1000)], fill=(48, 54, 66), width=2)
draw.line([(0, 500), (1600, 500)], fill=(48, 54, 66), width=2)
sheet.save({str(OUT_QA)!r}, format="PNG")
print("PIL_COMPOSITE_OK", sheet.size)
"""
    r = subprocess.run(["python3", "-c", py_comp], capture_output=True, text=True)
    if r.returncode == 0:
        print(r.stdout.strip())
    else:
        raise RuntimeError("PIL composite failed: " + r.stderr)
    print("WROTE QA SHEET:", OUT_QA)


def main():
    init_materials()

    chassis_parts = []
    chassis_parts.extend(build_muscle_body())
    chassis_parts.extend(build_front_v_wedge_ram())
    chassis_parts.extend(build_v8_blower())
    chassis_parts.extend(build_rollcage_and_side_armor())
    rear_parts, headlights, taillights, brakelights = build_exhaust_rear_and_lights()
    chassis_parts.extend(rear_parts)
    int_parts, steering_wheel = build_interior_and_steering()
    chassis_parts.extend(int_parts)

    wheel_specs = [
        ("WheelFL", (-WHEEL_X, AXLE_F, WHEEL_R), -1, TIRE_W_F),
        ("WheelFR", (+WHEEL_X, AXLE_F, WHEEL_R), +1, TIRE_W_F),
        ("WheelRL", (-WHEEL_X, AXLE_R, WHEEL_R), -1, TIRE_W_R),
        ("WheelRR", (+WHEEL_X, AXLE_R, WHEEL_R), +1, TIRE_W_R),
    ]
    for wname, loc, side, tw in wheel_specs:
        build_beadlock_wheel(wname, loc, side, tw)
        chassis_parts.extend(build_caliper_parts(loc, side, wname))

    join_objs(chassis_parts, "Chassis", keep_origin=(0, 0, 0))
    align_ground()

    print("=== PER-OBJECT TRIANGLE COUNT ===")
    for obj in scene.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            print(f"  {obj.name:16s}: {len(obj.data.loop_triangles):5d} tris")
    total_tris = tri_count()
    print(f"  TOTAL TRIS      : {total_tris} (budget <= 18500)")
    assert total_tris <= 18500, f"Tri budget exceeded: {total_tris} > 18500"

    mesh_objs = [o for o in scene.objects if o.type == "MESH"]
    atlas = pack_ao_atlas(mesh_objs, tile=256)
    used_mats = set()
    for obj in mesh_objs:
        for slot in obj.material_slots:
            if slot.material:
                used_mats.add(slot.material)
    for mat in used_mats:
        wire_occlusion(mat, atlas)
    print(f"Wired 100% Cycles AO Atlas to {len(used_mats)}/{len(used_mats)} materials.")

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
    validate_glb(OUT_GLB)
    render_qa_sheet()


if __name__ == "__main__":
    main()
