#!/usr/bin/env python3
"""
Master Blender Build Script for 1:1 Airbus A320neo Wizz Air (HA-LJA)
Run via:
  blender --background --python /home/mati/projekty/games/web/landing-simulator/scripts/build_a320neo.py

Creates:
  - /home/mati/projekty/games/web/landing-simulator/models/a320neo_wizzair.blend (packed textures + rig + 9 actions)
  - /home/mati/projekty/games/web/landing-simulator/models/a320neo_wizzair.glb   (game-ready glTF 2.0 binary)
"""

import os
import sys
import bpy

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
# Include user site-packages so Blender's built-in glTF 2.0 exporter finds numpy cleanly!
USER_SITE = os.path.expanduser("~/.local/lib/python3.13/site-packages")
if os.path.isdir(USER_SITE) and USER_SITE not in sys.path:
    sys.path.append(USER_SITE)

from a320.constants import get_or_create_collection
from a320.materials import build_all_materials
from a320.fuselage import (
    build_fuselage,
    build_cockpit_windows_and_interior,
    build_belly_fairing,
    build_vertical_tail_and_rudder,
    build_horizontal_tail_and_elevators,
    build_exterior_details,
)
from a320.cockpit import build_cockpit_interior
from a320.wings_engines import build_wings_and_control_surfaces, build_engines
from a320.landing_gear import build_nose_landing_gear, build_main_landing_gear
from a320.rig import build_rig_and_animations

MODEL_DIR = "/home/mati/projekty/games/web/landing-simulator/models"
os.makedirs(MODEL_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = False


def build_aircraft():
    clear_scene()

    col_root = get_or_create_collection("Airbus_A320neo_WizzAir")
    col_fuse = get_or_create_collection("01_Fuselage_Tail", col_root)
    col_wing = get_or_create_collection("02_Wings_ControlSurfaces", col_root)
    col_eng  = get_or_create_collection("03_Engines_PW1100G", col_root)
    col_gear = get_or_create_collection("04_Landing_Gear", col_root)
    col_cock = get_or_create_collection("05_Cockpit_Interior", col_root)
    col_rig  = get_or_create_collection("06_Rig", col_root)

    mats = build_all_materials()

    # 1. Fuselage, Open-Aperture Windshield, True 3D Cockpit Interior, Belly Fairing, Empennage, Exterior Details
    fuse_obj = build_fuselage(col_fuse, mats)
    cockpit_objs = build_cockpit_windows_and_interior(col_fuse, mats)
    cockpit_static, cockpit_rig = build_cockpit_interior(col_cock, mats)
    belly_objs = build_belly_fairing(col_fuse, mats)
    detail_objs = build_exterior_details(col_fuse, mats)

    fin_obj, rudder_obj, rudder_hinge = build_vertical_tail_and_rudder(col_fuse, mats)
    (hstab_l, hstab_r, elev_l, elev_r), hstab_hinges = build_horizontal_tail_and_elevators(col_fuse, mats)

    airframe_objs = [fuse_obj] + cockpit_objs + cockpit_static + belly_objs + detail_objs
    tail_info = {
        "fin": fin_obj,
        "rudder": rudder_obj,
        "rudder_hinge": rudder_hinge,
        "hstab_l": hstab_l,
        "hstab_r": hstab_r,
        "elev_l": elev_l,
        "elev_r": elev_r,
        "hstab_hinges": hstab_hinges,
    }

    # 2. Wings, Sharklets, Slats, Fowler Flaps, 10 Spoilers, Ailerons & PW1127G-JM Engines
    wings_data = build_wings_and_control_surfaces(col_wing, mats)
    eng_data = build_engines(col_eng, mats)

    # 3. Retractable Nose & Main Landing Gear
    nlg_data = build_nose_landing_gear(col_gear, mats)
    mlg_data = build_main_landing_gear(col_gear, mats)

    # 4. Armature Rig, Smooth Wing Skinning, Animated Cockpit Controls & 9 Game Animation Actions
    arm_obj = build_rig_and_animations(
        col_rig, airframe_objs, tail_info, wings_data, eng_data, nlg_data, mlg_data, cockpit_rig=cockpit_rig
    )

    # Pack all textures so the .blend file is 100% self-contained!
    bpy.ops.file.pack_all()

    # Verify exact 1:1 bounding box across all mesh objects!
    min_co = [1e9, 1e9, 1e9]
    max_co = [-1e9, -1e9, -1e9]
    total_verts = 0
    total_faces = 0
    mesh_count = 0
    bpy.context.view_layer.update()
    for obj in bpy.data.objects:
        if obj.type == 'MESH':
            mesh_count += 1
            total_verts += len(obj.data.vertices)
            total_faces += len(obj.data.polygons)
            for corner in obj.bound_box:
                wc = obj.matrix_world @ bpy.mathutils.Vector(corner) if hasattr(bpy, 'mathutils') else obj.matrix_world @ __import__('mathutils').Vector(corner)
                for k in range(3):
                    min_co[k] = min(min_co[k], wc[k])
                    max_co[k] = max(max_co[k], wc[k])

    print("=" * 68)
    print("AIRBUS A320neo WIZZ AIR (HA-LJA) 1:1 BUILD REPORT")
    print("=" * 68)
    print(f"Mesh Objects   : {mesh_count}")
    print(f"Total Vertices : {total_verts:,}")
    print(f"Total Polygons : {total_faces:,}")
    print(f"Armature Bones : {len(arm_obj.data.bones)}")
    print(f"Game Actions   : {[a.name for a in bpy.data.actions]}")
    print(f"Wingspan (X)   : {max_co[0] - min_co[0]:.2f} m  (Real A320neo: 35.80 m)")
    print(f"Length   (Y)   : {max_co[1] - min_co[1]:.2f} m  (Real A320neo: 37.57 m)")
    print(f"Height   (Z)   : {max_co[2] - min_co[2]:.2f} m  (Real A320neo: 11.76 m)")
    print(f"Ground Z Min   : {min_co[2]:.4f} m  (Target: 0.0000 m)")
    print("=" * 68)

    blend_path = os.path.join(MODEL_DIR, "a320neo_wizzair.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    print(f"Saved Blender file: {blend_path}")

    # Export game-ready GLB with all animations & PBR textures embedded!
    glb_path = os.path.join(MODEL_DIR, "a320neo_wizzair.glb")
    try:
        bpy.ops.export_scene.gltf(
            filepath=glb_path,
            export_format='GLB',
            export_animations=True,
            export_nla_strips=True,
            export_apply=False,
            export_materials='EXPORT',
            export_yup=True,
        )
        print(f"Exported Game GLB : {glb_path}")
    except Exception as ex:
        print(f"GLB export warning: {ex}")


if __name__ == "__main__":
    build_aircraft()
