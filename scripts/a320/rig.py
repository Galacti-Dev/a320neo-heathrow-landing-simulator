"""
Game-Ready Armature Rig, Smooth Wing-Flex Skinning, and Pre-Keyframed Mechanical
Animation Actions for Airbus A320neo Wizz Air (Blender + glTF/Three.js ready!).

All bones use clean Euler XYZ rotations and simple hierarchy without exotic
Blender-only constraints, guaranteeing 1:1 fidelity when exported to `.glb`!
"""

import math
import bpy
from mathutils import Vector, Euler
from .constants import wing_surface_point, s_to_y, link_object


def _add_bone(edit_bones, name, head, tail, parent=None, use_connect=False, roll=0.0):
    b = edit_bones.new(name)
    b.head = Vector(head)
    b.tail = Vector(tail)
    if (b.tail - b.head).length < 0.01:
        b.tail = b.head + Vector((0, 0, 0.25))
    b.roll = roll
    if parent is not None:
        b.parent = parent
        b.use_connect = use_connect
    return b


def _parent_object_to_bone(obj, arm_obj, bone_name):
    """Parents an object cleanly to a specific Armature bone preserving world transform."""
    obj.parent = arm_obj
    obj.parent_type = 'BONE'
    obj.parent_bone = bone_name
    # Preserve exact world placement!
    bone = arm_obj.data.bones[bone_name]
    # In Blender, BONE parenting positions child relative to bone TAIL in bone space.
    # Setting matrix_parent_inverse = (arm_obj.matrix_world @ bone_tail_matrix).inverted()
    # keeps obj in its exact world space location!
    bone_mat_world = arm_obj.matrix_world @ bone.matrix_local
    # Offset to tail along bone's local +Y axis (length of bone)
    tail_offset = Vector((0.0, bone.length, 0.0))
    from mathutils import Matrix
    tail_mat = bone_mat_world @ Matrix.Translation(tail_offset)
    obj.matrix_parent_inverse = tail_mat.inverted()


def _skin_wing_mesh_to_bones(obj, arm_obj, side, tag):
    """
    Smoothly skins the continuous wingbox / wing cove mesh across the 4 spanwise
    wing flex bones (`Wing_{tag}_01..04`) using smooth cosine-interpolated blend weights!
    """
    obj.parent = arm_obj
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm_obj

    bone_names = [f"Wing_{tag}_01", f"Wing_{tag}_02", f"Wing_{tag}_03", f"Wing_{tag}_04"]
    vgroups = [obj.vertex_groups.new(name=bn) for bn in bone_names]
    # Spanwise control centers for each bone (|X| meters)
    centers = [2.2, 6.2, 10.6, 15.0]
    mesh = obj.data

    for v in mesh.vertices:
        ax = abs(v.co.x)
        if ax <= centers[0]:
            vgroups[0].add([v.index], 1.0, 'REPLACE')
        elif ax >= centers[-1]:
            vgroups[-1].add([v.index], 1.0, 'REPLACE')
        else:
            # Find surrounding pair of span centers and smoothstep blend!
            for i in range(len(centers) - 1):
                if centers[i] <= ax <= centers[i + 1]:
                    t = (ax - centers[i]) / (centers[i + 1] - centers[i])
                    # Smooth cubic blend
                    w1 = t * t * (3.0 - 2.0 * t)
                    w0 = 1.0 - w1
                    vgroups[i].add([v.index], w0, 'REPLACE')
                    vgroups[i + 1].add([v.index], w1, 'REPLACE')
                    break


def build_rig_and_animations(col, airframe_objs, tail_info, wings_data, eng_data, nlg_data, mlg_data, cockpit_rig=None):
    """
    Creates the master `A320neo_Rig` Armature, parents/skins every single mesh
    to its exact mechanical bone, and creates 9 ready-to-use game animation Actions!
    """
    arm_data = bpy.data.armatures.new("A320neo_RigData")
    arm_obj = bpy.data.objects.new("A320neo_Rig", arm_data)
    link_object(arm_obj, col)
    arm_obj.show_in_front = True

    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones

    # 1. Root & Fuselage
    b_root = _add_bone(eb, "Root", (0, 0, 0), (0, 2.0, 0))
    b_fuse = _add_bone(eb, "Fuselage", (0, 0, 3.67), (0, 4.0, 3.67), parent=b_root)

    # 2. Empennage (Rudder, Trimmable Horizontal Stabilizer, Elevators)
    rud_bot, rud_top = tail_info["rudder_hinge"]
    b_rudder = _add_bone(eb, "Rudder", rud_bot, rud_top, parent=b_fuse)

    ths_piv = tail_info["hstab_hinges"]["ths_pivot"]
    # Bone aligned along +X so local Y rotation pitches the entire THS!
    b_ths = _add_bone(eb, "HStab_Trim", ths_piv, ths_piv + Vector((1.5, 0, 0)), parent=b_fuse)

    el_l0, el_l1 = tail_info["hstab_hinges"]["elev_l"]
    el_r0, el_r1 = tail_info["hstab_hinges"]["elev_r"]
    b_elev_l = _add_bone(eb, "Elevator_L", el_l0, el_l1, parent=b_ths)
    b_elev_r = _add_bone(eb, "Elevator_R", el_r0, el_r1, parent=b_ths)

    # 3. Wings (4-bone flex chain per wing + Flaps, Slats, 5 Spoilers, Aileron, Engine Fan & Reverser!)
    wing_span_joints = [1.85, 6.00, 10.00, 13.60, 17.00]
    wing_bones = {"L": [], "R": []}

    for side, tag in [(-1, "L"), (+1, "R")]:
        wd = wings_data[tag]
        ed = eng_data[tag]
        prev_b = b_fuse
        w_chain = []
        for idx in range(4):
            xa = wing_span_joints[idx]
            xb = wing_span_joints[idx + 1]
            pa = wing_surface_point(side, xa, 0.35, True).lerp(wing_surface_point(side, xa, 0.35, False), 0.5)
            pb = wing_surface_point(side, xb, 0.35, True).lerp(wing_surface_point(side, xb, 0.35, False), 0.5)
            wb = _add_bone(eb, f"Wing_{tag}_0{idx + 1}", pa, pb, parent=prev_b, use_connect=(idx > 0))
            w_chain.append(wb)
            prev_b = wb
        wing_bones[tag] = w_chain

        def span_bone_for_x(ax):
            if ax < 6.0:
                return w_chain[0]
            elif ax < 10.2:
                return w_chain[1]
            elif ax < 14.0:
                return w_chain[2]
            return w_chain[3]

        # Flaps (bone along swept hinge line from inboard -> outboard)
        _, fi_h0, fi_h1 = wd["flap_in"]
        _, fo_h0, fo_h1 = wd["flap_out"]
        _add_bone(eb, f"Flap_Inboard_{tag}", fi_h0, fi_h1, parent=w_chain[0])
        _add_bone(eb, f"Flap_Outboard_{tag}", fo_h0, fo_h1, parent=w_chain[1])

        # Slats (bone along swept leading edge)
        _, si_h0, si_h1 = wd["slat_in"]
        _, so_h0, so_h1 = wd["slat_out"]
        _add_bone(eb, f"Slat_Inboard_{tag}", si_h0, si_h1, parent=w_chain[0])
        _add_bone(eb, f"Slat_Outboard_{tag}", so_h0, so_h1, parent=w_chain[2])

        # 5 Spoilers per wing (each bone EXACTLY along its swept leading edge!)
        for s_idx, (_, sp_h0, sp_h1, xm) in enumerate(wd["spoilers"], start=1):
            _add_bone(eb, f"Spoiler_{s_idx}_{tag}", sp_h0, sp_h1, parent=span_bone_for_x(xm))

        # Aileron
        _, ail_h0, ail_h1 = wd["aileron"]
        _add_bone(eb, f"Aileron_{tag}", ail_h0, ail_h1, parent=w_chain[3])

        # Engine Fan (aligned along +Y engine axis) & Sliding Thrust Reverser Cowl
        fc = ed["fan_center"]
        rc = ed["rev_center"]
        _add_bone(eb, f"Engine_Fan_{tag}", fc, fc + Vector((0, 0.85, 0)), parent=w_chain[0])
        _add_bone(eb, f"ThrustReverser_{tag}", rc, rc + Vector((0, 0.85, 0)), parent=w_chain[0])

    # 4. Nose Landing Gear Kinematic Chain
    n_piv = nlg_data["pivot"]
    n_oleo = nlg_data["oleo_top"]
    n_axle = nlg_data["axle"]
    # Doors aligned along Y axis so local Y rotation opens/closes them cleanly!
    _, ndl_h = nlg_data["door_l"]
    _, ndr_h = nlg_data["door_r"]
    _add_bone(eb, "NLG_Door_L", ndl_h, ndl_h + Vector((0, 0.75, 0)), parent=b_fuse)
    _add_bone(eb, "NLG_Door_R", ndr_h, ndr_h + Vector((0, 0.75, 0)), parent=b_fuse)

    # NLG Strut points downward (-Z); retracting forward rotates around local X!
    b_nlg_strut = _add_bone(eb, "NLG_Strut", n_piv, n_oleo, parent=b_fuse)
    b_nlg_oleo  = _add_bone(eb, "NLG_Oleo", n_oleo, n_axle, parent=b_nlg_strut)
    b_nlg_steer = _add_bone(eb, "NLG_Steer", n_axle + Vector((0, 0, 0.25)), n_axle, parent=b_nlg_oleo)
    # NLG_Wheels aligned along +X axle so local Y rotation rolls the tires!
    _add_bone(eb, "NLG_Wheels", n_axle, n_axle + Vector((0.55, 0, 0)), parent=b_nlg_steer)

    # 5. Main Landing Gear Kinematic Chains (L & R)
    for side, tag in [(-1, "L"), (+1, "R")]:
        md = mlg_data[tag]
        m_piv  = md["pivot"]
        m_oleo = md["oleo_top"]
        m_axle = md["axle"]
        bd_h   = md["bay_door_hinge"]

        # Bay door aligned along Y axis
        _add_bone(eb, f"MLG_BayDoor_{tag}", bd_h, bd_h + Vector((0, 0.90, 0)), parent=b_fuse)
        # Main strut points downward (-Z); retracting INWARD rotates around Y axis!
        b_m_strut = _add_bone(eb, f"MLG_Strut_{tag}", m_piv, m_oleo, parent=b_fuse)
        b_m_oleo  = _add_bone(eb, f"MLG_Oleo_{tag}", m_oleo, m_axle, parent=b_m_strut)
        # MLG_Wheels aligned along +X axle
        _add_bone(eb, f"MLG_Wheels_{tag}", m_axle, m_axle + Vector((0.70, 0, 0)), parent=b_m_oleo)

    # 6. Animated 3D Cockpit Control Bones (Sidesticks, Throttle Levers, Speedbrake, Flaps, Gear Lever!)
    if cockpit_rig:
        # Sidesticks: bone points straight UP (+Z) -> local X pitch, local Z roll!
        for tag in ("L", "R"):
            _, piv = cockpit_rig[f"sidestick_{tag}"]
            _add_bone(eb, f"Cockpit_Sidestick_{tag}", piv, piv + Vector((0, 0, 0.22)), parent=b_fuse)
        # Throttle, Speedbrake, Flaps, Gear levers: bone points along +X -> local Y rotation pivots lever fore/aft!
        for key, bname in [
            ("throttle",   "Cockpit_Throttle"),
            ("speedbrake", "Cockpit_Speedbrake"),
            ("flaps",      "Cockpit_Flaps"),
            ("gear_lever", "Cockpit_GearLever"),
        ]:
            _, piv = cockpit_rig[key]
            _add_bone(eb, bname, piv, piv + Vector((0.14, 0, 0)), parent=b_fuse)

    bpy.ops.object.mode_set(mode='OBJECT')

    # Ensure EVERY pose bone uses XYZ Euler for intuitive game scripting & clean glTF curves!
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = 'XYZ'

    # --- Parent & Skin All Meshes to Armature ---
    for obj in airframe_objs:
        _parent_object_to_bone(obj, arm_obj, "Fuselage")

    _parent_object_to_bone(tail_info["fin"], arm_obj, "Fuselage")
    _parent_object_to_bone(tail_info["rudder"], arm_obj, "Rudder")
    _parent_object_to_bone(tail_info["hstab_l"], arm_obj, "HStab_Trim")
    _parent_object_to_bone(tail_info["hstab_r"], arm_obj, "HStab_Trim")
    _parent_object_to_bone(tail_info["elev_l"], arm_obj, "Elevator_L")
    _parent_object_to_bone(tail_info["elev_r"], arm_obj, "Elevator_R")

    for side, tag in [(-1, "L"), (+1, "R")]:
        wd = wings_data[tag]
        ed = eng_data[tag]

        # Smoothly skin continuous Wingbox and Wing Cove across Wing_01..04!
        _skin_wing_mesh_to_bones(wd["wingbox"], arm_obj, side, tag)
        for fp in wd["fixed_parts"]:
            if "WingCove" in fp.name:
                _skin_wing_mesh_to_bones(fp, arm_obj, side, tag)
            elif "Tip" in fp.name:
                _parent_object_to_bone(fp, arm_obj, f"Wing_{tag}_04")
            else:
                _parent_object_to_bone(fp, arm_obj, f"Wing_{tag}_01")

        # Sharklet & Tip Lights follow Wing_04!
        _parent_object_to_bone(wd["sharklet"], arm_obj, f"Wing_{tag}_04")
        for tl in wd["tip_lights"]:
            _parent_object_to_bone(tl, arm_obj, f"Wing_{tag}_04")

        # Flaps, Slats, Aileron, Spoilers
        _parent_object_to_bone(wd["flap_in"][0], arm_obj, f"Flap_Inboard_{tag}")
        _parent_object_to_bone(wd["flap_out"][0], arm_obj, f"Flap_Outboard_{tag}")
        _parent_object_to_bone(wd["slat_in"][0], arm_obj, f"Slat_Inboard_{tag}")
        _parent_object_to_bone(wd["slat_out"][0], arm_obj, f"Slat_Outboard_{tag}")
        _parent_object_to_bone(wd["aileron"][0], arm_obj, f"Aileron_{tag}")

        for s_idx, (sp_obj, _, _, _) in enumerate(wd["spoilers"], start=1):
            _parent_object_to_bone(sp_obj, arm_obj, f"Spoiler_{s_idx}_{tag}")

        # Flap Canoes follow their local wing span bone!
        for canoe_obj, cx in wd["canoes"]:
            bn = f"Wing_{tag}_01" if cx < 6.0 else (f"Wing_{tag}_02" if cx < 10.2 else f"Wing_{tag}_03")
            _parent_object_to_bone(canoe_obj, arm_obj, bn)

        # Engine fixed structure, sliding reverser cowl, and spinning fan!
        for ef in ed["fixed"]:
            _parent_object_to_bone(ef, arm_obj, f"Wing_{tag}_01")
        _parent_object_to_bone(ed["reverser"], arm_obj, f"ThrustReverser_{tag}")
        for fp in ed["fan_parts"]:
            _parent_object_to_bone(fp, arm_obj, f"Engine_Fan_{tag}")

    # Nose Landing Gear parenting
    for obj in nlg_data["strut"]:
        _parent_object_to_bone(obj, arm_obj, "NLG_Strut")
    for obj in nlg_data["oleo"]:
        _parent_object_to_bone(obj, arm_obj, "NLG_Oleo")
    for obj in nlg_data["steer"]:
        _parent_object_to_bone(obj, arm_obj, "NLG_Steer")
    for obj in nlg_data["wheels"]:
        _parent_object_to_bone(obj, arm_obj, "NLG_Wheels")
    _parent_object_to_bone(nlg_data["door_l"][0], arm_obj, "NLG_Door_L")
    _parent_object_to_bone(nlg_data["door_r"][0], arm_obj, "NLG_Door_R")

    # Main Landing Gear parenting
    for tag in ("L", "R"):
        md = mlg_data[tag]
        for obj in md["strut"]:
            _parent_object_to_bone(obj, arm_obj, f"MLG_Strut_{tag}")
        for obj in md["oleo"]:
            _parent_object_to_bone(obj, arm_obj, f"MLG_Oleo_{tag}")
        for obj in md["wheels"]:
            _parent_object_to_bone(obj, arm_obj, f"MLG_Wheels_{tag}")
        _parent_object_to_bone(md["bay_door"], arm_obj, f"MLG_BayDoor_{tag}")

    # Cockpit animated control meshes parented to their dedicated bones!
    if cockpit_rig:
        for tag in ("L", "R"):
            _parent_object_to_bone(cockpit_rig[f"sidestick_{tag}"][0], arm_obj, f"Cockpit_Sidestick_{tag}")
        for key, bname in [
            ("throttle",   "Cockpit_Throttle"),
            ("speedbrake", "Cockpit_Speedbrake"),
            ("flaps",      "Cockpit_Flaps"),
            ("gear_lever", "Cockpit_GearLever"),
        ]:
            _parent_object_to_bone(cockpit_rig[key][0], arm_obj, bname)

    # --- Build 9 Pre-Keyframed Game Animation Actions! ---
    _create_game_actions(arm_obj)

    # Reset armature to clean neutral rest pose (standing on gear, clean flaps/spoilers)
    reset_pose(arm_obj)
    return arm_obj


def reset_pose(arm_obj):
    for pb in arm_obj.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def _bone_local_axis_for_world_dir(arm_obj, bone_name, world_dir):
    """Returns unit direction vector in a bone's local rest space corresponding to `world_dir`."""
    b = arm_obj.data.bones[bone_name]
    rot3 = b.matrix_local.to_3x3()
    return (rot3.inverted() @ Vector(world_dir)).normalized()


def _local_rot_around_world_axis(arm_obj, bone_name, world_axis, angle_rad):
    """Computes local XYZ Euler rotation for rotating a bone around a world-space axis."""
    from mathutils import Quaternion
    local_axis = _bone_local_axis_for_world_dir(arm_obj, bone_name, world_axis)
    q = Quaternion(local_axis, angle_rad)
    return q.to_euler('XYZ')


def apply_mechanical_pose(arm_obj, flaps=0.0, spoilers=0.0, reversers=0.0,
                          wing_flex=0.0, gear_retract=0.0, oleo_compress=0.0,
                          aileron=0.0, rudder=0.0, elevator=0.0, nose_steer=0.0):
    """
    Applies physically accurate, clean mechanical pose values in [0, 1] (or [-1, 1]):
      - flaps: 0.0 (clean) -> 1.0 (FULL Fowler 40 deg + Slats 22 deg)
      - spoilers: 0.0 (stowed) -> 1.0 (50 deg ground spoiler deployment)
      - reversers: 0.0 (stowed) -> 1.0 (translating cowl open 0.62 m)
      - wing_flex: -0.3 (ground droop) .. +1.0 (high-G upward flight bend ~1.1m tip!)
      - gear_retract: 0.0 (down & locked) -> 1.0 (fully retracted & doors closed)
      - oleo_compress: 0.0 (extended) -> 1.0 (max landing compression)
      - aileron/rudder/elevator/nose_steer: [-1.0, +1.0]
    """
    reset_pose(arm_obj)
    p = arm_obj.pose.bones

    # 1. Wing Flex (distributed smoothly along 4 spanwise bones per wing)
    if abs(wing_flex) > 1e-4:
        # Upward bend on Right wing (+X) is +rotation around +Y (forward);
        # on Left wing (-X) it is -rotation around +Y!
        seg_degs = [1.4, 2.2, 2.8, 2.4]  # progressive realistic cantilever bend!
        for side, tag in [(-1, "L"), (+1, "R")]:
            for idx, deg in enumerate(seg_degs, start=1):
                bn = f"Wing_{tag}_0{idx}"
                # +Y world axis: rotating right wing (+X) by -angle around +Y lifts +X toward +Z?
                # Wait: right-hand rule around +Y: thumb along +Y, fingers curl +Z -> +X!
                # So +angle around +Y moves +Z toward +X (rotates +X DOWN to -Z).
                # Therefore lifting +X UP (+Z) requires NEGATIVE angle around +Y (side=+1 -> -angle; side=-1 -> +angle)!
                ang = -side * math.radians(deg * wing_flex)
                p[bn].rotation_euler = _local_rot_around_world_axis(arm_obj, bn, (0, 1, 0), ang)

    # 2. Flaps & Slats (Fowler slide aft+down + pitch down!)
    if flaps > 1e-4:
        for side, tag in [(-1, "L"), (+1, "R")]:
            # Flap bones point from inboard -> outboard:
            # Right wing (+X): bone +Y points +X (slightly aft) -> right-hand rule around +X curls +Y -> +Z,
            # so aft trailing edge (-Y) going DOWN (-Z) is POSITIVE rotation around bone +Y for side=+1,
            # and NEGATIVE rotation around bone +Y for side=-1!
            for bn, deg_max, aft_slide, drop_z in [
                (f"Flap_Inboard_{tag}",  38.0, 0.52, 0.24),
                (f"Flap_Outboard_{tag}", 36.0, 0.44, 0.20),
            ]:
                p[bn].rotation_euler = Euler((0.0, side * math.radians(deg_max * flaps), 0.0), 'XYZ')
                # Translate aft (-Y world) and slightly down (-Z world) for genuine Fowler slot gap!
                w_disp = Vector((0.0, -aft_slide * flaps, -drop_z * flaps))
                b = arm_obj.data.bones[bn]
                p[bn].location = b.matrix_local.to_3x3().inverted() @ w_disp

            # Slats translate forward (+Y) & down (-Z) and pitch LE down!
            for bn, deg_max, fwd_slide, drop_z in [
                (f"Slat_Inboard_{tag}",  20.0, 0.24, 0.14),
                (f"Slat_Outboard_{tag}", 22.0, 0.22, 0.13),
            ]:
                # Nose-down pitch on LE slat is same sign as flap trailing-edge down!
                p[bn].rotation_euler = Euler((0.0, side * math.radians(deg_max * flaps), 0.0), 'XYZ')
                w_disp = Vector((0.0, +fwd_slide * flaps, -drop_z * flaps))
                b = arm_obj.data.bones[bn]
                p[bn].location = b.matrix_local.to_3x3().inverted() @ w_disp

    # 3. Spoilers / Speedbrakes (5 per wing, hinged on LE -> rotate TE UP!)
    if spoilers > 1e-4:
        for side, tag in [(-1, "L"), (+1, "R")]:
            for s_idx in range(1, 6):
                bn = f"Spoiler_{s_idx}_{tag}"
                # Opposite sign from flap (TE goes UP instead of DOWN!)
                p[bn].rotation_euler = Euler((0.0, -side * math.radians(48.0 * spoilers), 0.0), 'XYZ')

    # 4. Thrust Reverser Translating Cowls
    if reversers > 1e-4:
        for tag in ("L", "R"):
            bn = f"ThrustReverser_{tag}"
            # Bone points along +Y, so sliding aft is -0.62 m in local Y!
            p[bn].location = (0.0, -0.62 * reversers, 0.0)

    # 5. Primary Control Surfaces (Aileron, Rudder, Elevator, Nose Steering)
    if abs(aileron) > 1e-4:
        # Roll right (+aileron): right aileron TE UP (-rot), left aileron TE DOWN (-rot on left bone!)
        p["Aileron_R"].rotation_euler = Euler((0.0, -math.radians(22.0 * aileron), 0.0), 'XYZ')
        p["Aileron_L"].rotation_euler = Euler((0.0, -math.radians(22.0 * aileron), 0.0), 'XYZ')
    if abs(rudder) > 1e-4:
        p["Rudder"].rotation_euler = Euler((0.0, math.radians(26.0 * rudder), 0.0), 'XYZ')
    if abs(elevator) > 1e-4:
        # Pitch up (+elevator): both elevators TE UP
        p["Elevator_R"].rotation_euler = Euler((0.0, -math.radians(22.0 * elevator), 0.0), 'XYZ')
        p["Elevator_L"].rotation_euler = Euler((0.0, +math.radians(22.0 * elevator), 0.0), 'XYZ')
    if abs(nose_steer) > 1e-4:
        p["NLG_Steer"].rotation_euler = Euler((0.0, math.radians(55.0 * nose_steer), 0.0), 'XYZ')

    # 6. Oleo Shock Compression (Touchdown suspension!)
    if oleo_compress > 1e-4:
        # Oleo bones point downward (-Z), so compressing upward (+Z world) is NEGATIVE local Y!
        p["NLG_Oleo"].location = (0.0, -0.26 * oleo_compress, 0.0)
        p["MLG_Oleo_L"].location = (0.0, -0.32 * oleo_compress, 0.0)
        p["MLG_Oleo_R"].location = (0.0, -0.32 * oleo_compress, 0.0)

    # 7. Landing Gear Retraction Sequence (0 = down & locked, 1 = fully stowed & doors closed!)
    if gear_retract > 1e-4:
        # Realistic door timing: bay doors open during mid-cycle (0.0..0.35 open, 0.35..0.75 stay open, 0.75..1.0 close!)
        if gear_retract < 0.25:
            door_open = gear_retract / 0.25
        elif gear_retract < 0.78:
            door_open = 1.0
        else:
            door_open = max(0.0, (1.0 - gear_retract) / 0.22)

        # Strut swing happens between 0.18 and 0.82
        strut_t = max(0.0, min(1.0, (gear_retract - 0.18) / 0.64))
        strut_s = strut_t * strut_t * (3.0 - 2.0 * strut_t)

        # Nose gear swings FORWARD (+Y) around +X axis:
        # Right-hand rule around +X curls +Y -> +Z, so -Z swinging toward +Y is POSITIVE angle around +X!
        p["NLG_Strut"].rotation_euler = _local_rot_around_world_axis(arm_obj, "NLG_Strut", (1, 0, 0), math.radians(92.0 * strut_s))
        # Nose bay doors start hanging open vertically; close inward when gear is fully retracted!
        nlg_door_close = max(0.0, min(1.0, (gear_retract - 0.76) / 0.24))
        p["NLG_Door_L"].rotation_euler = Euler((0.0, +math.radians(90.0 * nlg_door_close), 0.0), 'XYZ')
        p["NLG_Door_R"].rotation_euler = Euler((0.0, -math.radians(90.0 * nlg_door_close), 0.0), 'XYZ')

        # Main gear swings INWARD into center belly wheel well around +Y axis!
        # By right-hand rule around +Y: thumb +Y, fingers curl +Z -> +X, so -Z curls toward -X!
        # Right leg (+X, side=+1) swinging INWARD (-X) -> POSITIVE angle (+86 deg) around +Y!
        # Left leg (-X, side=-1) swinging INWARD (+X) -> NEGATIVE angle (-86 deg) around +Y!
        for side, tag in [(-1, "L"), (+1, "R")]:
            bn = f"MLG_Strut_{tag}"
            p[bn].rotation_euler = _local_rot_around_world_axis(arm_obj, bn, (0, 1, 0), +side * math.radians(86.0 * strut_s))
            # Main bay doors start closed flush (0 deg), swing downward ~85 deg while gear moves!
            p[f"MLG_BayDoor_{tag}"].rotation_euler = Euler((0.0, side * math.radians(85.0 * door_open), 0.0), 'XYZ')

    bpy.context.view_layer.update()


def _create_game_actions(arm_obj):
    """Creates 9 clean, reusable, glTF-exportable Animation Actions for the game engine."""
    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()

    def record_action(name, keyframes):
        """keyframes: list of (frame, kwargs_dict_for_apply_mechanical_pose, extra_bone_fn)"""
        act = bpy.data.actions.new(name=name)
        act.use_fake_user = True
        arm_obj.animation_data.action = act

        # Track which bones are touched across all keyframes
        touched = set()
        for frame, kw, extra_fn in keyframes:
            bpy.context.scene.frame_set(frame)
            apply_mechanical_pose(arm_obj, **kw)
            if extra_fn:
                extra_fn(arm_obj, frame)
            for pb in arm_obj.pose.bones:
                if (pb.location.length > 1e-5 or
                    abs(pb.rotation_euler.x) > 1e-5 or
                    abs(pb.rotation_euler.y) > 1e-5 or
                    abs(pb.rotation_euler.z) > 1e-5):
                    touched.add(pb.name)

        # Insert clean keyframes for all touched bones at every keyframe
        for frame, kw, extra_fn in keyframes:
            bpy.context.scene.frame_set(frame)
            apply_mechanical_pose(arm_obj, **kw)
            if extra_fn:
                extra_fn(arm_obj, frame)
            for bname in touched:
                pb = arm_obj.pose.bones[bname]
                pb.keyframe_insert(data_path="location", frame=frame)
                pb.keyframe_insert(data_path="rotation_euler", frame=frame)

        # Push onto NLA track (muted) so glTF 2.0 automatically exports EVERY single Action!
        trk = arm_obj.animation_data.nla_tracks.new()
        trk.name = name
        strip = trk.strips.new(name, int(keyframes[0][0]), act)
        trk.mute = True

    # 1. Gear_Deploy_Retract (0 -> retracted & doors closed)
    record_action("Gear_Deploy_Retract", [
        (1,  {"gear_retract": 0.00}, None),
        (15, {"gear_retract": 0.25}, None),
        (45, {"gear_retract": 0.78}, None),
        (60, {"gear_retract": 1.00}, None),
    ])

    # 2. Flaps_Slats_Full (Clean -> Flaps 1 -> 2 -> 3 -> FULL)
    record_action("Flaps_Slats_Full", [
        (1,  {"flaps": 0.00}, None),
        (20, {"flaps": 0.35}, None),
        (40, {"flaps": 0.70}, None),
        (60, {"flaps": 1.00}, None),
    ])

    # 3. Spoilers_Deploy (Stowed -> Flight -> Ground 50 deg)
    record_action("Spoilers_Deploy", [
        (1,  {"spoilers": 0.00}, None),
        (15, {"spoilers": 0.55}, None),
        (30, {"spoilers": 1.00}, None),
    ])

    # 4. Thrust_Reversers (Stowed -> Deployed)
    record_action("Thrust_Reversers", [
        (1,  {"reversers": 0.00}, None),
        (30, {"reversers": 1.00}, None),
    ])

    # 5. Wing_Flex_Flight (Ground droop -> Neutral -> Cruise -> High-G Flex)
    record_action("Wing_Flex_Flight", [
        (1,  {"wing_flex": -0.25}, None),
        (15, {"wing_flex": 0.00}, None),
        (30, {"wing_flex": 0.55}, None),
        (45, {"wing_flex": 1.00}, None),
    ])

    # 6. Touchdown_Compression (Oleo suspension bounce)
    record_action("Touchdown_Compression", [
        (1,  {"oleo_compress": 0.00}, None),
        (12, {"oleo_compress": 0.95}, None),
        (25, {"oleo_compress": 0.35}, None),
        (35, {"oleo_compress": 0.45}, None),
    ])

    # 7. Control_Surfaces_Test (Ailerons, Rudder, Elevators, Nose Steering)
    record_action("Control_Surfaces_Test", [
        (1,  {"aileron": 0.0, "rudder": 0.0, "elevator": 0.0, "nose_steer": 0.0}, None),
        (15, {"aileron": 1.0, "rudder": 1.0, "elevator": 1.0, "nose_steer": 1.0}, None),
        (30, {"aileron": -1.0, "rudder": -1.0, "elevator": -1.0, "nose_steer": -1.0}, None),
        (45, {"aileron": 0.0, "rudder": 0.0, "elevator": 0.0, "nose_steer": 0.0}, None),
    ])

    # 8. Engine_Fan_Spin (360 deg loop)
    def spin_fans(arm, fr):
        ang = math.radians((fr - 1) * (360.0 / 24.0))
        arm.pose.bones["Engine_Fan_L"].rotation_euler = Euler((0.0, ang, 0.0), 'XYZ')
        arm.pose.bones["Engine_Fan_R"].rotation_euler = Euler((0.0, ang, 0.0), 'XYZ')

    record_action("Engine_Fan_Spin", [
        (1,  {}, spin_fans),
        (7,  {}, spin_fans),
        (13, {}, spin_fans),
        (19, {}, spin_fans),
        (25, {}, spin_fans),
    ])

    # 9. Wheels_Spin (360 deg loop for taxi/landing roll)
    def spin_wheels(arm, fr):
        ang = math.radians(-(fr - 1) * (360.0 / 24.0))
        for bn in ("NLG_Wheels", "MLG_Wheels_L", "MLG_Wheels_R"):
            arm.pose.bones[bn].rotation_euler = Euler((0.0, ang, 0.0), 'XYZ')

    record_action("Wheels_Spin", [
        (1,  {}, spin_wheels),
        (7,  {}, spin_wheels),
        (13, {}, spin_wheels),
        (19, {}, spin_wheels),
        (25, {}, spin_wheels),
    ])

    # Clear active action so rest pose is clean
    arm_obj.animation_data.action = None
    bpy.context.scene.frame_set(1)
