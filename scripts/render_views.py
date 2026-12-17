#!/usr/bin/env python3
"""
Clean Terrain-Free Studio Multi-Angle & Detail Close-Up Renderer for Airbus A320neo Wizz Air.
Renders WITHOUT any terrain/ground mesh — uses a crisp neutral aviation studio gradient
environment + 3-point soft studio lighting so aircraft geometry, materials, Wizz Air livery,
and mechanical animations (flaps, spoilers, reversers, landing gear, wing flex) shine clearly!

Run via:
  blender --background /home/mati/projekty/games/web/landing-simulator/models/a320neo_wizzair.blend \
          --python /home/mati/projekty/games/web/landing-simulator/scripts/render_views.py
"""

import os
import sys
import math
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from a320.rig import apply_mechanical_pose, reset_pose

RENDER_DIR = "/home/mati/projekty/games/web/landing-simulator/renders"
os.makedirs(RENDER_DIR, exist_ok=True)


def setup_clean_studio_world_and_lights():
    """
    Sets up a clean, bright, terrain-free studio backdrop (subtle light cool-grey to soft sky-blue
    gradient world shader) plus crisp studio key/fill/rim lighting with glossy specular reflections!
    NO ground plane, NO terrain!
    """
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.025
    scene.cycles.samples = 48
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 4
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.film_transparent = False

    # AgX / Filmic tone mapping for crisp aviation photography colors (no blown-out highlights!)
    scene.view_settings.view_transform = 'AgX' if 'AgX' in [i.identifier for i in scene.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Filmic'
    scene.view_settings.exposure = -0.15

    # Clean Studio Gradient World (soft clean light-grey studio sweep, zero terrain!)
    world = bpy.data.worlds.new("Studio_World_NoTerrain")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    n_out  = nt.nodes.new("ShaderNodeOutputWorld")
    n_bg   = nt.nodes.new("ShaderNodeBackground")
    n_ramp = nt.nodes.new("ShaderNodeValToRGB")
    n_sep  = nt.nodes.new("ShaderNodeSeparateXYZ")
    n_tc   = nt.nodes.new("ShaderNodeTexCoord")
    n_map  = nt.nodes.new("ShaderNodeMapRange")

    # Map Generated Z (-1..+1) -> (0..1)
    n_map.inputs["From Min"].default_value = -0.35
    n_map.inputs["From Max"].default_value = 0.65
    n_map.inputs["To Min"].default_value = 0.0
    n_map.inputs["To Max"].default_value = 1.0
    n_map.clamp = True

    # Subtle clean studio cyclorama gradient: soft light cool grey -> crisp bright horizon -> pale sky slate
    elts = n_ramp.color_ramp.elements
    elts[0].position = 0.0
    elts[0].color = (0.38, 0.42, 0.48, 1.0)    # subtle lower bounce (gives realistic belly reflections!)
    elts[1].position = 0.48
    elts[1].color = (0.76, 0.80, 0.86, 1.0)    # bright clean horizon band
    e2 = n_ramp.color_ramp.elements.new(0.95)
    e2.color = (0.48, 0.58, 0.72, 1.0)         # clean soft upper studio sky tint

    n_bg.inputs["Strength"].default_value = 1.05

    nt.links.new(n_tc.outputs["Generated"], n_sep.inputs["Vector"])
    nt.links.new(n_sep.outputs["Z"], n_map.inputs["Value"])
    nt.links.new(n_map.outputs["Result"], n_ramp.inputs["Fac"])
    nt.links.new(n_ramp.outputs["Color"], n_bg.inputs["Color"])
    nt.links.new(n_bg.outputs["Background"], n_out.inputs["Surface"])

    # Remove old lights/cameras
    for obj in list(bpy.data.objects):
        if obj.type in ('LIGHT', 'CAMERA'):
            bpy.data.objects.remove(obj, do_unlink=True)

    # 1. Warm Daylight Sun Key Light (crisp aviation speculars & clean form shading)
    l_key = bpy.data.lights.new("Studio_Key_Sun", type='SUN')
    l_key.energy = 3.6
    l_key.color = (1.0, 0.97, 0.92)
    l_key.angle = math.radians(2.8)
    o_key = bpy.data.objects.new("Studio_Key_Sun", l_key)
    o_key.rotation_euler = (math.radians(48), math.radians(15), math.radians(-38))
    scene.collection.objects.link(o_key)

    # 2. Large Soft Overhead Studio Softbox (balanced so white fuselage & WIZZ logo stay vivid!)
    l_top = bpy.data.lights.new("Studio_Softbox_Top", type='AREA')
    l_top.shape = 'RECTANGLE'
    l_top.size = 24.0
    l_top.size_y = 38.0
    l_top.energy = 15000.0
    l_top.color = (0.94, 0.97, 1.0)
    o_top = bpy.data.objects.new("Studio_Softbox_Top", l_top)
    o_top.location = (-8.0, 4.0, 26.0)
    o_top.rotation_euler = (math.radians(10), math.radians(-16), 0.0)
    scene.collection.objects.link(o_top)

    # 3. Soft Cool Fill / Rim Area Light (illuminates starboard & underside landing gear details!)
    l_fill = bpy.data.lights.new("Studio_Fill_Lower", type='AREA')
    l_fill.shape = 'RECTANGLE'
    l_fill.size = 28.0
    l_fill.size_y = 28.0
    l_fill.energy = 16000.0
    l_fill.color = (0.86, 0.92, 1.0)
    o_fill = bpy.data.objects.new("Studio_Fill_Lower", l_fill)
    o_fill.location = (18.0, 12.0, -6.0)
    # Aim toward aircraft center
    aim_object_at(o_fill, Vector((0, 0, 3.5)))
    scene.collection.objects.link(o_fill)

    # 4. Crisp Rim Backlight (separates dark indigo tail & pink engine cowls from backdrop!)
    l_rim = bpy.data.lights.new("Studio_Rim_Back", type='AREA')
    l_rim.shape = 'RECTANGLE'
    l_rim.size = 24.0
    l_rim.size_y = 14.0
    l_rim.energy = 28000.0
    l_rim.color = (1.0, 0.96, 0.92)
    o_rim = bpy.data.objects.new("Studio_Rim_Back", l_rim)
    o_rim.location = (20.0, -24.0, 12.0)
    aim_object_at(o_rim, Vector((0, -2.0, 4.5)))
    scene.collection.objects.link(o_rim)

    # Create render camera
    cam_data = bpy.data.cameras.new("Render_Camera")
    cam_data.clip_start = 0.05
    cam_data.clip_end = 500.0
    cam_obj = bpy.data.objects.new("Render_Camera", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return cam_obj


def aim_object_at(obj, target: Vector):
    direction = target - obj.location
    rot_quat = direction.to_track_quat('-Z', 'Y')
    obj.rotation_euler = rot_quat.to_euler()


def render_shot(cam_obj, filename, loc, target, lens=50.0, samples=48, res=(1280, 720)):
    scene = bpy.context.scene
    scene.cycles.samples = samples
    scene.render.resolution_x = res[0]
    scene.render.resolution_y = res[1]
    cam_obj.data.lens = lens
    cam_obj.location = Vector(loc)
    aim_object_at(cam_obj, Vector(target))
    out_path = os.path.join(RENDER_DIR, filename)
    scene.render.filepath = out_path
    print(f">>> Rendering {filename} ({res[0]}x{res[1]}, {samples} spp)...")
    bpy.ops.render.render(write_still=True)


def main():
    cam = setup_clean_studio_world_and_lights()
    arm = bpy.data.objects.get("A320neo_Rig")
    assert arm is not None, "A320neo_Rig not found!"

    # --- SHOT 1: Hero Front-Port 3/4 (Full Aircraft Framing, Clean Ground Ready Pose) ---
    reset_pose(arm)
    render_shot(
        cam, "01_hero_front_34.png",
        loc=(-32.0, 36.0, 9.8), target=(0.0, -0.5, 4.6), lens=46.0, samples=56
    )

    # --- SHOT 2: Full Side Profile (Port) — Entire 37.57 m A320neo & Wizz Air Livery ---
    reset_pose(arm)
    render_shot(
        cam, "02_side_profile_port.png",
        loc=(-60.0, 0.0, 5.6), target=(0.0, -0.2, 5.2), lens=54.0, samples=48
    )

    # --- SHOT 3: High Top-Down 3/4 Planform (Wings, Corogard, Sharklets, Stencils) ---
    apply_mechanical_pose(arm, flaps=0.6, spoilers=0.5, wing_flex=0.55)
    render_shot(
        cam, "03_top_planform_flex.png",
        loc=(-22.0, 24.0, 36.0), target=(0.0, -0.5, 3.5), lens=44.0, samples=48
    )

    # --- SHOT 4: Rear-Starboard 3/4 Full Landing Rollout Mechanics! ---
    # (Flaps FULL + Slats + All 10 Spoilers 50° + Thrust Reversers Open + Rudder & Elevators!)
    apply_mechanical_pose(
        arm, flaps=1.0, spoilers=1.0, reversers=1.0,
        wing_flex=0.35, rudder=0.35, elevator=0.35
    )
    render_shot(
        cam, "04_rear_34_mechanics_deployed.png",
        loc=(32.0, -34.0, 10.5), target=(0.0, -1.5, 4.8), lens=46.0, samples=56
    )

    # --- SHOT 5: Close-Up — Nose, 6-Pane Wrap-Around Cockpit Windshield, Raccoon Mask & NLG ---
    reset_pose(arm)
    apply_mechanical_pose(arm, nose_steer=0.25)
    render_shot(
        cam, "05_closeup_cockpit_nose.png",
        loc=(-7.2, 23.4, 4.7), target=(0.0, 15.2, 3.8), lens=54.0, samples=56
    )

    # --- SHOT 6: Close-Up — PW1127G-JM Engine (Fan Blades, Spiral Spinner, Reverser Open) ---
    apply_mechanical_pose(arm, reversers=0.95, flaps=0.4)
    render_shot(
        cam, "06_closeup_engine_pw1100g.png",
        loc=(-9.6, 10.6, 2.2), target=(-5.75, 5.2, 1.90), lens=65.0, samples=56
    )

    # --- SHOT 7: Close-Up — Deployed Fowler Flaps, 5 Spoilers + Hydraulic Bays & Sharklet ---
    apply_mechanical_pose(arm, flaps=1.0, spoilers=1.0, aileron=-0.4, wing_flex=0.65)
    render_shot(
        cam, "07_closeup_flaps_spoilers_sharklet.png",
        loc=(-15.5, -10.5, 6.8), target=(-9.5, -0.8, 3.3), lens=48.0, samples=56
    )

    # --- SHOT 8: Close-Up — Unobstructed Main Landing Gear (Tires, Rims, Brakes, Chrome Oleo, Side-Stay) ---
    reset_pose(arm)
    render_shot(
        cam, "08_closeup_landing_gear.png",
        loc=(-6.4, -3.4, 1.55), target=(-3.45, 1.05, 1.35), lens=54.0, samples=56
    )

    # --- SHOT 9: Underside 3/4 Gear Retraction Mid-Cycle Showcase (Inward MLG + Forward NLG!) ---
    apply_mechanical_pose(arm, gear_retract=0.45, flaps=0.75, wing_flex=0.75)
    render_shot(
        cam, "09_gear_retraction_midcycle.png",
        loc=(-16.0, 17.5, -3.5), target=(0.0, 4.0, 2.0), lens=46.0, samples=48
    )

    reset_pose(arm)
    print("ALL 9 STUDIO RENDERS COMPLETE!")


if __name__ == "__main__":
    main()
