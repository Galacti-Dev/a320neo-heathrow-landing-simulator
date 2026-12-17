"""
Airbus A320neo Wings, 2.40 m Sharklets, Leading Edge Slats, Single-Slotted
Fowler Flaps (Inboard & Outboard), Flap Track Fairing Canoes, 5 Spoilers per wing
with recessed hydraulic bays, Ailerons, Wingtip Nav/Strobe Lights, and
Twin Pratt & Whitney PW1127G-JM Geared Turbofan Engines (with sliding Thrust
Reverser Cowls, Cascade Vanes, 18 Twisted Wide-Chord Fan Blades, Spiral Spinner,
Core Nozzle, Pylons & Inboard Nacelle Strakes).
"""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix
from .constants import (
    ENG_X, ENG_Z, ENG_INTAKE_S, ENG_LEN, ENG_FAN_R, ENG_MAX_R, SHARKLET_H,
    s_to_y, wing_planform, wing_surface_point, supercritical_airfoil,
    create_mesh_object,
)


def _loft_wing_segment(name, side, x_list, c_start, c_end, col, mat,
                       n_c=14, sharp_angle=45, z_upper_bias=0.0,
                       uv_span_range=(1.75, 17.55), round_le_nose=False):
    """
    Lofts a watertight airfoil section along span stations `x_list` from chord
    fraction `c_start` to `c_end`. Maps planar wing UV (u=span, v=chord).
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rings = []

    for ax in x_list:
        u_uv = max(0.0, min(1.0, (ax - uv_span_range[0]) / (uv_span_range[1] - uv_span_range[0])))
        pts_up = []
        pts_lo = []
        for k in range(n_c + 1):
            frac = k / n_c
            cf = c_start + (c_end - c_start) * frac
            pu = wing_surface_point(side, ax, cf, True)
            pl = wing_surface_point(side, ax, cf, False)
            if z_upper_bias != 0.0:
                pu.z += z_upper_bias
            if round_le_nose and k == 0:
                mid = 0.5 * (pu + pl)
                pu = pu.lerp(mid, 0.55)
                pl = pl.lerp(mid, 0.55)
            pts_up.append((pu, u_uv, cf))
            pts_lo.append((pl, u_uv, cf))
        # Closed ring around airfoil cross section
        if side > 0:
            ring_data = pts_up + list(reversed(pts_lo))
        else:
            ring_data = list(reversed(pts_up)) + pts_lo
        ring_v = [(bm.verts.new(p), uu, vv) for (p, uu, vv) in ring_data]
        rings.append(ring_v)

    M = len(rings[0])
    for i in range(len(rings) - 1):
        for j in range(M):
            jn = (j + 1) % M
            v00, u00, w00 = rings[i][j]
            v01, u01, w01 = rings[i][jn]
            v11, u11, w11 = rings[i + 1][jn]
            v10, u10, w10 = rings[i + 1][j]
            try:
                f = bm.faces.new((v00, v01, v11, v10))
                f.loops[0][uv_layer].uv = (u00, w00)
                f.loops[1][uv_layer].uv = (u01, w01)
                f.loops[2][uv_layer].uv = (u11, w11)
                f.loops[3][uv_layer].uv = (u10, w10)
            except ValueError:
                pass

    # Cap inboard & outboard ends
    try:
        f0 = bm.faces.new([v for (v, _, _) in reversed(rings[0])])
        f1 = bm.faces.new([v for (v, _, _) in rings[-1]])
        for f in (f0, f1):
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.5)
    except ValueError:
        pass

    return create_mesh_object(name, bm, col, mat, smooth=True, sharp_angle=sharp_angle)


def build_wings_and_control_surfaces(col, mats):
    """
    Builds BOTH Left (Port, side=-1) and Right (Starboard, side=+1) wings with:
      - Main Wingbox (0.14..0.72 chord, smoothly spanning X=1.70 to 17.55 m — skinned to Wing_01..04!)
      - Dark recessed structural Flap/Spoiler Cove along trailing spar
      - Curved 2.40 m Sharklet with Wizz Air magenta/indigo livery
      - Wingtip Navigation (Red/Green) & White Strobe Light lenses
      - Leading Edge Slats (Inboard + Outboard)
      - Single-Slotted Fowler Flaps (Inboard & Outboard)
      - 3 Aerodynamic Flap Track Fairing Canoes per wing
      - 5 Independent Spoiler / Speedbrake Panels per wing + recessed hydraulic actuator bays!
      - Outboard Ailerons
    Returns dict of all created objects & hinge/pivot metadata for rigging.
    """
    data = {"L": {}, "R": {}}

    # Dense spanwise stations for silky-smooth wing flex bending!
    # Wingtip sits at 17.00 m so with curved canted 2.40 m Sharklets total wingspan = exact 35.80 m!
    x_wingbox = [1.65, 2.20, 3.10, 4.10, 5.10, 6.20, 7.60, 9.00, 10.40, 11.80, 13.20, 14.50, 15.80, 17.00]

    for side, tag in [(-1, "L"), (+1, "R")]:
        d = data[tag]

        # 1. Main Structural Wingbox (chord 0.145 .. 0.725)
        # Note: Slats cover 0.00..0.145 on LE; Flaps & Ailerons cover 0.73..1.00 on TE;
        # Spoilers sit flush on top surface from 0.58..0.74!
        wingbox = _loft_wing_segment(
            f"A320_Wingbox_{tag}", side, x_wingbox,
            c_start=0.14, c_end=0.73, col=col, mat=mats["wing"],
            n_c=16, sharp_angle=45
        )
        d["wingbox"] = wingbox

        # 1b. Fixed Wing Root Leading Edge stub (inside slat inboard edge, 1.65..2.35)
        # and Wingtip trailing cap (17.20..17.55)
        root_le = _loft_wing_segment(
            f"A320_WingRoot_LE_{tag}", side, [1.65, 2.05, 2.38],
            c_start=0.0, c_end=0.16, col=col, mat=mats["wing"], n_c=10
        )
        # Pylon-gap LE fixed fairing between inboard & outboard slats (around X=5.45..6.05)
        pylon_le = _loft_wing_segment(
            f"A320_WingPylon_LE_{tag}", side, [5.40, 5.75, 6.08],
            c_start=0.0, c_end=0.16, col=col, mat=mats["wing"], n_c=8
        )
        tip_te = _loft_wing_segment(
            f"A320_WingTip_TE_{tag}", side, [16.65, 17.00],
            c_start=0.72, c_end=1.0, col=col, mat=mats["wing"], n_c=8
        )
        d["fixed_parts"] = [root_le, pylon_le, tip_te]

        # 1c. Recessed Dark Structural Flap/Spoiler Cove & Hydraulic Actuators!
        # Placed inside the aft spar (0.58..0.735) slightly recessed so when spoilers
        # lift up or flaps slide aft, realistic dark metallic internal ribs & pistons show!
        bm_cove = bmesh.new()
        x_cove = [2.25, 4.20, 6.20, 8.60, 11.00, 13.30]
        for i in range(len(x_cove) - 1):
            xa, xb = x_cove[i], x_cove[i + 1]
            p0 = wing_surface_point(side, xa, 0.59, True) - Vector((0, 0, 0.045))
            p1 = wing_surface_point(side, xb, 0.59, True) - Vector((0, 0, 0.045))
            p2 = wing_surface_point(side, xb, 0.74, True) - Vector((0, 0, 0.055))
            p3 = wing_surface_point(side, xa, 0.74, True) - Vector((0, 0, 0.055))
            # Bay floor
            vs = [bm_cove.verts.new(p) for p in (p0, p1, p2, p3)]
            bm_cove.faces.new(vs if side > 0 else list(reversed(vs)))
            # Aft vertical spar wall closing flap cove
            p2b = wing_surface_point(side, xb, 0.73, False) + Vector((0, 0, 0.02))
            p3b = wing_surface_point(side, xa, 0.73, False) + Vector((0, 0, 0.02))
            vw = [bm_cove.verts.new(p) for p in (p3, p2, p2b, p3b)]
            bm_cove.faces.new(vw if side > 0 else list(reversed(vw)))
        # Hydraulic spoiler actuator cylinders (one per spoiler panel!)
        sp_spans = [(2.35, 4.45), (4.55, 6.25), (6.35, 8.55), (8.65, 10.90), (11.00, 13.20)]
        for (sa, sb) in sp_spans:
            xm = 0.5 * (sa + sb)
            pa = wing_surface_point(side, xm, 0.61, True) - Vector((0, 0, 0.05))
            pb = wing_surface_point(side, xm, 0.71, True) - Vector((0, 0, 0.02))
            vec = pb - pa
            m = Matrix.Translation(0.5 * (pa + pb)) @ vec.to_track_quat('Z', 'Y').to_matrix().to_4x4()
            bmesh.ops.create_cone(bm_cove, cap_ends=True, segments=10, radius1=0.028, radius2=0.022, depth=vec.length, matrix=m)
        cove_obj = create_mesh_object(f"A320_WingCove_{tag}", bm_cove, col, mats["dark_struct"], smooth=False)
        d["fixed_parts"].append(cove_obj)

        # 2. Curved 2.40 m A320neo Sharklet!
        sharklet = _build_sharklet(f"A320_Sharklet_{tag}", side, col, mats["sharklet"])
        d["sharklet"] = sharklet

        # 2b. Wingtip Navigation & Strobe Light Lenses
        nav_mat = mats["light_green"] if side > 0 else mats["light_red"]
        bm_nav = bmesh.new()
        p_nav = wing_surface_point(side, 16.95, 0.06, True)
        bmesh.ops.create_uvsphere(bm_nav, u_segments=12, v_segments=8, radius=0.065,
                                  matrix=Matrix.Translation(p_nav) @ Matrix.Diagonal((0.8, 1.5, 0.7, 1.0)))
        nav_obj = create_mesh_object(f"A320_NavLight_{tag}", bm_nav, col, nav_mat, smooth=True)

        bm_str = bmesh.new()
        p_str = wing_surface_point(side, 16.97, 0.22, True)
        bmesh.ops.create_uvsphere(bm_str, u_segments=10, v_segments=8, radius=0.055,
                                  matrix=Matrix.Translation(p_str) @ Matrix.Diagonal((0.7, 1.4, 0.65, 1.0)))
        str_obj = create_mesh_object(f"A320_StrobeLight_{tag}", bm_str, col, mats["light_white"], smooth=True)
        d["tip_lights"] = [nav_obj, str_obj]

        # 3. Leading Edge Slats (Inboard & Outboard)
        slat_in = _loft_wing_segment(
            f"A320_Slat_Inboard_{tag}", side, [2.36, 3.85, 5.42],
            c_start=0.0, c_end=0.148, col=col, mat=mats["wing"], n_c=10
        )
        slat_out = _loft_wing_segment(
            f"A320_Slat_Outboard_{tag}", side, [6.06, 8.20, 10.60, 12.80, 14.90, 16.82],
            c_start=0.0, c_end=0.148, col=col, mat=mats["wing"], n_c=10
        )
        d["slat_in"] = (
            slat_in,
            wing_surface_point(side, 2.36, 0.14, False),
            wing_surface_point(side, 5.42, 0.14, False),
        )
        d["slat_out"] = (
            slat_out,
            wing_surface_point(side, 6.06, 0.14, False),
            wing_surface_point(side, 16.82, 0.14, False),
        )

        # 4. Single-Slotted Fowler Flaps (Inboard & Outboard)
        flap_in = _loft_wing_segment(
            f"A320_Flap_Inboard_{tag}", side, [2.10, 3.40, 4.80, 6.14],
            c_start=0.732, c_end=1.0, col=col, mat=mats["airbus_grey"], n_c=10, round_le_nose=True
        )
        flap_out = _loft_wing_segment(
            f"A320_Flap_Outboard_{tag}", side, [6.26, 8.00, 9.80, 11.60, 13.34],
            c_start=0.732, c_end=1.0, col=col, mat=mats["airbus_grey"], n_c=10, round_le_nose=True
        )
        d["flap_in"] = (
            flap_in,
            wing_surface_point(side, 2.10, 0.735, False),
            wing_surface_point(side, 6.14, 0.735, False),
        )
        d["flap_out"] = (
            flap_out,
            wing_surface_point(side, 6.26, 0.735, False),
            wing_surface_point(side, 13.34, 0.735, False),
        )

        # 5. 3 Flap Track Fairing Canoes under each wing (at X = 4.65, 8.35, 11.90 m!)
        # Iconic A320 canoes — painted crisp Wizz white/grey!
        canoes = []
        for idx, cx in enumerate([4.65, 8.35, 11.90], start=1):
            canoe_len = 2.45 - 0.38 * (idx - 1)
            canoe_r   = 0.175 - 0.025 * (idx - 1)
            canoe = _build_flap_canoe(f"A320_FlapCanoe_{idx}_{tag}", side, cx, canoe_len, canoe_r, col, mats["wizz_white"])
            canoes.append((canoe, cx))
        d["canoes"] = canoes

        # 6. 5 Separate Upper-Wing Spoiler / Speedbrake Panels per wing!
        # Flush on upper wing surface (chord 0.585 .. 0.735), thick beveled plate (~3.5 cm)
        # hinged cleanly along their exact swept leading edge!
        spoilers = []
        for idx, (xa, xb) in enumerate(sp_spans, start=1):
            sp_obj = _build_spoiler_panel(f"A320_Spoiler_{idx}_{tag}", side, xa, xb, col, mats["airbus_grey"])
            h0 = wing_surface_point(side, xa, 0.585, True)
            h1 = wing_surface_point(side, xb, 0.585, True)
            spoilers.append((sp_obj, h0, h1, 0.5 * (xa + xb)))
        d["spoilers"] = spoilers

        # 7. Outboard Aileron (X = 13.45 .. 16.60 m, chord 0.735 .. 1.0)
        aileron = _loft_wing_segment(
            f"A320_Aileron_{tag}", side, [13.45, 14.50, 15.55, 16.60],
            c_start=0.735, c_end=1.0, col=col, mat=mats["airbus_grey"], n_c=8, round_le_nose=True
        )
        d["aileron"] = (
            aileron,
            wing_surface_point(side, 13.45, 0.74, True).lerp(wing_surface_point(side, 13.45, 0.74, False), 0.5),
            wing_surface_point(side, 16.60, 0.74, True).lerp(wing_surface_point(side, 16.60, 0.74, False), 0.5),
        )

    return data


def _build_sharklet(name, side, col, mat):
    """
    Smoothly curved 2.40 m tall Airbus A320neo Sharklet blending continuously
    from wingtip at |X|=17.55 m upward and slightly outward (13 deg cant -> |X|=17.90 m!).
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    s_le0, s_te0, z_qc0, tr0, _ = wing_planform(17.00)
    chord0 = s_te0 - s_le0  # ~ 1.55 m

    # 12 loft stations along curved sharklet spine:
    # first 5 curve smoothly from horizontal (angle 0) to 77 deg canted vertical;
    # remaining 7 sweep upward & aft to 2.40 m height -> exact 35.80 m total wingspan!
    stations = []
    N_CURVE = 5
    R_BLEND = 0.42
    for i in range(N_CURVE + 1):
        f = i / N_CURVE
        ang = f * math.radians(77.0)
        dx = R_BLEND * math.sin(ang)
        dz = R_BLEND * (1.0 - math.cos(ang))
        nx = -math.sin(ang)
        nz = math.cos(ang)
        t_h = dz / SHARKLET_H
        s_le = s_le0 + 0.30 * f
        chord = chord0 * (1.0 - 0.14 * f)
        stations.append((17.00 + dx, z_qc0 + dz, s_le, chord, nx, nz, t_h))

    # Straight swept upper sharklet blade up to full height 2.40 m
    x_b, z_b, s_b, c_b, nx_b, nz_b, _ = stations[-1]
    rem_h = SHARKLET_H - (z_b - z_qc0)
    cant_tan = math.tan(math.radians(13.0))
    for i in range(1, 8):
        f = i / 7.0
        dz = rem_h * f
        ax = x_b + dz * cant_tan
        az = z_b + dz
        # Sleek swept-back sharklet planform
        s_le = s_b + 1.52 * (f ** 1.05)
        chord = c_b * (1.0 - 0.66 * (f ** 0.92))
        if f > 0.9:
            chord *= 0.72  # neatly rounded tip
        t_h = (az - z_qc0) / SHARKLET_H
        stations.append((ax, az, s_le, chord, nx_b, nz_b, t_h))

    N_C = 14
    rings = []
    for (ax, az, s_le, chord, nx, nz, t_h) in stations:
        tr = 0.095 * (1.0 - 0.25 * t_h)
        pts_a = []
        pts_b = []
        for k in range(N_C + 1):
            cf = k / N_C
            zu, zl = supercritical_airfoil(cf, tr, camber=0.008)
            sp = s_le + cf * chord
            py = s_to_y(sp)
            # Outer/upper surface vs inner/lower surface along normal (nx, nz)
            pa = Vector((side * (ax + nx * zu * chord), py, az + nz * zu * chord))
            pb = Vector((side * (ax + nx * zl * chord), py, az + nz * zl * chord))
            pts_a.append((pa, cf, t_h))
            pts_b.append((pb, cf, t_h))
        if side > 0:
            ring_data = pts_a + list(reversed(pts_b))
        else:
            ring_data = list(reversed(pts_a)) + pts_b
        rings.append([(bm.verts.new(p), u, v) for (p, u, v) in ring_data])

    M = len(rings[0])
    for i in range(len(rings) - 1):
        for j in range(M):
            jn = (j + 1) % M
            v00, u00, w00 = rings[i][j]
            v01, u01, w01 = rings[i][jn]
            v11, u11, w11 = rings[i + 1][jn]
            v10, u10, w10 = rings[i + 1][j]
            try:
                f = bm.faces.new((v00, v01, v11, v10))
                f.loops[0][uv_layer].uv = (u00, w00)
                f.loops[1][uv_layer].uv = (u01, w01)
                f.loops[2][uv_layer].uv = (u11, w11)
                f.loops[3][uv_layer].uv = (u10, w10)
            except ValueError:
                pass
    try:
        bm.faces.new([v for (v, _, _) in reversed(rings[0])])
        bm.faces.new([v for (v, _, _) in rings[-1]])
    except ValueError:
        pass

    return create_mesh_object(name, bm, col, mat, smooth=True, sharp_angle=45)


def _build_flap_canoe(name, side, abs_x, length, radius, col, mat):
    """Builds a sleek aerodynamic flap track fairing ('canoe') under the wing trailing edge."""
    bm = bmesh.new()
    p_attach = wing_surface_point(side, abs_x, 0.78, False)
    # Teardrop streamline body along Y centered slightly below wing lower skin
    s_center = wing_planform(abs_x)[0] + 0.84 * (wing_planform(abs_x)[1] - wing_planform(abs_x)[0])
    y_front = s_to_y(s_center - length * 0.42)
    y_back  = s_to_y(s_center + length * 0.58)
    z_ctr   = p_attach.z - radius * 1.35  # Hugs underside of wing cleanly, zero clipping through extended flaps!

    t_vals = [0.0, 0.08, 0.22, 0.42, 0.65, 0.85, 1.0]
    N_R = 16
    rings = []
    for t in t_vals:
        y = y_front + (y_back - y_front) * t
        # Streamlined teardrop radius envelope
        env = math.sin(math.pi * (t ** 0.72))
        rx = max(0.008, radius * 0.75 * env)
        rz = max(0.008, radius * 1.15 * env)
        ring = []
        for j in range(N_R):
            ang = 2.0 * math.pi * j / N_R
            ring.append(bm.verts.new((side * abs_x + rx * math.cos(ang), y, z_ctr + rz * math.sin(ang))))
        rings.append(ring)

    for i in range(len(rings) - 1):
        for j in range(N_R):
            jn = (j + 1) % N_R
            bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return create_mesh_object(name, bm, col, mat, smooth=True)


def _build_spoiler_panel(name, side, xa, xb, col, mat):
    """
    Builds a solid crisp upper-wing spoiler / speedbrake panel flush with the
    upper wing surface (chord 0.585 .. 0.735), with ~3.8 cm structural thickness!
    """
    bm = bmesh.new()
    thick = 0.038
    c_vals = [0.585, 0.635, 0.685, 0.735]
    x_vals = [xa, 0.5 * (xa + xb), xb]

    top_grid = []
    bot_grid = []
    for ax in x_vals:
        t_row = []
        b_row = []
        for cf in c_vals:
            pt = wing_surface_point(side, ax, cf, True) + Vector((0, 0, 0.006))
            pb = pt - Vector((0, 0, thick * (1.0 - 0.35 * ((cf - 0.585) / 0.15))))
            t_row.append(bm.verts.new(pt))
            b_row.append(bm.verts.new(pb))
        top_grid.append(t_row)
        bot_grid.append(b_row)

    nx = len(x_vals)
    nc = len(c_vals)
    for i in range(nx - 1):
        for j in range(nc - 1):
            bm.faces.new((top_grid[i][j], top_grid[i + 1][j], top_grid[i + 1][j + 1], top_grid[i][j + 1]))
            bm.faces.new((bot_grid[i][j], bot_grid[i][j + 1], bot_grid[i + 1][j + 1], bot_grid[i + 1][j]))
    # Side walls (LE, TE, Inboard, Outboard)
    for i in range(nx - 1):
        bm.faces.new((top_grid[i][0], bot_grid[i][0], bot_grid[i + 1][0], top_grid[i + 1][0]))
        bm.faces.new((top_grid[i][-1], top_grid[i + 1][-1], bot_grid[i + 1][-1], bot_grid[i][-1]))
    for j in range(nc - 1):
        bm.faces.new((top_grid[0][j], top_grid[0][j + 1], bot_grid[0][j + 1], bot_grid[0][j]))
        bm.faces.new((top_grid[-1][j], bot_grid[-1][j], bot_grid[-1][j + 1], top_grid[-1][j + 1]))

    return create_mesh_object(name, bm, col, mat, smooth=True, sharp_angle=32)


def build_engines(col, mats):
    """
    Builds BOTH Pratt & Whitney PW1127G-JM Geared Turbofan engines (L & R):
      - Fixed Forward Intake Lip + Fan Cowl (Wizz Air Magenta + polished aluminum intake lip)
      - Inner Acoustic Intake Duct + Dark Bypass Duct
      - Separate Translating Thrust Reverser Cowl (slides aft 0.65 m in landing rollout!)
      - Internal Cascade Vane Ring (revealed when thrust reverser cowl slides aft!)
      - Rotating Fan Assembly: 18 twisted wide-chord carbon-titanium blades + spiral conical spinner!
      - Bypass Stator Exit Guide Vanes behind fan
      - Metallic Titanium Core Exhaust Nozzle + Exhaust Plug Cone
      - Aerodynamic Engine Pylon + Heat-Shielded Aft Fairing + Inboard Nacelle Strake!
    Returns dict with L/R engine parts & fan/reverser pivot coordinates.
    """
    eng_data = {}

    for side, tag in [(-1, "L"), (+1, "R")]:
        cx = side * ENG_X
        cz = ENG_Z
        y_lip = s_to_y(ENG_INTAKE_S)

        # --- 1. Forward Intake & Fan Cowl (axial t = 0.0 .. 0.56 of nacelle length 3.55 m) ---
        cowl_len = 3.55
        fwd_cowl = _build_nacelle_shell(
            f"A320_Engine_CowlFwd_{tag}", cx, y_lip, cz,
            cowl_len, t_start=0.0, t_end=0.56, include_inner_duct=True,
            col=col, mat=mats["engine_cowl"]
        )

        # --- 2. Translating Thrust Reverser Cowl (t = 0.565 .. 1.00) ---
        rev_cowl = _build_nacelle_shell(
            f"A320_Engine_ReverserCowl_{tag}", cx, y_lip, cz,
            cowl_len, t_start=0.565, t_end=1.00, include_inner_duct=False,
            col=col, mat=mats["engine_cowl"]
        )

        # --- 3. Internal Thrust Reverser Cascade Vane Ring (sits inside under rev_cowl,
        # revealed dramatically when thrust reverser slides aft!) ---
        bm_cas = bmesh.new()
        y_cas0 = y_lip - cowl_len * 0.54
        y_cas1 = y_lip - cowl_len * 0.78
        r_cas = ENG_MAX_R * 0.87
        N_SLOTS = 24
        # Slotted louvered cascade vanes around circumference
        for k in range(N_SLOTS):
            ang0 = 2.0 * math.pi * k / N_SLOTS
            # Leave gap at top for pylon
            if abs(math.sin(ang0) - 1.0) < 0.08 and abs(math.cos(ang0)) < 0.25:
                continue
            px = cx + r_cas * math.cos(ang0)
            pz = cz + r_cas * math.sin(ang0)
            rot = Matrix.Rotation(ang0, 4, 'Y')
            bmesh.ops.create_cube(
                bm_cas, size=1.0,
                matrix=Matrix.Translation((px, 0.5 * (y_cas0 + y_cas1), pz)) @ rot @ Matrix.Diagonal((0.08, abs(y_cas1 - y_cas0), 0.06, 1.0))
            )
        # Circumferential louver rings
        for yf in [0.58, 0.64, 0.70, 0.76]:
            bmesh.ops.create_cone(
                bm_cas, cap_ends=False, segments=32,
                radius1=r_cas * 1.01, radius2=r_cas * 0.99, depth=0.04,
                matrix=Matrix.Translation((cx, y_lip - cowl_len * yf, cz)) @ Matrix.Rotation(math.radians(90), 4, 'X')
            )
        cascade_obj = create_mesh_object(f"A320_Engine_Cascades_{tag}", bm_cas, col, mats["cascade"], smooth=False)

        # --- 4. Inner Dark Bypass Duct & Core Cowling + Titanium Exhaust Nozzle & Plug ---
        bm_core = bmesh.new()
        # Dark bypass inner barrel (keeps engine interior deep & realistic!)
        bmesh.ops.create_cone(
            bm_core, cap_ends=True, segments=36,
            radius1=ENG_FAN_R * 0.99, radius2=ENG_FAN_R * 0.85, depth=cowl_len * 0.82,
            matrix=Matrix.Translation((cx, y_lip - cowl_len * 0.56, cz)) @ Matrix.Rotation(math.radians(90), 4, 'X')
        )
        bypass_obj = create_mesh_object(f"A320_Engine_BypassDuct_{tag}", bm_core, col, mats["dark_struct"], smooth=True)

        # Titanium Core Nozzle & Exhaust Plug protruding aft of fan cowl (y_lip - 3.35 .. y_lip - 4.75)
        bm_noz = bmesh.new()
        # Outer core nozzle cone
        bmesh.ops.create_cone(
            bm_noz, cap_ends=False, segments=36,
            radius1=0.72, radius2=0.52, depth=1.08,
            matrix=Matrix.Translation((cx, y_lip - cowl_len - 0.34, cz)) @ Matrix.Rotation(math.radians(90), 4, 'X')
        )
        # Inner dark nozzle backcap
        bmesh.ops.create_cone(
            bm_noz, cap_ends=True, segments=28,
            radius1=0.50, radius2=0.48, depth=0.10,
            matrix=Matrix.Translation((cx, y_lip - cowl_len - 0.82, cz)) @ Matrix.Rotation(math.radians(90), 4, 'X')
        )
        # Pointed titanium exhaust plug cone sticking out center!
        bmesh.ops.create_cone(
            bm_noz, cap_ends=True, segments=28,
            radius1=0.33, radius2=0.04, depth=0.92,
            matrix=Matrix.Translation((cx, y_lip - cowl_len - 0.98, cz)) @ Matrix.Rotation(math.radians(90), 4, 'X')
        )
        nozzle_obj = create_mesh_object(f"A320_Engine_CoreNozzle_{tag}", bm_noz, col, mats["titanium"], smooth=True, sharp_angle=38)

        # --- 5. Rotating Fan Assembly (18 Twisted Wide-Chord Blades + Spiral Spinner!) ---
        y_fan = y_lip - 0.62
        fan_blades = _build_fan_blades(f"A320_Engine_FanBlades_{tag}", cx, y_fan, cz, col, mats["fan_blade"])
        spinner = _build_spinner(f"A320_Engine_Spinner_{tag}", cx, y_fan, cz, col, mats["spinner"])

        # --- 6. Sculpted Aerodynamic Engine Pylon + Inboard Nacelle Strake ---
        pylon = _build_engine_pylon(f"A320_Engine_Pylon_{tag}", side, cx, y_lip, cz, col, mats["airbus_grey"])
        strake = _build_nacelle_strake(f"A320_Engine_Strake_{tag}", side, cx, y_lip, cz, col, mats["wizz_pink"])

        eng_data[tag] = {
            "fixed": [fwd_cowl, cascade_obj, bypass_obj, nozzle_obj, pylon, strake],
            "reverser": rev_cowl,
            "fan_parts": [fan_blades, spinner],
            "fan_center": Vector((cx, y_fan, cz)),
            "rev_center": Vector((cx, y_lip - cowl_len * 0.72, cz)),
        }

    return eng_data


def _nacelle_outer_radius(t):
    """Smooth aerodynamic PW1100G-JM outer nacelle barrel profile for t in [0, 1]."""
    # Slightly bulbous forward lip (t=0..0.28), long sleek barrel (0.28..0.68), smooth boattail taper (0.68..1.0)
    if t < 0.08:
        # Rounded inlet lip curving from inner throat (1.03) up to outer radius
        f = t / 0.08
        return ENG_FAN_R + (ENG_MAX_R * 0.93 - ENG_FAN_R) * math.sin(f * 0.5 * math.pi)
    elif t < 0.35:
        f = (t - 0.08) / 0.27
        return ENG_MAX_R * (0.93 + 0.07 * math.sin(f * 0.5 * math.pi))
    elif t < 0.68:
        f = (t - 0.35) / 0.33
        return ENG_MAX_R * (1.00 - 0.03 * f)
    else:
        f = (t - 0.68) / 0.32
        return ENG_MAX_R * (0.97 - 0.22 * (f ** 1.45))


def _build_nacelle_shell(name, cx, y_lip, cz, length, t_start, t_end, include_inner_duct, col, mat):
    """Lofts high-res engine nacelle shell with exact UV wrap for engine_albedo.png."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    N_SEG = 48

    # Axial profile points (outer surface)
    n_t = 14
    t_list = [t_start + (t_end - t_start) * (i / n_t) for i in range(n_t + 1)]
    profile = []  # list of (y, r, u_uv)

    if include_inner_duct and t_start == 0.0:
        # Inner acoustic throat curving smoothly around intake lip!
        inner_pts = [
            (y_lip - 0.95, ENG_FAN_R * 0.995, 0.14),
            (y_lip - 0.45, ENG_FAN_R * 1.005, 0.08),
            (y_lip - 0.14, ENG_FAN_R * 1.025, 0.04),
            (y_lip - 0.03, ENG_FAN_R * 1.055, 0.015),
            (y_lip + 0.01, ENG_FAN_R * 1.095, 0.005),
        ]
        profile.extend(inner_pts)

    for t in t_list:
        r = _nacelle_outer_radius(t)
        # Slight upward intake chin flatness (classic subtle ovality of modern GTF nacelles)
        profile.append((y_lip - t * length, r, t))

    if not include_inner_duct:
        # Add clean inner return lip on trailing edge of translating cowl for thickness!
        r_end = _nacelle_outer_radius(t_end)
        profile.append((y_lip - t_end * length, r_end - 0.07, t_end))
        profile.append((y_lip - t_start * length, _nacelle_outer_radius(t_start) - 0.08, t_start))

    rings = []
    for (py, r, u_uv) in profile:
        ring = []
        for j in range(N_SEG + 1):
            vf = j / N_SEG
            ang = -0.5 * math.pi + vf * 2.0 * math.pi
            # Slight subtle bottom chin flattening (2.5%) for authentic PW1100G look
            rz_scale = 0.975 if math.sin(ang) < 0 else 1.0
            vx = cx + r * math.cos(ang)
            vz = cz + r * rz_scale * math.sin(ang)
            ring.append((bm.verts.new((vx, py, vz)), u_uv, vf))
        rings.append(ring)

    for i in range(len(rings) - 1):
        for j in range(N_SEG):
            v00, u00, w00 = rings[i][j]
            v01, u01, w01 = rings[i][j + 1]
            v11, u11, w11 = rings[i + 1][j + 1]
            v10, u10, w10 = rings[i + 1][j]
            try:
                f = bm.faces.new((v00, v01, v11, v10))
                f.loops[0][uv_layer].uv = (u00, w00)
                f.loops[1][uv_layer].uv = (u01, w01)
                f.loops[2][uv_layer].uv = (u11, w11)
                f.loops[3][uv_layer].uv = (u10, w10)
            except ValueError:
                pass

    return create_mesh_object(name, bm, col, mat, smooth=True, sharp_angle=48)


def _build_fan_blades(name, cx, y_fan, cz, col, mat):
    """Builds 18 curved, twisted wide-chord Pratt & Whitney PW1100G-JM fan blades + hub."""
    bm = bmesh.new()
    N_BLADES = 18
    r_hub = 0.30
    r_tip = ENG_FAN_R * 0.985

    # Central fan hub cylinder
    bmesh.ops.create_cone(
        bm, cap_ends=True, segments=28,
        radius1=r_hub, radius2=r_hub, depth=0.36,
        matrix=Matrix.Translation((cx, y_fan - 0.14, cz)) @ Matrix.Rotation(math.radians(90), 4, 'X')
    )

    # 18 wide-chord swept/twisted airfoil blades
    r_steps = [r_hub * 0.95, 0.48, 0.68, 0.86, r_tip]
    for b in range(N_BLADES):
        base_ang = 2.0 * math.pi * b / N_BLADES
        blade_rings = []
        for idx, r in enumerate(r_steps):
            frac = (r - r_hub) / (r_tip - r_hub)
            # Blade pitch twists from ~28 deg at root to ~58 deg at tip!
            pitch = math.radians(26.0 + 34.0 * frac)
            chord = 0.24 + 0.12 * math.sin(frac * math.pi * 0.85)
            thick = 0.022 * (1.0 - 0.45 * frac)
            # Subtle S-sweep along blade span
            sweep_ang = base_ang + 0.09 * math.sin(frac * math.pi)
            cos_a, sin_a = math.cos(sweep_ang), math.sin(sweep_ang)
            # Radial & tangential unit vectors
            u_rad = Vector((cos_a, 0.0, sin_a))
            u_tan = Vector((-sin_a, 0.0, cos_a))
            u_ax  = Vector((0.0, 1.0, 0.0))

            # Chord direction rotated by pitch angle
            c_dir = u_tan * math.cos(pitch) + u_ax * math.sin(pitch)
            t_dir = -u_tan * math.sin(pitch) + u_ax * math.cos(pitch)
            center = Vector((cx, y_fan, cz)) + u_rad * r

            # 4-point airfoil blade cross section
            p_le = center + c_dir * (0.5 * chord)
            p_te = center - c_dir * (0.5 * chord)
            p_up = center + t_dir * thick + c_dir * (0.05 * chord)
            p_lo = center - t_dir * (thick * 0.65) + c_dir * (0.05 * chord)
            blade_rings.append([bm.verts.new(p) for p in (p_le, p_up, p_te, p_lo)])

        for i in range(len(blade_rings) - 1):
            for j in range(4):
                jn = (j + 1) % 4
                bm.faces.new((blade_rings[i][j], blade_rings[i][jn], blade_rings[i + 1][jn], blade_rings[i + 1][j]))
        bm.faces.new(blade_rings[-1])

    return create_mesh_object(name, bm, col, mat, smooth=True, sharp_angle=50)


def _build_spinner(name, cx, y_fan, cz, col, mat):
    """Builds the iconic black conical PW1100G spinner with UV-mapped white spiral swirl!"""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    N_SEG = 32
    r_base = 0.305
    len_cone = 0.46
    y_base = y_fan + 0.02

    # 8 axial rings from rounded tip to base
    rings = []
    for i in range(8):
        v = i / 7.0  # 0 at tip -> 1 at base
        r = r_base * (v ** 0.82)
        y = y_base + len_cone * (1.0 - v)
        ring = []
        for j in range(N_SEG + 1):
            u = j / N_SEG
            ang = 2.0 * math.pi * u
            ring.append((bm.verts.new((cx + r * math.cos(ang), y, cz + r * math.sin(ang))), u, v))
        rings.append(ring)

    for i in range(len(rings) - 1):
        for j in range(N_SEG):
            v00, u00, w00 = rings[i][j]
            v01, u01, w01 = rings[i][j + 1]
            v11, u11, w11 = rings[i + 1][j + 1]
            v10, u10, w10 = rings[i + 1][j]
            try:
                f = bm.faces.new((v00, v01, v11, v10))
                f.loops[0][uv_layer].uv = (u00, w00)
                f.loops[1][uv_layer].uv = (u01, w01)
                f.loops[2][uv_layer].uv = (u11, w11)
                f.loops[3][uv_layer].uv = (u10, w10)
            except ValueError:
                pass
    return create_mesh_object(name, bm, col, mat, smooth=True)


def _build_engine_pylon(name, side, cx, y_lip, cz, col, mat):
    """Aerodynamic sculpted pylon connecting PW1100G nacelle cleanly into the wingbox."""
    bm = bmesh.new()
    s_le, s_te, z_qc, _, _ = wing_planform(abs(cx))
    # Loft 6 vertical slices from top of engine nacelle up into wing leading/lower surface
    slices = [
        # (z, y_front, y_back, half_width)
        (cz + ENG_MAX_R * 0.85, y_lip - 0.72, y_lip - 4.35, 0.24),
        (cz + ENG_MAX_R * 1.02, y_lip - 0.95, y_lip - 4.85, 0.26),
        (z_qc - 0.20,           y_lip - 1.35, s_to_y(s_le + 3.2), 0.25),
        (z_qc + 0.05,           s_to_y(s_le - 0.35), s_to_y(s_le + 3.1), 0.24),
        (z_qc + 0.26,           s_to_y(s_le + 0.25), s_to_y(s_le + 2.6), 0.16),
    ]
    rings = []
    for (z, yf, yb, hw) in slices:
        ym = 0.5 * (yf + yb)
        # 6-point streamlined diamond/airfoil cross-section
        pts = [
            (cx, yf, z),
            (cx + hw * 0.85, yf - 0.25 * (yf - yb), z),
            (cx + hw, ym, z),
            (cx + hw * 0.55, yb + 0.20 * (yf - yb), z),
            (cx, yb, z),
            (cx - hw * 0.55, yb + 0.20 * (yf - yb), z),
            (cx - hw, ym, z),
            (cx - hw * 0.85, yf - 0.25 * (yf - yb), z),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    M = len(rings[0])
    for i in range(len(rings) - 1):
        for j in range(M):
            jn = (j + 1) % M
            bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return create_mesh_object(name, bm, col, mat, smooth=True, sharp_angle=40)


def _build_nacelle_strake(name, side, cx, y_lip, cz, col, mat):
    """Iconic Airbus A320 inboard nacelle aerodynamic vortex-generator strake."""
    bm = bmesh.new()
    # Located on the INBOARD upper-mid side of each engine cowl (pointing toward fuselage)
    inward = -side
    x_root = cx + inward * (ENG_MAX_R * 0.96)
    x_tip  = cx + inward * (ENG_MAX_R + 0.24)
    z_base = cz + 0.34
    yf = y_lip - 0.85
    yb = y_lip - 1.95

    pts_r = [(x_root, yf, z_base + 0.015), (x_root, yb, z_base + 0.015),
             (x_root, yb, z_base - 0.015), (x_root, yf, z_base - 0.015)]
    pts_t = [(x_tip, yf - 0.38, z_base + 0.055), (x_tip, yb + 0.08, z_base + 0.045),
             (x_tip, yb + 0.08, z_base + 0.025), (x_tip, yf - 0.38, z_base + 0.035)]
    vr = [bm.verts.new(p) for p in pts_r]
    vt = [bm.verts.new(p) for p in pts_t]
    for k in range(4):
        kn = (k + 1) % 4
        bm.faces.new((vr[k], vr[kn], vt[kn], vt[k]))
    bm.faces.new(vt)
    return create_mesh_object(name, bm, col, mat, smooth=False)
