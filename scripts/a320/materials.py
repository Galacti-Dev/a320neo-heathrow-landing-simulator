"""
Physically-based Principled BSDF materials for Airbus A320neo Wizz Air.
Designed for both photorealistic Cycles rendering and clean glTF 2.0 export!
"""

import os
import bpy
from .constants import TEX_DIR


def _load_img(filename, colorspace="sRGB"):
    path = os.path.join(TEX_DIR, filename)
    img = bpy.data.images.load(path, check_existing=True)
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    return img


def _new_mat(name):
    if name in bpy.data.materials:
        mat = bpy.data.materials[name]
        mat.node_tree.nodes.clear()
    else:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        mat.node_tree.nodes.clear()
    nt = mat.node_tree
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (500, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (180, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nt, bsdf


def _set_input(bsdf, name, value):
    if name in bsdf.inputs:
        bsdf.inputs[name].default_value = value


def _add_tex_node(nt, filename, colorspace, loc):
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = _load_img(filename, colorspace)
    tex.location = loc
    return tex


def build_all_materials():
    """Creates and returns a dictionary of all PBR materials for the A320neo."""
    mats = {}

    # 1. Fuselage Wizz Air Livery (Clearcoat Gloss Aircraft Paint + TRUE Tangent-Space Normal Map!)
    mat, nt, bsdf = _new_mat("Mat_Fuselage_WizzAir")
    t_alb = _add_tex_node(nt, "fuselage_albedo.png", "sRGB", (-350, 260))
    t_rgh = _add_tex_node(nt, "fuselage_roughness.png", "Non-Color", (-350, 0))
    t_nrm = _add_tex_node(nt, "fuselage_normal.png", "Non-Color", (-350, -260))
    nrm = nt.nodes.new("ShaderNodeNormalMap")
    nrm.space = 'TANGENT'
    nrm.location = (-40, -220)
    nrm.inputs["Strength"].default_value = 0.40
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    nt.links.new(t_nrm.outputs["Color"], nrm.inputs["Color"])
    nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
    _set_input(bsdf, "Metallic", 0.04)
    _set_input(bsdf, "Coat Weight", 0.55)
    _set_input(bsdf, "Coat Roughness", 0.08)
    mats["fuselage"] = mat

    # 2. Vertical Stabilizer / Tail Fin Wizz Air (Port & Starboard so WIZZ reads L->R on BOTH sides!)
    for suffix, fname in [("tail", "tail_albedo.png"), ("tail_stbd", "tail_albedo_stbd.png")]:
        mname = "Mat_Tail_WizzAir_Port" if suffix == "tail" else "Mat_Tail_WizzAir_Stbd"
        mat, nt, bsdf = _new_mat(mname)
        t_alb = _add_tex_node(nt, fname, "sRGB", (-350, 220))
        t_rgh = _add_tex_node(nt, "tail_roughness.png", "Non-Color", (-350, -20))
        t_nrm = _add_tex_node(nt, "tail_normal.png", "Non-Color", (-350, -260))
        nrm = nt.nodes.new("ShaderNodeNormalMap")
        nrm.space = 'TANGENT'
        nrm.location = (-40, -220)
        nrm.inputs["Strength"].default_value = 0.35
        nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
        nt.links.new(t_nrm.outputs["Color"], nrm.inputs["Color"])
        nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
        _set_input(bsdf, "Metallic", 0.05)
        _set_input(bsdf, "Coat Weight", 0.55)
        _set_input(bsdf, "Coat Roughness", 0.08)
        mats[suffix] = mat

    # 3. Wings & Horizontal Stabilizer (Airbus Aircraft Grey + Corogard + Metallic LE + TRUE Normal Map!)
    mat, nt, bsdf = _new_mat("Mat_Wing_AirbusGrey")
    t_alb = _add_tex_node(nt, "wing_albedo.png", "sRGB", (-350, 280))
    t_met = _add_tex_node(nt, "wing_metallic.png", "Non-Color", (-350, 40))
    t_rgh = _add_tex_node(nt, "wing_roughness.png", "Non-Color", (-350, -180))
    t_nrm = _add_tex_node(nt, "wing_normal.png", "Non-Color", (-350, -400))
    nrm = nt.nodes.new("ShaderNodeNormalMap")
    nrm.space = 'TANGENT'
    nrm.location = (-40, -340)
    nrm.inputs["Strength"].default_value = 0.30
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(t_met.outputs["Color"], bsdf.inputs["Metallic"])
    nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    nt.links.new(t_nrm.outputs["Color"], nrm.inputs["Color"])
    nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
    _set_input(bsdf, "Coat Weight", 0.28)
    _set_input(bsdf, "Coat Roughness", 0.14)
    mats["wing"] = mat

    # 4. Sharklets (Wizz Air Pink + Indigo)
    mat, nt, bsdf = _new_mat("Mat_Sharklet_WizzAir")
    t_alb = _add_tex_node(nt, "sharklet_albedo.png", "sRGB", (-350, 120))
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    _set_input(bsdf, "Metallic", 0.05)
    _set_input(bsdf, "Roughness", 0.19)
    _set_input(bsdf, "Coat Weight", 0.55)
    _set_input(bsdf, "Coat Roughness", 0.08)
    mats["sharklet"] = mat

    # 5. Engine Cowling PW1100G (Wizz Air Magenta + Polished Aluminum Lip + TRUE Normal Map!)
    mat, nt, bsdf = _new_mat("Mat_Engine_Cowling")
    t_alb = _add_tex_node(nt, "engine_albedo.png", "sRGB", (-350, 280))
    t_met = _add_tex_node(nt, "engine_metallic.png", "Non-Color", (-350, 40))
    t_rgh = _add_tex_node(nt, "engine_roughness.png", "Non-Color", (-350, -180))
    t_nrm = _add_tex_node(nt, "engine_normal.png", "Non-Color", (-350, -400))
    nrm = nt.nodes.new("ShaderNodeNormalMap")
    nrm.space = 'TANGENT'
    nrm.location = (-40, -340)
    nrm.inputs["Strength"].default_value = 0.40
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(t_met.outputs["Color"], bsdf.inputs["Metallic"])
    nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    nt.links.new(t_nrm.outputs["Color"], nrm.inputs["Color"])
    nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
    _set_input(bsdf, "Coat Weight", 0.45)
    _set_input(bsdf, "Coat Roughness", 0.10)
    mats["engine_cowl"] = mat

    # 6. Spinner Cone with White Swirl
    mat, nt, bsdf = _new_mat("Mat_Engine_Spinner")
    t_alb = _add_tex_node(nt, "spinner_albedo.png", "sRGB", (-320, 100))
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    _set_input(bsdf, "Roughness", 0.36)
    _set_input(bsdf, "Metallic", 0.10)
    mats["spinner"] = mat

    # 7. Solid Wizz Pink Paint (belly fairing, flap canoes, details)
    mat, nt, bsdf = _new_mat("Mat_Wizz_Pink")
    _set_input(bsdf, "Base Color", (0.71, 0.005, 0.185, 1.0))  # linear sRGB match for (218,0,118)
    _set_input(bsdf, "Metallic", 0.04)
    _set_input(bsdf, "Roughness", 0.20)
    _set_input(bsdf, "Coat Weight", 0.55)
    _set_input(bsdf, "Coat Roughness", 0.08)
    mats["wizz_pink"] = mat

    # 8. Solid Wizz White Paint (antennas, fairings, belly doors)
    mat, nt, bsdf = _new_mat("Mat_Wizz_White")
    _set_input(bsdf, "Base Color", (0.90, 0.915, 0.94, 1.0))
    _set_input(bsdf, "Metallic", 0.03)
    _set_input(bsdf, "Roughness", 0.20)
    _set_input(bsdf, "Coat Weight", 0.50)
    _set_input(bsdf, "Coat Roughness", 0.08)
    mats["wizz_white"] = mat

    # 9. Solid Airbus Wing Grey (flaps, spoilers, ailerons, HStab, pylons)
    mat, nt, bsdf = _new_mat("Mat_Airbus_Grey")
    _set_input(bsdf, "Base Color", (0.50, 0.53, 0.57, 1.0))
    _set_input(bsdf, "Metallic", 0.10)
    _set_input(bsdf, "Roughness", 0.30)
    _set_input(bsdf, "Coat Weight", 0.22)
    mats["airbus_grey"] = mat

    # 10. Polished Bare Aluminum (intake lip, slat leading edge, probes)
    mat, nt, bsdf = _new_mat("Mat_Polished_Aluminum")
    _set_input(bsdf, "Base Color", (0.82, 0.84, 0.87, 1.0))
    _set_input(bsdf, "Metallic", 0.96)
    _set_input(bsdf, "Roughness", 0.14)
    mats["aluminum"] = mat

    # 11. Mirror Chrome (Oleo Shock Pistons!)
    mat, nt, bsdf = _new_mat("Mat_Chrome_Oleo")
    _set_input(bsdf, "Base Color", (0.92, 0.94, 0.96, 1.0))
    _set_input(bsdf, "Metallic", 1.0)
    _set_input(bsdf, "Roughness", 0.05)
    mats["chrome"] = mat

    # 12. Titanium / Inconel Exhaust (Core Nozzle, APU Exhaust, Pylon Heat Shield)
    mat, nt, bsdf = _new_mat("Mat_Titanium_Exhaust")
    _set_input(bsdf, "Base Color", (0.28, 0.26, 0.27, 1.0))
    _set_input(bsdf, "Metallic", 0.92)
    _set_input(bsdf, "Roughness", 0.30)
    mats["titanium"] = mat

    # 13. Carbon-Titanium Fan Blades
    mat, nt, bsdf = _new_mat("Mat_Fan_Blades")
    _set_input(bsdf, "Base Color", (0.09, 0.10, 0.12, 1.0))
    _set_input(bsdf, "Metallic", 0.72)
    _set_input(bsdf, "Roughness", 0.26)
    mats["fan_blade"] = mat

    # 14. Dark Engine Interior / Acoustic Liner / Spoiler & Flap Cove Interior
    mat, nt, bsdf = _new_mat("Mat_Dark_Structure")
    _set_input(bsdf, "Base Color", (0.08, 0.085, 0.095, 1.0))
    _set_input(bsdf, "Metallic", 0.35)
    _set_input(bsdf, "Roughness", 0.58)
    mats["dark_struct"] = mat

    # 15. Hydraulic Actuator / Zinc-Chromate Structural Bay
    mat, nt, bsdf = _new_mat("Mat_Bay_Interior")
    _set_input(bsdf, "Base Color", (0.14, 0.16, 0.15, 1.0))
    _set_input(bsdf, "Metallic", 0.22)
    _set_input(bsdf, "Roughness", 0.62)
    mats["bay_interior"] = mat

    # 16. Cockpit Windshield Transparent Tinted Glass (crystal-clear from inside 1st-person cockpit,
    # reflective sky tint from outside!)
    mat, nt, bsdf = _new_mat("Mat_Cockpit_Glass")
    _set_input(bsdf, "Base Color", (0.14, 0.24, 0.30, 1.0))
    _set_input(bsdf, "Metallic", 0.05)
    _set_input(bsdf, "Roughness", 0.04)
    _set_input(bsdf, "IOR", 1.50)
    _set_input(bsdf, "Alpha", 0.20)
    _set_input(bsdf, "Coat Weight", 1.0)
    _set_input(bsdf, "Coat Roughness", 0.02)
    mat.blend_method = 'BLEND' if hasattr(mat, 'blend_method') else 'OPAQUE'
    mats["cockpit_glass"] = mat

    # 24. Airbus Blue-Grey Cockpit Panels & Bulkheads
    mat, nt, bsdf = _new_mat("Mat_Cockpit_AirbusGrey")
    _set_input(bsdf, "Base Color", (0.14, 0.18, 0.23, 1.0))
    _set_input(bsdf, "Metallic", 0.12)
    _set_input(bsdf, "Roughness", 0.56)
    mats["cockpit_grey"] = mat

    # 25. Matte Charcoal Glareshield & Sidestick Grip
    mat, nt, bsdf = _new_mat("Mat_Cockpit_Charcoal")
    _set_input(bsdf, "Base Color", (0.045, 0.052, 0.062, 1.0))
    _set_input(bsdf, "Metallic", 0.06)
    _set_input(bsdf, "Roughness", 0.64)
    mats["cockpit_charcoal"] = mat

    # 26. Airbus Seat Fabric / Sheepskin
    mat, nt, bsdf = _new_mat("Mat_Cockpit_Seat")
    _set_input(bsdf, "Base Color", (0.20, 0.22, 0.25, 1.0))
    _set_input(bsdf, "Metallic", 0.0)
    _set_input(bsdf, "Roughness", 0.88)
    mats["cockpit_seat"] = mat

    # 27. Textured Cockpit Panels (Overhead, FCU, Pedestal — slight emissive backlight for night!)
    def make_cockpit_tex_mat(mname, fname, emit_str=0.35):
        m, nt2, b2 = _new_mat(mname)
        t = _add_tex_node(nt2, fname, "sRGB", (-320, 120))
        nt2.links.new(t.outputs["Color"], b2.inputs["Base Color"])
        if "Emission Color" in b2.inputs:
            nt2.links.new(t.outputs["Color"], b2.inputs["Emission Color"])
            b2.inputs["Emission Strength"].default_value = emit_str
        _set_input(b2, "Roughness", 0.48)
        _set_input(b2, "Metallic", 0.10)
        return m

    mats["cockpit_mip"]      = make_cockpit_tex_mat("Mat_Cockpit_MIP",      "cockpit_mip.png",      0.16)
    mats["cockpit_overhead"] = make_cockpit_tex_mat("Mat_Cockpit_Overhead", "cockpit_overhead.png", 0.28)
    mats["cockpit_fcu"]      = make_cockpit_tex_mat("Mat_Cockpit_FCU",      "cockpit_fcu.png",      0.44)
    mats["cockpit_pedestal"] = make_cockpit_tex_mat("Mat_Cockpit_Pedestal", "cockpit_pedestal.png", 0.34)

    # 28. Live 3D Cockpit LCD Screen Materials (Replaced in Three.js with real-time CanvasTextures!)
    def make_screen_mat(mname, fallback_rgb):
        m, _, b2 = _new_mat(mname)
        _set_input(b2, "Base Color", (*fallback_rgb, 1.0))
        _set_input(b2, "Emission Color", (*fallback_rgb, 1.0))
        _set_input(b2, "Emission Strength", 1.15)
        _set_input(b2, "Roughness", 0.12)
        return m

    mats["screen_pfd"]  = make_screen_mat("Mat_Cockpit_Screen_PFD",  (0.06, 0.22, 0.42))
    mats["screen_nd"]   = make_screen_mat("Mat_Cockpit_Screen_ND",   (0.04, 0.10, 0.16))
    mats["screen_ecam"] = make_screen_mat("Mat_Cockpit_Screen_ECAM", (0.05, 0.14, 0.12))
    mats["screen_sd"]   = make_screen_mat("Mat_Cockpit_Screen_SD",   (0.05, 0.11, 0.15))

    # 29. Cockpit Red Accent (Master Warn / Autopilot Disconnect Button)
    mat, _, bsdf = _new_mat("Mat_Cockpit_Red")
    _set_input(bsdf, "Base Color", (0.78, 0.06, 0.08, 1.0))
    _set_input(bsdf, "Roughness", 0.32)
    mats["cockpit_red"] = mat

    # 17. Cockpit Frame / Raccoon Mask Matte Black
    mat, nt, bsdf = _new_mat("Mat_Raccoon_Black")
    _set_input(bsdf, "Base Color", (0.025, 0.028, 0.032, 1.0))
    _set_input(bsdf, "Metallic", 0.08)
    _set_input(bsdf, "Roughness", 0.34)
    mats["raccoon_black"] = mat

    # 18. Landing Gear Painted Strut (Airbus Off-White / Warm Light Grey)
    mat, nt, bsdf = _new_mat("Mat_Gear_Strut")
    _set_input(bsdf, "Base Color", (0.78, 0.79, 0.80, 1.0))
    _set_input(bsdf, "Metallic", 0.12)
    _set_input(bsdf, "Roughness", 0.26)
    _set_input(bsdf, "Coat Weight", 0.35)
    mats["gear_strut"] = mat

    # 19. Aircraft Tire Rubber with Circumferential Ribbed Tread (TRUE Tangent-Space Normal Map!)
    mat, nt, bsdf = _new_mat("Mat_Tire_Rubber")
    t_alb = _add_tex_node(nt, "tire_albedo.png", "sRGB", (-320, 160))
    t_nrm = _add_tex_node(nt, "tire_normal.png", "Non-Color", (-320, -140))
    nrm = nt.nodes.new("ShaderNodeNormalMap")
    nrm.space = 'TANGENT'
    nrm.location = (-30, -140)
    nrm.inputs["Strength"].default_value = 0.55
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(t_nrm.outputs["Color"], nrm.inputs["Color"])
    nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
    _set_input(bsdf, "Metallic", 0.0)
    _set_input(bsdf, "Roughness", 0.84)
    mats["tire"] = mat

    # 20. Wheel Rim Alloy
    mat, nt, bsdf = _new_mat("Mat_Wheel_Rim")
    _set_input(bsdf, "Base Color", (0.68, 0.70, 0.73, 1.0))
    _set_input(bsdf, "Metallic", 0.78)
    _set_input(bsdf, "Roughness", 0.28)
    mats["wheel_rim"] = mat

    # 21. Emissive Navigation & Landing Lights
    def make_light_mat(name, color, strength):
        m, _, b = _new_mat(name)
        _set_input(b, "Base Color", (*color, 1.0))
        _set_input(b, "Emission Color", (*color, 1.0))
        _set_input(b, "Emission Strength", strength)
        _set_input(b, "Roughness", 0.08)
        return m

    mats["light_red"]     = make_light_mat("Mat_Light_Red", (1.0, 0.06, 0.04), 8.0)
    mats["light_green"]   = make_light_mat("Mat_Light_Green", (0.04, 1.0, 0.22), 8.0)
    mats["light_white"]   = make_light_mat("Mat_Light_White", (1.0, 0.98, 0.94), 10.0)
    mats["light_landing"] = make_light_mat("Mat_Light_Landing", (1.0, 0.96, 0.88), 14.0)

    # 22. Clear Glass Lens (Nav Light Housings)
    mat, nt, bsdf = _new_mat("Mat_Clear_Lens")
    _set_input(bsdf, "Base Color", (0.95, 0.97, 1.0, 1.0))
    _set_input(bsdf, "Roughness", 0.04)
    _set_input(bsdf, "Transmission Weight", 0.88)
    _set_input(bsdf, "IOR", 1.49)
    mats["clear_lens"] = mat

    # 23. Cascade Thrust Reverser Grilles (Dark Gunmetal)
    mat, nt, bsdf = _new_mat("Mat_Reverser_Cascade")
    _set_input(bsdf, "Base Color", (0.20, 0.21, 0.23, 1.0))
    _set_input(bsdf, "Metallic", 0.82)
    _set_input(bsdf, "Roughness", 0.36)
    mats["cascade"] = mat

    return mats
