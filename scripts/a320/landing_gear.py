"""
Detailed 1:1 Retractable Airbus A320neo Landing Gear Assemblies:
  - Nose Landing Gear (NLG): upper strut, drag brace, chrome oleo piston,
    scissor torque links, steering actuator collar, twin LED taxi/takeoff lamps,
    twin grooved 30x8.8 tires + bolted alloy rims, forward bay doors L & R.
  - Main Landing Gear (MLG L & R): heavy forged upper leg, diagonal folding
    side-stay brace, chrome oleo shock strut, torque links, hydraulic lines,
    axle beam, twin heavy grooved 46x16 tires + bolted alloy rims + brake packs,
    inboard belly bay doors + outer leg-mounted aerodynamic doors.
Every component is cleanly separated by kinematic bone group so retraction,
oleo compression, steering, and wheel rolling work seamlessly in-game!
"""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix
from .constants import (
    NLG_S, MLG_S, MLG_HALF_TRACK,
    NLG_TIRE_R, NLG_TIRE_W, MLG_TIRE_R, MLG_TIRE_W,
    s_to_y, create_mesh_object,
)


def _add_cylinder(bm, p0, p1, r0, r1=None, segs=20):
    """Creates a cylinder/frustum between two 3D points p0 and p1."""
    if r1 is None:
        r1 = r0
    vec = p1 - p0
    length = vec.length
    if length < 1e-5:
        return
    mid = 0.5 * (p0 + p1)
    rot = vec.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs,
        radius1=r0, radius2=r1, depth=length,
        matrix=Matrix.Translation(mid) @ rot
    )


def _build_aircraft_wheel(name_prefix, center, radius, width, col, mats, add_brake=False, brake_side=0):
    """
    Builds a high-detail aviation wheel centered at `center` (axle along X axis):
      - Sculpted grooved rubber tire (UV mapped for tire_albedo.png & tire_bump.png)
      - Recessed multi-bolt alloy rim + hubcap + optional inner brake disc pack!
    Returns (tire_obj, rim_obj) — both spin together around the wheel axle!
    """
    cx, cy, cz = center.x, center.y, center.z
    r_rim = radius * 0.52
    half_w = width * 0.5

    # --- 1. Sculpted Aircraft Tire Profile (revolved around X axis) ---
    bm_t = bmesh.new()
    uv_layer = bm_t.loops.layers.uv.new("UVMap")

    # Cross-section profile (x_off, r_radial, u_uv across tire width)
    # Realistic aviation tire: rounded sidewall swelling slightly past rim, flatter tread crown
    profile = [
        (-half_w * 0.72, r_rim * 0.96, 0.00),
        (-half_w * 0.94, r_rim + (radius - r_rim) * 0.28, 0.12),
        (-half_w * 1.00, r_rim + (radius - r_rim) * 0.58, 0.22),
        (-half_w * 0.92, r_rim + (radius - r_rim) * 0.86, 0.30),
        (-half_w * 0.72, radius * 0.985, 0.36),
        (-half_w * 0.38, radius * 1.000, 0.43),
        ( 0.00,          radius * 1.002, 0.50),
        (+half_w * 0.38, radius * 1.000, 0.57),
        (+half_w * 0.72, radius * 0.985, 0.64),
        (+half_w * 0.92, r_rim + (radius - r_rim) * 0.86, 0.70),
        (+half_w * 1.00, r_rim + (radius - r_rim) * 0.58, 0.78),
        (+half_w * 0.94, r_rim + (radius - r_rim) * 0.28, 0.88),
        (+half_w * 0.72, r_rim * 0.96, 1.00),
    ]

    N_CIRC = 36
    rings = []
    for j in range(N_CIRC + 1):
        vf = j / N_CIRC
        ang = 2.0 * math.pi * vf
        ca, sa = math.cos(ang), math.sin(ang)
        ring = []
        for (xo, rr, u_uv) in profile:
            v = bm_t.verts.new((cx + xo, cy + rr * ca, cz + rr * sa))
            ring.append((v, u_uv, vf))
        rings.append(ring)

    M = len(profile)
    for j in range(N_CIRC):
        for i in range(M - 1):
            v00, u00, w00 = rings[j][i]
            v01, u01, w01 = rings[j][i + 1]
            v11, u11, w11 = rings[j + 1][i + 1]
            v10, u10, w10 = rings[j + 1][i]
            try:
                f = bm_t.faces.new((v00, v01, v11, v10))
                f.loops[0][uv_layer].uv = (u00, w00)
                f.loops[1][uv_layer].uv = (u01, w01)
                f.loops[2][uv_layer].uv = (u11, w11)
                f.loops[3][uv_layer].uv = (u10, w10)
            except ValueError:
                pass

    tire_obj = create_mesh_object(f"{name_prefix}_Tire", bm_t, col, mats["tire"], smooth=True)

    # --- 2. Detailed Bolted Aircraft Alloy Wheel Rim ---
    bm_r = bmesh.new()
    # Main rim barrel & recessed dish
    bmesh.ops.create_cone(
        bm_r, cap_ends=True, segments=28,
        radius1=r_rim * 1.02, radius2=r_rim * 1.02, depth=width * 0.72,
        matrix=Matrix.Translation(center) @ Matrix.Rotation(math.radians(90), 4, 'Y')
    )
    # Recessed rim flange rings on both faces
    for sgn in (-1, 1):
        bmesh.ops.create_cone(
            bm_r, cap_ends=True, segments=28,
            radius1=r_rim * 0.76, radius2=r_rim * 0.56, depth=width * 0.14,
            matrix=Matrix.Translation((cx + sgn * half_w * 0.72, cy, cz)) @ Matrix.Rotation(math.radians(90), 4, 'Y')
        )
        # Central axle hubcap
        bmesh.ops.create_cone(
            bm_r, cap_ends=True, segments=20,
            radius1=r_rim * 0.34, radius2=r_rim * 0.28, depth=width * 0.18,
            matrix=Matrix.Translation((cx + sgn * half_w * 0.78, cy, cz)) @ Matrix.Rotation(math.radians(90), 4, 'Y')
        )
        # 10 aviation tie-bolts around rim perimeter!
        for k in range(10):
            ang = 2.0 * math.pi * k / 10.0
            bx = cx + sgn * half_w * 0.76
            by = cy + r_rim * 0.72 * math.cos(ang)
            bz = cz + r_rim * 0.72 * math.sin(ang)
            bmesh.ops.create_cone(
                bm_r, cap_ends=True, segments=8,
                radius1=radius * 0.032, radius2=radius * 0.032, depth=0.035,
                matrix=Matrix.Translation((bx, by, bz)) @ Matrix.Rotation(math.radians(90), 4, 'Y')
            )

    # Optional inner ventilated brake pack on MLG wheels
    if add_brake and brake_side != 0:
        bmesh.ops.create_cone(
            bm_r, cap_ends=True, segments=24,
            radius1=r_rim * 0.85, radius2=r_rim * 0.85, depth=width * 0.26,
            matrix=Matrix.Translation((cx + brake_side * half_w * 0.75, cy, cz)) @ Matrix.Rotation(math.radians(90), 4, 'Y')
        )

    rim_obj = create_mesh_object(f"{name_prefix}_Rim", bm_r, col, mats["wheel_rim"], smooth=True, sharp_angle=38)
    return tire_obj, rim_obj


def build_nose_landing_gear(col, mats):
    """
    Builds exact 1:1 Nose Landing Gear at station s = 5.07 m, X = 0.0 m.
    Static tires touch Z = 0.000 m!
    Grouped cleanly for rigging:
      - `strut`: upper shock housing, forward folding drag brace, steering collar
      - `oleo`: mirror-chrome shock piston + lower torque link
      - `steer`: lower fork/axle housing + twin LED taxi/takeoff light assembly
      - `wheels`: twin 30x8.8 grooved tires & alloy rims
      - `door_l`, `door_r`: contoured nose bay doors hinged along bay edges!
    """
    y_nlg = s_to_y(NLG_S)
    z_pivot = 2.28     # Upper retraction trunnion pivot inside nose bay
    z_axle  = NLG_TIRE_R  # 0.381 m -> tire bottom sits at EXACT Z = 0.000 m!
    wheel_sep = 0.265  # Half-distance between twin nose wheels (total ~0.53 m center-to-center)

    # 1. Upper Fixed Strut + Drag Brace (rotates forward 90 deg on retraction!)
    bm_strut = bmesh.new()
    # Main upper shock cylinder (Z = 2.28 down to Z = 1.02)
    _add_cylinder(bm_strut, Vector((0, y_nlg, z_pivot)), Vector((0, y_nlg, 1.02)), 0.092, 0.088, segs=24)
    # Top trunnion cross-beam
    _add_cylinder(bm_strut, Vector((-0.36, y_nlg, z_pivot)), Vector((+0.36, y_nlg, z_pivot)), 0.068, 0.068, segs=16)
    # Forward diagonal drag brace (anchors forward in bay at s = 3.85 m)
    _add_cylinder(bm_strut, Vector((0, y_nlg, 1.38)), Vector((0, s_to_y(3.95), 2.15)), 0.044, 0.044, segs=14)
    # Side lock-stay diagonal struts
    for sgn in (-1, 1):
        _add_cylinder(bm_strut, Vector((sgn * 0.07, y_nlg, 1.65)), Vector((sgn * 0.28, y_nlg - 0.12, 2.22)), 0.032, 0.032, segs=12)
    # Steering actuator housing block around lower barrel
    bmesh.ops.create_cube(
        bm_strut, size=1.0,
        matrix=Matrix.Translation((0.0, y_nlg - 0.04, 1.15)) @ Matrix.Diagonal((0.26, 0.22, 0.22, 1.0))
    )
    # Upper scissor torque link (reaches aft to knee joint)
    _add_cylinder(bm_strut, Vector((0, y_nlg - 0.08, 1.06)), Vector((0, y_nlg - 0.32, 0.80)), 0.026, 0.024, segs=12)
    strut_obj = create_mesh_object("A320_NLG_Strut", bm_strut, col, mats["gear_strut"], smooth=True, sharp_angle=35)

    # 2. Chrome Oleo Piston (compresses vertically up to 0.30 m on touchdown!)
    bm_oleo = bmesh.new()
    _add_cylinder(bm_oleo, Vector((0, y_nlg, 1.15)), Vector((0, y_nlg, z_axle + 0.14)), 0.064, 0.064, segs=24)
    oleo_obj = create_mesh_object("A320_NLG_Oleo_Chrome", bm_oleo, col, mats["chrome"], smooth=True)

    # 3. Steering Fork, Lower Torque Link, Axle & Twin LED Taxi/Takeoff Lights!
    bm_steer = bmesh.new()
    # Lower fork casting & axle shaft
    _add_cylinder(bm_steer, Vector((0, y_nlg, z_axle + 0.16)), Vector((0, y_nlg, z_axle)), 0.072, 0.068, segs=20)
    _add_cylinder(bm_steer, Vector((-wheel_sep - 0.12, y_nlg, z_axle)), Vector((+wheel_sep + 0.12, y_nlg, z_axle)), 0.048, 0.048, segs=16)
    # Lower scissor torque link connecting fork up to knee
    _add_cylinder(bm_steer, Vector((0, y_nlg - 0.06, z_axle + 0.16)), Vector((0, y_nlg - 0.32, 0.80)), 0.026, 0.024, segs=12)
    # Twin lamp mounting bracket on front of strut (Z = 0.82 m)
    bmesh.ops.create_cube(
        bm_steer, size=1.0,
        matrix=Matrix.Translation((0.0, y_nlg + 0.10, 0.82)) @ Matrix.Diagonal((0.28, 0.10, 0.10, 1.0))
    )
    steer_obj = create_mesh_object("A320_NLG_SteerFork", bm_steer, col, mats["gear_strut"], smooth=True, sharp_angle=35)

    # Emissive twin LED Taxi & Takeoff Lamps!
    bm_lamp = bmesh.new()
    for sgn in (-1, 1):
        bmesh.ops.create_cone(
            bm_lamp, cap_ends=True, segments=16,
            radius1=0.052, radius2=0.048, depth=0.04,
            matrix=Matrix.Translation((sgn * 0.08, y_nlg + 0.16, 0.82)) @ Matrix.Rotation(math.radians(90), 4, 'X')
        )
    lamp_obj = create_mesh_object("A320_NLG_TaxiLights", bm_lamp, col, mats["light_landing"], smooth=True)

    # 4. Twin Nose Wheels
    nlg_wheels = []
    for sgn, wtag in [(-1, "L"), (+1, "R")]:
        t, r = _build_aircraft_wheel(
            f"A320_NLG_Wheel_{wtag}", Vector((sgn * wheel_sep, y_nlg, z_axle)),
            NLG_TIRE_R, NLG_TIRE_W, col, mats, add_brake=False
        )
        nlg_wheels.extend([t, r])

    # 5. Sleek Aft Nose Gear Strut-Linked Doors (authentic A320: forward bay doors close on ground,
    # leaving only the sleek compact beveled strut doors hugging the bay at s = 4.65..5.48 m!)
    doors = {}
    for sgn, dtag in [(-1, "L"), (+1, "R")]:
        bm_d = bmesh.new()
        hx = sgn * 0.36
        # Sleek beveled compact door hinged cleanly at Z = 1.66 m, extending down only 0.32 m!
        res = bmesh.ops.create_cube(
            bm_d, size=1.0,
            matrix=Matrix.Translation((hx, s_to_y(5.05), 1.50)) @ Matrix.Diagonal((0.024, 0.86, 0.32, 1.0))
        )
        edges = list({e for v in res["verts"] for e in v.link_edges})
        bmesh.ops.bevel(bm_d, geom=edges, offset=0.008, segments=2, affect='EDGES', clamp_overlap=True)
        doors[dtag] = (
            create_mesh_object(f"A320_NLG_Door_{dtag}", bm_d, col, mats["wizz_white"], smooth=True, sharp_angle=35),
            Vector((hx, s_to_y(5.05), 1.66)),
        )

    return {
        "strut": [strut_obj],
        "oleo": [oleo_obj],
        "steer": [steer_obj, lamp_obj],
        "wheels": nlg_wheels,
        "door_l": doors["L"],
        "door_r": doors["R"],
        "pivot": Vector((0.0, y_nlg, z_pivot)),
        "oleo_top": Vector((0.0, y_nlg, 1.15)),
        "axle": Vector((0.0, y_nlg, z_axle)),
    }


def build_main_landing_gear(col, mats):
    """
    Builds Left & Right Main Landing Gear at s = 17.71 m, X = ±3.795 m!
    Static tires touch Z = 0.000 m!
    Retracts INWARD (~85 deg) into the center belly wheel well!
    """
    y_mlg = s_to_y(MLG_S)
    z_pivot = 2.78          # Trunnion inside rear wingbox spar
    z_axle  = MLG_TIRE_R    # 0.584 m -> tire bottom sits at EXACT Z = 0.000 m!
    wheel_sep = 0.475       # Twin heavy wheel center half-spacing (~0.95 m between wheels)

    mlg_data = {}

    for side, tag in [(-1, "L"), (+1, "R")]:
        gx = side * MLG_HALF_TRACK

        # 1. Heavy Forged Main Leg + Diagonal Folding Side-Stay Brace
        bm_leg = bmesh.new()
        # Main vertical shock barrel (Z = 2.78 down to Z = 1.32)
        _add_cylinder(bm_leg, Vector((gx, y_mlg, z_pivot)), Vector((gx, y_mlg, 1.32)), 0.138, 0.125, segs=24)
        # Upper trunnion yoke beam (fore-aft into wing rear spar)
        _add_cylinder(bm_leg, Vector((gx, y_mlg + 0.42, z_pivot)), Vector((gx, y_mlg - 0.36, z_pivot)), 0.095, 0.095, segs=18)
        # Heavy diagonal folding side-stay strut angling INBOARD toward fuselage wing root!
        inward = -side
        p_knee = Vector((gx + inward * 0.95, y_mlg - 0.06, 2.02))
        _add_cylinder(bm_leg, Vector((gx, y_mlg, 1.52)), p_knee, 0.062, 0.056, segs=16)
        _add_cylinder(bm_leg, p_knee, Vector((gx + inward * 1.78, y_mlg - 0.10, 2.48)), 0.056, 0.060, segs=16)
        # Secondary jury lock-link strut above knee
        _add_cylinder(bm_leg, p_knee, Vector((gx + inward * 0.62, y_mlg + 0.08, 2.58)), 0.032, 0.032, segs=12)
        # Upper scissor torque link (aft of leg)
        _add_cylinder(bm_leg, Vector((gx, y_mlg - 0.12, 1.38)), Vector((gx, y_mlg - 0.42, 1.04)), 0.036, 0.032, segs=12)
        # Hydraulic brake manifold collar
        bmesh.ops.create_cube(
            bm_leg, size=1.0,
            matrix=Matrix.Translation((gx, y_mlg + 0.06, 1.48)) @ Matrix.Diagonal((0.28, 0.24, 0.22, 1.0))
        )
        leg_obj = create_mesh_object(f"A320_MLG_Strut_{tag}", bm_leg, col, mats["gear_strut"], smooth=True, sharp_angle=35)

        # 2. Chrome Oleo Piston + Lower Axle & Lower Torque Link (slides vertically for shock absorption!)
        bm_ol = bmesh.new()
        _add_cylinder(bm_ol, Vector((gx, y_mlg, 1.45)), Vector((gx, y_mlg, z_axle + 0.18)), 0.096, 0.096, segs=24)
        oleo_chrome = create_mesh_object(f"A320_MLG_OleoChrome_{tag}", bm_ol, col, mats["chrome"], smooth=True)

        bm_ax = bmesh.new()
        # Heavy forged lower axle housing + stub axles
        _add_cylinder(bm_ax, Vector((gx, y_mlg, z_axle + 0.22)), Vector((gx, y_mlg, z_axle - 0.04)), 0.115, 0.108, segs=20)
        _add_cylinder(bm_ax, Vector((gx - wheel_sep - 0.18, y_mlg, z_axle)), Vector((gx + wheel_sep + 0.18, y_mlg, z_axle)), 0.072, 0.072, segs=18)
        # Lower scissor torque link
        _add_cylinder(bm_ax, Vector((gx, y_mlg - 0.10, z_axle + 0.20)), Vector((gx, y_mlg - 0.42, 1.04)), 0.036, 0.032, segs=12)
        # Brake anti-rotation torque rods
        for wsgn in (-1, 1):
            _add_cylinder(bm_ax, Vector((gx + wsgn * 0.12, y_mlg + 0.06, z_axle + 0.24)),
                          Vector((gx + wsgn * 0.28, y_mlg + 0.04, z_axle + 0.04)), 0.022, 0.022, segs=10)
        axle_obj = create_mesh_object(f"A320_MLG_AxleHousing_{tag}", bm_ax, col, mats["gear_strut"], smooth=True, sharp_angle=35)

        # 3. Twin Heavy 46x16 Grooved Main Wheels + Brake Disc Packs!
        mlg_wheels = []
        for wsgn, wtag in [(-1, "In"), (+1, "Out")]:
            # Brake faces INWARD toward the main strut center!
            t, r = _build_aircraft_wheel(
                f"A320_MLG_Wheel_{tag}_{wtag}",
                Vector((gx + wsgn * wheel_sep, y_mlg, z_axle)),
                MLG_TIRE_R, MLG_TIRE_W, col, mats,
                add_brake=True, brake_side=-wsgn
            )
            mlg_wheels.extend([t, r])

        # 4. Outer Leg-Mounted Aerodynamic Fairing Door (moves rigidly with strut!)
        bm_ld = bmesh.new()
        bmesh.ops.create_cube(
            bm_ld, size=1.0,
            matrix=Matrix.Translation((gx + side * 0.19, y_mlg + 0.02, 1.98)) @ Matrix.Diagonal((0.04, 0.86, 1.48, 1.0))
        )
        leg_door = create_mesh_object(f"A320_MLG_LegDoor_{tag}", bm_ld, col, mats["wizz_white"], smooth=False)

        # 5. Inboard Belly Bay Door (hinged near fuselage centerline X = ±0.12 m, swings open down during cycling,
        # sits flush closed on ground on real A320 — we rig it so Gear_Deploy_Retract opens & closes it realistically!)
        bm_bd = bmesh.new()
        # Build closed flush under belly (Z = 1.42 m), hinged along X = side * 0.12 m!
        # Wait: when open, it swings down ~82 deg; let's build in its CLOSED flush rest state on the ground
        # (authentic A320 behavior: main belly doors close automatically after gear locks down!)
        bmesh.ops.create_cube(
            bm_bd, size=1.0,
            matrix=Matrix.Translation((side * 0.96, y_mlg, 1.41)) @ Matrix.Diagonal((1.65, 1.92, 0.036, 1.0))
        )
        bay_door = create_mesh_object(f"A320_MLG_BayDoor_{tag}", bm_bd, col, mats["wizz_pink"], smooth=False)

        mlg_data[tag] = {
            "strut": [leg_obj, leg_door],
            "oleo": [oleo_chrome, axle_obj],
            "wheels": mlg_wheels,
            "bay_door": bay_door,
            "bay_door_hinge": Vector((side * 0.12, y_mlg, 1.41)),
            "pivot": Vector((gx, y_mlg, z_pivot)),
            "oleo_top": Vector((gx, y_mlg, 1.45)),
            "axle": Vector((gx, y_mlg, z_axle)),
        }

    return mlg_data
