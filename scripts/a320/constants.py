"""
Exact 1:1 Airbus A320neo (A320-271N, PW1127G-JM) constants and geometry helpers.
Units: 1 Blender Unit = 1.0 Meter.
Coordinate System (Blender -> glTF/Three.js ready):
  +X = Starboard (Right Wing)
  -X = Port (Left Wing)
  +Y = Forward (Nose)
  -Y = Aft (Tail)
  +Z = Up (Z = 0.0 is ground / static tire contact patch!)
"""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix

# Primary 1:1 Dimensions (meters)
FUSELAGE_LEN   = 37.57
FUSELAGE_W     = 3.95      # radius_x = 1.975
FUSELAGE_H     = 4.14      # radius_z = 2.07
FUSELAGE_Z_CL  = 3.67      # centerline Z above runway ground plane (belly at 1.60 m, crown at 5.74 m)

WINGSPAN       = 35.80     # half-span = 17.90 m including sharklets
SHARKLET_H     = 2.40      # sharklet vertical height
TAIL_TOP_Z     = 11.76     # overall height to vertical fin tip
HSTAB_SPAN     = 12.45     # horizontal stabilizer total span

# Landing Gear Positions (1:1 Airbus ACAP)
NLG_S          = 5.07      # Nose gear station from nose tip
MLG_S          = 17.71     # Main gear station (wheelbase = 12.64 m!)
MLG_HALF_TRACK = 3.795     # Wheel track = 7.59 m
NLG_TIRE_R     = 0.381     # 30" x 8.8" tire
NLG_TIRE_W     = 0.224
MLG_TIRE_R     = 0.584     # 46" x 16" tire
MLG_TIRE_W     = 0.406

# Engine PW1127G-JM Positions
ENG_X          = 5.75      # Centerline X
ENG_Z          = 1.84      # Centerline Z (nacelle outer R ~ 1.29 -> ground clearance ~ 0.55 m)
ENG_INTAKE_S   = 12.10     # Intake lip station (protruding forward of wing LE!)
ENG_LEN        = 4.42      # Fan cowl + nozzle length
ENG_FAN_R      = 1.03      # 81-inch fan diameter = 2.06 m
ENG_MAX_R      = 1.30      # Outer barrel radius

TEX_DIR = "/home/mati/projekty/games/web/landing-simulator/textures"


def s_to_y(s: float) -> float:
    """Convert fuselage station s (0 at nose tip .. 37.57 at tail tip) to Blender Y."""
    return FUSELAGE_LEN * 0.5 - s


def y_to_s(y: float) -> float:
    return FUSELAGE_LEN * 0.5 - y


def supercritical_airfoil(t_chord: float, thickness_ratio: float = 0.12, camber: float = 0.018):
    """
    Returns (z_upper, z_lower) in normalized chord units for an Airbus-style
    supercritical transonic airfoil (rounded LE, flatter top, aft lower cusp).
    t_chord in [0, 1] (0 = leading edge, 1 = trailing edge).
    """
    x = max(0.0, min(1.0, t_chord))
    # NACA-like thickness distribution with slightly fuller leading edge & crisp trailing edge
    yt = 5.0 * thickness_ratio * (
        0.305 * math.sqrt(max(x, 1e-9))
        - 0.126 * x
        - 0.3516 * x**2
        + 0.2843 * x**3
        - 0.1015 * x**4
    )
    # Supercritical camber line: modest forward camber + aft loading cusp around x=0.75
    yc = camber * (
        1.6 * x * (1.0 - x)
        + 0.85 * (x**2.2) * ((1.0 - x) ** 0.85)
    )
    # Flatten upper crest slightly, subtle lower aft reflex
    upper = yc + yt * (0.94 if 0.2 < x < 0.7 else 1.0)
    lower = yc - yt * (0.88 if x > 0.65 else 1.04)
    return upper, lower


def symmetric_airfoil(t_chord: float, thickness_ratio: float = 0.10):
    """Symmetric NACA 00xx thickness distribution for vertical/horizontal stabilizer."""
    x = max(0.0, min(1.0, t_chord))
    yt = 5.0 * thickness_ratio * (
        0.2969 * math.sqrt(max(x, 1e-9))
        - 0.1260 * x
        - 0.3516 * x**2
        + 0.2843 * x**3
        - 0.1036 * x**4
    )
    return yt, -yt


def wing_planform(abs_x: float):
    """
    Returns (s_le, s_te, z_quarter_chord, thickness_ratio, twist_deg) for a given spanwise |X|.
    Spans from wing centerline/root (abs_x = 1.75 m) to wingtip before sharklet (abs_x = 17.55 m).
    Exact A320neo planform with trailing-edge yehudi kink at X = 6.20 m!
    """
    x = max(1.60, min(17.10, abs_x))
    x_root = 1.95
    x_kink = 6.20
    x_tip  = 17.00

    # Leading edge: straight sweep 27 deg from root (s=13.05) to tip (s=20.75)
    t_span = (x - x_root) / (x_tip - x_root)
    s_le = 13.05 + t_span * 7.70

    # Trailing edge: nearly unswept inner yehudi (1.95..6.20), then swept out to tip
    if x <= x_kink:
        tk = (x - x_root) / (x_kink - x_root)
        # Slight aft taper from s=19.95 at root to s=19.67 at kink
        s_te = 19.95 - tk * 0.28
    else:
        to = (x - x_kink) / (x_tip - x_kink)
        s_te = 19.67 + to * 2.63  # reaches s = 22.30 at tip (chord = 1.55 m)

    # Dihedral: 5.1 deg upward from wing root Z = 2.42 m
    dihedral_rad = math.radians(5.1)
    z_qc = 2.42 + max(0.0, x - x_root) * math.tan(dihedral_rad)

    # Thickness ratio tapers from 14.5% at root to 11.2% at kink to 9.8% at tip
    if x <= x_kink:
        tk = max(0.0, (x - x_root) / (x_kink - x_root))
        tr = 0.145 * (1 - tk) + 0.114 * tk
    else:
        to = (x - x_kink) / (x_tip - x_kink)
        tr = 0.114 * (1 - to) + 0.098 * to

    # Washout twist: +2.0 deg incidence at root twisting down to -1.2 deg at tip
    twist = 2.0 * (1.0 - t_span) - 1.2 * t_span
    return s_le, s_te, z_qc, tr, twist


def wing_surface_point(side: int, abs_x: float, chord_frac: float, is_upper: bool):
    """
    Evaluates exact 3D point (X, Y, Z) on the upper or lower surface of the wing
    at spanwise |X| and chord fraction c in [0, 1].
    side = +1 (starboard) or -1 (port).
    """
    s_le, s_te, z_qc, tr, twist_deg = wing_planform(abs_x)
    chord = s_te - s_le
    zu, zl = supercritical_airfoil(chord_frac, tr)
    z_local = (zu if is_upper else zl) * chord
    # Apply incidence / washout twist around quarter-chord (chord_frac = 0.25)
    dx_c = (chord_frac - 0.25) * chord  # positive aft
    tw = math.radians(twist_deg)
    # Positive twist = nose up -> forward (+Y) goes up (+Z), aft (-Y) goes down (-Z)
    s_pt = s_le + 0.25 * chord + dx_c * math.cos(tw) + z_local * math.sin(tw)
    z_pt = z_qc - dx_c * math.sin(tw) + z_local * math.cos(tw)
    return Vector((side * abs_x, s_to_y(s_pt), z_pt))


def set_smooth_shading(obj, auto_angle_deg=None):
    """Apply smooth shading cleanly in Blender 4.3."""
    mesh = obj.data
    if not isinstance(mesh, bpy.types.Mesh):
        return
    n = len(mesh.polygons)
    if n > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * n)
    mesh.update()
    if auto_angle_deg is not None:
        # Blender 4.3 uses Edge Split or Weighted Normal / Smooth by Angle modifier or sharp edges
        mod = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
        mod.keep_sharp = True


def mark_sharp_edges(bm, angle_deg=38.0):
    """Mark edges sharper than angle_deg as sharp (smooth=False) in bmesh."""
    thresh = math.radians(angle_deg)
    for e in bm.edges:
        if len(e.link_faces) == 2:
            ang = e.calc_face_angle(0.0)
            e.smooth = (ang < thresh)
        else:
            e.smooth = False


def get_or_create_collection(name, parent=None):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    if parent is None:
        bpy.context.scene.collection.children.link(col)
    else:
        parent.children.link(col)
    return col


def link_object(obj, collection):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    collection.objects.link(obj)


def create_mesh_object(name, bm, collection, material=None, smooth=True, sharp_angle=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if sharp_angle is not None:
        mark_sharp_edges(bm, sharp_angle)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_object(obj, collection)
    if material is not None:
        if len(obj.data.materials) == 0:
            obj.data.materials.append(material)
        else:
            obj.data.materials[0] = material
    if smooth:
        set_smooth_shading(obj)
    return obj
