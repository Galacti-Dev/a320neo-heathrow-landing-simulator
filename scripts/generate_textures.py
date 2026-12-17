#!/usr/bin/env python3
"""
High-resolution PBR texture generator for Airbus A320neo Wizz Air (HA-LJA).
Generates crisp 4K/2K Albedo, Roughness, Metallic, and Bump maps for:
  - Fuselage (cylindrical side-projected UV: u = s/37.57, v = angle around barrel)
  - Vertical Stabilizer / Tail Fin (side-projected planar UV)
  - Wings (top/bottom planar UV with panel lines, stencils, walkways)
  - Sharklets (planar side UV in Wizz Air magenta/indigo)
  - Engines PW1100G-JM (cylindrical wrap with Wizz magenta, latches, stencils)
  - Tires (circumferential ribbed tread bump & albedo)
"""

import os
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT_DIR = "/home/mati/projekty/games/web/landing-simulator/textures"
os.makedirs(OUT_DIR, exist_ok=True)

# Brand colors (sRGB)
WIZZ_WHITE      = (244, 246, 250)
WIZZ_PINK       = (218, 0, 118)     # Iconic Wizz Air magenta/pink
WIZZ_PINK_BRIGHT= (232, 12, 130)
WIZZ_PURPLE     = (104, 24, 140)    # Transition violet
WIZZ_INDIGO     = (26, 20, 100)     # Deep Wizz royal blue/indigo
WIZZ_INDIGO_DK  = (18, 13, 72)
WING_GREY       = (188, 194, 204)   # Airbus light aircraft grey (balanced for studio lights)
COROGARD_GREY   = (146, 153, 164)   # Wing center box corogard panel
RADOME_WHITE    = (238, 241, 246)
PANEL_DARK      = (145, 150, 160)
MASK_BLACK      = (20, 22, 26)
WINDOW_DARK     = (14, 18, 26)
FRAME_SILVER    = (185, 192, 200)
RED_MARK        = (210, 32, 36)
YELLOW_MARK     = (225, 175, 25)

FONT_BOLD_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-BoldOblique.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-BoldItalic.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_REG_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]

def load_font(candidates, size):
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def height_to_normal_image(height_img: Image.Image, strength: float = 1.6) -> Image.Image:
    """
    Converts a grayscale height/bump PIL image into a TRUE glTF/OpenGL Tangent-Space
    RGB Normal Map where flat surfaces = (128, 128, 255) = (0, 0, +1).
    Fixes degenerate/black normal artifacts in Three.js glTF rendering!
    """
    h = np.asarray(height_img.convert("L"), dtype=np.float32) / 255.0
    # Smooth central-difference gradients (periodic wrap safe via np.roll)
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5
    # Zero borders cleanly
    dx[:, 0] = dx[:, -1] = 0.0
    dy[0, :] = dy[-1, :] = 0.0

    # OpenGL/glTF tangent space: +X right (col+), +Y up (row-), +Z outward
    nx = -dx * strength
    ny = +dy * strength
    nz = np.ones_like(h)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len

    rgb = np.empty((h.shape[0], h.shape[1], 3), dtype=np.uint8)
    rgb[..., 0] = np.clip((nx * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    rgb[..., 1] = np.clip((ny * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    rgb[..., 2] = np.clip((nz * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    return Image.fromarray(rgb, mode="RGB")


def _fuselage_profile_vec(s_arr):
    """Exact vectorized match to fuselage.py fuselage_profile(s) for nose UV mask alignment."""
    R_X = 1.975
    Z_TOP_MAX = 5.74
    Z_BOT_MIN = 1.60
    Z_NOSE = 3.24

    s = np.clip(s_arr, 0.0, 37.57)
    # Width rx(s)
    t_rx = np.clip(s / 6.2, 0.0, 1.0)
    rx = np.where(s < 6.2, R_X * np.power(np.maximum(1e-6, 1.0 - np.power(1.0 - t_rx, 2.15)), 0.56), R_X)

    # Bottom z_bot(s)
    tb = np.clip(s / 5.4, 0.0, 1.0)
    z_bot = np.where(s < 5.4, Z_NOSE - (Z_NOSE - Z_BOT_MIN) * np.power(np.maximum(1e-6, 1.0 - np.power(1.0 - tb, 2.10)), 0.58), Z_BOT_MIN)

    # Top z_top(s): radome (0..1.98) -> windshield slope (1.98..3.12) -> C1 Hermite crown (3.12..5.80)
    u_r = np.clip(s / 1.98, 0.0, 1.0)
    z_rad = Z_NOSE + 0.78 * np.power(np.maximum(1e-6, 1.0 - np.power(1.0 - u_r, 1.85)), 0.55)

    # Smooth transition at windshield base + linear 38.3 deg incline (1.98..3.12 -> 4.02..4.92)
    tw = np.clip((s - 1.98) / (3.12 - 1.98), 0.0, 1.0)
    # Gentle smooth knuckle at base (first 15% blends slope 0.25 -> 0.80)
    z_ws = 4.02 + 0.90 * (0.94 * tw + 0.06 * tw * tw)

    ub = np.clip((s - 3.12) / (5.80 - 3.12), 0.0, 1.0)
    h00 = 2 * ub**3 - 3 * ub**2 + 1
    h10 = ub**3 - 2 * ub**2 + ub
    h01 = -2 * ub**3 + 3 * ub**2
    z_brow = 4.92 * h00 + 2.115 * h10 + Z_TOP_MAX * h01

    z_top = np.where(s < 1.98, z_rad, np.where(s < 3.12, z_ws, np.where(s < 5.80, z_brow, Z_TOP_MAX)))
    return np.maximum(rx, 0.005), z_top, z_bot


def draw_wizz_wordmark(draw, x, y, height, italic_skew=0.22,
                       wi_color=WIZZ_PINK_BRIGHT, zz_color=WIZZ_INDIGO,
                       outline_color=None, outline_w=0, mirror=False):
    """
    Draw a sharp, vector-style Wizz Air 'WIZZ' geometric wordmark using polygons!
    Because we draw it directly with crisp vector polygons, it looks authentically
    stylized like the real modern Wizz Air italic futuristic font (far better than
    generic system fonts!).
    x, y: top-left corner of wordmark bounding box
    height: character height in pixels
    """
    h = float(height)
    stroke = h * 0.215
    skew = h * italic_skew

    def pt(lx, ly):
        # Apply forward italic slant (top shifted right)
        sx = lx + (1.0 - ly / h) * skew
        if mirror:
            return (x + total_w - sx, y + ly)
        return (x + sx, y + ly)

    def poly(pts, color):
        tpts = [pt(px, py) for (px, py) in pts]
        if outline_color and outline_w > 0:
            # Draw slight expanded outline via stroke
            draw.polygon(tpts, fill=color, outline=outline_color)
        else:
            draw.polygon(tpts, fill=color)

    # Dimensions of each letter
    w_W = h * 1.18
    w_I = h * 0.26
    w_Z = h * 0.78
    gap = h * 0.09
    total_w = w_W + gap + w_I + gap + w_Z + gap * 0.8 + w_Z

    # --- Letter W (magenta) ---
    cx = 0.0
    # Left outer leg going down-right
    poly([
        (cx, 0),
        (cx + stroke * 1.05, 0),
        (cx + w_W * 0.29 + stroke * 0.45, h),
        (cx + w_W * 0.24 - stroke * 0.35, h),
    ], wi_color)
    # Center-left leg going up-right
    poly([
        (cx + w_W * 0.24 - stroke * 0.15, h),
        (cx + w_W * 0.29 + stroke * 0.45, h),
        (cx + w_W * 0.50 + stroke * 0.55, h * 0.22),
        (cx + w_W * 0.50 - stroke * 0.48, h * 0.22),
    ], wi_color)
    # Center-right leg going down-right
    poly([
        (cx + w_W * 0.50 - stroke * 0.48, h * 0.22),
        (cx + w_W * 0.50 + stroke * 0.55, h * 0.22),
        (cx + w_W * 0.76 + stroke * 0.35, h),
        (cx + w_W * 0.71 - stroke * 0.45, h),
    ], wi_color)
    # Right outer leg going up-right
    poly([
        (cx + w_W * 0.71 - stroke * 0.45, h),
        (cx + w_W * 0.76 + stroke * 0.35, h),
        (cx + w_W, 0),
        (cx + w_W - stroke * 1.05, 0),
    ], wi_color)

    # --- Letter I (magenta, with subtle angled top cut like Wizz brand) ---
    cx += w_W + gap
    poly([
        (cx, h * 0.03),
        (cx + w_I, 0),
        (cx + w_I, h),
        (cx, h),
    ], wi_color)

    # --- Two Z letters (indigo, with dynamic wedge bars) ---
    cx += w_I + gap
    for zi in range(2):
        zx = cx + zi * (w_Z + gap * 0.8)
        # Top bar
        poly([
            (zx, 0),
            (zx + w_Z, 0),
            (zx + w_Z - stroke * 0.3, stroke * 0.92),
            (zx - stroke * 0.05, stroke * 0.92),
        ], zz_color)
        # Diagonal bar
        poly([
            (zx + w_Z - stroke * 0.95, stroke * 0.65),
            (zx + w_Z, stroke * 0.65),
            (zx + stroke * 1.0, h - stroke * 0.65),
            (zx, h - stroke * 0.65),
        ], zz_color)
        # Bottom bar
        poly([
            (zx, h - stroke * 0.92),
            (zx + w_Z, h - stroke * 0.92),
            (zx + w_Z - stroke * 0.08, h),
            (zx - stroke * 0.05, h),
        ], zz_color)

    return total_w


def generate_fuselage_textures():
    """
    Fuselage UV mapping:
      u in [0, 1] -> longitudinal station s = u * 37.57 m (u=0 nose tip, u=1 tail tip)
      v in [0, 1] -> angle around fuselage cross-section:
         v = 0.0  -> bottom belly center (theta = -pi/2)
         v = 0.25 -> RIGHT (starboard) midline (theta = 0)
         v = 0.50 -> top crown center (theta = +pi/2)
         v = 0.75 -> LEFT (port) midline (theta = pi)
         v = 1.00 -> bottom belly center (theta = 3*pi/2)
    NOTE on PIL image coords:
      PIL y = 0 is top of image = UV v = 1.0!
      PIL y = H-1 is bottom of image = UV v = 0.0!
    """
    W, H = 4096, 2048
    L = 37.57  # meters

    # Vectorized numpy coordinate grids
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]  # (1, W)
    # PIL row 0 corresponds to v = 1.0, row H-1 corresponds to v = 0.0
    v = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]  # (H, 1)

    s = u * L  # station in meters (0..37.57)
    # Signed vertical height parameter h_norm in [-1, 1]:
    # -1 at belly (v=0 or 1), 0 at midlines (v=0.25, 0.75), +1 at top crown (v=0.5)
    theta = (v - 0.25) * 2.0 * np.pi
    h_norm = np.sin(theta)  # -1 belly, 0 sides, +1 crown
    side_x = np.cos(theta)  # +1 starboard, -1 port

    # Base white paint
    albedo = np.zeros((H, W, 3), dtype=np.float32)
    albedo[:, :] = WIZZ_WHITE

    # --- Wizz Air Modern Livery Sweep Curves ---
    # 1) Magenta belly & aft wave:
    # From s = 3.2m (lower belly) sweeping gently along lower hull,
    # then curving dynamically upward from s=17m to s=29.5m reaching crown!
    t_pink = np.clip((s - 15.0) / 14.5, 0.0, 1.0)
    # Smooth S-curve wave for upper boundary of pink
    pink_upper = np.where(
        s < 15.0,
        -0.78 + 0.10 * np.clip((s - 2.0) / 13.0, 0.0, 1.0),
        -0.68 + 1.85 * (3 * t_pink**2 - 2 * t_pink**3)
    )
    # Fade pink out at very nose radome tip (radome stays crisp white)
    radome_cut = np.clip((s - 2.4) / 1.5, 0.0, 1.0)
    pink_upper_eff = -1.25 + (pink_upper + 1.25) * radome_cut

    # 2) Purple/Violet wave ribbon on aft fuselage (behind pink wave):
    t_purp = np.clip((s - 20.5) / 11.5, 0.0, 1.0)
    purp_upper = -1.25 + 2.45 * (3 * t_purp**2 - 2 * t_purp**3)

    # 3) Deep Indigo / Royal Blue rear fuselage sweep leading into vertical fin:
    t_blue = np.clip((s - 23.0) / 10.5, 0.0, 1.0)
    blue_upper = -1.25 + 2.50 * (3 * t_blue**2 - 2 * t_blue**3)

    # 4) Subtle forward dynamic pink accent swoosh on rear top leading into fin
    # Smooth anti-aliased masks
    def smoothstep(edge0, edge1, x):
        t = np.clip((x - edge0) / (edge1 - edge0 + 1e-6), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    aa = 0.008  # crisp anti-aliased edge
    mask_pink = smoothstep(pink_upper_eff + aa, pink_upper_eff - aa, h_norm)
    mask_purp = smoothstep(purp_upper + aa, purp_upper - aa, h_norm)
    mask_blue = smoothstep(blue_upper + aa, blue_upper - aa, h_norm)

    # Slight lively pink-to-magenta gradient along fuselage
    pink_grad = np.zeros_like(albedo)
    g_p = np.clip((s - 14.0) / 16.0, 0.0, 1.0)
    pink_grad[..., 0] = WIZZ_PINK[0] * (1 - 0.08 * g_p) + WIZZ_PINK_BRIGHT[0] * (0.08 * g_p)
    pink_grad[..., 1] = WIZZ_PINK[1]
    pink_grad[..., 2] = WIZZ_PINK[2] * (1 - 0.1 * g_p) + 135 * (0.1 * g_p)

    # Blend layers: White -> Pink -> Purple ribbon -> Deep Indigo tailcone
    albedo = albedo * (1 - mask_pink[..., None]) + pink_grad * mask_pink[..., None]
    albedo = albedo * (1 - mask_purp[..., None]) + np.array(WIZZ_PURPLE, dtype=np.float32) * mask_purp[..., None]
    albedo = albedo * (1 - mask_blue[..., None]) + np.array(WIZZ_INDIGO, dtype=np.float32) * mask_blue[..., None]

    # Subtle radome tone difference (s < 1.68 m)
    radome_mask = smoothstep(1.70, 1.65, s)
    albedo = albedo * (1 - radome_mask[..., None]) + np.array(RADOME_WHITE, dtype=np.float32) * radome_mask[..., None]

    # Subtle upper-belly shading & subtle fuselage micro-variation
    # Roughness map (glossy modern aircraft clearcoat: ~0.18-0.24, matte radome ~0.35, panel seams ~0.48)
    rough = np.full((H, W), 0.20, dtype=np.float32)
    rough = rough * (1 - radome_mask) + 0.34 * radome_mask

    # Bump map (0.5 = neutral)
    bump = np.full((H, W), 0.50, dtype=np.float32)

    # --- 2. Authentic FLUSH Airbus A320neo Matte-Black "Raccoon Mask" painted directly on nose UV! ---
    # Compute exact 3D Z(s, theta) on the redesigned A320neo nose so the flush black band wraps
    # cleanly around all 6 Boolean-cut cockpit windows with smooth rounded corners!
    rx_n, zt_n, zb_n = _fuselage_profile_vec(s)
    zc_n = 0.5 * (zt_n + zb_n)
    rz_n = 0.5 * (zt_n - zb_n)
    z_3d = zc_n + rz_n * h_norm
    x_3d = rx_n * np.abs(side_x)

    # Mask outer boundary in (s, Z) with authentic Airbus A320neo SMOOTH ROUNDED CORNERS!
    z_mask_bot = np.where(s < 3.90, 3.94, 3.94 + (s - 3.90) * 0.80)
    z_mask_top = 4.71
    # Rounded-corner SDF: positive inside mask, smooth corner radius r_c = 0.065 m
    r_c = 0.065
    o_bot = np.maximum(0.0, (z_mask_bot + r_c) - z_3d)
    o_top = np.maximum(0.0, z_3d - (z_mask_top - r_c))
    o_fwd = np.maximum(0.0, (1.92 + r_c) - s) * 0.72
    o_aft = np.maximum(0.0, s - (4.35 - r_c)) * 0.72
    dist_out = np.sqrt(o_bot * o_bot + o_top * o_top + o_fwd * o_fwd + o_aft * o_aft)
    mask_raccoon = smoothstep(r_c + 0.010, r_c - 0.010, dist_out) * smoothstep(0.06, 0.16, h_norm)
    albedo = albedo * (1.0 - mask_raccoon[..., None]) + np.array(MASK_BLACK, dtype=np.float32) * mask_raccoon[..., None]
    rough = rough * (1.0 - mask_raccoon) + 0.36 * mask_raccoon

    # Convert to PIL for crisp graphic details (windows, doors, logos, panel lines, stencils)
    img_alb = Image.fromarray(np.clip(albedo, 0, 255).astype(np.uint8), mode="RGB")
    img_rgh = Image.fromarray(np.clip(rough * 255, 0, 255).astype(np.uint8), mode="L")
    img_bmp = Image.fromarray(np.clip(bump * 255, 0, 255).astype(np.uint8), mode="L")

    d_alb = ImageDraw.Draw(img_alb)
    d_rgh = ImageDraw.Draw(img_rgh)
    d_bmp = ImageDraw.Draw(img_bmp)

    def s_to_x(s_m):
        return int(round((s_m / L) * (W - 1)))

    def v_to_y(v_val):
        return int(round((1.0 - v_val) * (H - 1)))

    # Helper: convert side (+1 starboard / -1 port) and elevation angle deg (-90 belly .. +90 crown)
    # to PIL y coordinate
    def side_deg_to_y(side, deg):
        if side > 0:
            # starboard: v = 0.25 + deg/360
            v_val = 0.25 + deg / 360.0
        else:
            # port: v = 0.75 - deg/360
            v_val = 0.75 - deg / 360.0
        return v_to_y(v_val)

    # --- 1. Subtle Fuselage Panel Lines & Circumferential Frames ---
    frame_stations = [1.67, 4.2, 6.4, 8.8, 11.4, 14.0, 16.6, 19.2, 21.8, 24.4, 27.0, 29.6, 32.2, 34.8, 36.6]
    for fs in frame_stations:
        fx = s_to_x(fs)
        # Radome seam slightly bolder
        if abs(fs - 1.67) < 0.05:
            d_alb.line([(fx, 0), (fx, H - 1)], fill=(175, 180, 188), width=3)
            d_bmp.line([(fx, 0), (fx, H - 1)], fill=75, width=3)
            d_rgh.line([(fx, 0), (fx, H - 1)], fill=135, width=3)
        else:
            # Subtle skin lap joints (blend slightly darker)
            d_bmp.line([(fx, 0), (fx, H - 1)], fill=108, width=1)
            d_rgh.line([(fx, 0), (fx, H - 1)], fill=78, width=1)

    # Longitudinal stringer lap seams
    for deg in [-55, -28, 26, 56]:
        for side in (1, -1):
            ly = side_deg_to_y(side, deg)
            d_bmp.line([(s_to_x(4.2), ly), (s_to_x(35.0), ly)], fill=112, width=1)

    # --- 2. Cockpit Raccoon Mask handled in clean 3D geometry around wrap-around 6-pane windshield! ---
    # (No flat UV blob on fuselage sides -> razor-sharp 3D raccoon mask surround!)

    # --- 3. Passenger Cabin Windows (Both Sides!) ---
    # A320 cabin window line is slightly above centerline: elevation ~ +11° (Z ≈ 4.07 m)
    # Pitch between windows ≈ 0.53 m.
    # Gaps at L1/R1 door (s=4.5..6.4), overwing exits (s=15.4..17.6), aft doors (s=27.8..29.6)
    win_s_positions = []
    # Forward cabin (16 windows: s = 6.9 to 14.85)
    for i in range(16):
        win_s_positions.append(6.95 + i * 0.53)
    # Overwing exit windows (2 doors, each has a window!)
    win_s_positions.extend([16.05, 17.10])
    # Aft cabin (19 windows: s = 18.05 to 27.60)
    for i in range(19):
        win_s_positions.append(18.05 + i * 0.525)

    win_w_px = max(12, int(0.28 / L * W))
    win_h_px = max(18, int(0.38 / (2 * np.pi * 2.02) * H))

    for side in (1, -1):
        wy_center = side_deg_to_y(side, 11.5)
        for ws in win_s_positions:
            wx = s_to_x(ws)
            x0, x1 = wx - win_w_px // 2, wx + win_w_px // 2
            y0, y1 = wy_center - win_h_px // 2, wy_center + win_h_px // 2
            r = win_w_px // 2
            # Outer metallic bezel ring
            d_alb.rounded_rectangle([x0 - 2, y0 - 2, x1 + 2, y1 + 2], radius=r + 2, fill=(195, 200, 208))
            d_bmp.rounded_rectangle([x0 - 2, y0 - 2, x1 + 2, y1 + 2], radius=r + 2, fill=80)
            # Dark glass interior with subtle vertical sky/cabin gradient feel
            d_alb.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=(18, 24, 34))
            # Subtle upper sky reflection band inside window
            d_alb.rounded_rectangle([x0 + 2, y0 + 2, x1 - 2, y0 + (y1 - y0) // 2], radius=max(2, r - 2), fill=(36, 46, 62))
            # Very glossy glass roughness
            d_rgh.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=12)
            # Recessed window pane in bump map
            d_bmp.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=45)

    # --- 4. Passenger Doors, Overwing Exits & Cargo Doors ---
    def draw_door(side, s_center, width_m, deg_bot, deg_top, has_window=True, is_emergency=False):
        dx0 = s_to_x(s_center - width_m / 2)
        dx1 = s_to_x(s_center + width_m / 2)
        ya = side_deg_to_y(side, deg_bot)
        yb = side_deg_to_y(side, deg_top)
        y0, y1 = min(ya, yb), max(ya, yb)
        rad = max(6, (dx1 - dx0) // 5)
        # Door seam outline
        outline_col = (115, 120, 128) if not is_emergency else (150, 155, 165)
        d_alb.rounded_rectangle([dx0, y0, dx1, y1], radius=rad, outline=outline_col, width=3)
        d_bmp.rounded_rectangle([dx0, y0, dx1, y1], radius=rad, outline=40, width=4)
        d_rgh.rounded_rectangle([dx0, y0, dx1, y1], radius=rad, outline=150, width=3)

        # Red/white emergency exit outline on overwing exits & door warning border
        if is_emergency:
            d_alb.rounded_rectangle([dx0 - 4, y0 - 4, dx1 + 4, y1 + 4], radius=rad + 3, outline=(220, 40, 45), width=2)
        else:
            # Small door handle recess & warning stripe
            hy = (y0 + y1) // 2 + (8 if side > 0 else -8)
            hx = dx0 + (dx1 - dx0) // 4
            d_alb.rectangle([hx, hy - 5, hx + 14, hy + 5], fill=(95, 100, 108))
            d_bmp.rectangle([hx, hy - 5, hx + 14, hy + 5], fill=50)
            if has_window:
                wy = side_deg_to_y(side, 13.5)
                wx = (dx0 + dx1) // 2
                d_alb.rounded_rectangle([wx - 6, wy - 9, wx + 6, wy + 9], radius=5, fill=(22, 28, 38), outline=(180, 186, 194), width=2)
                d_rgh.rounded_rectangle([wx - 6, wy - 9, wx + 6, wy + 9], radius=5, fill=14)

    for side in (1, -1):
        # Forward doors L1/R1
        draw_door(side, 5.45, 0.90, -14.0, 26.0, has_window=True)
        # Aft doors L2/R2
        draw_door(side, 28.75, 0.88, -11.0, 27.0, has_window=True)
        # Twin Overwing emergency exits
        draw_door(side, 16.05, 0.56, -2.0, 20.5, has_window=False, is_emergency=True)
        draw_door(side, 17.10, 0.56, -2.0, 20.5, has_window=False, is_emergency=True)

    # Starboard Cargo Doors (Forward & Aft lower fuselage)
    draw_door(1, 9.8, 1.82, -46.0, -14.0, has_window=False)
    draw_door(1, 23.2, 1.82, -44.0, -13.0, has_window=False)
    # Bulk cargo door
    draw_door(1, 26.2, 0.95, -42.0, -16.0, has_window=False)

    # --- 5. Iconic Large 'WIZZ' Wordmark on Forward Fuselage (Both Sides!) ---
    # On Wizz Air A320neo, the huge bold 'WIZZ' logo sits across/above the forward windows
    # spanning roughly s = 6.2 m to 14.5 m!
    # Wait: let's carefully check orientation on starboard vs port!
    # On Starboard (side = +1): u increases from nose (left of image) to tail (right of image),
    # and v increases from belly (bottom of image) to crown (top of image).
    # Looking at the starboard side of the plane from outside: nose is on the RIGHT! Tail is on the LEFT!
    # Wait — let's double check!
    # In our Blender coordinate system:
    #   +Y = nose (s=0, u=0)
    #   -Y = tail (s=37.57, u=1)
    #   +X = starboard (right wing)
    #   -X = port (left wing)
    #   +Z = up
    # Looking at the PORT (left) side from -X towards +X:
    #   Nose (+Y, u=0) is to the LEFT; Tail (-Y, u=1) is to the RIGHT!
    #   Up (+Z) is at v = 0.50 (which is ABOVE v = 0.75 in v-space... WAIT! Let's check PIL y!)
    #   v = 0.50 -> PIL y = 0.50 * H.
    #   v = 0.75 -> PIL y = 0.25 * H (higher up in PIL image!).
    #   WHOA!! Hold on! Let's verify `v` vs `PIL y` carefully!
    #   v = 0.0 -> belly (PIL y = H)
    #   v = 0.25 -> starboard midline (PIL y = 0.75 * H)
    #   v = 0.50 -> crown (PIL y = 0.50 * H) -> ABOVE starboard midline in PIL!
    #   v = 0.75 -> port midline (PIL y = 0.25 * H) -> crown (0.50*H) is BELOW port midline in PIL!
    #   CRITICAL CATCH!! Thank goodness we checked the UV orientation mathematically!!
    # Let's draw a separate crisp RGBA stamp for the WIZZ logo and text, flip/rotate it cleanly
    # for Port and Starboard so that BOTH sides read "WIZZ" left-to-right and right-side-up on the 3D airplane!!

    def paste_fuselage_graphic(graphic_img, side, s_start, s_end, deg_bot, deg_top):
        """
        Places a right-side-up, left-to-right graphic (as viewed from outside the aircraft!)
        onto the fuselage UV map.
        - Viewed from PORT (-X): left = nose (s_start), right = tail (s_end), up = increasing deg (crown).
          In PIL fuselage coords for port:
            x goes left->right as s increases (s_start -> s_end) -> NO X flip!
            y goes DOWN as deg increases (v goes 0.75 -> 0.50, so PIL y goes 0.25*H -> 0.50*H) -> FLIP Y!
        - Viewed from STARBOARD (+X): left = tail (s_end), right = nose (s_start), up = increasing deg (crown).
          In PIL fuselage coords for starboard:
            x goes left->right as s increases (s_start -> s_end), which is RIGHT-to-LEFT when viewed from starboard -> FLIP X!
            y goes UP as deg increases (v goes 0.25 -> 0.50, so PIL y goes 0.75*H -> 0.50*H) -> NO Y flip!
        """
        x0 = s_to_x(s_start)
        x1 = s_to_x(s_end)
        ya = side_deg_to_y(side, deg_bot)
        yb = side_deg_to_y(side, deg_top)
        y0, y1 = min(ya, yb), max(ya, yb)
        tw = max(4, x1 - x0)
        th = max(4, y1 - y0)
        g = graphic_img.resize((tw, th), Image.Resampling.LANCZOS)
        if side < 0:
            # Port: flip vertically because crown is at larger PIL y
            g = g.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        else:
            # Starboard: flip horizontally because nose is on the right when looking at starboard
            g = g.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        img_alb.paste(g, (x0, y0), g)

    # Render high-res WIZZ fuselage wordmark onto transparent RGBA canvas
    logo_canvas = Image.new("RGBA", (1400, 420), (0, 0, 0, 0))
    d_logo = ImageDraw.Draw(logo_canvas)
    draw_wizz_wordmark(d_logo, 40, 35, 340, italic_skew=0.24,
                       wi_color=(*WIZZ_PINK_BRIGHT, 255),
                       zz_color=(*WIZZ_INDIGO, 255))

    # Place WIZZ logo cleanly above/straddling the forward upper fuselage (s = 6.5 to 14.3 m, deg = +18° to +48°)
    for side in (1, -1):
        paste_fuselage_graphic(logo_canvas, side, 6.5, 14.2, 19.0, 48.0)

    # Small "AIRBUS A320neo" title near nose/forward cabin (s = 6.6 to 10.6 m, deg = -6° to +2°)
    f_sub = load_font(FONT_REG_CANDIDATES, 52)
    sub_canvas = Image.new("RGBA", (720, 90), (0, 0, 0, 0))
    d_sub = ImageDraw.Draw(sub_canvas)
    d_sub.text((10, 14), "AIRBUS A320neo", font=f_sub, fill=(*WIZZ_INDIGO, 230))
    for side in (1, -1):
        paste_fuselage_graphic(sub_canvas, side, 6.8, 10.3, -4.5, 2.5)

    # Registration "HA-LJA" + Hungarian Flag on rear fuselage (s = 25.0 to 27.6 m, deg = +19° to +29°)
    f_reg = load_font(FONT_REG_CANDIDATES, 66)
    reg_canvas = Image.new("RGBA", (480, 100), (0, 0, 0, 0))
    d_reg = ImageDraw.Draw(reg_canvas)
    # Small Hungarian flag (Red / White / Green)
    d_reg.rectangle([10, 22, 86, 40], fill=(206, 41, 57, 255))
    d_reg.rectangle([10, 40, 86, 58], fill=(255, 255, 255, 255))
    d_reg.rectangle([10, 58, 86, 76], fill=(71, 112, 80, 255))
    d_reg.rectangle([10, 22, 86, 76], outline=(230, 230, 235, 220), width=2)
    # Registration text in crisp white (sits over the pink/purple aft fuselage!)
    d_reg.text((104, 14), "HA-LJA", font=f_reg, fill=(250, 250, 255, 255))
    for side in (1, -1):
        paste_fuselage_graphic(reg_canvas, side, 25.0, 27.7, 19.5, 28.5)

    # Small nose gear door registration "JA" on lower nose sides
    f_nd = load_font(FONT_REG_CANDIDATES, 64)
    nd_canvas = Image.new("RGBA", (180, 90), (0, 0, 0, 0))
    ImageDraw.Draw(nd_canvas).text((20, 10), "JA", font=f_nd, fill=(*WIZZ_INDIGO, 240))
    for side in (1, -1):
        paste_fuselage_graphic(nd_canvas, side, 4.3, 5.2, -32.0, -20.0)

    # Save fuselage maps (with TRUE tangent-space RGB normal map!)
    img_alb.save(os.path.join(OUT_DIR, "fuselage_albedo.png"))
    img_rgh.save(os.path.join(OUT_DIR, "fuselage_roughness.png"))
    img_bmp.save(os.path.join(OUT_DIR, "fuselage_bump.png"))
    height_to_normal_image(img_bmp, strength=1.8).save(os.path.join(OUT_DIR, "fuselage_normal.png"))
    print("Generated fuselage PBR textures + normal map (4096x2048)")


def generate_tail_textures():
    """
    Vertical Stabilizer (Tail Fin) planar UV:
      u = 0 -> leading edge / forwardmost point (s = 28.0 m)
      u = 1 -> trailing edge / aftmost point (s = 36.2 m)
      v = 0 -> base (Z = 4.8 m)
      v = 1 -> fin tip (Z = 11.76 m)
    NOTE: On port side (-X), u=0 is left, u=1 is right (natural).
          On starboard side (+X), we mirror U in Blender UV unwrap so BOTH sides
          read properly without mirrored letters!
    """
    W, H = 2048, 2048
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]

    def smoothstep(e0, e1, x):
        t = np.clip((x - e0) / (e1 - e0 + 1e-6), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    # Modern Wizz Air Tail Fin:
    # Base: rich Deep Wizz Indigo matching the rear fuselage seamlessly!
    albedo = np.zeros((H, W, 3), dtype=np.float32)
    albedo[..., 0] = WIZZ_INDIGO[0]
    albedo[..., 1] = WIZZ_INDIGO[1]
    albedo[..., 2] = WIZZ_INDIGO[2]

    # Sharp curved Magenta-Pink ribbon sweeping up along the forward leading edge & upper tip
    # (note: fin geometry occupies roughly diagonal band from (u=0.05,v=0) up to (u=0.72,v=1)
    #  on the LE and (u=0.88,v=0) up to (u=1.0,v=1) on the TE!)
    # Sweeping magenta wave curving along the lower-aft corner and forward dorsal fin
    # 1) Bold magenta lower-forward swoosh along dorsal fin leading edge
    le_curve = 1.32 * u + 0.14 - 0.12 * np.sin(u * 3.2)
    m_le_purp = smoothstep(le_curve - 0.005, le_curve + 0.005, v)
    le_curve_pink = 1.38 * u + 0.24 - 0.12 * np.sin(u * 3.2)
    m_le_pink = smoothstep(le_curve_pink - 0.005, le_curve_pink + 0.005, v)

    # 2) Bold vibrant pink & purple sweeping wave across bottom-aft rudder corner
    aft_curve_p = 0.22 + 0.36 * ((u - 0.35).clip(0, 1) ** 1.4)
    m_aft_purp = smoothstep(aft_curve_p + 0.005, aft_curve_p - 0.005, v)
    aft_curve_pk = 0.14 + 0.30 * ((u - 0.42).clip(0, 1) ** 1.4)
    m_aft_pink = smoothstep(aft_curve_pk + 0.005, aft_curve_pk - 0.005, v)

    albedo = albedo * (1 - m_le_purp[..., None]) + np.array(WIZZ_PURPLE, dtype=np.float32) * m_le_purp[..., None]
    albedo = albedo * (1 - m_le_pink[..., None]) + np.array(WIZZ_PINK_BRIGHT, dtype=np.float32) * m_le_pink[..., None]
    albedo = albedo * (1 - m_aft_purp[..., None]) + np.array(WIZZ_PURPLE, dtype=np.float32) * m_aft_purp[..., None]
    albedo = albedo * (1 - m_aft_pink[..., None]) + np.array(WIZZ_PINK_BRIGHT, dtype=np.float32) * m_aft_pink[..., None]

    img_alb = Image.fromarray(np.clip(albedo, 0, 255).astype(np.uint8), mode="RGB")
    img_bmp = Image.new("L", (W, H), 128)
    img_rgh = Image.new("L", (W, H), 50)

    # Giant high-contrast angled 'WIZZ' across the deep indigo center of the tail fin!
    # Create BOTH Port (reads L->R as u goes 0->1) AND Starboard (pre-mirrored so when viewed from +X
    # where u=1 is left and u=0 is right, it ALSO reads 'WIZZ' left-to-right!)
    img_alb_port = img_alb.copy()
    img_alb_stbd = img_alb.copy()

    stamp = Image.new("RGBA", (1400, 440), (0, 0, 0, 0))
    d_st = ImageDraw.Draw(stamp)
    draw_wizz_wordmark(d_st, 50, 50, 310, italic_skew=0.22,
                       wi_color=(255, 255, 255, 255),
                       zz_color=(*WIZZ_PINK_BRIGHT, 255))
    stamp_port = stamp.rotate(34, resample=Image.Resampling.BICUBIC, expand=True)
    stamp_port = stamp_port.resize((1120, 880), Image.Resampling.LANCZOS)
    img_alb_port.paste(stamp_port, (760, 310), stamp_port)

    # For starboard (+X view), mirror the wordmark horizontally BEFORE tilting up along the fin sweep!
    stamp_stbd_base = stamp.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    stamp_stbd = stamp_stbd_base.rotate(34, resample=Image.Resampling.BICUBIC, expand=True)
    stamp_stbd = stamp_stbd.resize((1120, 880), Image.Resampling.LANCZOS)
    img_alb_stbd.paste(stamp_stbd, (760, 310), stamp_stbd)

    # Subtle panel lines on bump map
    d_bmp = ImageDraw.Draw(img_bmp)
    for frac in [0.22, 0.42, 0.62, 0.80]:
        y = int(frac * H)
        d_bmp.line([(0, y), (W, y)], fill=112, width=2)

    img_alb_port.save(os.path.join(OUT_DIR, "tail_albedo.png"))
    img_alb_stbd.save(os.path.join(OUT_DIR, "tail_albedo_stbd.png"))
    img_bmp.save(os.path.join(OUT_DIR, "tail_bump.png"))
    height_to_normal_image(img_bmp, strength=1.5).save(os.path.join(OUT_DIR, "tail_normal.png"))
    img_rgh.save(os.path.join(OUT_DIR, "tail_roughness.png"))
    print("Generated tail PBR textures + normal map (Port & Starboard 2048x2048)")


def generate_wing_textures():
    """
    Wing UV mapping:
      u in [0, 1] -> spanwise fraction (0 = root, 1 = wingtip before sharklet)
      v in [0, 1] -> chordwise fraction (0 = leading edge, 1 = trailing edge)
    """
    W, H = 2048, 2048
    img_alb = Image.new("RGB", (W, H), WING_GREY)
    img_rgh = Image.new("L", (W, H), 68)   # ~0.27 satin wing paint
    img_bmp = Image.new("L", (W, H), 128)
    img_met = Image.new("L", (W, H), 15)

    d_alb = ImageDraw.Draw(img_alb)
    d_rgh = ImageDraw.Draw(img_rgh)
    d_bmp = ImageDraw.Draw(img_bmp)
    d_met = ImageDraw.Draw(img_met)

    # Metallic leading edge anti-ice strip (v = 0..0.07 -> PIL y = H*0.93..H)
    # Wait: in PIL, y=0 is v=1.0 (trailing edge), y=H is v=0.0 (leading edge)!
    le_y0 = int(H * 0.91)
    d_alb.rectangle([0, le_y0, W, H], fill=(214, 218, 224))
    d_met.rectangle([0, le_y0, W, H], fill=215)
    d_rgh.rectangle([0, le_y0, W, H], fill=42)

    # Corogard darker metallic-grey center structural wingbox (v = 0.22..0.66 -> PIL y = 0.34*H..0.78*H)
    cg_y0, cg_y1 = int(H * 0.34), int(H * 0.78)
    cg_x0, cg_x1 = int(W * 0.03), int(W * 0.86)
    d_alb.rectangle([cg_x0, cg_y0, cg_x1, cg_y1], fill=COROGARD_GREY)
    d_met.rectangle([cg_x0, cg_y0, cg_x1, cg_y1], fill=70)
    d_rgh.rectangle([cg_x0, cg_y0, cg_x1, cg_y1], fill=82)

    # Subtle realistic spanwise spar lines & delicate chordwise panel lines (NEVER ladder-like!)
    for yf in [0.22, 0.34, 0.78, 0.91]:
        yy = int(yf * H)
        d_bmp.line([(0, yy), (W, yy)], fill=116, width=2)
        d_alb.line([(0, yy), (W, yy)], fill=(172, 178, 186), width=1)

    for i in range(1, 16):
        xx = int(i / 16.0 * W)
        # Keep leading-edge metallic anti-ice slat strip sleek & clean!
        d_bmp.line([(xx, cg_y0), (xx, cg_y1)], fill=120, width=1)
        d_alb.line([(xx, cg_y0), (xx, cg_y1)], fill=(154, 160, 170), width=1)

    # Emergency overwing escape walkway markings (yellow/black dashed arrows near root!)
    wx0, wx1 = int(W * 0.04), int(W * 0.24)
    wy0, wy1 = int(H * 0.38), int(H * 0.68)
    d_alb.rectangle([wx0, wy0, wx1, wy1], outline=(55, 58, 62), width=5)
    d_alb.rectangle([wx0 + 7, wy0 + 7, wx1 - 7, wy1 - 7], outline=YELLOW_MARK, width=3)

    # Red "NO STEP" boundary line along aft spoiler/flap zone
    ns_y = int(H * 0.31)
    d_alb.line([(int(W * 0.04), ns_y), (int(W * 0.90), ns_y)], fill=RED_MARK, width=4)
    f_ns = load_font(FONT_REG_CANDIDATES, 26)
    for xf in [0.16, 0.38, 0.60, 0.80]:
        d_alb.text((int(W * xf), ns_y - 34), "NO STEP", font=f_ns, fill=RED_MARK)

    # Subtle fuel access oval panels along wingbox
    for i in range(12):
        px = int((0.08 + i * 0.068) * W)
        py = int(0.56 * H)
        d_alb.ellipse([px - 18, py - 12, px + 18, py + 12], outline=(130, 136, 145), width=2)
        d_bmp.ellipse([px - 18, py - 12, px + 18, py + 12], outline=85, width=2)

    img_alb.save(os.path.join(OUT_DIR, "wing_albedo.png"))
    img_rgh.save(os.path.join(OUT_DIR, "wing_roughness.png"))
    img_bmp.save(os.path.join(OUT_DIR, "wing_bump.png"))
    height_to_normal_image(img_bmp, strength=1.2).save(os.path.join(OUT_DIR, "wing_normal.png"))
    img_met.save(os.path.join(OUT_DIR, "wing_metallic.png"))
    print("Generated wing PBR textures + normal map (2048x2048)")


def generate_sharklet_textures():
    """
    Sharklet UV: u = chord (0 LE -> 1 TE), v = height (0 base -> 1 tip)
    Vibrant Wizz Air Pink/Magenta with deep Indigo swoop & crisp white WIZZ accent!
    """
    W, H = 1024, 1024
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]

    albedo = np.zeros((H, W, 3), dtype=np.float32)
    albedo[:, :] = WIZZ_PINK_BRIGHT

    # Deep indigo curved sweep across upper-aft portion of sharklet
    bnd = 0.42 + 0.45 * (1.0 - u) - 0.15 * np.sin(u * np.pi)
    t = np.clip((v - bnd + 0.015) / 0.03, 0.0, 1.0)
    m_blue = t * t * (3 - 2 * t)
    albedo = albedo * (1 - m_blue[..., None]) + np.array(WIZZ_INDIGO, dtype=np.float32) * m_blue[..., None]

    # Purple transition stripe
    bnd_p = bnd - 0.08
    tp = np.clip((v - bnd_p + 0.015) / 0.03, 0.0, 1.0)
    m_purp = tp * tp * (3 - 2 * tp) * (1 - m_blue)
    albedo = albedo * (1 - m_purp[..., None]) + np.array(WIZZ_PURPLE, dtype=np.float32) * m_purp[..., None]

    img = Image.fromarray(np.clip(albedo, 0, 255).astype(np.uint8), mode="RGB")
    img.save(os.path.join(OUT_DIR, "sharklet_albedo.png"))
    print("Generated sharklet texture (1024x1024)")


def generate_engine_textures():
    """
    PW1100G-JM Engine Cowling UV:
      u in [0, 1] -> axial from intake lip (0) to exhaust trailing edge (1)
      v in [0, 1] -> circumferential around nacelle
    Wizz Air engines are painted vivid Wizz Magenta/Pink with polished metallic intake lip,
    subtle dark cowling seam lines, cowling latches, and red danger intake triangles!
    """
    W, H = 2048, 1024
    img_alb = Image.new("RGB", (W, H), WIZZ_PINK)
    img_rgh = Image.new("L", (W, H), 48)   # glossy paint ~0.19
    img_met = Image.new("L", (W, H), 12)
    img_bmp = Image.new("L", (W, H), 128)

    d_alb = ImageDraw.Draw(img_alb)
    d_rgh = ImageDraw.Draw(img_rgh)
    d_met = ImageDraw.Draw(img_met)
    d_bmp = ImageDraw.Draw(img_bmp)

    # Polished bare aluminum intake lip (u = 0.00..0.11)
    lip_x = int(W * 0.11)
    d_alb.rectangle([0, 0, lip_x, H], fill=(224, 228, 234))
    d_met.rectangle([0, 0, lip_x, H], fill=242)
    d_rgh.rectangle([0, 0, lip_x, H], fill=26)

    # Subtle deep purple accent stripe on aft cowl edge (optional sleek neo detail)
    # Keep classic Wizz Air bold magenta cowl + dark metallic aft lip ring
    aft_x = int(W * 0.93)
    d_alb.rectangle([aft_x, 0, W, H], fill=(155, 160, 168))
    d_met.rectangle([aft_x, 0, W, H], fill=200)
    d_rgh.rectangle([aft_x, 0, W, H], fill=65)

    # Circumferential panel lines (intake seam, fan cowl seam, thrust reverser split seam!)
    for uf, w in [(0.11, 3), (0.28, 2), (0.60, 4), (0.93, 2)]:
        xx = int(uf * W)
        d_alb.line([(xx, 0), (xx, H)], fill=(80, 15, 50), width=w)
        d_bmp.line([(xx, 0), (xx, H)], fill=48, width=w + 1)
        d_rgh.line([(xx, 0), (xx, H)], fill=150, width=w)

    # Red/white intake hazard chevron on both sides of nacelle (v ≈ 0.25 and v ≈ 0.75)
    # Aspect-corrected for nacelle length (3.55 m along U=2048 px) vs circumference (8.1 m along V=1024 px):
    # 1 meter along U = 577 px, 1 meter along V = 126 px (ratio ~ 4.5:1)!
    f_warn = load_font(FONT_REG_CANDIDATES, 48)
    for idx_v, vf in enumerate([0.24, 0.76]):
        # Draw crisp stamp then pre-scale for cylindrical aspect ratio!
        st = Image.new("RGBA", (320, 96), (0, 0, 0, 0))
        dst = ImageDraw.Draw(st)
        dst.polygon([(8, 48), (78, 12), (78, 84)], fill=(250, 250, 255, 255))
        dst.polygon([(18, 48), (72, 20), (72, 76)], fill=(215, 22, 28, 255))
        dst.text((90, 22), "DANGER", font=f_warn, fill=(252, 252, 255, 255))
        # Flip vertically for port side (v=0.76 -> PIL y=0.24*H) so text is right-side-up!
        if vf > 0.5:
            st = st.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        else:
            st = st.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        # Aspect-correct: ~0.48 m long (275 px in U), ~0.16 m tall (22 px in V)
        st_scaled = st.resize((275, 24), Image.Resampling.LANCZOS)
        wy = int((1.0 - vf) * H) - 12
        wx = int(0.18 * W)
        img_alb.paste(st_scaled, (wx, wy), st_scaled)

    # Bottom cowling latches (near v = 0.0 and v = 1.0)
    for lx in [0.36, 0.44, 0.52, 0.68, 0.78]:
        px = int(lx * W)
        for py in [16, H - 24]:
            d_alb.rectangle([px - 14, py, px + 14, py + 10], fill=(165, 170, 178))
            d_met.rectangle([px - 14, py, px + 14, py + 10], fill=210)
            d_bmp.rectangle([px - 14, py, px + 14, py + 10], fill=70)

    img_alb.save(os.path.join(OUT_DIR, "engine_albedo.png"))
    img_rgh.save(os.path.join(OUT_DIR, "engine_roughness.png"))
    img_met.save(os.path.join(OUT_DIR, "engine_metallic.png"))
    img_bmp.save(os.path.join(OUT_DIR, "engine_bump.png"))
    height_to_normal_image(img_bmp, strength=1.6).save(os.path.join(OUT_DIR, "engine_normal.png"))
    print("Generated engine PBR textures + normal map (2048x1024)")


def generate_spinner_texture():
    """Conical spinner texture with iconic bold white spiral swirl on matte black cone!"""
    W, H = 512, 512
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]  # angle around cone
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]  # radial from tip (0) to base (1)
    # Crisp wide white PW1100G spinner spiral visible clearly from front!
    phase = (u - 1.15 * v) % 1.0
    swirl = (phase > 0.38) & (phase < 0.56) & (v > 0.10) & (v < 0.90)
    arr = np.full((H, W, 3), 20, dtype=np.uint8)
    arr[swirl] = (248, 248, 252)
    Image.fromarray(arr, mode="RGB").save(os.path.join(OUT_DIR, "spinner_albedo.png"))
    print("Generated spinner spiral texture (512x512)")


def generate_tire_texture():
    """Aircraft tire circumferential ribbed tread texture + bump."""
    W, H = 512, 512
    # u = across tire width, v = around circumference
    alb = np.full((H, W, 3), 30, dtype=np.uint8)
    bmp = np.full((H, W), 165, dtype=np.uint8)
    # 5 deep circumferential aviation grooves across tread center
    for gf in [0.28, 0.39, 0.50, 0.61, 0.72]:
        gx = int(gf * W)
        alb[:, gx - 8:gx + 8] = (16, 16, 18)
        bmp[:, gx - 8:gx + 8] = 40
    # Subtle rubber grain
    rng = np.random.default_rng(42)
    noise = rng.integers(-6, 7, size=(H, W), dtype=np.int16)
    bmp = np.clip(bmp.astype(np.int16) + noise, 0, 255).astype(np.uint8)
    Image.fromarray(alb, mode="RGB").save(os.path.join(OUT_DIR, "tire_albedo.png"))
    tire_bmp_img = Image.fromarray(bmp, mode="L")
    tire_bmp_img.save(os.path.join(OUT_DIR, "tire_bump.png"))
    height_to_normal_image(tire_bmp_img, strength=2.2).save(os.path.join(OUT_DIR, "tire_normal.png"))
    print("Generated tire tread textures + normal map (512x512)")


def generate_cockpit_textures():
    """
    Generates ultra-sharp 2K Airbus A320neo cockpit textures:
      - cockpit_mip.png      : 2048x1024 Main Instrument Panel (Airbus blue-grey grain, ISIS standby horizon,
                               digital UTC clock, LDG GEAR 3-green, AUTOBRAKE, brake pressure gauge,
                               loudspeaker grilles, panel seams, dzus fasteners & crisp placards!)
      - cockpit_fcu.png      : 2048x256 FCU & EFIS glareshield face aligned 1:1 with 3D rotary knobs!
      - cockpit_pedestal.png : 1024x1024 Center Pedestal (twin glowing MCDUs, throttle detents, ENG Master, RMPs)
      - cockpit_overhead.png : 1024x1024 Overhead panel (Korry pushbuttons, fire guards, ext light switches)
    """
    AIRBUS_BG      = (72, 86, 102)
    AIRBUS_BG_DK   = (56, 68, 82)
    PANEL_SEAM     = (26, 32, 39)
    WHITE_TXT      = (236, 241, 248)
    MUTED_TXT      = (185, 196, 208)
    AMBER_LCD      = (255, 182, 46)
    GREEN_LCD      = (52, 242, 138)
    BLUE_KORRY     = (48, 180, 255)
    RED_GUARD      = (216, 36, 42)

    f_lg  = load_font(FONT_REG_CANDIDATES, 26)
    f_sm  = load_font(FONT_REG_CANDIDATES, 19)
    f_xs  = load_font(FONT_REG_CANDIDATES, 14)
    f_lcd = load_font(FONT_REG_CANDIDATES, 42)
    f_clk = load_font(FONT_REG_CANDIDATES, 28)

    # Helper to add realistic powder-coated aircraft panel micro-grain!
    def add_grain(img, amp=4):
        arr = np.array(img, dtype=np.int16)
        rng = np.random.default_rng(123)
        arr = np.clip(arr + rng.integers(-amp, amp + 1, size=arr.shape), 0, 255).astype(np.uint8)
        return Image.fromarray(arr, mode="RGB")

    # =========================================================================
    # 1. MAIN INSTRUMENT PANEL (MIP) — 2048 x 1024
    # Mapped cleanly across X = [-0.94 .. +0.94 m] (u=0..1), Z = [3.34 .. 3.94 m] (v=0..1)
    # =========================================================================
    W, H = 2048, 1024
    mip = Image.new("RGB", (W, H), AIRBUS_BG)
    d = ImageDraw.Draw(mip)

    def mx(x_m): return int((x_m + 0.94) / 1.88 * (W - 1))
    def mz(z_m): return int((1.0 - (z_m - 3.34) / 0.60) * (H - 1))

    # Subtle vertical & horizontal structural panel bay subdivisions
    bays = [(-0.92, -0.76), (-0.75, -0.25), (-0.24, +0.24), (+0.25, +0.75), (+0.76, +0.92)]
    for (x0, x1) in bays:
        d.rounded_rectangle([mx(x0), mz(3.92), mx(x1), mz(3.36)], radius=10, fill=(68, 82, 98), outline=PANEL_SEAM, width=4)
        # Corner Dzus fastener screws
        for sx in (x0 + 0.02, x1 - 0.02):
            for sz in (3.90, 3.38):
                cx, cy = mx(sx), mz(sz)
                d.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=(42, 48, 56), outline=(110, 122, 134), width=1)
                d.line([(cx - 4, cy), (cx + 4, cy)], fill=(18, 22, 26), width=2)

    # Outer Capt & FO Loudspeaker Grilles + PFD/ND brightness rotary placards
    for side in (-1, 1):
        gx0 = mx(side * 0.84) - 52
        gy0 = mz(3.86)
        d.rounded_rectangle([gx0, gy0, gx0 + 104, gy0 + 120], radius=8, fill=(44, 52, 62), outline=PANEL_SEAM, width=3)
        for r in range(8):
            for c in range(7):
                d.ellipse([gx0 + 12 + c * 13, gy0 + 12 + r * 13, gx0 + 18 + c * 13, gy0 + 18 + r * 13], fill=(18, 22, 26))
        # PFD / ND dimmer knobs & labels below speaker
        ky = gy0 + 165
        d.text((gx0 + 10, ky - 22), "PFD    ND", font=f_xs, fill=WHITE_TXT)
        for dx in (24, 78):
            d.ellipse([gx0 + dx - 18, ky, gx0 + dx + 18, ky + 36], fill=(32, 38, 44), outline=(140, 152, 164), width=2)
            d.line([(gx0 + dx, ky + 4), (gx0 + dx, ky + 16)], fill=WHITE_TXT, width=3)
        # Red AUTOLAND / Sidestick Priority annunciator
        ay = ky + 70
        d.rectangle([gx0 + 10, ay, gx0 + 94, ay + 46], fill=(24, 28, 34), outline=(110, 122, 135), width=2)
        d.text((gx0 + 18, ay + 14), "AUTO LAND", font=f_xs, fill=(140, 60, 64))

    # ISIS (Integrated Standby Instrument System) at X = -0.175 m, Z = 3.80 m!
    ix, iz = mx(-0.175), mz(3.80)
    iw, ih = 64, 64
    d.rounded_rectangle([ix - iw, iz - ih, ix + iw, iz + ih], radius=8, fill=(24, 28, 34), outline=(15, 18, 22), width=4)
    # Mini sky/ground standby horizon inside ISIS
    d.rectangle([ix - 48, iz - 46, ix + 48, iz], fill=(32, 118, 202))
    d.rectangle([ix - 48, iz, ix + 48, iz + 46], fill=(122, 74, 34))
    d.line([(ix - 48, iz), (ix + 48, iz)], fill=(255, 255, 255), width=2)
    d.rectangle([ix - 14, iz - 3, ix + 14, iz + 3], fill=(255, 212, 42))
    d.text((ix - 44, iz - 42), "138", font=f_xs, fill=WHITE_TXT)
    d.text((ix + 12, iz - 42), "0820", font=f_xs, fill=GREEN_LCD)
    d.text((ix - 34, iz + 48), "STD  1013", font=f_xs, fill=BLUE_KORRY)

    # Airbus Digital UTC Clock at X = -0.175 m, Z = 3.57 m!
    cx, cz = mx(-0.175), mz(3.58)
    d.rounded_rectangle([cx - 58, cz - 54, cx + 58, cz + 54], radius=10, fill=(26, 30, 36), outline=PANEL_SEAM, width=4)
    d.text((cx - 46, cz - 46), "UTC / CHR", font=f_xs, fill=MUTED_TXT)
    d.rectangle([cx - 48, cz - 22, cx + 48, cz + 14], fill=(10, 14, 16), outline=(72, 82, 92), width=2)
    d.text((cx - 42, cz - 18), "21:48", font=f_clk, fill=AMBER_LCD)
    d.rectangle([cx - 48, cz + 22, cx + 48, cz + 44], fill=(10, 14, 16))
    d.text((cx - 38, cz + 25), "00:42 ET", font=f_xs, fill=GREEN_LCD)

    # Right of Upper ECAM (X = +0.175 m): LDG GEAR 3-Green Indicator + AUTOBRAKE + Triple Brake Gauge!
    rx = mx(+0.175)
    # 1) LDG GEAR 3-Green Annunciator Panel (Z = 3.84 m)
    ry1 = mz(3.84)
    d.rounded_rectangle([rx - 62, ry1 - 36, rx + 62, ry1 + 36], radius=6, fill=(46, 56, 68), outline=PANEL_SEAM, width=3)
    d.text((rx - 44, ry1 - 30), "LDG GEAR", font=f_xs, fill=WHITE_TXT)
    for gx in (-34, 0, +34):
        d.rectangle([rx + gx - 14, ry1 - 8, rx + gx + 14, ry1 + 26], fill=(14, 24, 18), outline=(120, 132, 144), width=2)
        d.polygon([(rx + gx - 9, ry1 + 2), (rx + gx + 9, ry1 + 2), (rx + gx, ry1 + 18)], fill=GREEN_LCD)

    # 2) AUTO BRK (LO / MED / MAX) Panel (Z = 3.74 m)
    ry2 = mz(3.74)
    d.rounded_rectangle([rx - 62, ry2 - 28, rx + 62, ry2 + 28], radius=6, fill=(46, 56, 68), outline=PANEL_SEAM, width=3)
    d.text((rx - 42, ry2 - 24), "AUTO BRK", font=f_xs, fill=WHITE_TXT)
    for gx, lbl, lit in [(-36, "LO", False), (0, "MED", True), (+36, "MAX", False)]:
        d.rectangle([rx + gx - 15, ry2 - 4, rx + gx + 15, ry2 + 20], fill=(18, 24, 30), outline=(110, 122, 134), width=2)
        if lit:
            d.rectangle([rx + gx - 11, ry2, rx + gx + 11, ry2 + 6], fill=BLUE_KORRY)
        d.text((rx + gx - 11, ry2 + 7), lbl, font=f_xs, fill=WHITE_TXT)

    # 3) Landing Gear Lever Slot Placard (Z = 3.57 m)
    ry3 = mz(3.56)
    d.rounded_rectangle([rx - 52, ry3 - 58, rx + 52, ry3 + 58], radius=6, fill=(42, 50, 60), outline=PANEL_SEAM, width=3)
    d.rectangle([rx - 12, ry3 - 42, rx + 12, ry3 + 42], fill=(14, 16, 20))
    d.text((rx + 18, ry3 - 40), "UP", font=f_xs, fill=WHITE_TXT)
    d.text((rx + 16, ry3 + 22), "DN", font=f_xs, fill=GREEN_LCD)
    d.polygon([(rx - 30, ry3 - 30), (rx - 22, ry3 - 44), (rx - 14, ry3 - 30)], fill=RED_GUARD)

    # Lower MIP Placards (below PFD/ND: "AIRBUS A320neo · HA-LJA" & "NO SMOKING / SEAT BELTS")
    d.rounded_rectangle([mx(-0.56), mz(3.46), mx(-0.42), mz(3.41)], radius=4, fill=(24, 28, 34), outline=(140, 152, 164), width=2)
    d.text((mx(-0.545), mz(3.45)), "HA-LJA", font=f_sm, fill=WHITE_TXT)

    mip = add_grain(mip, amp=3)
    mip.save(os.path.join(OUT_DIR, "cockpit_mip.png"))

    # =========================================================================
    # 2. FCU & EFIS GLARESHIELD FACE — 2048 x 256 (Aligned 1:1 with 3D Knobs!)
    # Mapped across X = [-0.82 .. +0.82 m] (u=0..1), Z = [3.89 .. 4.01 m] (v=0..1)
    # =========================================================================
    W, H = 2048, 256
    fcu = Image.new("RGB", (W, H), (56, 68, 82))
    d = ImageDraw.Draw(fcu)
    d.rectangle([0, 0, W - 1, H - 1], outline=PANEL_SEAM, width=6)

    def fx(x_m): return int((x_m + 0.82) / 1.64 * (W - 1))

    # Outer Master Warning (Red) & Master Caution (Amber) at X = ±0.76 m
    for side in (-1, 1):
        cx = fx(side * 0.76)
        d.rounded_rectangle([cx - 46, 32, cx + 46, 108], radius=6, fill=(195, 24, 28), outline=(255, 140, 140), width=3)
        d.text((cx - 32, 58), "WARN", font=f_sm, fill=WHITE_TXT)
        d.rounded_rectangle([cx - 46, 134, cx + 46, 210], radius=6, fill=(218, 142, 18), outline=(255, 232, 130), width=3)
        d.text((cx - 32, 160), "CAUT", font=f_sm, fill=(20, 20, 20))

    # Left & Right EFIS Panels (X = -0.66..-0.38 and +0.38..+0.66)
    for ex0, ex1, qx in [(-0.68, -0.37, -0.62), (+0.37, +0.68, +0.62)]:
        d.rounded_rectangle([fx(ex0), 16, fx(ex1), H - 16], radius=8, fill=(64, 78, 94), outline=PANEL_SEAM, width=3)
        # QNH LCD strictly ABOVE the QNH rotary knob!
        qx_px = fx(qx)
        d.text((qx_px - 32, 22), "QNH", font=f_xs, fill=WHITE_TXT)
        d.rectangle([qx_px - 56, 42, qx_px + 56, 98], fill=(12, 15, 18), outline=(105, 118, 132), width=2)
        d.text((qx_px - 48, 48), "1013", font=f_lcd, fill=AMBER_LCD)
        # FD & LS lit green buttons cleanly to the side of QNH
        bx_base = fx(ex0 + 0.14) if qx < 0 else fx(ex0 + 0.03)
        for off, lbl in [(0, "FD"), (78, "LS")]:
            d.rectangle([bx_base + off, 42, bx_base + off + 62, 98], fill=(22, 28, 34), outline=(140, 152, 165), width=2)
            d.rectangle([bx_base + off + 10, 50, bx_base + off + 52, 60], fill=GREEN_LCD)
            d.text((bx_base + off + 16, 68), lbl, font=f_sm, fill=WHITE_TXT)
        d.text((fx(ex0) + 18, 212), "CSTR   WPT   VOR   NDB   ARPT", font=f_xs, fill=MUTED_TXT)

    # Center FCU Autopilot Bay (X = -0.35 .. +0.35 m)
    d.rounded_rectangle([fx(-0.35), 14, fx(+0.35), H - 14], radius=8, fill=(60, 72, 86), outline=PANEL_SEAM, width=3)
    # 4 Amber LCD windows positioned cleanly in upper half (y=44..102), while 3D knobs sit cleanly BELOW at y=165!
    fcu_windows = [
        (-0.26, "SPD", "138"),
        (-0.09, "HDG", "270"),
        (+0.09, "ALT", "03000"),
        (+0.26, "V/S", "-0700"),
    ]
    for wx_m, lbl, val in fcu_windows:
        wx = fx(wx_m)
        hw = 78 if len(val) > 3 else 58
        d.text((wx - 24, 20), lbl, font=f_sm, fill=WHITE_TXT)
        d.rectangle([wx - hw, 44, wx + hw, 102], fill=(12, 15, 18), outline=(105, 118, 132), width=2)
        d.text((wx - hw + 12, 50), val, font=f_lcd, fill=AMBER_LCD)

    # AP1 / A/THR / AP2 / LOC / APPR green lit buttons cleanly between knobs at bottom!
    for bx_m, lbl, on in [(-0.175, "LOC", True), (-0.00, "A/THR", True), (+0.175, "APPR", True)]:
        bx = fx(bx_m)
        d.rectangle([bx - 36, 128, bx + 36, 188], fill=(22, 28, 34), outline=(140, 152, 165), width=2)
        if on:
            d.rectangle([bx - 24, 136, bx + 24, 146], fill=GREEN_LCD)
        d.text((bx - 24, 156), lbl, font=f_xs, fill=WHITE_TXT)

    fcu = add_grain(fcu, amp=3)
    fcu.save(os.path.join(OUT_DIR, "cockpit_fcu.png"))

    # =========================================================================
    # 3. OVERHEAD PANEL — 1024 x 1024
    # =========================================================================
    W, H = 1024, 1024
    ovh = Image.new("RGB", (W, H), AIRBUS_BG)
    d = ImageDraw.Draw(ovh)
    cols = [(24, 326), (348, 676), (698, 1000)]
    for (x0, x1) in cols:
        d.rectangle([x0, 20, x1, H - 20], outline=PANEL_SEAM, width=4)
        y = 36
        sections = ["ADIRS / FLT CTL", "HYD / FUEL PUMPS", "ELEC / GEN / APU", "AIR COND / PACKS", "ANTI ICE / EXT LT"]
        for s_idx, title in enumerate(sections):
            sh = 178
            d.rectangle([x0 + 8, y, x1 - 8, y + sh], fill=(64, 77, 92), outline=(42, 50, 60), width=2)
            d.rectangle([x0 + 18, y + 8, x1 - 18, y + 32], fill=(48, 58, 70))
            d.text((x0 + 26, y + 10), title, font=f_sm, fill=WHITE_TXT)
            for r in range(2):
                for c in range(4):
                    bx = x0 + 28 + c * 66
                    by = y + 48 + r * 58
                    d.rectangle([bx, by, bx + 42, by + 38], fill=(24, 28, 34), outline=(140, 152, 165), width=2)
                    if (s_idx + r + c) % 5 == 0:
                        d.rectangle([bx + 5, by + 5, bx + 37, by + 16], fill=BLUE_KORRY)
                        d.text((bx + 10, by + 18), "ON", font=f_xs, fill=WHITE_TXT)
                    elif (s_idx == 2 and c == 1 and r == 0):
                        d.rectangle([bx + 5, by + 20, bx + 37, by + 33], fill=GREEN_LCD)
                    elif (s_idx == 4 and r == 1):
                        d.ellipse([bx + 10, by + 8, bx + 32, by + 30], fill=(195, 202, 210), outline=(40, 45, 52), width=2)
                    elif (s_idx == 0 and c == 0 and r == 0):
                        d.rectangle([bx - 2, by - 2, bx + 44, by + 40], outline=RED_GUARD, width=4)
                        d.text((bx + 6, by + 10), "FIRE", font=f_xs, fill=RED_GUARD)
                    else:
                        d.text((bx + 6, by + 11), "AUTO", font=f_xs, fill=(170, 180, 192))
            y += sh + 12
    ovh = add_grain(ovh, amp=3)
    ovh.save(os.path.join(OUT_DIR, "cockpit_overhead.png"))

    # =========================================================================
    # 4. CENTER PEDESTAL (MCDUs, Throttle Gate, Engine Masters, Radios) — 1024x1024
    # =========================================================================
    W, H = 1024, 1024
    ped = Image.new("RGB", (W, H), AIRBUS_BG)
    d = ImageDraw.Draw(ped)
    for mx_px in [48, 560]:
        d.rounded_rectangle([mx_px, 30, mx_px + 416, 460], radius=10, fill=(42, 48, 56), outline=PANEL_SEAM, width=4)
        d.rectangle([mx_px + 44, 52, mx_px + 372, 248], fill=(8, 14, 12), outline=(85, 95, 105), width=3)
        d.text((mx_px + 58, 66),  "PERF APPR   RWY 27", font=f_sm, fill=WHITE_TXT)
        d.text((mx_px + 58, 100), "QNH 1013   VAPP 138", font=f_sm, fill=GREEN_LCD)
        d.text((mx_px + 58, 132), "FLAPS FULL  MDA 200", font=f_sm, fill=GREEN_LCD)
        d.text((mx_px + 58, 168), "WIZZ AIR  HA-LJA", font=f_sm, fill=(235, 70, 175))
        d.text((mx_px + 58, 204), "ILS 110.30 / 270", font=f_sm, fill=AMBER_LCD)
        for r in range(5):
            for c in range(7):
                kx = mx_px + 52 + c * 46
                ky = 272 + r * 34
                d.rectangle([kx, ky, kx + 34, ky + 24], fill=(22, 24, 28), outline=(90, 98, 108), width=1)

    d.rounded_rectangle([265, 485, 759, 770], radius=10, fill=(46, 54, 64), outline=PANEL_SEAM, width=4)
    d.rectangle([420, 500, 604, 755], fill=(16, 18, 22))
    for dy, lbl in [(515, "TOGA"), (565, "FLX"), (615, "CL"), (675, "IDLE"), (725, "REV")]:
        col = AMBER_LCD if lbl == "REV" else WHITE_TXT
        d.text((300, dy), lbl, font=f_sm, fill=col)
        d.text((645, dy), lbl, font=f_sm, fill=col)

    # Flaps & Speedbrake side detent markings on pedestal!
    d.rounded_rectangle([48, 520, 238, 760], radius=8, fill=(52, 62, 74), outline=PANEL_SEAM, width=3)
    d.text((70, 535), "SPD BRK", font=f_sm, fill=WHITE_TXT)
    d.text((70, 575), "RET", font=f_xs, fill=MUTED_TXT)
    d.text((70, 645), "1/2", font=f_xs, fill=MUTED_TXT)
    d.text((70, 715), "FULL", font=f_xs, fill=AMBER_LCD)

    d.rounded_rectangle([786, 520, 976, 760], radius=8, fill=(52, 62, 74), outline=PANEL_SEAM, width=3)
    d.text((830, 535), "FLAPS", font=f_sm, fill=WHITE_TXT)
    for fi, fl in enumerate(["0", "1", "2", "3", "FULL"]):
        d.text((885, 575 + fi * 35), fl, font=f_xs, fill=WHITE_TXT)

    d.rounded_rectangle([48, 790, 976, 995], radius=10, fill=(56, 66, 78), outline=PANEL_SEAM, width=4)
    for rx_px, freq in [(76, "118.300"), (660, "121.900")]:
        d.rectangle([rx_px, 815, rx_px + 270, 965], fill=(42, 48, 56), outline=(85, 95, 105), width=2)
        d.rectangle([rx_px + 18, 835, rx_px + 252, 892], fill=(12, 14, 16))
        d.text((rx_px + 36, 845), freq, font=f_lcd, fill=AMBER_LCD)
        d.text((rx_px + 28, 915), "VHF1   VHF2   NAV", font=f_xs, fill=WHITE_TXT)
    d.text((405, 818), "ENG 1   MASTER   ENG 2", font=f_sm, fill=WHITE_TXT)
    d.text((420, 922), "NORM   IGN/START", font=f_xs, fill=WHITE_TXT)

    ped = add_grain(ped, amp=3)
    ped.save(os.path.join(OUT_DIR, "cockpit_pedestal.png"))
    print("Generated 2K Airbus A320neo cockpit textures (MIP, FCU, overhead, pedestal)")


if __name__ == "__main__":
    generate_fuselage_textures()
    generate_tail_textures()
    generate_wing_textures()
    generate_sharklet_textures()
    generate_engine_textures()
    generate_spinner_texture()
    generate_tire_texture()
    generate_cockpit_textures()
    print("ALL TEXTURES GENERATED SUCCESSFULLY!")
