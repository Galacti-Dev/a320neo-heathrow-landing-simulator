"""
High-Detail Watertight 1:1 3D Airbus A320neo Flight Deck (Cockpit Interior)!
Zero gaps to exterior skin, sculpted beveled glareshield wrapping seamlessly into
both side window sills, 2K textured Main Instrument Panel (ISIS, UTC clock,
3-green gear panel, autobrake, speakers, dzus fasteners), deep chamfered bezels
around all 6 LIVE LCD screens, Airbus sliding tray tables, angled MCDU pedestal,
detailed throttle quadrant with trim wheels, pillar grab handles, standby compass,
angled overhead panel, seats, and 6 rigged animated controls!
"""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler
from .constants import s_to_y, create_mesh_object
from .fuselage import (
    fuselage_profile, nose_surf_by_s_x, nose_surf_by_s_z,
    nose_outward_normal, _build_window_cutter_object,
)


def _add_uv_quad(bm, uv_layer, p_bl, p_br, p_tr, p_tl):
    """Adds a single UV-mapped quad facing pilots (-Y): BL(0,0), BR(1,0), TR(1,1), TL(0,1)."""
    vs = [bm.verts.new(p) for p in (p_bl, p_br, p_tr, p_tl)]
    f = bm.faces.new(vs)
    f.loops[0][uv_layer].uv = (0.0, 0.0)
    f.loops[1][uv_layer].uv = (1.0, 0.0)
    f.loops[2][uv_layer].uv = (1.0, 1.0)
    f.loops[3][uv_layer].uv = (0.0, 1.0)
    return f


def _add_box(bm, center, dims, rot_euler=(0, 0, 0), bevel_amt=0.0):
    rot = Euler(rot_euler, 'XYZ').to_matrix().to_4x4()
    mat = Matrix.Translation(center) @ rot @ Matrix.Diagonal((dims[0], dims[1], dims[2], 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    if bevel_amt > 0.0:
        verts = res["verts"]
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel_amt, segments=2, affect='EDGES', clamp_overlap=True)
    return res["verts"]


def _add_cyl(bm, p0, p1, r0, r1=None, segs=16):
    if r1 is None:
        r1 = r0
    vec = p1 - p0
    if vec.length < 1e-5:
        return
    rot = vec.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs,
        radius1=r0, radius2=r1, depth=vec.length,
        matrix=Matrix.Translation(0.5 * (p0 + p1)) @ rot
    )


def _nose_inner_pt(s, angle_from_crown_deg, side, inset=0.08):
    rx, z_top, z_bot, brow_flat = fuselage_profile(s)
    zc = 0.5 * (z_top + z_bot)
    rz = 0.5 * (z_top - z_bot)
    a = math.radians(angle_from_crown_deg)
    st = math.cos(a)
    ct = math.sin(a) * side
    x = max(0.0, rx - inset) * ct
    z = zc + max(0.0, rz - inset) * st
    if brow_flat > 0.0 and st > 0.22 and abs(ct) < 0.75:
        flatten = brow_flat * (1.0 - abs(ct) / 0.75) * math.sin(min(1.0, (st - 0.22) / 0.65) * math.pi)
        z -= flatten * rz * 0.55
    return Vector((x, s_to_y(s), z))


def build_cockpit_interior(col, mats):
    static_objs = []
    z_floor = 3.16
    mip_tilt = math.radians(-14.0)

    def mip_y(z):
        # Front face of Main Instrument Panel at s = 2.74 m (Z = 3.62 m)
        return s_to_y(2.74) + (z - 3.62) * math.tan(abs(mip_tilt))

    # =========================================================================
    # 1. WATERTIGHT Curved Interior Cockpit Shell Liner (inset -0.072 m from exterior skin!)
    #    Uses the EXACT SAME 6-pane Boolean cutter as A320_Fuselage so all 6 window openings
    #    align to the millimeter with ZERO gaps and ZERO blocking triangles!
    # =========================================================================
    bm_shell = bmesh.new()

    liner_s = [1.82, 2.02, 2.25, 2.52, 2.82, 3.14, 3.50, 3.88, 4.28, 4.65]
    N_L = 48
    rings = []
    for s in liner_s:
        rx, z_top, z_bot, _ = fuselage_profile(s)
        zc = 0.5 * (z_top + z_bot)
        rz = 0.5 * (z_top - z_bot)
        rx_in = max(0.35, rx - 0.072)
        rz_in = max(0.35, rz - 0.072)
        y = s_to_y(s)
        ring = []
        # Full closed elliptical tube (strictly manifold -> 100% clean EXACT Boolean!)
        for j in range(N_L):
            ang = 2.0 * math.pi * j / N_L
            px = rx_in * math.cos(ang)
            pz = zc + rz_in * math.sin(ang)
            ring.append(bm_shell.verts.new((px, y, pz)))
        rings.append(ring)

    for i in range(len(rings) - 1):
        for j in range(N_L):
            jn = (j + 1) % N_L
            try:
                bm_shell.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][jn], rings[i][jn]))
            except ValueError:
                pass

    # Watertight aft cockpit bulkhead + forward nose footwell bulkhead
    try:
        bm_shell.faces.new(rings[-1])
        bm_shell.faces.new(list(reversed(rings[0])))
    except ValueError:
        pass

    shell_liner_obj = create_mesh_object("A320_Cockpit_ShellLiner", bm_shell, col, mats["cockpit_grey"], smooth=True, sharp_angle=38)

    # Boolean-cut the EXACT 6 A320neo cockpit windows cleanly out of the interior shell liner!
    shell_liner_obj.data.materials.append(mats["raccoon_black"])
    cutter_in = _build_window_cutter_object(col, mats["raccoon_black"])
    mod_in = shell_liner_obj.modifiers.new(name="CutInteriorWindows", type='BOOLEAN')
    mod_in.operation = 'DIFFERENCE'
    mod_in.solver = 'EXACT'
    mod_in.object = cutter_in

    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_in = shell_liner_obj.evaluated_get(depsgraph)
    mesh_in = bpy.data.meshes.new_from_object(eval_in, preserve_all_data_layers=True, depsgraph=depsgraph)

    bm_in_clean = bmesh.new()
    bm_in_clean.from_mesh(mesh_in)
    bmesh.ops.delete(bm_in_clean, geom=[f for f in bm_in_clean.faces if f.material_index != 0], context='FACES')
    # Flip normals INWARD so interior shell faces the pilots cleanly!
    for f in bm_in_clean.faces:
        f.normal_flip()
    bm_in_clean.normal_update()
    bm_in_clean.to_mesh(mesh_in)
    bm_in_clean.free()

    shell_liner_obj.modifiers.remove(mod_in)
    old_m = shell_liner_obj.data
    shell_liner_obj.data = mesh_in
    if len(shell_liner_obj.data.materials) > 1:
        shell_liner_obj.data.materials.pop(index=1)
    bpy.data.meshes.remove(old_m)
    bpy.data.objects.remove(cutter_in, do_unlink=True)
    static_objs.append(shell_liner_obj)

    # Interior Structural Floor, Side Consoles, Center Pedestal Body & Cockpit Door
    bm_struct = bmesh.new()
    _add_box(bm_struct, (0.0, s_to_y(3.38), z_floor - 0.02), (2.55, 2.55, 0.05))
    # Lower Under-Dash Apron tucked cleanly FORWARD of the MIP (s=2.36 m)
    _add_box(bm_struct, (0.0, s_to_y(2.36), 3.46), (2.00, 0.24, 0.60))

    # Contoured Side Consoles extending snugly into the curved fuselage side walls
    for side in (-1, 1):
        _add_box(bm_struct, (side * 1.14, s_to_y(3.52), 3.42), (0.48, 1.52, 0.48), bevel_amt=0.015)
        _add_box(bm_struct, (side * 1.12, s_to_y(3.54), 3.69), (0.46, 1.46, 0.048), bevel_amt=0.012)
        _add_box(bm_struct, (side * 0.98, s_to_y(2.90), 3.74), (0.30, 0.48, 0.16), (math.radians(-6), 0, side * math.radians(-20)), bevel_amt=0.012)

    # Center Pedestal structural body (beveled Airbus blue-grey console)
    _add_box(bm_struct, (0.0, s_to_y(3.46), 3.38), (0.60, 1.48, 0.44), bevel_amt=0.016)
    _add_box(bm_struct, (0.0, s_to_y(2.90), 3.48), (0.58, 0.48, 0.32), (math.radians(-16), 0, 0), bevel_amt=0.014)

    # Cockpit Door frame on aft bulkhead
    _add_box(bm_struct, (0.0, s_to_y(4.56), 4.08), (0.78, 0.05, 1.76), bevel_amt=0.01)
    static_objs.append(create_mesh_object("A320_Cockpit_Shell", bm_struct, col, mats["cockpit_grey"], smooth=True, sharp_angle=38))

    # =========================================================================
    # 2. SLEEK LOW-PROFILE AIRBUS GLARESHIELD + DOWNWARD-SLOPED FRONT COAMING!
    #    Designed to exact real A320 over-the-nose downward visibility (-14 deg!)
    #    so Captain clearly sees the entire Runway 27 + PAPI lights on 3° approach & flare!
    # =========================================================================
    bm_char = bmesh.new()

    # 2a. Sleek Forward Dash Shelf sloping cleanly DOWNWARD to meet lower windshield sill (Z = 3.96 m)!
    coam_rings = []
    for k in range(17):
        t = (k / 16.0) * 2.0 - 1.0  # -1 (port) .. +1 (starboard)
        sd = -1 if t < 0 else +1
        at = abs(t)
        # Follow exact bottom sill curve from center (s=2.03, Z=4.01) to side (s=3.55, Z=3.97)
        if at <= 0.55:
            f = at / 0.55
            s_front = 2.02 + f * (2.44 - 2.02)
            p_sill = nose_surf_by_s_x(s_front, t / 0.55 * 1.00) if at < 0.08 else nose_surf_by_s_z(s_front, 3.99, sd)
        else:
            f = (at - 0.55) / 0.45
            s_front = 2.44 + f * (3.60 - 2.44)
            p_sill = nose_surf_by_s_z(s_front, 3.98, sd)
        n_s = nose_outward_normal(p_sill)
        p_outer_top = p_sill - n_s * 0.045 - Vector((0, 0, 0.025))
        s_back = max(2.68, s_front + 0.36)
        p_back_top = Vector((p_outer_top.x * 0.86, s_to_y(s_back), 3.985 - 0.045 * at))
        p_back_bot = p_back_top - Vector((0, 0, 0.22))
        p_outer_bot = p_outer_top - Vector((0, 0, 0.22))
        coam_rings.append([bm_char.verts.new(p) for p in (p_outer_top, p_back_top, p_back_bot, p_outer_bot)])

    for i in range(len(coam_rings) - 1):
        for j in range(4):
            jn = (j + 1) % 4
            bm_char.faces.new((coam_rings[i][j], coam_rings[i + 1][j], coam_rings[i + 1][jn], coam_rings[i][jn]))

    # 2b. Sleek Curved Airbus Glareshield Brow (Z_top = 4.008 m -> 15+ deg clear over-nose runway view!)
    glare_rings = []
    for k in range(13):
        t = (k / 12.0) * 2.0 - 1.0
        gx = t * 1.08
        s_aft = 2.77 + 0.13 * (t * t)
        s_fwd = 2.40 + 0.16 * (t * t)
        z_top = 4.008 - 0.026 * (t * t)
        pts = [
            Vector((gx, s_to_y(s_fwd),        z_top - 0.028)),
            Vector((gx, s_to_y(s_aft - 0.06), z_top + 0.002)),
            Vector((gx, s_to_y(s_aft),        z_top - 0.006)),
            Vector((gx, s_to_y(s_aft + 0.012),z_top - 0.024)),
            Vector((gx, s_to_y(s_aft - 0.02), z_top - 0.038)),
            Vector((gx, s_to_y(s_fwd),        z_top - 0.044)),
        ]
        glare_rings.append([bm_char.verts.new(p) for p in pts])

    for i in range(len(glare_rings) - 1):
        for j in range(6):
            jn = (j + 1) % 6
            bm_char.faces.new((glare_rings[i][j], glare_rings[i + 1][j], glare_rings[i + 1][jn], glare_rings[i][jn]))
    bm_char.faces.new(list(reversed(glare_rings[0])))
    bm_char.faces.new(glare_rings[-1])

    # FCU Recessed Structural Housing right under the curved glareshield overhang
    _add_box(bm_char, (0.0, s_to_y(2.69), 3.925), (1.66, 0.17, 0.125), bevel_amt=0.008)

    # 2c. Exact 1:1 Aligned 3D FCU & EFIS Rotary Knobs (Z = 3.904 m!)
    for kx, rad in [
        (-0.62, 0.017), (-0.50, 0.014), (-0.42, 0.014),
        (-0.26, 0.018), (-0.09, 0.018), (+0.09, 0.018), (+0.26, 0.018),
        (+0.42, 0.014), (+0.50, 0.014), (+0.62, 0.017),
    ]:
        _add_cyl(bm_char, Vector((kx, s_to_y(2.775), 3.904)), Vector((kx, s_to_y(2.818), 3.904)), rad, rad * 0.86, segs=16)

    # 2d. Iconic Airbus Deep Chamfered Display Bezels (4-sided hollow picture frames around each LCD!)
    sin_t = math.sin(abs(mip_tilt))
    cos_t = math.cos(abs(mip_tilt))
    screen_coords = [
        (-0.62, 3.72, 0.196, 0.196),  # Capt PFD
        (-0.38, 3.72, 0.196, 0.196),  # Capt ND
        ( 0.00, 3.77, 0.188, 0.188),  # Upper ECAM (E/WD)
        ( 0.00, 3.54, 0.188, 0.188),  # Lower ECAM (SD)
        (+0.38, 3.72, 0.196, 0.196),  # FO ND
        (+0.62, 3.72, 0.196, 0.196),  # FO PFD
    ]
    for (sx, sz, sw, sh) in screen_coords:
        bw = 0.014
        for (ox, oz, dx, dz) in [
            (0, +(sh * 0.5 + bw * 0.5), sw + 2 * bw, bw),
            (0, -(sh * 0.5 + bw * 0.5), sw + 2 * bw, bw),
            (-(sw * 0.5 + bw * 0.5), 0, bw, sh),
            (+(sw * 0.5 + bw * 0.5), 0, bw, sh),
        ]:
            cz = sz + oz * cos_t
            cy = mip_y(sz) + oz * sin_t - 0.012
            _add_box(bm_char, (sx + ox, cy, cz), (dx, 0.022, dz), (mip_tilt, 0, 0), bevel_amt=0.003)

    # 2e. Iconic Airbus Retractable Sliding Captain & FO Tray Tables tucked right under PFD/ND!
    for side in (-1, 1):
        _add_box(bm_char, (side * 0.50, s_to_y(2.83), 3.34), (0.44, 0.24, 0.032), (math.radians(-4), 0, 0), bevel_amt=0.008)

    # 2f. Standby Magnetic Compass tucked neatly near upper center post + Pillar Grab Handles!
    _add_box(bm_char, (0.0, s_to_y(2.86), 4.57), (0.088, 0.088, 0.078), bevel_amt=0.01)
    _add_cyl(bm_char, Vector((0.0, s_to_y(2.74), 4.59)), Vector((0.0, s_to_y(2.85), 4.59)), 0.011, 0.011, segs=10)
    for side in (-1, 1):
        p_b = nose_surf_by_s_z(2.56, 4.10, side)
        p_t = nose_surf_by_s_z(3.04, 4.55, side)
        n_m = nose_outward_normal(0.5 * (p_b + p_t))
        _add_cyl(bm_char, p_b - n_m * 0.11, p_t - n_m * 0.11, 0.012, 0.012, segs=10)

    # 2g. Sculpted Throttle Quadrant Side Gates + Pitch Trim Wheels + Steering Tiller + Rudder Pedals!
    for side in (-1, 1):
        _add_box(bm_char, (side * 0.135, s_to_y(3.38), 3.64), (0.025, 0.36, 0.11), bevel_amt=0.008)
        _add_cyl(
            bm_char,
            Vector((side * 0.312, s_to_y(3.38), 3.50)),
            Vector((side * 0.352, s_to_y(3.38), 3.50)),
            0.20, 0.20, segs=28
        )
        for px in (-0.13, +0.13):
            _add_box(bm_char, (side * 0.48 + px, s_to_y(2.68), 3.26), (0.095, 0.026, 0.15), (math.radians(18), 0, 0), bevel_amt=0.004)
        _add_box(bm_char, (side * 0.96, s_to_y(3.68), 3.75), (0.14, 0.40, 0.045), bevel_amt=0.012)

    _add_cyl(bm_char, Vector((-1.04, s_to_y(3.08), 3.72)), Vector((-1.04, s_to_y(3.08), 3.80)), 0.020, 0.020, segs=12)
    _add_box(bm_char, (-1.04, s_to_y(3.08), 3.81), (0.048, 0.13, 0.030), (0, 0, math.radians(16)), bevel_amt=0.008)

    static_objs.append(create_mesh_object("A320_Cockpit_Glareshield_Details", bm_char, col, mats["cockpit_charcoal"], smooth=True, sharp_angle=36))

    # =========================================================================
    # 3. 2K TEXTURED MIP FASCIA, FCU FACE, ANGLED PEDESTAL & OVERHEAD PANEL!
    # =========================================================================
    # 3a. 2K Textured Main Instrument Panel Front Face (X = -0.94..+0.94 m, Z = 3.32..3.92 m)!
    bm_mip = bmesh.new()
    uv_mip = bm_mip.loops.layers.uv.new("UVMap")
    _add_uv_quad(
        bm_mip, uv_mip,
        Vector((-0.94, mip_y(3.32) - 0.004, 3.32)),
        Vector((+0.94, mip_y(3.32) - 0.004, 3.32)),
        Vector((+0.94, mip_y(3.92) - 0.004, 3.92)),
        Vector((-0.94, mip_y(3.92) - 0.004, 3.92)),
    )
    static_objs.append(create_mesh_object("A320_Cockpit_MIP_Face", bm_mip, col, mats["cockpit_mip"], smooth=False))

    # 3b. FCU Front Face (X = -0.82..+0.82 m, Z = 3.87..3.99 m)
    bm_fcu = bmesh.new()
    uv_fcu = bm_fcu.loops.layers.uv.new("UVMap")
    y_fcu = s_to_y(2.776)
    _add_uv_quad(
        bm_fcu, uv_fcu,
        Vector((-0.82, y_fcu, 3.87)),
        Vector((+0.82, y_fcu, 3.87)),
        Vector((+0.82, y_fcu, 3.99)),
        Vector((-0.82, y_fcu, 3.99)),
    )
    static_objs.append(create_mesh_object("A320_Cockpit_FCU_Face", bm_fcu, col, mats["cockpit_fcu"], smooth=False))

    # 3c. Angled Airbus Overhead Panel tucked 100% INSIDE the redesigned curved cockpit roof!
    bm_ovh = bmesh.new()
    _add_box(bm_ovh, (0.0, s_to_y(3.84), 4.94), (0.74, 0.86, 0.046), (math.radians(-20.0), 0, 0), bevel_amt=0.01)
    bm_ovh_face = bmesh.new()
    uv_ovh_f = bm_ovh_face.loops.layers.uv.new("UVMap")
    _add_uv_quad(
        bm_ovh_face, uv_ovh_f,
        Vector((-0.36, s_to_y(3.43), 4.76)),
        Vector((+0.36, s_to_y(3.43), 4.76)),
        Vector((+0.36, s_to_y(4.24), 5.06)),
        Vector((-0.36, s_to_y(4.24), 5.06)),
    )
    static_objs.append(create_mesh_object("A320_Cockpit_Overhead_Box", bm_ovh, col, mats["cockpit_grey"], smooth=True, sharp_angle=38))
    static_objs.append(create_mesh_object("A320_Cockpit_Overhead_Face", bm_ovh_face, col, mats["cockpit_overhead"], smooth=False))

    # 3d. Sculpted Two-Slope Center Pedestal Top Deck
    bm_ped = bmesh.new()
    uv_ped = bm_ped.loops.layers.uv.new("UVMap")
    v_bl = bm_ped.verts.new(Vector((-0.29, s_to_y(4.14), 3.605)))
    v_br = bm_ped.verts.new(Vector((+0.29, s_to_y(4.14), 3.605)))
    v_ml = bm_ped.verts.new(Vector((-0.29, s_to_y(3.22), 3.610)))
    v_mr = bm_ped.verts.new(Vector((+0.29, s_to_y(3.22), 3.610)))
    v_tl = bm_ped.verts.new(Vector((-0.29, s_to_y(2.74), 3.725)))
    v_tr = bm_ped.verts.new(Vector((+0.29, s_to_y(2.74), 3.725)))

    f_aft = bm_ped.faces.new((v_bl, v_br, v_mr, v_ml))
    f_aft.loops[0][uv_ped].uv = (0.0, 0.0)
    f_aft.loops[1][uv_ped].uv = (1.0, 0.0)
    f_aft.loops[2][uv_ped].uv = (1.0, 0.54)
    f_aft.loops[3][uv_ped].uv = (0.0, 0.54)

    f_fwd = bm_ped.faces.new((v_ml, v_mr, v_tr, v_tl))
    f_fwd.loops[0][uv_ped].uv = (0.0, 0.54)
    f_fwd.loops[1][uv_ped].uv = (1.0, 0.54)
    f_fwd.loops[2][uv_ped].uv = (1.0, 1.0)
    f_fwd.loops[3][uv_ped].uv = (0.0, 1.0)
    static_objs.append(create_mesh_object("A320_Cockpit_Pedestal_Face", bm_ped, col, mats["cockpit_pedestal"], smooth=False))

    # =========================================================================
    # 4. 6 LIVE FLUSH-MOUNTED UV-Mapped 3D Cockpit LCD Screens (PFD, ND, ECAM, SD!)
    # =========================================================================
    def make_screen_obj(name, screens_list, mat):
        bm_s = bmesh.new()
        uv_s = bm_s.loops.layers.uv.new("UVMap")
        for (sx, sz, sw, sh) in screens_list:
            hw, hh = sw * 0.5, sh * 0.5
            y_ctr = mip_y(sz) - 0.011
            dz = hh * cos_t
            dy = hh * sin_t
            _add_uv_quad(
                bm_s, uv_s,
                Vector((sx - hw, y_ctr - dy, sz - dz)),
                Vector((sx + hw, y_ctr - dy, sz - dz)),
                Vector((sx + hw, y_ctr + dy, sz + dz)),
                Vector((sx - hw, y_ctr + dy, sz + dz)),
            )
        return create_mesh_object(name, bm_s, col, mat, smooth=False)

    static_objs.append(make_screen_obj("A320_Cockpit_Screen_PFD",  [(-0.62, 3.72, 0.194, 0.194), (+0.62, 3.72, 0.194, 0.194)], mats["screen_pfd"]))
    static_objs.append(make_screen_obj("A320_Cockpit_Screen_ND",   [(-0.38, 3.72, 0.194, 0.194), (+0.38, 3.72, 0.194, 0.194)], mats["screen_nd"]))
    static_objs.append(make_screen_obj("A320_Cockpit_Screen_ECAM", [( 0.00, 3.77, 0.186, 0.186)], mats["screen_ecam"]))
    static_objs.append(make_screen_obj("A320_Cockpit_Screen_SD",   [( 0.00, 3.54, 0.186, 0.186)], mats["screen_sd"]))

    # =========================================================================
    # 5. Sculpted Airbus Sheepskin Captain & First Officer Seats
    # =========================================================================
    bm_seat = bmesh.new()
    for side in (-1, 1):
        sx = side * 0.48
        _add_box(bm_seat, (sx, s_to_y(3.74), 3.32), (0.26, 0.32, 0.30), bevel_amt=0.015)
        _add_box(bm_seat, (sx, s_to_y(3.64), 3.50), (0.46, 0.48, 0.10), bevel_amt=0.025)
        _add_box(bm_seat, (sx, s_to_y(3.92), 3.90), (0.44, 0.11, 0.68), (math.radians(10), 0, 0), bevel_amt=0.028)
        _add_box(bm_seat, (sx, s_to_y(3.98), 4.32), (0.28, 0.085, 0.18), (math.radians(8), 0, 0), bevel_amt=0.022)
        for ax in (-0.24, +0.24):
            _add_box(bm_seat, (sx + ax, s_to_y(3.68), 3.72), (0.055, 0.38, 0.05), bevel_amt=0.012)
    static_objs.append(create_mesh_object("A320_Cockpit_Seats", bm_seat, col, mats["cockpit_seat"], smooth=True, sharp_angle=42))

    # =========================================================================
    # 6. 6 RIGGED ANIMATED COCKPIT CONTROLS (Beveled & Realistic!)
    # =========================================================================
    rig_parts = {}

    for side, tag in [(-1, "L"), (+1, "R")]:
        piv = Vector((side * 0.96, s_to_y(3.34), 3.72))
        bm_st = bmesh.new()
        _add_cyl(bm_st, piv, piv + Vector((0, 0, 0.055)), 0.050, 0.028, segs=16)
        _add_cyl(bm_st, piv + Vector((0, 0, 0.045)), piv + Vector((0, -0.02, 0.195)), 0.020, 0.025, segs=16)
        _add_box(bm_st, piv + Vector((0, -0.022, 0.188)), (0.048, 0.058, 0.042), (math.radians(-10), 0, 0), bevel_amt=0.010)
        _add_cyl(bm_st, piv + Vector((-side * 0.018, -0.022, 0.205)), piv + Vector((-side * 0.018, -0.022, 0.218)), 0.008, 0.008, segs=10)
        stick_obj = create_mesh_object(f"A320_Cockpit_Sidestick_{tag}", bm_st, col, mats["cockpit_charcoal"], smooth=True, sharp_angle=38)
        rig_parts[f"sidestick_{tag}"] = (stick_obj, piv)

    thr_piv = Vector((0.0, s_to_y(3.40), 3.59))
    bm_thr = bmesh.new()
    for sx in (-0.052, +0.052):
        _add_cyl(bm_thr, thr_piv + Vector((sx, 0, 0)), thr_piv + Vector((sx, 0.04, 0.165)), 0.012, 0.011, segs=14)
        _add_box(bm_thr, thr_piv + Vector((sx, 0.042, 0.175)), (0.082, 0.052, 0.040), bevel_amt=0.009)
        _add_box(bm_thr, thr_piv + Vector((sx, 0.078, 0.140)), (0.064, 0.016, 0.044), bevel_amt=0.004)
    thr_obj = create_mesh_object("A320_Cockpit_ThrottleLevers", bm_thr, col, mats["cockpit_charcoal"], smooth=True, sharp_angle=38)
    rig_parts["throttle"] = (thr_obj, thr_piv)

    sp_piv = Vector((-0.18, s_to_y(3.66), 3.61))
    bm_sp = bmesh.new()
    _add_cyl(bm_sp, sp_piv, sp_piv + Vector((0, 0.02, 0.11)), 0.008, 0.008, segs=12)
    _add_box(bm_sp, sp_piv + Vector((0, 0.02, 0.12)), (0.046, 0.040, 0.020), bevel_amt=0.004)
    sp_obj = create_mesh_object("A320_Cockpit_SpeedbrakeLever", bm_sp, col, mats["wizz_white"], smooth=True, sharp_angle=38)
    rig_parts["speedbrake"] = (sp_obj, sp_piv)

    fl_piv = Vector((+0.18, s_to_y(3.66), 3.61))
    bm_fl = bmesh.new()
    _add_cyl(bm_fl, fl_piv, fl_piv + Vector((0, 0.02, 0.11)), 0.008, 0.008, segs=12)
    _add_box(bm_fl, fl_piv + Vector((0, 0.02, 0.12)), (0.052, 0.036, 0.016), bevel_amt=0.004)
    fl_obj = create_mesh_object("A320_Cockpit_FlapsLever", bm_fl, col, mats["wizz_white"], smooth=True, sharp_angle=38)
    rig_parts["flaps"] = (fl_obj, fl_piv)

    gr_piv = Vector((+0.175, mip_y(3.55), 3.55))
    bm_gr = bmesh.new()
    _add_cyl(bm_gr, gr_piv, gr_piv + Vector((0, -0.075, -0.045)), 0.007, 0.007, segs=12)
    _add_cyl(bm_gr, gr_piv + Vector((-0.016, -0.080, -0.048)), gr_piv + Vector((+0.016, -0.080, -0.048)), 0.024, 0.024, segs=18)
    gr_obj = create_mesh_object("A320_Cockpit_GearLever", bm_gr, col, mats["wizz_white"], smooth=True)
    rig_parts["gear_lever"] = (gr_obj, gr_piv)

    return static_objs, rig_parts
