import json
import math
import subprocess
import sys
from pathlib import Path
from PIL import Image
import numpy as np

PLAN_B_DIR = Path(__file__).resolve().parent.parent / "art"
SRC_DIR = PLAN_B_DIR / "layers_dialogue_pro"
POC_DIR = Path(__file__).resolve().parent
REV2D_BIN = POC_DIR / "Rev2D" / "bin" / "rev2d.js"
MODEL_DIR = POC_DIR / "furina_model"
V14_DIR = PLAN_B_DIR / "layers_v14"
V14 = (V14_DIR / "split.json").is_file()
if not V14 and (PLAN_B_DIR / "_raw_v14").exists():
    raise FileNotFoundError("Missing v14 split. Run python rev2d_poc/tools_split/hair_v14.py before building.")
if V14:
    if __package__:
        from .tools_split.clean_details_v14 import clean_details
    else:
        from tools_split.clean_details_v14 import clean_details
    MODEL_DIR = MODEL_DIR / "v14"  # keep the original JSON, textures and v1 comparison intact
TEX_DIR = MODEL_DIR / "textures"
MODEL_PATH = MODEL_DIR / "furina_dialogue_pro.r2d.json"
OPS_PATH = MODEL_DIR / "head_turn_ops.json"

CANVAS_W = 756
CANVAS_H = 1344
PAD = 2
EYE_MID_X = 378
IN_BETWEEN_DIR = PLAN_B_DIR / "layers_v4"
# Finer split (tools_split/): layers whose moving pieces were cut off, and the pieces themselves.
V5_DIR = PLAN_B_DIR / "layers_v5"
V5_BASE = {  # part id -> layer with its pieces removed (new texture id "<part>_v5"; v1 keeps the old one)
    "hair_bangs_center": "hair_bangs_base.png",
    "hair_back_crown": "hair_back_base.png",
    "coat_tail_back": "coat_tail_base.png",
    # body ornaments split with Nano Banana (tools_split/nb_body.py): brooches, lapel pin, chain, gems and
    # tassels lifted off, the coat / ribbon / thigh behind them repainted
    "torso_upper": "../layers_v7/torso_body.png",
    "leg_R": "../layers_v7/legR_body.png",
    # hat split with Nano Banana (tools_split/nb_hat.py): side rosette, feathers, crown drops and the top
    # of the hanging ribbon lifted off, the hat behind them repainted
    "hat_main": "../layers_v7/hat_body.png",
    "waist_bow_body": "waist_bow_core.png",
    # pendant (nb_pendant.py) and both tassels (nb_body.py) lifted off, the ribbon behind them painted by Nano Banana
    "waist_bow_tails": "../layers_v7/bowtails_body.png",
}
# piece id, file, drawn right above part, deformer it rides on, hinge (canvas px), swing at |param| = 1 (deg),
# physics parameter, physics preset (kind, length, damping, stiffness)
V5_PIECES = [
    ("bang_tip_L", "bang_tip_L.png", "hair_bangs_center", "warp_hair_bangs", (315, 229), 7, "PhysBangL", ("bang", 20, 0.14, 30)),
    ("bang_tip_C", "bang_tip_C.png", "hair_bangs_center", "warp_hair_bangs", (364, 246), 9, "PhysBangC", ("bang", 27, 0.12, 22)),
    ("bang_tip_R", "bang_tip_R.png", "hair_bangs_center", "warp_hair_bangs", (446, 242), 6, "PhysBangR", ("bang", 18, 0.15, 34)),
    ("bang_tip_RL", "bang_tip_RL.png", "hair_bangs_center", "warp_hair_bangs", (462, 284), 10, "PhysBangRL", ("bang", 31, 0.11, 17)),
    ("hair_back_tip_L", "hair_back_tip_L.png", "hair_back_crown", "warp_hair_back", (305, 292), 5, "PhysBackTipL", ("back", 34, 0.11, 12)),
    ("hair_back_tip_R", "hair_back_tip_R.png", "hair_back_crown", "warp_hair_back", (447, 292), 5, "PhysBackTipR", ("back", 30, 0.11, 14)),
    ("coat_flap_L", "coat_flap_L.png", "coat_tail_back", "warp_coat_tail", (214, 860), 6, "PhysCoatFlapL", ("coat", 70, 0.10, 7)),
    ("coat_flap_B", "coat_flap_B.png", "coat_tail_back", "warp_coat_tail", (300, 991), 6, "PhysCoatFlapB", ("coat", 80, 0.10, 6)),
    # coat ornaments, back to front. The chain hangs between two fixed ends: its lattice keeps the top row
    # and swings the bottom sideways, and the blue gem rides the chain's low point.
    ("torso_chain", "../layers_v7/torso_chain.png", "torso_upper", "warp_torso", (436, 621), 4, "PhysChain", ("chain", 26, 0.08, 4)),
    ("dangle_waist_gem", "../layers_v7/torso_gem.png", "torso_upper", "warp_torso_chain", (437, 623), 30, "PhysWaistGem", ("dangle", 42, 0.05, 1.2)),
    ("dangle_star_drop", "../layers_v7/torso_stardrop.png", "torso_upper", "warp_torso", (435, 418), 30, "PhysStarDrop", ("dangle", 32, 0.05, 1.5)),
    # pinned: they only nod on their pins
    ("torso_brooch_R", "../layers_v7/torso_broochR.png", "torso_upper", "warp_torso", (438, 392), 5, "PhysStarBrooch", ("torsopiece", 24, 0.14, 26)),
    ("torso_pin", "../layers_v7/torso_pin.png", "torso_upper", "warp_torso", (320, 406), 5, "PhysLapelPin", ("torsopiece", 22, 0.15, 30)),
    # the throat jewel hangs from the bead under the cravat knot
    ("torso_brooch", "../layers_v7/torso_brooch.png", "torso_upper", "warp_torso", (377, 359), 8, "PhysThroatJewel", ("torsopiece", 30, 0.12, 18)),
    ("tassel_L", "../layers_v7/bowtails_tasselL.png", "waist_bow_tails", "warp_bow_tails", (257, 695), 30, "PhysTasselL", ("dangle", 30, 0.07, 2.2)),
    ("tassel_R", "../layers_v7/bowtails_tasselR.png", "waist_bow_tails", "warp_bow_tails", (296, 714), 30, "PhysTasselR", ("dangle", 33, 0.07, 2.0)),
    ("dangle_garter_drop", "../layers_v7/legR_drop.png", "leg_R", "bone_root", (481, 757), 30, "PhysGarterDrop", ("legdangle", 30, 0.05, 1.5)),
    ("dangle_hat_drop_L", "../layers_v7/hat_dropL.png", "hat_main", "warp_hat", (402, 88), 30, "PhysHatDropL", ("hatdangle", 30, 0.06, 2)),
    ("dangle_hat_drop_R", "../layers_v7/hat_dropR.png", "hat_main", "warp_hat", (456, 106), 30, "PhysHatDropR", ("hatdangle", 34, 0.06, 2)),
    # feathers turn about their quills, tucked into the rosette; the rosette itself only nods on its pin
    ("hat_plume", "../layers_v7/hat_plume.png", "hat_main", "warp_hat", (476, 194), 12, "PhysHatFeather", ("hatpiece", 30, 0.10, 10)),
    ("hat_flower", "../layers_v7/hat_flower.png", "hat_main", "warp_hat", (490, 186), 3, "PhysHatFlower", ("hatpiece", 30, 0.16, 30)),
    ("bow_wing_L", "bow_wing_L.png", "waist_bow_body", "bone_waist_bow", (302, 556), 7, "PhysBowWingL", ("bow", 24, 0.12, 16)),
    ("bow_wing_R", "bow_wing_R.png", "waist_bow_body", "bone_waist_bow", (351, 552), 7, "PhysBowWingR", ("bow", 26, 0.12, 14)),
    # diamond + teardrop under the knot: its string starts under the knot's gold spike
    ("dangle_bow_pendant", "dangle_bow_pendant.png", "waist_bow_tails", "bone_waist_bow", (326, 596), 30, "PhysBowPendant", ("dangle", 38, 0.05, 1.4)),
]

SOFT_SHOULDER_L = ["arm_L_hip", "arm_L_hip_mid", "arm_L_chest", "arm_L_chest_mid", "arm_L_wipe"]
SOFT_SHOULDER_R = ["arm_R_think", "arm_R_think_mid", "arm_R_raise_think_mid", "arm_R_open_mid", "arm_R_point_mid", "arm_R_laugh"]
SHOULDER_PIVOT = {"L": (294, 392), "R": (462, 392)}
# rotation weight by distance from the shoulder: 0 inside r0 (the cap stays put), 1 beyond r1
SOFT_SHOULDER_R0, SOFT_SHOULDER_R1 = 22.0, 95.0

# Left pose arms cut at the elbow and wrist (tools_split, layers_v5/arm_L_*.json): the upper arm
# hangs behind the torso like the idle arm, forearm and hand stay in front, each on its own hinge.
# arm: (elbow pivot, wrist pivot or None for the in-betweens), canvas px
ARM_SPLIT_L = {
    "arm_L_hip": ((205, 502), (252, 598)),
    "arm_L_hip_mid": ((172, 532), None),
    "arm_L_chest": ((214, 536), (302, 432)),
    "arm_L_chest_mid": ((222, 578), None),
    # wiping a tear (tools_split/make_wipe_arm.py): forearm and fist at the eye, upper arm behind
    "arm_L_wipe": ((198, 404), None),
}
ARM_L_WEIGHT = {"arm_L_hip": "PoseL_Hip", "arm_L_chest": "PoseL_Chest", "arm_L_hip_mid": "PoseL_HipMid", "arm_L_chest_mid": "PoseL_ChestMid",
                "arm_L_wipe": "PoseL_Wipe"}
# signature poses drawn by Nano Banana 3 (tools_inbetween/nb_pose.py, layers_v10): full-arm textures
NEW_POSE_ARMS = {"arm_R_laugh": "arm_R_laugh.png", "arm_L_wipe": "arm_L_wipe_full.png"}
# top of the ribbon hanging from under the hat brim (drawn behind the brim, swings with the rest of
# the ribbon on warp_hat_ribbon)
HAT_TAIL = "hat_tail.png"
POSE_L_BEND, POSE_L_WRIST = 12, 18  # hinge range (deg) of PoseLBend / PoseLWrist


def arm_pieces(arm):
    return ("upper", "fore", "hand") if ARM_SPLIT_L[arm][1] else ("upper", "fore")


# Hair redrawn as independent strands (tools_split/nb_hair.py + hair_strands.py, layers_v7): Nano
# Banana 3 mapped each layer's locks and painted the parts hidden under the locks in front. Every
# strand bends on its own lattice about its root: one parameter bends the whole lock, one the tip
# (two-segment pendulum, so the tip lags into an S-curve).
V7_DIR = PLAN_B_DIR / "layers_v7"
# The strands made exclusive across layers (tools_split/hair_exclusive.py, layers_v12): the original
# layer split had put the same locks into several hair layers, which swung apart as duplicates. Each
# lock is in one layer only, and the back hair is the inside of the bob behind the face. When present
# it replaces layers_v7 for the strand textures (the lock geometry for the physics stays layers_v7's).
V12_DIR = PLAN_B_DIR / "layers_v12"
# The hair split again from the drawing itself (tools_split/hair_resplit.py, layers_v13): Nano Banana 3
# mapped the drawing's hair into layers, every hair pixel of the drawing is in one lock only, and each
# lock is completed under the locks in front of it (any layer) with Nano Banana's drawing of it. At
# rest the locks are the drawing pixel for pixel. Preferred over layers_v12 (curls included).
V13_DIR = PLAN_B_DIR / "layers_v13"
HAIR_DIR = V14_DIR if V14 else next((d for d in (V13_DIR, V12_DIR) if (d / "back_strands.json").exists()), V7_DIR)
HAIR_CURLS = {"hair_curl_L": "curlL.png", "hair_curl_R": "curlR.png"} if HAIR_DIR in (V13_DIR,V14_DIR) else {}
# Half-open mouths between the closed mouth and each vowel (tools_split/nb_mouth.py): lip sync cuts
# closed -> half -> open instead of cross-fading drawings.
V8_DIR = PLAN_B_DIR / "layers_v8"
HALF_MOUTHS = [v for v in "aiueo" if (V8_DIR / f"mouth_{v}_half.png").exists()]
# Expression kit drawn in place by Nano Banana 3 (tools_split/nb_expr.py, layers_v9): extra eye styles,
# resting mouths and overlay effects; with the brow shapes they combine into many more faces.
V9_DIR = PLAN_B_DIR / "layers_v9"
EXTRA_EYES = [n for n in ("teary", "sparkle", "shock", "squeeze") if (V9_DIR / f"eye_{n}.png").exists()]
EXTRA_MOUTHS = [n for n in ("wavy", "cat", "frown", "grit", "sob") if (V9_DIR / f"mouth_{n}.png").exists()]
# effect: (warp it rides on, "face" = under the hair / "top" = over everything)
FX_LAYERS = {
    "tears": ("warp_face_plane", "face"),
    "blushlines": ("warp_face_plane", "face"),
    "sweat": ("warp_head", "top"),
    "anger": ("warp_head", "top"),
    "gloom": ("warp_head", "top"),
}
FX = [n for n in FX_LAYERS if (V9_DIR / f"fx_{n}.png").exists()]
# layer part -> (strand layer, its warp, bend at |param| = 1 in degrees: (whole lock, tip), physics preset)
HAIR_STRAND_LAYERS = {
    "hair_bangs_center": ("bangs", "warp_hair_bangs", (7.0, 11.0), "bang"),
    "hair_side_L": ("sideL", "warp_hair_side_L", (5.0, 13.0), "side"),
    "hair_side_R": ("sideR", "warp_hair_side_R", (5.0, 13.0), "side"),
    "hair_back_crown": ("back", "warp_hair_back", (4.0, 9.0), "back"),
}
# the curls hang from the end of a side lock and ride on it
CURL_ON_STRAND = {"warp_hair_curl_L": "l_lowIn", "warp_hair_curl_R": "r_lowIn"}
# the two bits of the crown under the hat brim (back layer in layers_v13) are the top of the head: on the
# back hair's lattice (which moves against the head for depth) they slid ~15 px against the side hair and
# the brim and the backdrop showed between them
CROWN_ON_HEAD = {"k_crownL", "k_crownR"}


def load_hair_strands():
    out = {}
    for part, (layer, warp, bend, preset) in HAIR_STRAND_LAYERS.items():
        p = HAIR_DIR / f"{layer}_strands.json"
        if p.exists():
            strands = json.loads(p.read_text(encoding="utf-8"))["strands"]
            out[part] = dict(layer=layer, warp=warp, bend=bend, preset=preset, strands=strands)
    return out


# Shoulder bows split with Nano Banana (tools_split/nb_body.py, ARM_BOWS): in every arm drawing that shows
# the little ribbon bow, the bow is lifted off and the sleeve and band behind it repainted. The arm is
# drawn from layers_v7/<arm>_body.png, the bow from <arm>_bow.png, hinged on the knot under the gold leaf.
# Per side one pendulum for the idle arm's bow (fed by ArmLSwing / ArmRSwing) and one shared by the pose
# arms' bows (only one pose drawing shows at a time; fed by PoseLSwing / PoseRSwing): the idle arm's whip
# into a pose goes on for a moment after the pose drawing is up, and must not kick its bow.
# arm part -> (deformer the arm rides on, knot (canvas px), side)
SHOULDER_BOWS = {
    "arm_upper_L": ("bone_arm_upper_L", (263, 445), "L"),
    "arm_L_hip_upper": ("warp_arm_pose_L", (248, 427), "L"),
    "arm_L_hip_mid_upper": ("warp_arm_pose_L", (246, 429), "L"),
    "arm_L_chest_mid_upper": ("warp_arm_pose_L", (256, 466), "L"),
    "arm_L_wipe_upper": ("warp_arm_pose_L", (250, 384), "L"),
    "arm_upper_R": ("bone_arm_upper_R", (492, 445), "R"),
    "arm_R_present_open": ("bone_pose_open_up", (496, 435), "R"),
    "arm_R_present_point": ("bone_pose_point_up", (496, 433), "R"),
    "arm_R_open_mid": ("warp_arm_pose_R", (508, 469), "R"),
    "arm_R_point_mid": ("warp_arm_pose_R", (505, 475), "R"),
}
SHOULDER_BOW_DEG = 15
V5_PIECES += [
    (f"sbow_{arm}", f"../layers_v7/{arm}_bow.png", arm, deformer, knot, SHOULDER_BOW_DEG,
     f"PhysShoulderBow{'' if arm.startswith('arm_upper') else 'Pose'}{side}",
     (f"sbow{'' if arm.startswith('arm_upper') else 'pose'}{side}", 16, 0.16, 60))
    for arm, (deformer, knot, side) in SHOULDER_BOWS.items()
]

HAIR_STRANDS = load_hair_strands()
# split pieces cut from a layer that is now drawn as strands are gone with it
V5_PIECES = [p for p in V5_PIECES if p[2] not in HAIR_STRANDS]
V5_BASE = {k: v for k, v in V5_BASE.items() if k not in HAIR_STRANDS}


def strand_draw_order(strands):
    """Back to front: a strand is drawn before every strand listed in its "under"."""
    ids = [s["id"] for s in strands][::-1]  # listed front to back
    under = {s["id"]: set(s.get("under", [])) for s in strands}
    order = []
    while ids:
        for i in ids:
            # i can go next once no remaining strand must be drawn before it, i.e. no remaining strand lies under i
            if not any(i in under[j] for j in ids if j != i):
                order.append(i)
                ids.remove(i)
                break
        else:
            order.extend(ids)
            break
    return order

# The original layer split left copies of the front hair (side locks, bangs) in the back hair layer
# where the front hides it. At rest they sit exactly under the originals, but the back locks swing
# on their own physics, so the copies showed as a second set of locks. Hidden copies are repainted
# from the back hair's own colours (in the shade of the locks in front); copied tips hanging below
# the back hair's own lower edge (the front locks' curls) are dropped.
FRONT_HAIR = ["09_hair_curl_L.png", "10_hair_curl_R.png", "07_hair_side_L.png", "08_hair_side_R.png", "06_hair_bangs_center.png"]
UNDER_HAIR = ["35_face_skin_clean.png", "36_ear_L.png", "37_ear_R.png", "41_neck.png"]
# Behind the neck: the drawing itself leaves the backdrop showing between the curls, the jaw and the
# collar under each ear, and the gap grows when the head (back hair, face, curls) lifts and turns
# while the collar stays. A patch of shaded inner hair on the neck bone fills the band between the
# curls: everything the rest pose covers, plus those gaps (the drawing's outline closed over them).
# x0, y0, x1, y1 (canvas px), fading out over the 8 px at each side: under the jaw only. Wider, the patch
# also filled the drawing's gaps beside the curls' outer side and showed over the shoulders on a tilt.
NECK_FILL_BOX = (322, 292, 436, 376)
NECK_FILL_CLOSE = 15  # px: openings narrower than this between curl and collar count as gaps to fill
# Nano Banana's repaint of the whole back hair, hidden part only (tools_split/nb_head.py back)
BACK_HAIR_NB = PLAN_B_DIR / "layers_v7" / "back_nb.png"
BACK_HAIR_INSET = (5.0, 9.0)  # px from the outline: no repaint closer than the first, full beyond the second
NECK_FILL_REACH = 2  # px the neck patch may reach past the gaps into the hair around them
NECK_FILL_DOWN = 10  # px it runs on down behind the collar
# The ears were cut straight where the face covers them (a strip along the cheek, a flat bottom). They
# hung on warp_head (+-3.5 deg turn) while the face plane turns +-9 deg, so a head turn slid the face
# off those cuts. Each ear now rides its own lattice that follows the face plane at the cheek.
EAR_ANCHOR = {"L": (330, 285), "R": (425, 285)}
STANDING = PLAN_B_DIR / "furina_live2d_standing_transparent.png"


def _load_f32(path):
    return np.asarray(Image.open(path).convert("RGBA")).astype(np.float32)


def _over(dst, src):
    a = src[..., 3:4] / 255.0
    da = dst[..., 3:4] / 255.0
    oa = a + da * (1 - a)
    out = np.empty_like(dst)
    out[..., :3] = (src[..., :3] * a + dst[..., :3] * da * (1 - a)) / np.maximum(oa, 1e-4)
    out[..., 3:4] = oa * 255
    return out


def strand_source(info, s):
    src = HAIR_DIR / f"{info['layer']}_{s['id']}.png"
    return src if src.exists() else HAIR_DIR / f"{info['layer']}_{s['id']}_visible.png"


def dedupe_back_hair(info):
    """Back hair strands without the copies of the front hair: strand id -> RGBA uint8 (canvas size)."""
    import cv2

    front = np.zeros((CANVAS_H, CANVAS_W, 4), np.float32)
    for f in FRONT_HAIR:
        front = _over(front, _load_f32(SRC_DIR / f))
    under = np.zeros((CANVAS_H, CANVAS_W), bool)
    for f in UNDER_HAIR:
        under |= _load_f32(SRC_DIR / f)[..., 3] > 128
    tex, copy = {}, {}
    for s in info["strands"]:
        t = _load_f32(strand_source(info, s))
        tex[s["id"]] = t
        copy[s["id"]] = (t[..., 3] > 25) & (front[..., 3] > 128) & (np.abs(t[..., :3] - front[..., :3]).sum(-1) < 36)
    if BACK_HAIR_NB.exists():
        return back_hair_from_redraw(info, tex, copy, front, _load_f32(BACK_HAIR_NB))
    # (no repaint yet) colour source: the back hair's own (not copied) pixels, painted back to front
    known = np.zeros((CANVAS_H, CANVAS_W), bool)
    rgb = np.zeros((CANVAS_H, CANVAS_W, 3), np.float32)
    for s in info["strands"][::-1]:  # listed front to back
        t = tex[s["id"]]
        m = (t[..., 3] > 200) & ~copy[s["id"]]
        rgb[m] = t[..., :3][m]
        known |= m
    ys, xs = np.nonzero(np.max([t[..., 3] for t in tex.values()], 0) > 25)
    y0, y1 = max(0, ys.min() - 12), min(CANVAS_H, ys.max() + 13)
    x0, x1 = max(0, xs.min() - 12), min(CANVAS_W, xs.max() + 13)
    patch = cv2.inpaint(np.clip(rgb[y0:y1, x0:x1], 0, 255).astype(np.uint8), (~known[y0:y1, x0:x1]).astype(np.uint8), 6, cv2.INPAINT_TELEA)
    fill = np.zeros_like(rgb)
    fill[y0:y1, x0:x1] = cv2.GaussianBlur(patch, (0, 0), 2.0).astype(np.float32) * 0.9
    # lowest pixel of the back hair itself (or the face / neck in front of it) per column
    body = known | under
    bottom = np.array([np.nonzero(body[:, x])[0].max() if body[:, x].any() else -1 for x in range(CANVAS_W)])
    bottom = np.maximum.reduce([np.roll(bottom, d) for d in range(-2, 3)])
    keep = np.arange(CANVAS_H)[:, None] <= bottom[None, :] + 1
    out = {}
    for sid, t in tex.items():
        c = copy[sid]
        o = t.copy()
        o[c & keep, :3] = fill[c & keep]
        o[c & ~keep] = 0
        out[sid] = np.clip(np.round(o), 0, 255).astype(np.uint8)
        print(f"  back hair {sid}: {int((c & keep).sum())} copied px repainted, {int((c & ~keep).sum())} dropped")
    return out


def back_hair_from_redraw(info, tex, copy, front, nb):
    """Back hair = what of it shows at rest (and the inside behind the face), over Nano Banana's repaint
    of the hidden rest (tools_split/nb_head.py back), so no lock of the front hair is drawn twice.
    Each repainted pixel joins the strand nearest to it."""
    import cv2

    head = np.zeros((CANVAS_H, CANVAS_W), bool)
    for f in UNDER_HAIR:
        head |= _load_f32(SRC_DIR / f)[..., 3] > 128
    seen = ~((front[..., 3] > 128) | head)
    # cut edges hidden at rest still show once the locks move: soft, not a pixel staircase
    seen_soft = cv2.GaussianBlur(seen.astype(np.float32), (0, 0), 0.9)
    # The back hair and the side locks swing on their own; a repaint reaching out to the outline showed
    # beside the side locks as a second, bluish fringe. It stays BACK_HAIR_INSET px inside the outline.
    sil = (_load_f32(STANDING)[..., 3] > 128).astype(np.uint8)
    dist = cv2.distanceTransform(sil, cv2.DIST_L2, 5)
    i0, i1 = BACK_HAIR_INSET
    inset = np.clip((dist - i0) / (i1 - i0), 0, 1)
    nb = nb.copy()
    nb[..., 3] *= inset * cv2.GaussianBlur((nb[..., 3] > 20).astype(np.float32), (0, 0), 1.0)
    ids = [s["id"] for s in info["strands"]]
    still = {s["id"] for s in info["strands"] if s.get("still")}
    own = {}
    for sid in ids:
        t = tex[sid].copy()
        t[copy[sid]] = 0
        if sid not in still:  # the inside behind the face is the back hair's own
            t[..., 3] *= seen_soft
        own[sid] = t
    union = np.max([o[..., 3] for o in own.values()], 0) > 25
    n, cc, st, _ = cv2.connectedComponentsWithStats(union.astype(np.uint8), connectivity=8)
    specks = np.isin(cc, [i for i in range(1, n) if st[i, cv2.CC_STAT_AREA] < 60])
    lab = np.full((CANVAS_H, CANVAS_W), -1, np.int32)
    for sid in ids[::-1]:  # listed front to back: the front one wins
        own[sid][specks] = 0
        lab[own[sid][..., 3] > 25] = ids.index(sid)
    known = lab >= 0
    _d, idx = cv2.distanceTransformWithLabels((~known).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    lut = np.zeros(idx.max() + 1, np.int32)
    lut[idx[known]] = lab[known]
    nearest = lut[idx]
    # the repaint is one mass behind everything: it goes with the still lock (the inside of the back
    # hair, which only rides the layer's lattice), so no swinging lock tears a piece out of it
    mass = next((ids.index(s) for s in ids if s in still), None)
    out = {}
    for k, sid in enumerate(ids):
        under = nb.copy()
        under[(nearest != k) if mass is None else np.full(nearest.shape, k != mass)] = 0
        o = _over(under, own[sid])  # the drawing on top, the repaint fills behind its soft edge
        solid = int((o[..., 3] > 128).sum())
        if solid < 30:
            # a lock that was all copies: nothing of it is left but soft fringes, which would swing as a
            # faint ghost. Kept as an invisible pixel at its root (its lattice still carries child locks).
            o[:] = 0
            rx, ry = (int(v) for v in next(s for s in info["strands"] if s["id"] == sid)["root"])
            o[ry, rx] = (0, 0, 0, 1)
        out[sid] = np.clip(np.round(o), 0, 255).astype(np.uint8)
        print(f"  back hair {sid}: {int((own[sid][..., 3] > 128).sum())} px drawn + {int((under[..., 3] > 128).sum())} px repainted"
              + (" -> emptied" if solid < 30 else ""))
    return out


def make_neck_fill(back):
    """Shaded inner hair behind the neck (see NECK_FILL_BOX), RGBA uint8 canvas size."""
    import cv2

    sil = (_load_f32(STANDING)[..., 3] > 128).astype(np.uint8)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (NECK_FILL_CLOSE, NECK_FILL_CLOSE))
    closed = cv2.morphologyEx(sil, cv2.MORPH_CLOSE, k)
    flood = closed.copy()
    cv2.floodFill(flood, np.zeros((CANVAS_H + 2, CANVAS_W + 2), np.uint8), (0, 0), 2)
    cover = cv2.erode((flood != 2).astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    # only the gaps themselves and what is behind the face, neck and coat (a little past them): not
    # behind the curls' outer side, where a swinging curl showed the patch over the shoulder
    body = np.zeros((CANVAS_H, CANVAS_W), bool)
    for f in ["35_face_skin_clean.png", "36_ear_L.png", "37_ear_R.png", "41_neck.png", "40_torso_upper.png"]:
        body |= _load_f32(SRC_DIR / f)[..., 3] > 128
    gaps = cover & (sil == 0)
    x0, y0, x1, y1 = NECK_FILL_BOX
    region = np.zeros_like(cover)
    region[y0:y1, x0:x1] = True
    gaps &= region
    # The patch is the gaps themselves (a hair's breadth into the curls and jaw around them), running on
    # down behind the collar so a lifted head still meets it. It rides the head lattice with the jaw and
    # the curls (hair_back_fill on warp_head): anything wider, or on the neck, came out beside the curls
    # as a block when the head tilted.
    reach = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * NECK_FILL_REACH + 1, 2 * NECK_FILL_REACH + 1))
    down = np.zeros_like(gaps)
    for dy in range(1, NECK_FILL_DOWN + 1):
        down[dy:] |= gaps[:-dy]
    cover = (cv2.dilate(gaps.astype(np.uint8), reach) > 0) | (down & body)
    # the inside of the back hair (its light blue, from just above its lower edge), in shadow
    hair = np.zeros((CANVAS_H, CANVAS_W, 4), np.float32)
    for t in back.values():
        hair = _over(hair, t.astype(np.float32))
    band = np.zeros((CANVAS_H, CANVAS_W), bool)
    band[y0:y0 + 50, x0:x1] = True
    px = hair[(hair[..., 3] > 200) & band][:, :3]
    base = np.median(px, 0) if len(px) else np.float32([150, 180, 215])
    t = np.clip((np.arange(CANVAS_H, dtype=np.float32) - y0) / (y1 - y0), 0, 1)[:, None, None]
    out = np.zeros((CANVAS_H, CANVAS_W, 4), np.float32)
    # in deep shadow behind the neck, with a crisp (anti-aliased, not blurred) edge: a pale patch with a
    # soft edge read as a smudge when a curl swung away from it
    out[..., :3] = base[None, None, :] * (0.72 - 0.15 * t)
    m = (cover & region).astype(np.uint8) * 255
    up = cv2.resize(m, (CANVAS_W * 4, CANVAS_H * 4), interpolation=cv2.INTER_LINEAR)
    up = (cv2.GaussianBlur(up, (0, 0), 2.0) >= 128).astype(np.float32)  # smooth the staircase at 4x
    out[..., 3] = cv2.resize(up, (CANVAS_W, CANVAS_H), interpolation=cv2.INTER_AREA) * 255.0
    return np.clip(np.round(out), 0, 255).astype(np.uint8)


IN_BETWEEN_ARMS = ["arm_L_hip_mid", "arm_L_chest_mid", "arm_R_open_mid", "arm_R_point_mid", "arm_R_think_mid", "arm_R_raise_think_mid"]
# Last canvas row that belongs to the upper eyelid in each lash layer (measured on the 12x zoom).
LID_SPLIT_Y = {"L": 271, "R": 272}


def crop_save_rgba(arr: np.ndarray, out_path: Path, pad: int = PAD):
    if V14:
        arr = clean_details(out_path.stem, arr)
    alpha = arr[:, :, 3]
    ys, xs = np.where(alpha > 0)
    if len(xs) == 0:
        raise ValueError(f"Empty alpha in {out_path.name}")
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(CANVAS_W, int(xs.max()) + 1 + pad)
    y1 = min(CANVAS_H, int(ys.max()) + 1 + pad)
    crop = arr[y0:y1, x0:x1]
    Image.fromarray(crop, mode="RGBA").save(out_path)
    return {
        "x": x0,
        "y": y0,
        "w": x1 - x0,
        "h": y1 - y0,
        "file": f"textures/{out_path.name}",
    }


def export_textures():
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    mapping = [
        ("hat_ribbon_back", "53_hat_ribbon_back.png"),
        ("hair_back_crown", "52_hair_back_crown.png"),
        ("coat_tail_back", "51_coat_tail_back.png"),
        ("arm_upper_R", "50_arm_upper_R.png"),
        ("arm_forearm_R", "49_arm_forearm_R.png"),
        ("arm_upper_L", "48_arm_upper_L.png"),
        ("arm_forearm_L", "47_arm_forearm_L.png"),
        ("arm_R_present_open", "46_arm_R_present_open.png"),
        ("arm_R_present_point", "45_arm_R_present_point.png"),
        ("leg_R", "44_leg_R.png"),
        ("leg_L", "43_leg_L.png"),
        ("shorts_pelvis", "42_shorts_pelvis.png"),
        ("neck", "41_neck.png"),
        ("torso_upper", "40_torso_upper.png"),
        ("waist_bow_tails", "39_waist_bow_tails.png"),
        ("waist_bow_body", "38_waist_bow_body.png"),
        ("ear_R", "37_ear_R.png"),
        ("ear_L", "36_ear_L.png"),
        ("face_skin_clean", "35_face_skin_clean.png"),
        ("face_blush", "34_face_blush.png"),
        ("mouth_default", "33_mouth_default.png"),
        ("mouth_a", "32_mouth_a.png"),
        ("mouth_i", "31_mouth_i.png"),
        ("mouth_u", "30_mouth_u.png"),
        ("mouth_e", "29_mouth_e.png"),
        ("mouth_o", "28_mouth_o.png"),
        ("mouth_smug", "27_mouth_smug.png"),
        ("mouth_pout", "26_mouth_pout.png"),
        ("eye_sclera_R", "25_eye_sclera_R.png"),
        ("eye_iris_R", "24_eye_iris_R.png"),
        ("eye_highlight_R", "23_eye_highlight_R.png"),
        ("eye_lash_R", "22_eye_lash_R.png"),
        ("eye_sclera_L", "21_eye_sclera_L.png"),
        ("eye_iris_L", "20_eye_iris_L.png"),
        ("eye_highlight_L", "19_eye_highlight_L.png"),
        ("eye_lash_L", "18_eye_lash_L.png"),
        ("expr_eye_smile", "16_expr_eye_smile.png"),
        ("expr_eye_smug", "15_expr_eye_smug.png"),
        ("expr_eye_surprised", "14_expr_eye_surprised.png"),
        ("brow_R", "13_brow_R.png"),
        ("brow_L", "12_brow_L.png"),
        ("expr_brow_smug", "11_expr_brow_smug.png"),
        ("hair_curl_R", "10_hair_curl_R.png"),
        ("hair_curl_L", "09_hair_curl_L.png"),
        ("hair_side_R", "08_hair_side_R.png"),
        ("hair_side_L", "07_hair_side_L.png"),
        ("hair_bangs_center", "06_hair_bangs_center.png"),
        ("ahoge", "05_ahoge.png"),
        ("arm_L_hip", "04_arm_L_hip.png"),
        ("arm_L_chest", "03_arm_L_chest.png"),
        ("arm_R_think", "02_arm_R_think.png"),
        ("hat_main", "01_hat_main.png"),
    ]

    meta = {}
    for pid, fname in mapping:
        if V14 and pid in HAIR_STRANDS:
            continue  # the merged legacy textures are not drawn
        # repaired copies in layers_v4 win over the original layers (e.g. arm_L_chest, whose
        # hand had been erased by the old shoulder tuck: tools_inbetween/repair_chest_arm.py)
        src = IN_BETWEEN_DIR / f"{pid}.png"
        if pid in HAIR_CURLS:
            src = HAIR_DIR / HAIR_CURLS[pid]
        arr = np.array(Image.open(src if src.exists() else SRC_DIR / fname).convert("RGBA"))
        meta[pid] = crop_save_rgba(arr, TEX_DIR / f"{pid}.png")

    # Nano Banana 3 in-between arms (tools_inbetween/: green-screen key + shoulder registration)
    for pid in IN_BETWEEN_ARMS:
        if not (IN_BETWEEN_DIR / f"{pid}.png").exists():
            print(f"  (in-between {pid} not drawn yet, skipped)")
            continue
        arr = np.array(Image.open(IN_BETWEEN_DIR / f"{pid}.png").convert("RGBA"))
        meta[pid] = crop_save_rgba(arr, TEX_DIR / f"{pid}.png")

    def split_lr(arr, name, mid=EYE_MID_X):
        left = arr.copy()
        left[:, mid:, :] = 0
        right = arr.copy()
        right[:, :mid, :] = 0
        meta[f"{name}_L"] = crop_save_rgba(left, TEX_DIR / f"{name}_L.png")
        meta[f"{name}_R"] = crop_save_rgba(right, TEX_DIR / f"{name}_R.png")

    closed_arr = np.array(Image.open(SRC_DIR / "17_expr_eye_closed.png").convert("RGBA"))
    split_lr(closed_arr, "eye_closed")

    # Expression eyes split per side so each eye can blink / wink on its own.
    for name, fname in [
        ("expr_eye_smile", "16_expr_eye_smile.png"),
        ("expr_eye_smug", "15_expr_eye_smug.png"),
        ("expr_eye_surprised", "14_expr_eye_surprised.png"),
    ]:
        split_lr(np.array(Image.open(SRC_DIR / fname).convert("RGBA")), name)
    for n in EXTRA_EYES:
        split_lr(np.array(Image.open(V9_DIR / f"eye_{n}.png").convert("RGBA")), f"expr_eye_{n}")
    for n in EXTRA_MOUTHS:
        meta[f"mouth_{n}"] = crop_save_rgba(np.array(Image.open(V9_DIR / f"mouth_{n}.png").convert("RGBA")), TEX_DIR / f"mouth_{n}.png")
    for n in FX:
        meta[f"fx_{n}"] = crop_save_rgba(np.array(Image.open(V9_DIR / f"fx_{n}.png").convert("RGBA")), TEX_DIR / f"fx_{n}.png")

    # Upper eyelid (lid line + lashes) separated from the lower lash, so a blink is the
    # upper lid coming down over the eyeball instead of the whole eye squashing.
    for side, fname in [("L", "18_eye_lash_L.png"), ("R", "22_eye_lash_R.png")]:
        arr = np.array(Image.open(SRC_DIR / fname).convert("RGBA"))
        cut = LID_SPLIT_Y[side]
        up = arr.copy()
        up[cut + 1:, :, :] = 0
        low = arr.copy()
        low[: cut + 1, :, :] = 0
        meta[f"eye_lash_up_{side}"] = crop_save_rgba(up, TEX_DIR / f"eye_lash_up_{side}.png")
        meta[f"eye_lash_low_{side}"] = crop_save_rgba(low, TEX_DIR / f"eye_lash_low_{side}.png")

    def v5_file(fname):
        # "<name>_nb.png": the same layer with its hidden part repainted by Nano Banana 3 (tools_split/nb_fill.py)
        p = V5_DIR / fname
        nb = p.with_name(f"{p.stem}_nb.png")
        return nb if nb.exists() else p

    for pid, fname in V5_BASE.items():
        meta[f"{pid}_v5"] = crop_save_rgba(np.array(Image.open(v5_file(fname)).convert("RGBA")), TEX_DIR / f"{pid}_v5.png")
    for piece in V5_PIECES:
        meta[piece[0]] = crop_save_rgba(np.array(Image.open(V5_DIR / piece[1]).convert("RGBA")), TEX_DIR / f"{piece[0]}.png")
    for arm in ARM_SPLIT_L:
        for piece in arm_pieces(arm):
            meta[f"{arm}_{piece}"] = crop_save_rgba(
                np.array(Image.open(v5_file(f"{arm}_{piece}.png")).convert("RGBA")), TEX_DIR / f"{arm}_{piece}.png"
            )
    for pid, fname in NEW_POSE_ARMS.items():
        meta[pid] = crop_save_rgba(np.array(Image.open(PLAN_B_DIR / "layers_v10" / fname).convert("RGBA")), TEX_DIR / f"{pid}.png")
    meta["hat_tail"] = crop_save_rgba(np.array(Image.open(V7_DIR / HAT_TAIL).convert("RGBA")), TEX_DIR / "hat_tail.png")
    for v in HALF_MOUTHS:
        meta[f"mouth_{v}_half"] = crop_save_rgba(np.array(Image.open(V8_DIR / f"mouth_{v}_half.png").convert("RGBA")), TEX_DIR / f"mouth_{v}_half.png")
    for info in HAIR_STRANDS.values():
        # layers_v7 still holds the copies of the front hair in the back hair: dedupe it here
        dedup = dedupe_back_hair(info) if info["layer"] == "back" and HAIR_DIR == V7_DIR else {}
        # (layers_v13 fills the gaps under the ears with the inside of the bob itself: no flat patch)
        if info["layer"] == "back" and HAIR_DIR not in (V13_DIR, V14_DIR):
            back = dedup or {s["id"]: np.array(Image.open(strand_source(info, s)).convert("RGBA")) for s in info["strands"]}
            meta["hair_back_fill"] = crop_save_rgba(make_neck_fill(back), TEX_DIR / "hair_back_fill.png")
        if info["layer"] == "back" and (HAIR_DIR / "back_nape.png").exists():
            meta["hair_back_nape"] = crop_save_rgba(np.array(Image.open(HAIR_DIR / "back_nape.png").convert("RGBA")), TEX_DIR / "hair_back_nape.png")
        if info["layer"] == "back" and (HAIR_DIR / "hair_under.png").exists():
            meta["hair_under"] = crop_save_rgba(np.array(Image.open(HAIR_DIR / "hair_under.png").convert("RGBA")), TEX_DIR / "hair_under.png")
        for s in info["strands"]:
            arr = dedup.get(s["id"])
            if arr is None:
                arr = np.array(Image.open(strand_source(info, s)).convert("RGBA"))
            meta[f"hs_{s['id']}"] = crop_save_rgba(arr, TEX_DIR / f"hs_{s['id']}.png")
            if V14:
                if not s.get("still"):
                    direction = np.subtract(s["tip"], s["root"])
                    s["_length"] = float(np.linalg.norm(direction))
                    s["_dir"] = (direction / s["_length"]).tolist()
                continue
            # how far the visible lock reaches from its root, and which way (its bend grows along that)
            vis = np.array(Image.open(V7_DIR / f"{info['layer']}_{s['id']}_visible.png").convert("RGBA"))
            ys, xs = np.nonzero(vis[..., 3] > 60)
            d = np.hypot(xs - s["root"][0], ys - s["root"][1])
            i = int(d.argmax())
            s["_length"] = float(d[i])
            s["_dir"] = [float((xs[i] - s["root"][0]) / d[i]), float((ys[i] - s["root"][1]) / d[i])]
    for arm in SHOULDER_BOWS:  # the arm drawn without its bow
        meta[arm] = crop_save_rgba(np.array(Image.open(V7_DIR / f"{arm}_body.png").convert("RGBA")), TEX_DIR / f"{arm}.png")

    print(f"Exported {len(meta)} tight RGBA textures to {TEX_DIR}")
    return meta


def column_profile(tex_meta: dict, pid: str, xs, alpha_min: int = 60):
    """Per canvas column x: (top, bottom, centroid) of the texture's opaque pixels, or None."""
    info = tex_meta[pid]
    a = np.array(Image.open(MODEL_DIR / info["file"]).convert("RGBA"))[:, :, 3].astype(np.float32)
    out = []
    for x in xs:
        lx = int(round(x)) - info["x"]
        if lx < 0 or lx >= info["w"]:
            out.append(None)
            continue
        col = a[:, max(0, lx - 1): lx + 2].max(axis=1)
        ys = np.where(col > alpha_min)[0]
        if len(ys) == 0:
            out.append(None)
            continue
        w = col[ys]
        out.append((info["y"] + ys.min(), info["y"] + ys.max(), info["y"] + float((ys * w).sum() / w.sum())))
    return out


def dark_line_y(tex_meta: dict, pid: str, xs):
    """Per canvas column x: y of the dark ink line (alpha x darkness weighted), or None."""
    info = tex_meta[pid]
    rgba = np.array(Image.open(MODEL_DIR / info["file"]).convert("RGBA")).astype(np.float32)
    luma = rgba[:, :, :3] @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    wgt = (rgba[:, :, 3] / 255.0) * np.clip((200.0 - luma) / 200.0, 0.0, 1.0) ** 2
    out = []
    for x in xs:
        lx = int(round(x)) - info["x"]
        if lx < 1 or lx >= info["w"] - 1:
            out.append(None)
            continue
        col = wgt[:, lx - 1: lx + 2].sum(axis=1)
        if col.sum() < 0.6:
            out.append(None)
            continue
        out.append(info["y"] + float((np.arange(len(col)) * col).sum() / col.sum()))
    return out


def fill_profile(vals, fallback):
    """Replace None entries with the nearest known value (or fallback)."""
    known = [i for i, v in enumerate(vals) if v is not None]
    if not known:
        return [fallback] * len(vals)
    return [vals[i] if vals[i] is not None else vals[min(known, key=lambda k: abs(k - i))] for i in range(len(vals))]


def lattice_xs(rect, cols):
    return [rect[0] + rect[2] * c / cols for c in range(cols + 1)]


def lattice_ys(rect, rows):
    return [rect[1] + rect[3] * r / rows for r in range(rows + 1)]


class BoneBuilder:
    def __init__(self):
        self.bones = []
        self.world = {}

    def add(self, bid, parent, wx, wy, wrot, length, desc=""):
        if parent is None:
            lx, ly, lrot = wx, wy, wrot
        else:
            px, py, prot = self.world[parent]
            rad = math.radians(-prot)
            dx, dy = wx - px, wy - py
            lx = dx * math.cos(rad) - dy * math.sin(rad)
            ly = dx * math.sin(rad) + dy * math.cos(rad)
            lrot = wrot - prot
            while lrot > 180:
                lrot -= 360
            while lrot < -180:
                lrot += 360
        b = {
            "id": bid,
            "x": round(lx, 3),
            "y": round(ly, 3),
            "rotation": round(lrot, 3),
            "length": length,
        }
        if parent is not None:
            b["parent"] = parent
        if desc:
            b["description"] = desc
        self.bones.append(b)
        self.world[bid] = (wx, wy, wrot)
        return b


def sway_offsets(cols: int, rows: int, row_dx, row_dy=None):
    if row_dy is None:
        row_dy = [0.0] * (rows + 1)
    out = []
    for r in range(rows + 1):
        dx = round(float(row_dx[r]), 3)
        dy = round(float(row_dy[r]), 3)
        for _c in range(cols + 1):
            out.extend([dx, dy])
    return out


def hair_swing_keys(cols, dx):
    return [{"at": [s], "value": sway_offsets(cols, 3, [-s*x for x in dx], [.07*x for x in dx])
             if s else {}} for s in (-1,0,1)]


def hair_turn_keys(axis):
    row = [0,3.2,7,8.5,5] if axis == "AngleX" else [0,-1.6,-4,-4.5,-3]
    def offsets(sign):
        result = []
        for amount in row:
            for weight in (0,.38,1,.38,0):
                v = round(sign*amount*weight,3)
                result.extend((v,0) if axis == "AngleX" else (0,v))
        return result
    return [{"at":[s*30], "value":offsets(s) if s else {}} for s in (-1,0,1)]


def uniform_shift_offsets(cols: int, rows: int, dx: float, dy: float):
    out = []
    for _ in range((cols + 1) * (rows + 1)):
        out.extend([round(dx, 3), round(dy, 3)])
    return out


def brow_warp_offsets(cols: int, rows: int, dy_outer: float, dy_mid: float, dy_inner: float, is_left_viewer: bool):
    col_dys = [dy_outer, dy_mid, dy_inner] if is_left_viewer else [dy_inner, dy_mid, dy_outer]
    out = []
    for _r in range(rows + 1):
        for c in range(cols + 1):
            out.extend([0.0, round(col_dys[c], 3)])
    return out


def linear_opacity_binding(part_id: str, param: str, inverted: bool = False):
    return {
        "target": f"part:{part_id}.opacity",
        "params": [param],
        "keys": [
            {"at": [0], "value": 1 if inverted else 0},
            {"at": [1], "value": 0 if inverted else 1},
        ],
    }


def build_model(tex_meta: dict):
    # ------------------------------------------------------------------
    # 1. PARAMETERS (One-Hot Cross-Fade Ready + Independent Arm Swings)
    # ------------------------------------------------------------------
    parameters = [
        # Face (standard Live2D conventions)
        {"id": "AngleX", "min": -30, "max": 30, "default": 0, "group": "Face", "description": "Head turn: + screen right."},
        {"id": "AngleY", "min": -30, "max": 30, "default": 0, "group": "Face", "description": "Head pitch: + looks up."},
        {"id": "AngleZ", "min": -30, "max": 30, "default": 0, "group": "Face", "description": "Head tilt: + clockwise."},
        {"id": "EyeLOpen", "min": 0, "max": 1, "default": 1, "group": "Eyes", "description": "Character left eye (screen right): 0 closed, 1 open."},
        {"id": "EyeROpen", "min": 0, "max": 1, "default": 1, "group": "Eyes", "description": "Character right eye (screen left): 0 closed, 1 open."},
        {"id": "EyeBallX", "min": -1, "max": 1, "default": 0, "group": "Eyes", "description": "Gaze X: + screen right."},
        {"id": "EyeBallY", "min": -1, "max": 1, "default": 0, "group": "Eyes", "description": "Gaze Y: + up."},
        {"id": "EyeHighlight", "min": 0, "max": 1, "default": 1, "group": "Eyes", "description": "Eye sparkle highlight opacity."},
        {"id": "BrowLY", "min": -1, "max": 1, "default": 0, "group": "Brows", "description": "Character left brow (screen right)."},
        {"id": "BrowRY", "min": -1, "max": 1, "default": 0, "group": "Brows", "description": "Character right brow (screen left)."},
        {"id": "Blush", "min": 0, "max": 1, "default": 0, "group": "Face", "description": "Cheek blush strength."},

        # Eye Style One-Hot (Zero intermediate flash on cross-fade!)
        {"id": "Eye_Normal", "min": 0, "max": 1, "default": 1, "group": "EyeStyle", "description": "Normal articulated eyes weight."},
        {"id": "Eye_Closed", "min": 0, "max": 1, "default": 0, "group": "EyeStyle", "description": "Closed eyes override weight."},
        {"id": "Eye_Smile", "min": 0, "max": 1, "default": 0, "group": "EyeStyle", "description": "Happy curved smile eyes weight."},
        {"id": "Eye_Smug", "min": 0, "max": 1, "default": 0, "group": "EyeStyle", "description": "Smug eyes + asymmetric brow weight."},
        {"id": "Eye_Surprised", "min": 0, "max": 1, "default": 0, "group": "EyeStyle", "description": "Wide surprised eyes weight."},
        *[{"id": f"Eye_{n.capitalize()}", "min": 0, "max": 1, "default": 0, "group": "EyeStyle", "description": f"{n} eyes weight."}
          for n in EXTRA_EYES],
        *[{"id": f"Mouth_{n.capitalize()}", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": f"Resting mouth: {n}."}
          for n in EXTRA_MOUTHS],
        *[{"id": f"FX_{n.capitalize()}", "min": 0, "max": 1, "default": 0, "group": "Effects", "description": f"Effect overlay: {n}."}
          for n in FX],
        {"id": "BrowLForm", "min": -1, "max": 1, "default": 0, "group": "Brows", "description": "Character left brow shape: -1 angry (inner end down), 1 worried (inner end up)."},
        {"id": "BrowRForm", "min": -1, "max": 1, "default": 0, "group": "Brows", "description": "Character right brow shape: -1 angry, 1 worried."},
        {"id": "BrowOver", "min": 0, "max": 1, "default": 0, "group": "Brows", "description": "Brows showing through the bangs (anime see-through brows) for strong expressions."},

        # Mouth Shape One-Hot (Zero intermediate flash on cross-fade!)
        {"id": "Mouth_Default", "min": 0, "max": 1, "default": 1, "group": "Mouth", "description": "Neutral smile mouth."},
        {"id": "Mouth_A", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": "Open vowel A."},
        {"id": "Mouth_I", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": "Vowel I."},
        {"id": "Mouth_U", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": "Vowel U."},
        {"id": "Mouth_E", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": "Vowel E."},
        {"id": "Mouth_O", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": "Vowel O."},
        {"id": "Mouth_Smug", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": "Smug w-smirk."},
        {"id": "Mouth_Pout", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": "Thinking pout."},
        *[{"id": f"MouthHalf_{v.upper()}", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": f"Vowel {v.upper()}, half open."}
          for v in HALF_MOUTHS],
        {"id": "MouthOpen", "min": 0, "max": 1, "default": 0, "group": "Mouth", "description": "Jaw opening: 0 shows the resting mouth, rising values grow the vowel shapes out of a slit."},

        # Body & Articulated Idle Arms + Independent Pose Arm Swings
        {"id": "BodyAngleX", "min": -10, "max": 10, "default": 0, "group": "Body", "description": "Upper body sway/turn."},
        {"id": "Bow", "min": 0, "max": 1, "default": 0, "group": "Body", "description": "Curtain-call bow: the upper body leans toward the audience and sinks a little, the head goes further down."},
        {"id": "Breath", "min": 0, "max": 1, "default": 0, "group": "Body", "description": "0 exhaled, 1 inhaled."},
        {"id": "ArmLSwing", "min": -30, "max": 30, "default": 0, "group": "Arms", "description": "Viewer-left idle shoulder swing (deg)."},
        {"id": "ArmRSwing", "min": -30, "max": 30, "default": 0, "group": "Arms", "description": "Viewer-right idle shoulder swing (deg)."},
        {"id": "ElbowLBend", "min": -45, "max": 35, "default": 0, "group": "Arms", "description": "Viewer-left idle elbow bend (deg, negative = inward toward waist)."},
        {"id": "ElbowRBend", "min": -45, "max": 35, "default": 0, "group": "Arms", "description": "Viewer-right idle elbow bend (deg, negative = upward toward present)."},
        {"id": "PoseLSwing", "min": -24, "max": 24, "default": 0, "group": "Arms", "description": "Independent shoulder swing for left pose-swap arms (motion-masked transition!)."},
        {"id": "PoseLBend", "min": -POSE_L_BEND, "max": POSE_L_BEND, "default": 0, "group": "Arms", "description": "Left pose arms: forearm about the elbow (deg)."},
        {"id": "PoseLWrist", "min": -POSE_L_WRIST, "max": POSE_L_WRIST, "default": 0, "group": "Arms", "description": "Left pose arms: hand about the wrist (deg)."},
        {"id": "PoseRSwing", "min": -24, "max": 24, "default": 0, "group": "Arms", "description": "Independent shoulder swing for right pose-swap arms (motion-masked transition!)."},
        {"id": "PoseRBend", "min": -15, "max": 15, "default": 0, "group": "Arms", "description": "Elbow bend of the gesturing right arms (open palm / pointing): + folds the forearm in."},

        # Arm Pose One-Hot Weights (Zero intermediate flash on cross-fade!)
        {"id": "PoseL_Idle", "min": 0, "max": 1, "default": 1, "group": "ArmPoses", "description": "Left arm idle articulated weight."},
        {"id": "PoseL_Hip", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Left arm hand-on-hip weight."},
        {"id": "PoseL_Chest", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Left arm hand-on-chest weight."},
        {"id": "PoseR_Idle", "min": 0, "max": 1, "default": 1, "group": "ArmPoses", "description": "Right arm idle articulated weight."},
        {"id": "PoseR_Open", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Right arm present-open palm weight."},
        {"id": "PoseR_Point", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Right arm pointing finger weight."},
        {"id": "PoseR_Think", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Right arm chin-thinking weight."},
        {"id": "PoseR_Laugh", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Right arm 'ohohoho' hand by the mouth."},
        {"id": "PoseL_Wipe", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Left arm wiping a tear, knuckles at the eye."},
        # In-between key drawings shown for a few frames while an arm travels between idle and a pose
        {"id": "PoseL_HipMid", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Left arm in-between: idle <-> hand on hip."},
        {"id": "PoseL_ChestMid", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Left arm in-between: idle <-> hand on chest."},
        {"id": "PoseR_OpenMid", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Right arm in-between: idle <-> raised (open / point)."},
        {"id": "PoseR_ThinkMid", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Right arm in-between: idle <-> hand at chin."},
        {"id": "PoseR_PointMid", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Right arm in-between: idle <-> pointing up."},
        {"id": "PoseR_RaiseThinkMid", "min": 0, "max": 1, "default": 0, "group": "ArmPoses", "description": "Right arm in-between: raised hand (open / point) <-> hand at chin."},

        # Physics Outputs (60Hz simulation - never animated directly)
        {"id": "PhysHairFront", "min": -1, "max": 1, "default": 0, "group": "Physics", "description": "Front bangs physics."},
        {"id": "PhysHairSide", "min": -1, "max": 1, "default": 0, "group": "Physics", "description": "Side locks & curls physics."},
        {"id": "PhysHairBack", "min": -1, "max": 1, "default": 0, "group": "Physics", "description": "Back hair crown physics."},
        {"id": "PhysAhoge", "min": -1, "max": 1, "default": 0, "group": "Physics", "description": "Ahoge bounce physics."},
        {"id": "PhysBowSway", "min": -1, "max": 1, "default": 0, "group": "Physics", "description": "Waist bow tails physics."},
        {"id": "PhysCoatSway", "min": -1, "max": 1, "default": 0, "group": "Physics", "description": "Back coat tail physics."},
        {"id": "PhysHatRibbon", "min": -1, "max": 1, "default": 0, "group": "Physics", "description": "Hat ribbon physics."},
        *{  # pieces sharing a pendulum (the shoulder bows of one side) share its parameter
            param: {"id": param, "min": -1, "max": 1, "default": 0, "group": "Physics",
                    "description": f"Swing of {'the shoulder bows' if pid.startswith('sbow_') else pid} (1 = {deg} deg)."}
            for pid, _f, _h, _d, _p, deg, param, _pr in V5_PIECES
        }.values(),
        *[
            {"id": f"HS_{s['id']}_{seg}", "min": -1, "max": 1, "default": 0, "group": "HairStrands",
             "description": f"{info['layer']} strand {s['id']}: {'whole lock' if seg == 'Bend' else 'tip'} bend (1 = {deg} deg)."}
            for info in HAIR_STRANDS.values()
            for s in info["strands"] if not s.get("still")
            for seg, deg in (("Bend", info["bend"][0]), ("Tip", info["bend"][1]))
        ],
    ]

    # ------------------------------------------------------------------
    # 2. TEXTURES
    # ------------------------------------------------------------------
    # (filled in after the part list so only textures that a part draws are listed)
    textures = []

    # ------------------------------------------------------------------
    # 3. BONES
    # ------------------------------------------------------------------
    bb = BoneBuilder()
    bb.add("bone_root", None, 378, 1315, -90, 640, "Floor anchor between feet.")
    bb.add("bone_pelvis", "bone_root", 378, 675, -90, 75, "Pelvis & coat anchor.")
    bb.add("bone_torso", "bone_pelvis", 378, 600, -90, 255, "Waist -> collar.")
    bb.add("bone_waist_bow", "bone_torso", 345, 558, 135, 55, "Hydro Vision waist bow knot.")
    bb.add("bone_arm_upper_L", "bone_torso", 294, 392, 112, 192, "Viewer-left idle shoulder -> elbow.")
    bb.add("bone_arm_forearm_L", "bone_arm_upper_L", 222, 572, 110, 185, "Viewer-left idle elbow -> hand.")
    bb.add("bone_arm_upper_R", "bone_torso", 462, 392, 68, 192, "Viewer-right idle shoulder -> elbow.")
    bb.add("bone_arm_forearm_R", "bone_arm_upper_R", 534, 572, 70, 185, "Viewer-right idle elbow -> hand.")
    bb.add("bone_arm_pose_L", "bone_torso", 294, 392, 125, 160, "Viewer-left shoulder pivot for Hip/Chest poses.")
    bb.add("bone_arm_pose_R", "bone_torso", 462, 392, 55, 160, "Viewer-right shoulder pivot for Present/Think poses.")
    bb.add("bone_neck", "bone_torso", 378, 345, -90, 30, "Collar -> head pivot.")
    bb.add("bone_head", "bone_neck", 378, 315, -90, 165, "Under-chin head pivot.")
    bb.add("bone_ahoge", "bone_head", 351, 157, -132, 92, "Ahoge root on crown.")

    # Elbows of the gesturing pose arms (measured on the drawings): the arm image is skinned to
    # upper arm + forearm so speech accents bend the forearm instead of swinging the whole arm.
    def seg(ax, ay, bx, by):
        return math.degrees(math.atan2(by - ay, bx - ax)), math.hypot(bx - ax, by - ay)
    for name, sh, el, wr in [
        ("point", (445, 380), (515, 540), (597, 454)),
        ("open", (450, 385), (540, 548), (592, 444)),
    ]:
        a_up, l_up = seg(*sh, *el)
        a_fo, l_fo = seg(*el, *wr)
        bb.add(f"bone_pose_{name}_up", "bone_arm_pose_R", sh[0], sh[1], a_up, round(l_up, 1), f"{name} arm: shoulder -> elbow.")
        bb.add(f"bone_pose_{name}_fore", f"bone_pose_{name}_up", el[0], el[1], a_fo, round(l_fo, 1), f"{name} arm: elbow -> wrist.")

    bone_by_id = {b["id"]: b for b in bb.bones}

    # ------------------------------------------------------------------
    # 4. WARPS (Cohesive 3D Depth Planes: head -> face_plane(skin+chin) -> features(subtle relief))
    # ------------------------------------------------------------------
    def bbox_of(*pids, pad=2, extra=None):
        boxes = [[tex_meta[p]["x"], tex_meta[p]["y"], tex_meta[p]["x"] + tex_meta[p]["w"], tex_meta[p]["y"] + tex_meta[p]["h"]] for p in pids]
        if extra:
            boxes.append([extra[0], extra[1], extra[0] + extra[2], extra[1] + extra[3]])
        x0 = min(b[0] for b in boxes) - pad
        y0 = min(b[1] for b in boxes) - pad
        x1 = max(b[2] for b in boxes) + pad
        y1 = max(b[3] for b in boxes) + pad
        return [x0, y0, x1 - x0, y1 - y0]

    EYEBALL_RECT = {"L": [329, 258, 33, 32], "R": [394, 258, 34, 32]}
    eye_warps = []
    for side in "LR":
        expr_ids = [f"expr_eye_{n}_{side}" for n in ("smile", "smug", "surprised", *EXTRA_EYES)]
        eye_rect = bbox_of(
            f"eye_sclera_{side}", f"eye_lash_up_{side}", f"eye_lash_low_{side}", f"eye_closed_{side}", *expr_ids,
            pad=3, extra=EYEBALL_RECT[side],
        )
        eye_warps += [
            {"id": f"warp_eye_{side}", "parent": "warp_face", "rect": eye_rect, "cols": 2, "rows": 2},
            {"id": f"warp_sclera_{side}", "parent": f"warp_eye_{side}", "rect": bbox_of(f"eye_sclera_{side}", pad=3), "cols": 4, "rows": 2},
            {"id": f"warp_eyeball_{side}", "parent": f"warp_eye_{side}", "rect": EYEBALL_RECT[side], "cols": 2, "rows": 2},
            {"id": f"warp_lash_up_{side}", "parent": f"warp_eye_{side}", "rect": bbox_of(f"eye_lash_up_{side}", pad=2), "cols": 4, "rows": 1},
            {"id": f"warp_lash_low_{side}", "parent": f"warp_eye_{side}", "rect": bbox_of(f"eye_lash_low_{side}", pad=2), "cols": 2, "rows": 1},
            {"id": f"warp_expr_{side}", "parent": f"warp_eye_{side}", "rect": bbox_of(*expr_ids, pad=2), "cols": 4, "rows": 2},
        ]

    warps = [
        {"id": "warp_coat_tail", "parent": "bone_pelvis", "rect": [96, 496, 484, 616], "cols": 4, "rows": 5},
        {"id": "warp_torso", "parent": "bone_torso", "rect": [252, 320, 252, 372], "cols": 4, "rows": 4},
        {"id": "warp_bow_tails", "parent": "bone_waist_bow", "rect": [236, 564, 104, 214], "cols": 2, "rows": 4},
        {"id": "warp_hair_back", "parent": "bone_head", "rect": [244, 138, 268, 214], "cols": 4, "rows": 3},
        {"id": "warp_head", "parent": "bone_head", "rect": [244, 142, 268, 244], "cols": 4, "rows": 4},
        {"id": "warp_face_plane", "parent": "warp_head", "rect": [304, 160, 148, 186], "cols": 4, "rows": 4},
        {"id": "warp_face", "parent": "warp_face_plane", "rect": [306, 236, 144, 100], "cols": 4, "rows": 4},
        *eye_warps,
        {"id": "warp_mouth_open", "parent": "warp_face", "rect": bbox_of("mouth_a", "mouth_i", "mouth_u", "mouth_e", "mouth_o", *[f"mouth_{v}_half" for v in HALF_MOUTHS], pad=3), "cols": 2, "rows": 2},
        {"id": "warp_brow_L", "parent": "warp_face", "rect": [322, 240, 45, 16], "cols": 2, "rows": 1},
        {"id": "warp_brow_R", "parent": "warp_face", "rect": [388, 240, 46, 16], "cols": 2, "rows": 1},
        # (from y 142: the locks reach in under the hat brim; side L to x 384 and side R from x 370: the
        # long left lock reaches the parting and the right side hair lies on under it, layers_v13)
        {"id": "warp_hair_bangs", "parent": "warp_head", "rect": [274, 142, 214, 180], "cols": 4, "rows": 3},
        {"id": "warp_hair_side_L", "parent": "warp_head", "rect": [248, 142, 136, 204], "cols": 2, "rows": 3},
        {"id": "warp_hair_side_R", "parent": "warp_head", "rect": [370, 142, 134, 204], "cols": 2, "rows": 3},
        {"id": "warp_hair_curl_L", "parent": "warp_head", "rect": [312, 298, 44, 80], "cols": 2, "rows": 3},
        {"id": "warp_hair_curl_R", "parent": "warp_head", "rect": [401, 303, 41, 74], "cols": 2, "rows": 3},
        # 6x6 so the plume and the ribbon tail on its right side can flap on their own lattice points
        {"id": "warp_hat", "parent": "bone_head", "rect": [326, 22, 226, 220], "cols": 6, "rows": 6},
        # from the knot under the brim down to the end of the ribbon behind the hair
        {"id": "warp_hat_ribbon", "parent": "bone_head", "rect": [444, 160, 68, 202], "cols": 2, "rows": 4},
        {"id": "warp_ear_L", "parent": "warp_head", "rect": bbox_of("ear_L", pad=6), "cols": 2, "rows": 2},
        {"id": "warp_ear_R", "parent": "warp_head", "rect": bbox_of("ear_R", pad=6), "cols": 2, "rows": 2},
    ]

    if V14:
        # One head-turn surface for both sides, the bangs and the uncut crown.
        # The face keeps its own relief. Bend and tip motion remain independent.
        warps.insert(next(i for i,w in enumerate(warps) if w["id"]=="warp_hair_bangs"),
                     {"id":"warp_hair_common","parent":"warp_head","rect":[244,142,268,244],"cols":4,"rows":4})
        for w in warps:
            if w["id"] in ("warp_hair_bangs", "warp_hair_side_L", "warp_hair_side_R"):
                w["parent"] = "warp_hair_common"

    # Soft shoulders: the pose arms hang in a lattice on the torso instead of riding the pose bone
    # rigidly. Their swing (PoseLSwing / PoseRSwing) is a rotation about the shoulder that fades in
    # with distance from it, so the sleeve cap stays on the shoulder and the arm bends away from it.
    for side, ids in (("L", SOFT_SHOULDER_L), ("R", SOFT_SHOULDER_R)):
        boxes = [tex_meta[i] for i in ids if i in tex_meta]
        boxes += [tex_meta[f"sbow_{a}"] for a, (d, _k, _s) in SHOULDER_BOWS.items() if d == f"warp_arm_pose_{side}"]
        x0 = min(b["x"] for b in boxes) - 8
        y0 = min(b["y"] for b in boxes) - 8
        x1 = max(b["x"] + b["w"] for b in boxes) + 8
        y1 = max(b["y"] + b["h"] for b in boxes) + 8
        warps.append({"id": f"warp_arm_pose_{side}", "parent": "bone_torso", "rect": [x0, y0, x1 - x0, y1 - y0], "cols": 10, "rows": 10})

    def clip_rect(r, parent):
        x0, y0, x1, y1 = max(r[0], parent[0]), max(r[1], parent[1]), min(r[0] + r[2], parent[0] + parent[2]), min(r[1] + r[3], parent[1] + parent[3])
        return [x0, y0, x1 - x0, y1 - y0]

    # Elbow and wrist hinges of the split left arms, riding the soft-shoulder lattice. The forearm
    # lattice is 4x4 so the shoulder's soft rotation still bends it where it crosses the chest.
    pose_rect_L = next(w["rect"] for w in warps if w["id"] == "warp_arm_pose_L")
    for arm in ARM_SPLIT_L:
        ids = [f"{arm}_{p}" for p in arm_pieces(arm) if p != "upper"]
        fore_rect = clip_rect(bbox_of(*ids, pad=6), pose_rect_L)
        warps.append({"id": f"warp_{arm}_fore", "parent": "warp_arm_pose_L", "rect": fore_rect, "cols": 4, "rows": 4})
        if "hand" in arm_pieces(arm):
            warps.append({"id": f"warp_{arm}_hand", "parent": f"warp_{arm}_fore", "rect": clip_rect(bbox_of(f"{arm}_hand", pad=4), fore_rect), "cols": 2, "rows": 2})

    # Hair strands: one lattice per lock, inside its layer's warp; locks that grow out of another
    # lock (and the curls at the ends of the side hair) ride on that lock's lattice.
    strand_warps = {}
    if HAIR_STRANDS:
        by_id = {w["id"]: w for w in warps}
        for side in ("L", "R"):  # the side hair lattices reach down over the curls they now carry
            r = by_id[f"warp_hair_side_{side}"]["rect"]
            curl = by_id[f"warp_hair_curl_{side}"]["rect"]
            r[3] = max(r[3], curl[1] + curl[3] + 4 - r[1])
        for info in HAIR_STRANDS.values():
            strands = {s["id"]: s for s in info["strands"]}
            kids = {sid: [k for k, s in strands.items() if s.get("parent") == sid] for sid in strands}

            def subtree_box(sid):
                tm = tex_meta[f"hs_{sid}"]
                box = [tm["x"], tm["y"], tm["x"] + tm["w"], tm["y"] + tm["h"]]
                for warp_id, carrier in CURL_ON_STRAND.items():
                    if carrier == sid:
                        cx, cy, cw, ch = by_id[warp_id]["rect"]
                        box = [min(box[0], cx), min(box[1], cy), max(box[2], cx + cw), max(box[3], cy + ch)]
                for k in kids[sid]:
                    kb = subtree_box(k)
                    box = [min(box[0], kb[0]), min(box[1], kb[1]), max(box[2], kb[2]), max(box[3], kb[3])]
                return box

            def add_strand_warp(sid, parent_id):
                x0, y0, x1, y1 = subtree_box(sid)
                rect = clip_rect([x0 - 4, y0 - 4, x1 - x0 + 8, y1 - y0 + 8], by_id[parent_id]["rect"])
                cols = int(min(5, max(2, round(rect[2] / 28))))
                rows = int(min(6, max(3, round(rect[3] / 28))))
                w = {"id": f"warp_hs_{sid}", "parent": parent_id, "rect": rect, "cols": cols, "rows": rows}
                warps.append(w)
                by_id[w["id"]] = w
                strand_warps[sid] = (w, strands[sid], info)
                for k in kids[sid]:
                    add_strand_warp(k, w["id"])

            for sid, s in strands.items():
                # a "still" lock (the inside of the back hair) just rides on its layer's lattice
                if not s.get("parent") and not s.get("still"):
                    add_strand_warp(sid, "warp_head" if HAIR_DIR == V13_DIR and sid in CROWN_ON_HEAD else info["warp"])
        for warp_id, carrier in CURL_ON_STRAND.items():
            if carrier in strand_warps:
                by_id[warp_id]["parent"] = f"warp_hs_{carrier}"

    # effect overlays each get a small lattice (tears flow down, the sweat drop slides, the anger
    # mark pops) on the warp they ride on
    for n in FX:
        parent = FX_LAYERS[n][0]
        prect = next(w["rect"] for w in warps if w["id"] == parent)
        tm = tex_meta[f"fx_{n}"]
        warps.append({"id": f"warp_fx_{n}", "parent": parent, "cols": 2, "rows": 2,
                      "rect": clip_rect([tm["x"] - 4, tm["y"] - 4, tm["w"] + 8, tm["h"] + 8], prect)})

    # one small warp per split piece, inside the deformer of the layer it was cut from
    # (a piece that carries another one, like the chain and its gem, gets a warp over both)
    _rects = {w["id"]: w["rect"] for w in warps}
    for pid, _f, _host, deformer, _pivot, _deg, _param, _preset in V5_PIECES:
        carried = [tex_meta[p[0]] for p in V5_PIECES if p[3] == f"warp_{pid}"]
        x0 = min(tm["x"] for tm in [tex_meta[pid], *carried]) - 6
        y0 = min(tm["y"] for tm in [tex_meta[pid], *carried]) - 6
        x1 = max(tm["x"] + tm["w"] for tm in [tex_meta[pid], *carried]) + 6
        y1 = max(tm["y"] + tm["h"] for tm in [tex_meta[pid], *carried]) + 6
        if deformer in _rects:
            px, py, pw, ph = _rects[deformer]
            x0, y0, x1, y1 = max(x0, px), max(y0, py), min(x1, px + pw), min(y1, py + ph)
        warps.append({"id": f"warp_{pid}", "parent": deformer, "rect": [x0, y0, x1 - x0, y1 - y0], "cols": 2, "rows": 2})
        _rects[f"warp_{pid}"] = warps[-1]["rect"]

    warp_by_id = {w["id"]: w for w in warps}
    for w in warps:
        p = w.get("parent")
        if p in warp_by_id:
            pr = warp_by_id[p]["rect"]
            cr = w["rect"]
            assert cr[0] >= pr[0] and cr[1] >= pr[1] and cr[0] + cr[2] <= pr[0] + pr[2] and cr[1] + cr[3] <= pr[1] + pr[3]

    # ------------------------------------------------------------------
    # 5. PARTS (54 RGBA Image Parts)
    # ------------------------------------------------------------------
    part_specs = [
        ("hat_ribbon_back", "warp_hat_ribbon", 1, 3, 8, 1, None),
        # behind everything; with the jaw and the curls (see make_neck_fill)
        ("hair_back_fill", "warp_head", 2, 3, 3, 1, None),
        ("hair_back_crown", "warp_hair_back", 2, 6, 5, 1, None),
        # layers_v13: the inside of the bob in the gaps under the ears, on the head's lattice with the
        # jaw and the curls around it (on the back hair's lattice it slid against them)
        ("hair_back_nape", "warp_head", 2, 4, 4, 1, None),
        ("coat_tail_back", "warp_coat_tail", 3, 8, 10, 1, None),
        ("arm_upper_R", "bone_arm_upper_R", 4, 2, 2, 1, None),
        ("arm_forearm_R", "bone_arm_forearm_R", 5, 2, 2, 1, None),
        ("arm_upper_L", "bone_arm_upper_L", 6, 2, 2, 1, None),
        ("arm_forearm_L", "bone_arm_forearm_L", 7, 2, 2, 1, None),
        # left pose arms: the upper arm hangs behind the torso like the idle arm
        ("arm_L_hip_upper", "warp_arm_pose_L", 7, 8, 8, 0, None),
        ("arm_L_hip_mid_upper", "warp_arm_pose_L", 7, 8, 8, 0, None),
        ("arm_L_chest_upper", "warp_arm_pose_L", 7, 4, 4, 0, None),
        ("arm_L_chest_mid_upper", "warp_arm_pose_L", 7, 8, 8, 0, None),
        ("arm_L_wipe_upper", "warp_arm_pose_L", 7, 6, 6, 0, None),
        ("arm_R_present_open", "skin:bone_pose_open_up,bone_pose_open_fore", 8, 12, 12, 0, None),
        ("arm_R_open_mid", "warp_arm_pose_R", 8, 8, 8, 0, None),
        ("arm_R_point_mid", "warp_arm_pose_R", 8, 8, 8, 0, None),
        ("arm_R_present_point", "skin:bone_pose_point_up,bone_pose_point_fore", 9, 12, 12, 0, None),
        ("leg_R", "bone_root", 10, 2, 2, 1, None),
        ("leg_L", "bone_root", 11, 2, 2, 1, None),
        ("shorts_pelvis", "bone_pelvis", 12, 2, 2, 1, None),
        ("neck", "bone_neck", 13, 2, 2, 1, None),
        ("torso_upper", "warp_torso", 14, 8, 8, 1, None),
        ("waist_bow_tails", "warp_bow_tails", 15, 4, 8, 1, None),
        ("waist_bow_body", "bone_waist_bow", 16, 2, 2, 1, None),
        ("ear_R", "warp_ear_R", 17, 3, 3, 1, None),
        ("ear_L", "warp_ear_L", 18, 3, 3, 1, None),
        ("face_skin_clean", "warp_face_plane", 19, 8, 8, 1, None),
        ("face_blush", "warp_face", 20, 4, 3, 0, None),
        *[(f"fx_{n}", f"warp_fx_{n}", 20, 3, 3, 0, None) for n in FX if FX_LAYERS[n][1] == "face"],
        # Resting mouths stay on the face; vowel shapes grow out of a slit in warp_mouth_open.
        ("mouth_default", "warp_face", 21, 3, 2, 0, None),
        ("mouth_smug", "warp_face", 27, 3, 2, 0, None),
        ("mouth_pout", "warp_face", 28, 3, 2, 0, None),
        *[(f"mouth_{n}", "warp_face", 28, 3, 2, 0, None) for n in EXTRA_MOUTHS],
        ("mouth_a", "warp_mouth_open", 22, 3, 3, 0, None),
        ("mouth_i", "warp_mouth_open", 23, 3, 2, 0, None),
        ("mouth_u", "warp_mouth_open", 24, 3, 3, 0, None),
        ("mouth_e", "warp_mouth_open", 25, 3, 3, 0, None),
        ("mouth_o", "warp_mouth_open", 26, 3, 3, 0, None),
        *[(f"mouth_{v}_half", "warp_mouth_open", 26, 3, 3, 0, None) for v in HALF_MOUTHS],
        # Eyes: sclera collapses under the lid, iris is clipped by the sclera, upper lid comes down.
        *[
            spec
            for side in "RL"
            for spec in (
                (f"eye_sclera_{side}", f"warp_sclera_{side}", 0, 4, 3, 0, None),
                (f"eye_iris_{side}", f"warp_eyeball_{side}", 0, 4, 4, 0, [f"eye_sclera_{side}"]),
                (f"eye_highlight_{side}", f"warp_eyeball_{side}", 0, 2, 2, 0, [f"eye_sclera_{side}"]),
                (f"eye_lash_low_{side}", f"warp_lash_low_{side}", 0, 3, 2, 0, None),
                (f"eye_lash_up_{side}", f"warp_lash_up_{side}", 0, 8, 2, 0, None),
                (f"eye_closed_{side}", f"warp_eye_{side}", 0, 3, 2, 0, None),
                (f"expr_eye_smile_{side}", f"warp_expr_{side}", 0, 4, 3, 0, None),
                (f"expr_eye_smug_{side}", f"warp_expr_{side}", 0, 4, 3, 0, None),
                (f"expr_eye_surprised_{side}", f"warp_expr_{side}", 0, 4, 4, 0, None),
                *[(f"expr_eye_{n}_{side}", f"warp_expr_{side}", 0, 4, 4, 0, None) for n in EXTRA_EYES],
            )
        ],
        ("brow_R", "warp_brow_R", 42, 3, 2, 1, None),
        ("brow_L", "warp_brow_L", 43, 3, 2, 1, None),
        ("expr_brow_smug", "warp_face", 44, 6, 2, 0, None),
        # layers_v13: Nano Banana's hair under the bangs, the side locks and the hat brim (hair_resplit.py
        # under), on the head's lattice under all the front hair: hidden at rest, it is what shows where
        # the locks move apart (instead of the forehead or the backdrop)
        ("hair_under", "warp_head", 45, 6, 4, 1, None),
        ("hair_curl_R", "warp_hair_curl_R", 45, 3, 6, 1, None),
        ("hair_curl_L", "warp_hair_curl_L", 46, 3, 6, 1, None),
        ("hair_side_R", "warp_hair_side_R", 47, 4, 6, 1, None),
        ("hair_side_L", "warp_hair_side_L", 48, 4, 6, 1, None),
        ("hair_bangs_center", "warp_hair_bangs", 49, 8, 6, 1, None),
        ("ahoge", "bone_ahoge", 50, 3, 3, 1, None),
        # ... and forearm + hand in front of the body, each on its own hinge
        ("arm_L_hip_fore", "warp_arm_L_hip_fore", 51, 6, 6, 0, None),
        ("arm_L_hip_hand", "warp_arm_L_hip_hand", 51, 4, 4, 0, None),
        ("arm_L_hip_mid_fore", "warp_arm_L_hip_mid_fore", 51, 6, 6, 0, None),
        ("arm_L_chest_fore", "warp_arm_L_chest_fore", 52, 6, 6, 0, None),
        ("arm_L_chest_hand", "warp_arm_L_chest_hand", 52, 4, 4, 0, None),
        ("arm_L_chest_mid_fore", "warp_arm_L_chest_mid_fore", 52, 6, 6, 0, None),
        ("arm_L_wipe_fore", "warp_arm_L_wipe_fore", 52, 6, 6, 0, None),
        ("arm_R_think", "warp_arm_pose_R", 53, 8, 8, 0, None),
        ("arm_R_think_mid", "warp_arm_pose_R", 53, 8, 8, 0, None),
        ("arm_R_raise_think_mid", "warp_arm_pose_R", 53, 8, 8, 0, None),
        ("arm_R_laugh", "warp_arm_pose_R", 53, 8, 8, 0, None),
        ("hat_tail", "warp_hat_ribbon", 54, 3, 8, 1, None),
        ("hat_main", "warp_hat", 54, 6, 6, 1, None),
    ]

    part_specs = [s for s in part_specs if s[0] in tex_meta or s[0] in HAIR_STRANDS]
    # a hair layer drawn as strands: its locks back to front, where the layer was
    for part_id, info in HAIR_STRANDS.items():
        at = next(i for i, spec in enumerate(part_specs) if spec[0] == part_id)
        still = {s["id"] for s in info["strands"] if s.get("still")}
        part_specs[at:at + 1] = [(f"hs_{sid}", info["warp"] if sid in still else f"warp_hs_{sid}", 0, 6, 8, 1, None)
                                 for sid in strand_draw_order(info["strands"])]
    if V14:
        # The inside of the bob cannot cut into the jaw as she turns.
        tucked = {"hair_curl_R", "hair_curl_L", "hs_r_lowIn", "hs_l_lowIn"}
        inside = [s for s in part_specs if s[0] in tucked]
        part_specs = [s for s in part_specs if s[0] not in tucked]
        at = next(i for i,s in enumerate(part_specs) if s[0]=="ear_R")
        part_specs[at:at] = inside
        for i,s in enumerate(part_specs):
            if s[0] in {"hs_b_root","hair_under","hair_back_nape"}:
                part_specs[i] = (s[0],"warp_hair_common",s[2],10,7,*s[5:])
    # split pieces are drawn right above the layer they were cut from
    for pid, _f, host, _deformer, _pivot, _deg, _param, _preset in reversed(V5_PIECES):
        at = next(i for i, spec in enumerate(part_specs) if spec[0] == host)
        part_specs.insert(at + 1, (pid, f"warp_{pid}", 0, 4, 4, part_specs[at][5], None))  # shown when its layer is
    if V14:
        # The original lock crosses the front of the brim on its way to the
        # whorl. Draw it after the complete hat stack, before expression FX.
        ahoge = part_specs.pop(next(i for i, spec in enumerate(part_specs) if spec[0] == "ahoge"))
        part_specs.append(ahoge)
    # see-through brows over the bangs (shown for strong expressions), then the effects drawn on top
    part_specs += [("brow_R_over", "warp_brow_R", 0, 3, 2, 0, None), ("brow_L_over", "warp_brow_L", 0, 3, 2, 0, None)]
    part_specs += [(f"fx_{n}", f"warp_fx_{n}", 0, 3, 3, 0, None) for n in FX if FX_LAYERS[n][1] == "top"]
    TEX_ALIAS = {"brow_R_over": "brow_R", "brow_L_over": "brow_L"}
    parts = []
    for order, (pid, parent, _z, cols, rows, opacity, mask) in enumerate(part_specs):
        z = order + 1  # draw order = list order
        tex_id = TEX_ALIAS.get(pid) or (f"{pid}_v5" if pid in V5_BASE else pid)
        tm = tex_meta[tex_id]
        if parent in warp_by_id:
            wr = warp_by_id[parent]["rect"]
            assert (
                tm["x"] >= wr[0]
                and tm["y"] >= wr[1]
                and tm["x"] + tm["w"] <= wr[0] + wr[2]
                and tm["y"] + tm["h"] <= wr[1] + wr[3]
            ), f"Part {pid} outside {parent}"
        part = {
            "id": pid,
            "parent": parent,
            "shape": {
                "type": "image",
                "texture": tex_id,
                "x": tm["x"],
                "y": tm["y"],
                "w": tm["w"],
                "h": tm["h"],
                "cols": cols,
                "rows": rows,
            },
            "z": z,
            "opacity": opacity,
            "visible": True,
        }
        if mask:
            part["mask"] = mask
        if parent.startswith("skin:"):
            # linear blend skinning over the listed bones (auto weights, sharp joint)
            del part["parent"]
            part["skin"] = {"bones": parent[5:].split(","), "weights": "auto", "falloff": 3}
        parts.append(part)

    textures.extend(
        {"id": t, "path": tex_meta[t]["file"], "width": tex_meta[t]["w"], "height": tex_meta[t]["h"]}
        for t in dict.fromkeys(p["shape"]["texture"] for p in parts)
    )

    # ------------------------------------------------------------------
    # 6. BINDINGS
    # ------------------------------------------------------------------
    bindings = []

    def add_bone_bind(bid, prop, param, key_pairs, desc=""):
        setup_val = bone_by_id[bid][prop]
        b = {
            "target": f"bone:{bid}.{prop}",
            "params": [param],
            "keys": [{"at": [p], "value": round(setup_val + delta, 4)} for p, delta in key_pairs],
        }
        if desc:
            b["description"] = desc
        bindings.append(b)

    # Head & body bones
    add_bone_bind("bone_head", "rotation", "AngleZ", [(-30, -10.5), (0, 0), (30, 10.5)])
    add_bone_bind("bone_neck", "rotation", "AngleZ", [(-30, -2.5), (0, 0), (30, 2.5)])
    add_bone_bind("bone_neck", "rotation", "AngleX", [(-30, -1.8), (0, 0), (30, 1.8)])
    add_bone_bind("bone_torso", "rotation", "BodyAngleX", [(-10, -2.8), (0, 0), (10, 2.8)])
    add_bone_bind("bone_pelvis", "y", "BodyAngleX", [(-10, -3.5), (0, 0), (10, 3.5)])
    add_bone_bind("bone_torso", "x", "Breath", [(0, 0), (1, 2.5)])
    # bow: the whole upper body (coat, arms, head) sinks at the waist as one piece and the head goes
    # further down onto the collar; no lattice foreshortening of the coat, which the arms and neck
    # riding on the torso bone would not follow (the shoulders came apart)
    add_bone_bind("bone_torso", "y", "Bow", [(0, 0), (1, 14)])
    add_bone_bind("bone_neck", "y", "Bow", [(0, 0), (1, 8)])
    add_bone_bind("bone_neck", "x", "Breath", [(0, 0), (1, 2.0)])
    add_bone_bind("bone_arm_upper_L", "rotation", "Breath", [(0, 0), (1, 1.4)])
    add_bone_bind("bone_arm_upper_R", "rotation", "Breath", [(0, 0), (1, -1.4)])
    add_bone_bind("bone_waist_bow", "rotation", "PhysBowSway", [(-1, 3.5), (0, 0), (1, -3.5)])

    # Independent Idle Arm & Replacement Arm Swings!
    add_bone_bind("bone_arm_upper_L", "rotation", "ArmLSwing", [(-30, -30), (0, 0), (30, 30)])
    add_bone_bind("bone_arm_forearm_L", "rotation", "ElbowLBend", [(-45, -45), (0, 0), (35, 35)])
    add_bone_bind("bone_arm_upper_R", "rotation", "ArmRSwing", [(-30, -30), (0, 0), (30, 30)])
    add_bone_bind("bone_arm_forearm_R", "rotation", "ElbowRBend", [(-45, -45), (0, 0), (35, 35)])
    add_bone_bind("bone_arm_pose_L", "rotation", "PoseLSwing", [(-24, -24), (0, 0), (24, 24)])
    add_bone_bind("bone_arm_pose_R", "rotation", "PoseRSwing", [(-24, -24), (0, 0), (24, 24)])

    def soft_rotation(side, angle):
        rect = warp_by_id[f"warp_arm_pose_{side}"]["rect"]
        px, py = SHOULDER_PIVOT[side]
        out = []
        for y in lattice_ys(rect, 10):
            for x in lattice_xs(rect, 10):
                dx, dy = x - px, y - py
                r = math.hypot(dx, dy)
                t = min(1.0, max(0.0, (r - SOFT_SHOULDER_R0) / (SOFT_SHOULDER_R1 - SOFT_SHOULDER_R0)))
                a = math.radians(angle * t * t * (3 - 2 * t))
                nx = px + dx * math.cos(a) - dy * math.sin(a)
                ny = py + dx * math.sin(a) + dy * math.cos(a)
                out.extend([round(nx - x, 3), round(ny - y, 3)])
        return out

    for side, param in (("L", "PoseLSwing"), ("R", "PoseRSwing")):
        bindings.append({
            "target": f"warp:warp_arm_pose_{side}.offsets",
            "params": [param],
            "keys": [{"at": [a], "value": soft_rotation(side, a) if a else {}} for a in (-24, -16, -8, 0, 8, 16, 24)],
            "description": "Swing of the pose arms about the shoulder, fading out toward the shoulder cap.",
        })
    for name in ("point", "open"):
        add_bone_bind(f"bone_pose_{name}_fore", "rotation", "PoseRBend", [(-15, -15), (0, 0), (15, 15)])

    # Ahoge lively physics rotation
    add_bone_bind("bone_ahoge", "rotation", "PhysAhoge", [(-1, -14.0), (0, 0), (1, 14.0)])

    # One-Hot Arm Pose Opacities (pure linear weights -> 0 intermediate flash!)
    bindings.append(linear_opacity_binding("arm_upper_L", "PoseL_Idle"))
    bindings.append(linear_opacity_binding("arm_forearm_L", "PoseL_Idle"))
    for arm in ARM_SPLIT_L:
        for piece in arm_pieces(arm):
            bindings.append(linear_opacity_binding(f"{arm}_{piece}", ARM_L_WEIGHT[arm]))

    bindings.append(linear_opacity_binding("arm_upper_R", "PoseR_Idle"))
    bindings.append(linear_opacity_binding("arm_forearm_R", "PoseR_Idle"))
    bindings.append(linear_opacity_binding("arm_R_present_open", "PoseR_Open"))
    bindings.append(linear_opacity_binding("arm_R_present_point", "PoseR_Point"))
    bindings.append(linear_opacity_binding("arm_R_think", "PoseR_Think"))
    bindings.append(linear_opacity_binding("arm_R_laugh", "PoseR_Laugh"))
    for part_id, param in [("arm_R_open_mid", "PoseR_OpenMid"), ("arm_R_point_mid", "PoseR_PointMid"),
                           ("arm_R_think_mid", "PoseR_ThinkMid"), ("arm_R_raise_think_mid", "PoseR_RaiseThinkMid")]:
        if part_id in tex_meta:
            bindings.append(linear_opacity_binding(part_id, param))
    # a shoulder bow shows with the arm drawing it was cut from
    for arm in SHOULDER_BOWS:
        bindings += [{**b, "target": f"part:sbow_{arm}.opacity"} for b in bindings if b.get("target") == f"part:{arm}.opacity"]

    # Mouth: shape weight x jaw opening. Resting mouths fade out as the jaw opens, vowel shapes
    # fade in while still a slit, then grow (warp_mouth_open) - no pop between sprites.
    def gated_opacity(part_id, weight_param, gate_param, gate_keys):
        keys = []
        for w in (0.0, 1.0):
            for g, gv in gate_keys:
                keys.append({"at": [w, g], "value": round(w * gv, 4)})
        return {"target": f"part:{part_id}.opacity", "params": [weight_param, gate_param], "keys": keys}

    # One mouth drawing at a time, picked by the performer (closed / half-open / open of the vowel):
    # each drawing's weight is its opacity, so a change is a cut, never two mouths blended.
    for part_id, param in [("mouth_default", "Mouth_Default"), ("mouth_smug", "Mouth_Smug"), ("mouth_pout", "Mouth_Pout"),
                           ("mouth_a", "Mouth_A"), ("mouth_i", "Mouth_I"), ("mouth_u", "Mouth_U"), ("mouth_e", "Mouth_E"),
                           ("mouth_o", "Mouth_O"), *[(f"mouth_{v}_half", f"MouthHalf_{v.upper()}") for v in HALF_MOUTHS]]:
        bindings.append(linear_opacity_binding(part_id, param))

    mouth_rect = warp_by_id["warp_mouth_open"]["rect"]
    rest_mouth_y = tex_meta["mouth_default"]["y"] + tex_meta["mouth_default"]["h"] / 2
    pivot_y = rest_mouth_y - 1.5
    cx = mouth_rect[0] + mouth_rect[2] / 2
    slit = []
    for y in lattice_ys(mouth_rect, 2):
        for x in lattice_xs(mouth_rect, 2):
            # only a little give: the drawings themselves carry the opening
            slit.extend([round((cx + (x - cx) * 0.97) - x, 3), round((pivot_y + (y - pivot_y) * 0.82) - y, 3)])
    bindings.append({
        "target": "warp:warp_mouth_open.offsets",
        "params": ["MouthOpen"],
        "keys": [{"at": [0], "value": slit}, {"at": [1], "value": {}}],
    })

    # Blush
    bindings.append({
        "target": "part:face_blush.opacity",
        "params": ["Blush"],
        "keys": [{"at": [0], "value": 0}, {"at": [1], "value": 0.92}],
    })

    # Eyes. Every eye style is visible while its eye is open and hands over to the closed-eye
    # line in the last stretch of a blink (EyeOpen < 0.2), by which time the upper lid has
    # already come down to that line, so the swap does not read as a cross-fade.
    # The closed line comes in on top first (0.2 -> 0.12), then the open eye underneath goes
    # (0.12 -> 0.07): never two half-transparent eyes at once.
    OPEN_VIS = [(0.0, 0.0), (0.07, 0.0), (0.12, 1.0), (0.2, 1.0), (1.0, 1.0)]
    SHUT_VIS = [(0.0, 1.0), (0.07, 1.0), (0.12, 1.0), (0.2, 0.0), (1.0, 0.0)]
    style_parts = {
        "Eye_Smile": "expr_eye_smile",
        "Eye_Smug": "expr_eye_smug",
        "Eye_Surprised": "expr_eye_surprised",
        **{f"Eye_{n.capitalize()}": f"expr_eye_{n}" for n in EXTRA_EYES},
    }
    for side, open_param in [("L", "EyeROpen"), ("R", "EyeLOpen")]:
        for part_id in [f"eye_sclera_{side}", f"eye_iris_{side}", f"eye_lash_up_{side}", f"eye_lash_low_{side}"]:
            bindings.append(gated_opacity(part_id, "Eye_Normal", open_param, OPEN_VIS))
        hl_keys = []
        for en in (0.0, 1.0):
            for eo, v in OPEN_VIS:
                for eh in (0.0, 1.0):
                    hl_keys.append({"at": [en, eo, eh], "value": round(en * v * eh, 4)})
        bindings.append({"target": f"part:eye_highlight_{side}.opacity", "params": ["Eye_Normal", open_param, "EyeHighlight"], "keys": hl_keys})

        for style, base in style_parts.items():
            bindings.append(gated_opacity(f"{base}_{side}", style, open_param, OPEN_VIS))
        for style in ["Eye_Normal", *style_parts]:
            bindings.append(gated_opacity(f"eye_closed_{side}", style, open_param, SHUT_VIS))
        bindings.append(linear_opacity_binding(f"eye_closed_{side}", "Eye_Closed"))

        # --- Eyelid geometry, measured from the textures ---
        closed_rect = [tex_meta[f"eye_closed_{side}"][k] for k in ("x", "y", "w", "h")]
        scl_rect = warp_by_id[f"warp_sclera_{side}"]["rect"]
        lid_rect = warp_by_id[f"warp_lash_up_{side}"]["rect"]
        expr_rect = warp_by_id[f"warp_expr_{side}"]["rect"]

        def closed_line(xs):
            ys = fill_profile(dark_line_y(tex_meta, f"eye_closed_{side}", xs), closed_rect[1] + closed_rect[3] * 0.6)
            return ys

        def sclera_span(xs):
            prof = column_profile(tex_meta, f"eye_sclera_{side}", xs, alpha_min=40)
            center = prof[len(prof) // 2] or (scl_rect[1] + 6, scl_rect[1] + scl_rect[3] - 6, 0)
            prof = fill_profile(prof, center)
            return [(p[0], p[1]) for p in prof]

        # Sclera collapses onto the closed line: top -> line, bottom -> line + 1 (lower lid rises to meet it).
        xs = lattice_xs(scl_rect, 4)
        line = closed_line(xs)
        span = sclera_span(xs)
        scl_off = []
        for y in lattice_ys(scl_rect, 2):
            for c, x in enumerate(xs):
                top, bot = span[c]
                k = 1.0 / max(bot - top, 4.0)
                y2 = line[c] + (y - top) * k
                scl_off.extend([0.0, round(y2 - y, 3)])
        bindings.append({"target": f"warp:warp_sclera_{side}.offsets", "params": [open_param],
                         "keys": [{"at": [0], "value": scl_off}, {"at": [1], "value": {}}]})

        # Lower lash rises with the lower lid.
        low_rect = warp_by_id[f"warp_lash_low_{side}"]["rect"]
        xs = lattice_xs(low_rect, 2)
        line = closed_line(xs)
        span = sclera_span(xs)
        low_off = []
        for _y in lattice_ys(low_rect, 1):
            for c, x in enumerate(xs):
                low_off.extend([0.0, round((line[c] + 1.5 - span[c][1]) * 0.9, 3)])
        bindings.append({"target": f"warp:warp_lash_low_{side}.offsets", "params": [open_param],
                         "keys": [{"at": [0], "value": low_off}, {"at": [1], "value": {}}]})

        # Upper lid: the lid line (sclera top) travels to the closed line; lashes flatten a little.
        xs = lattice_xs(lid_rect, 4)
        line = closed_line(xs)
        span = sclera_span(xs)
        lid_off = []
        for r, _y in enumerate(lattice_ys(lid_rect, 1)):
            for c, x in enumerate(xs):
                edge = 0.65 if c in (0, 4) else 1.0
                dy = (line[c] - 1.0 - span[c][0]) * edge + (1.5 if r == 0 else 0.0)
                lid_off.extend([0.0, round(dy, 3)])
        bindings.append({"target": f"warp:warp_lash_up_{side}.offsets", "params": [open_param],
                         "keys": [{"at": [0], "value": lid_off}, {"at": [1], "value": {}}]})

        # Eyeball rolls down a touch as the lid closes (it is clipped by the sclera anyway).
        bindings.append({"target": f"warp:warp_eyeball_{side}.offsets", "params": [open_param],
                         "keys": [{"at": [0], "value": uniform_shift_offsets(2, 2, 0.0, 2.5)}, {"at": [1], "value": {}}]})

        # Expression eyes (smile / smug / surprised) squash onto the closed line.
        xs = lattice_xs(expr_rect, 4)
        line = closed_line(xs)
        ex_off = []
        for y in lattice_ys(expr_rect, 2):
            for c, x in enumerate(xs):
                ex_off.extend([0.0, round((line[c] + (y - line[c]) * 0.25) - y, 3)])
        bindings.append({"target": f"warp:warp_expr_{side}.offsets", "params": [open_param],
                         "keys": [{"at": [0], "value": ex_off}, {"at": [1], "value": {}}]})

    bindings.append(linear_opacity_binding("expr_brow_smug", "Eye_Smug"))
    bindings.append(linear_opacity_binding("brow_L", "Eye_Smug", inverted=True))
    bindings.append(linear_opacity_binding("brow_R", "Eye_Smug", inverted=True))

    # Eyeball Gaze
    for wb in ["warp_eyeball_L", "warp_eyeball_R"]:
        bindings.append({
            "target": f"warp:{wb}.offsets",
            "params": ["EyeBallX"],
            "keys": [
                {"at": [-1], "value": uniform_shift_offsets(2, 2, -4.2, 0.0)},
                {"at": [0], "value": {}},
                {"at": [1], "value": uniform_shift_offsets(2, 2, 4.2, 0.0)},
            ],
        })
        bindings.append({
            "target": f"warp:{wb}.offsets",
            "params": ["EyeBallY"],
            "keys": [
                {"at": [-1], "value": uniform_shift_offsets(2, 2, 0.0, 2.8)},
                {"at": [0], "value": {}},
                {"at": [1], "value": uniform_shift_offsets(2, 2, 0.0, -2.8)},
            ],
        })

    # Brows
    bindings.append({
        "target": "warp:warp_brow_L.offsets",
        "params": ["BrowRY"],
        "keys": [
            {"at": [-1], "value": brow_warp_offsets(2, 1, 2.5, 3.8, 5.2, is_left_viewer=True)},
            {"at": [0], "value": {}},
            {"at": [1], "value": brow_warp_offsets(2, 1, -3.5, -4.5, -5.0, is_left_viewer=True)},
        ],
    })
    bindings.append({
        "target": "warp:warp_brow_R.offsets",
        "params": ["BrowLY"],
        "keys": [
            {"at": [-1], "value": brow_warp_offsets(2, 1, 2.5, 3.8, 5.2, is_left_viewer=False)},
            {"at": [0], "value": {}},
            {"at": [1], "value": brow_warp_offsets(2, 1, -3.5, -4.5, -5.0, is_left_viewer=False)},
        ],
    })

    # Brow shapes on top of the brow height: -1 angry (inner end down), 1 worried (inner end up)
    for warp_id, param, left in (("warp_brow_L", "BrowRForm", True), ("warp_brow_R", "BrowLForm", False)):
        bindings.append({
            "target": f"warp:{warp_id}.offsets",
            "params": [param],
            "keys": [
                {"at": [-1], "value": brow_warp_offsets(2, 1, -2.6, 1.4, 5.2, is_left_viewer=left)},
                {"at": [0], "value": {}},
                {"at": [1], "value": brow_warp_offsets(2, 1, 2.0, -1.8, -5.6, is_left_viewer=left)},
            ],
        })
    for side in "LR":
        bindings.append({"target": f"part:brow_{side}_over.opacity", "params": ["BrowOver"],
                         "keys": [{"at": [0], "value": 0}, {"at": [1], "value": 0.55}]})
    for n in EXTRA_MOUTHS:
        bindings.append(linear_opacity_binding(f"mouth_{n}", f"Mouth_{n.capitalize()}"))
    # effects: appear quickly, then the lattice plays out the rest of the parameter (see build_ops)
    FX_OPACITY = {"tears": [(0, 0), (0.15, 1), (1, 1)], "blushlines": [(0, 0), (1, 0.85)], "sweat": [(0, 0), (0.25, 1), (1, 1)],
                  "anger": [(0, 0), (0.2, 1), (1, 1)], "gloom": [(0, 0), (1, 0.75)]}
    for n in FX:
        bindings.append({"target": f"part:fx_{n}.opacity", "params": [f"FX_{n.capitalize()}"],
                         "keys": [{"at": [a], "value": v} for a, v in FX_OPACITY[n]]})

    # Hair, Bow, Coat, Hat Ribbon Physics Warps + Parallax
    turn_target = "warp:warp_hair_common.offsets" if V14 else "warp:warp_hair_bangs.offsets"
    bindings.append({
        "target": "warp:warp_hair_bangs.offsets",
        "params": ["PhysHairFront"],
        "keys": hair_swing_keys(4, [0, 0, 2.1, 6]) if V14 else [
            {"at": [-1], "value": sway_offsets(4, 3, [0, 2.2, 5.5, 9.5], [0, 0.1, 0.3, 0.7])},
            {"at": [0], "value": {}},
            {"at": [1], "value": sway_offsets(4, 3, [0, -2.2, -5.5, -9.5], [0, 0.1, 0.3, 0.7])},
        ],
    })
    bindings.append({
        "target": turn_target,
        "params": ["AngleX"],
        "keys": hair_turn_keys("AngleX") if V14 else [
            # the roots at the crown stay with the head (and the side hair beside them); the tips lie
            # on the forehead and follow the face (a 3 px shift at the top opened a crack at the parting)
            {"at": [-30], "value": sway_offsets(4, 3, [0.0, -5.0, -8.5, -11.5])},
            {"at": [0], "value": {}},
            {"at": [30], "value": sway_offsets(4, 3, [0.0, 5.0, 8.5, 11.5])},
        ],
    })
    bindings.append({
        "target": turn_target,
        "params": ["AngleY"],
        "keys": hair_turn_keys("AngleY") if V14 else [
            {"at": [-30], "value": sway_offsets(4, 3, [0, 0, 0, 0], [0.0, 2.2, 4.2, 5.5])},
            {"at": [0], "value": {}},
            {"at": [30], "value": sway_offsets(4, 3, [0, 0, 0, 0], [0.0, -2.5, -4.8, -6.5])},
        ],
    })

    # Hair strands: a lock bends about its root, the bend growing along it toward its tip (Bend:
    # evenly, Tip: mostly near the tip); what lies behind the root (a hidden upper part painted in
    # under the lock it grows from) stays put.
    def strand_bend(w, root, length, direction, deg, power):
        out = []
        for y in lattice_ys(w["rect"], w["rows"]):
            for x in lattice_xs(w["rect"], w["cols"]):
                dx, dy = x - root[0], y - root[1]
                along = max(0.0, dx * direction[0] + dy * direction[1])
                a = math.radians(deg * min(1.0, along / length) ** power)
                out.extend([round(root[0] + dx * math.cos(a) - dy * math.sin(a) - x, 3),
                            round(root[1] + dx * math.sin(a) + dy * math.cos(a) - y, 3)])
        return out

    for sid, (w, s, info) in strand_warps.items():
        for seg, deg, power in (("Bend", info["bend"][0], 1.0), ("Tip", info["bend"][1], 2.4)):
            deg *= s.get("gain", 1.0)
            bindings.append({
                "target": f"warp:{w['id']}.offsets",
                "params": [f"HS_{sid}_{seg}"],
                "keys": [
                    {"at": [-1], "value": strand_bend(w, s["root"], s["_length"], s["_dir"], -deg, power)},
                    {"at": [0], "value": {}},
                    {"at": [1], "value": strand_bend(w, s["root"], s["_length"], s["_dir"], deg, power)},
                ],
                "description": f"{s['name']}: {'bend' if seg == 'Bend' else 'tip curl'} about its root.",
            })

    for w_side in ["warp_hair_side_L", "warp_hair_side_R"]:
        bindings.append({
            "target": f"warp:{w_side}.offsets",
            "params": ["PhysHairSide"],
            "keys": hair_swing_keys(2, [0, .4, 3.5, 12.5]) if V14 else [
                {"at": [-1], "value": sway_offsets(2, 3, [0, 3.0, 8.0, 14.5], [0, 0.2, 0.6, 1.2])},
                {"at": [0], "value": {}},
                {"at": [1], "value": sway_offsets(2, 3, [0, -3.0, -8.0, -14.5], [0, 0.2, 0.6, 1.2])},
            ],
        })

    for w_curl in ["warp_hair_curl_L", "warp_hair_curl_R"]:
        bindings.append({
            "target": f"warp:{w_curl}.offsets",
            "params": ["PhysHairSide"],
            "keys": [
                {"at": [-1], "value": sway_offsets(2, 3, [2.0, 6.0, 11.5, 17.5], [0, 0.3, 0.9, 1.6])},
                {"at": [0], "value": {}},
                {"at": [1], "value": sway_offsets(2, 3, [-2.0, -6.0, -11.5, -17.5], [0, 0.3, 0.9, 1.6])},
            ],
        })

    bindings.append({
        "target": "warp:warp_hair_back.offsets",
        "params": ["AngleX"],
        "keys": [
            {"at": [-30], "value": uniform_shift_offsets(4, 3, 8.0, 0.0)},
            {"at": [0], "value": {}},
            {"at": [30], "value": uniform_shift_offsets(4, 3, -8.0, 0.0)},
        ],
    })
    bindings.append({
        "target": "warp:warp_hair_back.offsets",
        "params": ["AngleY"],
        "keys": [
            {"at": [-30], "value": uniform_shift_offsets(4, 3, 0.0, -3.5)},
            {"at": [0], "value": {}},
            {"at": [30], "value": uniform_shift_offsets(4, 3, 0.0, 3.5)},
        ],
    })
    bindings.append({
        "target": "warp:warp_hair_back.offsets",
        "params": ["PhysHairBack"],
        "keys": [
            {"at": [-1], "value": sway_offsets(4, 3, [0, 3.0, 7.5, 13.0], [0, 0.2, 0.5, 1.0])},
            {"at": [0], "value": {}},
            {"at": [1], "value": sway_offsets(4, 3, [0, -3.0, -7.5, -13.0], [0, 0.2, 0.5, 1.0])},
        ],
    })

    bindings.append({
        "target": "warp:warp_hat_ribbon.offsets",
        "params": ["PhysHatRibbon"],
        "keys": [
            {"at": [-1], "value": sway_offsets(2, 4, [0, 3.0, 7.5, 13.5, 20.0], [0, 0.2, 0.6, 1.3, 2.2])},
            {"at": [0], "value": {}},
            {"at": [1], "value": sway_offsets(2, 4, [0, -3.0, -7.5, -13.5, -20.0], [0, 0.2, 0.6, 1.3, 2.2])},
        ],
    })

    bindings.append({
        "target": "warp:warp_bow_tails.offsets",
        "params": ["PhysBowSway"],
        "keys": [
            {"at": [-1], "value": sway_offsets(2, 4, [0, 3.5, 9.0, 16.5, 25.0], [0, 0.2, 0.6, 1.4, 2.5])},
            {"at": [0], "value": {}},
            {"at": [1], "value": sway_offsets(2, 4, [0, -3.5, -9.0, -16.5, -25.0], [0, 0.2, 0.6, 1.4, 2.5])},
        ],
    })

    bindings.append({
        "target": "warp:warp_coat_tail.offsets",
        "params": ["PhysCoatSway"],
        "keys": [
            {"at": [-1], "value": sway_offsets(4, 5, [0, 3.0, 8.5, 16.0, 25.0, 34.0], [0, 0.1, 0.4, 1.0, 1.8, 2.8])},
            {"at": [0], "value": {}},
            {"at": [1], "value": sway_offsets(4, 5, [0, -3.0, -8.5, -16.0, -25.0, -34.0], [0, 0.1, 0.4, 1.0, 1.8, 2.8])},
        ],
    })
    bindings.append({
        "target": "warp:warp_coat_tail.offsets",
        "params": ["BodyAngleX"],
        "keys": [
            {"at": [-10], "value": sway_offsets(4, 5, [0, 1.5, 3.5, 6.0, 8.5, 11.0])},
            {"at": [0], "value": {}},
            {"at": [10], "value": sway_offsets(4, 5, [0, -1.5, -3.5, -6.0, -8.5, -11.0])},
        ],
    })

    # ------------------------------------------------------------------
    # 7. 60 Hz PENDULUM PHYSICS (7 Chains)
    # ------------------------------------------------------------------
    physics = [
        {
            "id": "phys_hair_front",
            "inputs": [
                {"param": "AngleX", "type": "x", "weight": 0.55},
                {"param": "AngleZ", "type": "angle", "weight": 0.30},
                {"param": "BodyAngleX", "type": "x", "weight": 1.2},
            ],
            "outputs": [{"param": "PhysHairFront", "type": "angle", "scale": 0.03}],
            "segments": [{"length": 22, "mass": 1.0}],
            "damping": 0.14,
            "stiffness": 36,
        },
        {
            "id": "phys_hair_side",
            "inputs": [
                {"param": "AngleX", "type": "x", "weight": 0.70},
                {"param": "AngleZ", "type": "angle", "weight": 0.35},
                {"param": "BodyAngleX", "type": "x", "weight": 1.5},
            ],
            "outputs": [{"param": "PhysHairSide", "type": "angle", "scale": 0.045}],
            "segments": [{"length": 36, "mass": 1.0}, {"length": 36, "mass": 1.1}],
            "damping": 0.11,
            "stiffness": 14,
        },
        {
            "id": "phys_hair_back",
            "inputs": [
                {"param": "AngleX", "type": "x", "weight": 0.60},
                {"param": "AngleZ", "type": "angle", "weight": 0.30},
                {"param": "BodyAngleX", "type": "x", "weight": 1.4},
            ],
            "outputs": [{"param": "PhysHairBack", "type": "angle", "scale": 0.05}],
            "segments": [{"length": 44, "mass": 1.0}, {"length": 44, "mass": 1.2}],
            "damping": 0.11,
            "stiffness": 10,
        },
        {
            "id": "phys_ahoge",
            "inputs": [
                {"param": "AngleX", "type": "x", "weight": 0.85},
                {"param": "AngleY", "type": "y", "weight": 0.45},
                {"param": "AngleZ", "type": "angle", "weight": 0.45},
                {"param": "Breath", "type": "y", "weight": 5.0},
            ],
            "outputs": [{"param": "PhysAhoge", "type": "angle", "scale": 0.095}],
            "segments": [{"length": 26, "mass": 0.75}],
            "damping": 0.10,
            "stiffness": 28,
        },
        {
            "id": "phys_bow_tails",
            "inputs": [
                {"param": "BodyAngleX", "type": "x", "weight": 2.3},
                {"param": "Breath", "type": "y", "weight": 4.5},
                {"param": "AngleX", "type": "x", "weight": 0.3},
            ],
            "outputs": [{"param": "PhysBowSway", "type": "angle", "scale": 0.12}],
            "segments": [{"length": 50, "mass": 1.0}, {"length": 55, "mass": 1.3}],
            "damping": 0.09,
            "stiffness": 7,
        },
        {
            "id": "phys_coat_tail",
            "inputs": [
                {"param": "BodyAngleX", "type": "x", "weight": 2.2},
                {"param": "Breath", "type": "y", "weight": 4.0},
            ],
            "outputs": [{"param": "PhysCoatSway", "type": "angle", "scale": 0.11}],
            "segments": [{"length": 75, "mass": 1.2}, {"length": 85, "mass": 1.6}],
            "damping": 0.10,
            "stiffness": 6,
        },
        {
            "id": "phys_hat_ribbon",
            "inputs": [
                {"param": "AngleX", "type": "x", "weight": 0.80},
                {"param": "AngleZ", "type": "angle", "weight": 0.40},
                {"param": "BodyAngleX", "type": "x", "weight": 1.5},
            ],
            "outputs": [{"param": "PhysHatRibbon", "type": "angle", "scale": 0.075}],
            "segments": [{"length": 34, "mass": 0.85}, {"length": 38, "mass": 0.95}],
            "damping": 0.10,
            "stiffness": 13,
        },
    ]

    # Split pieces: one chain each. Lengths differ so neighbours swing out of phase; for free
    # dangles the output scale maps the pendulum angle 1:1 onto the drawn rotation.
    PRESET_INPUTS = {
        "bang": [("AngleX", "x", 0.6), ("AngleZ", "angle", 0.35), ("BodyAngleX", "x", 1.2), ("AngleY", "y", 0.25)],
        "back": [("AngleX", "x", 0.6), ("AngleZ", "angle", 0.3), ("BodyAngleX", "x", 1.4)],
        "coat": [("BodyAngleX", "x", 2.2), ("Breath", "y", 3.5)],
        "dangle": [("BodyAngleX", "x", 2.6), ("Breath", "y", 5.0), ("AngleX", "x", 0.3)],
        "hatdangle": [("AngleX", "x", 1.0), ("AngleZ", "angle", 0.6), ("AngleY", "y", 0.5), ("BodyAngleX", "x", 1.2)],
        # pinned to the hat: half the push of a free dangle, so a quick head turn does not throw them to the stop
        "hatpiece": [("AngleX", "x", 0.5), ("AngleZ", "angle", 0.3), ("AngleY", "y", 0.25), ("BodyAngleX", "x", 0.6)],
        "bow": [("BodyAngleX", "x", 2.0), ("Breath", "y", 4.0), ("AngleX", "x", 0.2)],
        # pinned to the coat: they only lag the body a little
        "torsopiece": [("BodyAngleX", "x", 1.2), ("Breath", "y", 3.0)],
        "chain": [("BodyAngleX", "x", 1.6), ("Breath", "y", 3.0)],
        # the legs stand still: only the hips' weight shift reaches the garter
        "legdangle": [("BodyAngleX", "x", 1.4)],
        # tied on the sleeve: the arm's turn about the shoulder tilts the bow's rest direction (it lags,
        # then settles a little toward hanging)
        "sbowL": [("ArmLSwing", "angle", 1.0), ("BodyAngleX", "x", 1.6), ("Breath", "y", 3.0)],
        "sbowR": [("ArmRSwing", "angle", 1.0), ("BodyAngleX", "x", 1.6), ("Breath", "y", 3.0)],
        # the pose arms' swing fades toward the shoulder (soft shoulders), so the bow turns with less of it
        "sbowposeL": [("PoseLSwing", "angle", 0.7), ("BodyAngleX", "x", 1.6), ("Breath", "y", 3.0)],
        "sbowposeR": [("PoseRSwing", "angle", 0.7), ("BodyAngleX", "x", 1.6), ("Breath", "y", 3.0)],
    }
    # Hair strands: a two-segment pendulum per lock (the tip segment lags into an S-curve). Lengths
    # follow the lock, and neighbours get slightly different damping / stiffness so they never swing
    # in lockstep.
    STRAND_INPUTS = {
        # head tilt barely counts: a held tilt would otherwise keep the locks flared out by gravity
        "bang": [("AngleX", "x", 0.5), ("AngleZ", "angle", 0.12), ("BodyAngleX", "x", 1.0), ("AngleY", "y", 0.2)],
        "side": [("AngleX", "x", 0.6), ("AngleZ", "angle", 0.15), ("BodyAngleX", "x", 1.2), ("Breath", "y", 1.2)],
        "back": [("AngleX", "x", 0.55), ("AngleZ", "angle", 0.12), ("BodyAngleX", "x", 1.3), ("Breath", "y", 1.2)],
    }
    # pendulum degrees per unit of bend (the side locks hang longer and swing wider)
    STRAND_GAIN = {"bang": 2.8, "side": 3.6, "back": 4.0}
    for sid, (_w, s, info) in strand_warps.items():
        L = s["_length"]
        k = (sum(map(ord, sid)) * 37 % 101) / 100.0
        physics.append({
            "id": f"phys_hs_{sid}",
            "inputs": [{"param": pr, "type": ty, "weight": wt} for pr, ty, wt in STRAND_INPUTS[info["preset"]]],
            "outputs": [
                {"param": f"HS_{sid}_Bend", "type": "angle", "scale": round(1 / (STRAND_GAIN[info["preset"]] * info["bend"][0]), 4), "segment": 0},
                {"param": f"HS_{sid}_Tip", "type": "angle", "scale": round(1 / (3.0 * info["bend"][1]), 4), "segment": 1},
            ],
            "segments": [{"length": round(L * 0.45, 1), "mass": 1.0}, {"length": round(L * 0.4, 1), "mass": 0.8}],
            "damping": round(0.17 + 0.05 * k, 3),
            "stiffness": round(max(6.0, 1400.0 / L) * (0.8 + 0.4 * k), 2),
        })

    seen = set()
    for pid, _f, _h, _d, _p, deg, param, (kind, length, damping, stiffness) in V5_PIECES:
        if param in seen:
            continue
        seen.add(param)
        free = kind in ("dangle", "hatdangle", "legdangle")
        physics.append({
            "id": f"phys_{param}" if pid.startswith("sbow_") else f"phys_{pid}",
            "inputs": [{"param": pr, "type": ty, "weight": w} for pr, ty, w in PRESET_INPUTS[kind]],
            "outputs": [{"param": param, "type": "angle",
                         # a shoulder bow turns 3/4 of its pendulum (1 = 20 deg of lag or sag)
                         "scale": round(1.0 / deg, 4) if free else 0.05 if kind.startswith("sbow") else 0.07}],
            "segments": [{"length": length, "mass": 0.7 if free else 1.0}],
            "damping": damping,
            "stiffness": stiffness,
        })

    # ------------------------------------------------------------------
    # 8. ANIMATIONS (One-Hot Pose Tracks + Motion-Masked Transition Demo!)
    # ------------------------------------------------------------------
    def smooth_track(param, pts):
        keys = []
        for i, (t, v) in enumerate(pts):
            k = {"t": t, "v": v}
            if i < len(pts) - 1:
                k["ease"] = "smooth"
            keys.append(k)
        return {"target": f"param:{param}", "keys": keys}

    def ease_track(param, pts):
        keys = []
        for i, item in enumerate(pts):
            t, v = item[0], item[1]
            k = {"t": t, "v": v}
            if len(item) > 2 and item[2]:
                k["ease"] = item[2]
            elif i < len(pts) - 1:
                k["ease"] = "inOutSine"
            keys.append(k)
        return {"target": f"param:{param}", "keys": keys}

    def const_track(param, val, dur):
        return {"target": f"param:{param}", "keys": [{"t": 0, "v": val}, {"t": dur, "v": val}]}

    def onehot_const_tracks(group_params, active_param, dur):
        return [const_track(p, 1 if p == active_param else 0, dur) for p in group_params]

    ARM_L_GROUP = ["PoseL_Idle", "PoseL_Hip", "PoseL_Chest"]
    ARM_R_GROUP = ["PoseR_Idle", "PoseR_Open", "PoseR_Point", "PoseR_Think"]
    EYE_GROUP = ["Eye_Normal", "Eye_Closed", "Eye_Smile", "Eye_Smug", "Eye_Surprised"]
    MOUTH_GROUP = ["Mouth_Default", "Mouth_A", "Mouth_I", "Mouth_U", "Mouth_E", "Mouth_O", "Mouth_Smug", "Mouth_Pout"]

    def mouth_sequence_tracks(schedule, dur):
        """
        schedule: list of (t_start, mouth_param_name). Clean step changes on each One-Hot mouth weight.
        """
        tracks = []
        for mp in MOUTH_GROUP:
            keys = []
            for idx, (t, active_mp) in enumerate(schedule):
                v = 1 if active_mp == mp else 0
                k = {"t": t, "v": v}
                if idx < len(schedule) - 1:
                    k["ease"] = "step"
                keys.append(k)
            if keys[-1]["t"] < dur:
                keys[-1]["ease"] = "step"
                keys.append({"t": dur, "v": keys[0]["v"]})
            tracks.append({"target": f"param:{mp}", "keys": keys})
        # Jaw: open on vowels, shut on the resting mouth (eased so shapes grow instead of popping).
        jaw = []
        for idx, (t, active_mp) in enumerate(schedule):
            v = 0.0 if active_mp in ("Mouth_Default", "Mouth_Smug", "Mouth_Pout") else 0.85
            jaw.append({"t": t, "v": v, **({"ease": "step"} if idx < len(schedule) - 1 else {})})
        if jaw[-1]["t"] < dur:
            jaw[-1]["ease"] = "step"
            jaw.append({"t": dur, "v": jaw[0]["v"]})
        tracks.append({"target": "param:MouthOpen", "keys": jaw})
        return tracks

    animations = [
        # 1. Idle (6s seamless loop)
        {
            "id": "idle",
            "duration": 6,
            "loop": True,
            "description": "Living stand-by loop: breathing, gentle body/head sway, subtle gaze, soft articulated arms, and natural blinks.",
            "tracks": [
                *onehot_const_tracks(ARM_L_GROUP, "PoseL_Idle", 6),
                *onehot_const_tracks(ARM_R_GROUP, "PoseR_Idle", 6),
                *onehot_const_tracks(EYE_GROUP, "Eye_Normal", 6),
                *onehot_const_tracks(MOUTH_GROUP, "Mouth_Default", 6),
                const_track("Blush", 0, 6),
                smooth_track("Breath", [(0, 0), (1.5, 1), (3.0, 0), (4.5, 1), (6.0, 0)]),
                smooth_track("BodyAngleX", [(0, 0), (1.5, 2.6), (3.0, 0), (4.5, -2.6), (6.0, 0)]),
                smooth_track("AngleX", [(0, 2), (1.5, 7), (3.0, 1), (4.5, -6), (6.0, 2)]),
                smooth_track("AngleY", [(0, 0), (1.5, 3.5), (3.0, -1.5), (4.5, 3.0), (6.0, 0)]),
                smooth_track("AngleZ", [(0, -2), (1.5, 3.5), (3.0, 4.5), (4.5, -1.5), (6.0, -2)]),
                smooth_track("EyeBallX", [(0, 0), (1.5, 0.22), (3.0, 0), (4.5, -0.22), (6.0, 0)]),
                smooth_track("EyeBallY", [(0, 0), (1.5, 0.12), (3.0, -0.06), (4.5, 0.1), (6.0, 0)]),
                smooth_track("ArmLSwing", [(0, -1.5), (1.5, 2.5), (3.0, -1.0), (4.5, -3.0), (6.0, -1.5)]),
                smooth_track("ArmRSwing", [(0, 1.5), (1.5, 3.0), (3.0, 1.0), (4.5, -2.5), (6.0, 1.5)]),
                smooth_track("ElbowLBend", [(0, 0), (1.5, 4.0), (3.0, 1.0), (4.5, -2.0), (6.0, 0)]),
                smooth_track("ElbowRBend", [(0, 0), (1.5, -2.0), (3.0, 1.0), (4.5, 4.0), (6.0, 0)]),
                ease_track("EyeLOpen", [
                    (0, 1, "linear"), (1.75, 1, "inQuad"), (1.83, 0, "linear"), (1.89, 0, "outQuad"), (2.06, 1, "linear"),
                    (4.55, 1, "inQuad"), (4.63, 0, "linear"), (4.69, 0, "outQuad"), (4.84, 1, "linear"),
                    (4.92, 1, "inQuad"), (5.00, 0, "linear"), (5.05, 0, "outQuad"), (5.20, 1, "linear"), (6.0, 1, None),
                ]),
                ease_track("EyeROpen", [
                    (0, 1, "linear"), (1.75, 1, "inQuad"), (1.83, 0, "linear"), (1.89, 0, "outQuad"), (2.06, 1, "linear"),
                    (4.55, 1, "inQuad"), (4.63, 0, "linear"), (4.69, 0, "outQuad"), (4.84, 1, "linear"),
                    (4.92, 1, "inQuad"), (5.00, 0, "linear"), (5.05, 0, "outQuad"), (5.20, 1, "linear"), (6.0, 1, None),
                ]),
            ],
        },
        # 2. Talk Vowels (2s loop, additive-ready)
        {
            "id": "talk_vowels",
            "duration": 2,
            "loop": True,
            "description": "AIUEO vowel lip-sync + additive head nods.",
            "tracks": [
                *mouth_sequence_tracks([
                    (0.00, "Mouth_Default"), (0.12, "Mouth_A"), (0.28, "Mouth_I"), (0.44, "Mouth_E"),
                    (0.60, "Mouth_Default"), (0.74, "Mouth_O"), (0.90, "Mouth_U"), (1.06, "Mouth_A"),
                    (1.22, "Mouth_E"), (1.38, "Mouth_I"), (1.54, "Mouth_O"), (1.70, "Mouth_A"),
                    (1.86, "Mouth_Default"), (2.00, "Mouth_Default"),
                ], 2),
                smooth_track("AngleY", [(0, 0), (0.5, -4.0), (1.0, 2.5), (1.5, -3.5), (2.0, 0)]),
                smooth_track("AngleX", [(0, 0), (0.5, 3.0), (1.0, 0), (1.5, -3.0), (2.0, 0)]),
                smooth_track("AngleZ", [(0, 0), (0.5, 2.5), (1.0, 0), (1.5, -2.5), (2.0, 0)]),
                smooth_track("BrowLY", [(0, 0.15), (0.5, 0.55), (1.0, 0.15), (1.5, 0.45), (2.0, 0.15)]),
                smooth_track("BrowRY", [(0, 0.15), (0.5, 0.55), (1.0, 0.15), (1.5, 0.45), (2.0, 0.15)]),
            ],
        },
        # 3. Welcome / Present Open (3s loop)
        {
            "id": "welcome_present",
            "duration": 3,
            "loop": True,
            "description": "RyzaChat greeting: Hip + PresentOpen arms, warm smile eyes, cheerful sway.",
            "tracks": [
                *onehot_const_tracks(ARM_L_GROUP, "PoseL_Hip", 3),
                *onehot_const_tracks(ARM_R_GROUP, "PoseR_Open", 3),
                *onehot_const_tracks(EYE_GROUP, "Eye_Smile", 3),
                *onehot_const_tracks(MOUTH_GROUP, "Mouth_Default", 3),
                smooth_track("Blush", [(0, 0.35), (1.5, 0.45), (3, 0.35)]),
                smooth_track("Breath", [(0, 0.1), (1.5, 0.9), (3, 0.1)]),
                smooth_track("BodyAngleX", [(0, 1.5), (1.5, 4.5), (3, 1.5)]),
                smooth_track("AngleX", [(0, -4), (1.0, 8), (2.0, 2), (3, -4)]),
                smooth_track("AngleY", [(0, 4), (0.8, -5), (1.6, 6), (2.4, 0), (3, 4)]),
                smooth_track("AngleZ", [(0, -5), (1.5, 5), (3, -5)]),
                smooth_track("PoseRSwing", [(0, -3.5), (0.8, 5.0), (1.6, -2.5), (2.4, 4.0), (3, -3.5)]),
                smooth_track("PoseLSwing", [(0, -1.5), (1.5, 2.5), (3, -1.5)]),
                smooth_track("BrowLY", [(0, 0.4), (1.5, 0.65), (3, 0.4)]),
                smooth_track("BrowRY", [(0, 0.4), (1.5, 0.65), (3, 0.4)]),
            ],
        },
        # 4. Smug Lecture (3s loop)
        {
            "id": "smug_lecture",
            "duration": 3,
            "loop": True,
            "description": "Signature smug lecture: Hip + PresentPoint, Smug eyes+brow, proud chin-up tilt.",
            "tracks": [
                *onehot_const_tracks(ARM_L_GROUP, "PoseL_Hip", 3),
                *onehot_const_tracks(ARM_R_GROUP, "PoseR_Point", 3),
                *onehot_const_tracks(EYE_GROUP, "Eye_Smug", 3),
                *onehot_const_tracks(MOUTH_GROUP, "Mouth_Smug", 3),
                const_track("Blush", 0, 3),
                smooth_track("Breath", [(0, 0.2), (1.5, 0.9), (3, 0.2)]),
                smooth_track("BodyAngleX", [(0, -2.5), (1.5, 2.0), (3, -2.5)]),
                smooth_track("AngleX", [(0, 10), (1.5, -6), (3, 10)]),
                smooth_track("AngleY", [(0, 9), (0.75, 3), (1.5, 11), (2.25, 4), (3, 9)]),
                smooth_track("AngleZ", [(0, -8), (1.5, 5), (3, -8)]),
                smooth_track("PoseRSwing", [(0, -4.5), (0.6, 5.5), (1.2, -3.0), (1.8, 5.0), (2.4, -2.5), (3, -4.5)]),
                smooth_track("PoseLSwing", [(0, 2.0), (1.5, -2.0), (3, 2.0)]),
            ],
        },
        # 5. AI Thinking (4s loop)
        {
            "id": "ai_thinking",
            "duration": 4,
            "loop": True,
            "description": "LLM streaming/thinking: finger-to-chin Think pose, upward pondering gaze, pout.",
            "tracks": [
                *onehot_const_tracks(ARM_L_GROUP, "PoseL_Idle", 4),
                *onehot_const_tracks(ARM_R_GROUP, "PoseR_Think", 4),
                *onehot_const_tracks(EYE_GROUP, "Eye_Normal", 4),
                *onehot_const_tracks(MOUTH_GROUP, "Mouth_Pout", 4),
                const_track("Blush", 0, 4),
                smooth_track("Breath", [(0, 0), (2.0, 0.85), (4.0, 0)]),
                smooth_track("BodyAngleX", [(0, -1.5), (2.0, 1.5), (4.0, -1.5)]),
                smooth_track("AngleX", [(0, -7), (2.0, -2), (4.0, -7)]),
                smooth_track("AngleY", [(0, 6), (2.0, 10), (4.0, 6)]),
                smooth_track("AngleZ", [(0, 6), (2.0, 10), (4.0, 6)]),
                smooth_track("EyeBallX", [(0, 0.6), (1.5, 0.8), (2.8, -0.35), (4.0, 0.6)]),
                smooth_track("EyeBallY", [(0, 0.55), (1.5, 0.75), (2.8, 0.4), (4.0, 0.55)]),
                smooth_track("BrowLY", [(0, 0.25), (2.0, 0.5), (4.0, 0.25)]),
                smooth_track("BrowRY", [(0, -0.25), (2.0, -0.05), (4.0, -0.25)]),
                smooth_track("PoseRSwing", [(0, -1.5), (2.0, 2.0), (4.0, -1.5)]),
                smooth_track("ArmLSwing", [(0, -2), (2.0, 2), (4.0, -2)]),
                ease_track("EyeLOpen", [(0, 1, "linear"), (2.3, 1, "inQuad"), (2.42, 0, "linear"), (2.52, 0, "outQuad"), (2.75, 1, "linear"), (4.0, 1, None)]),
                ease_track("EyeROpen", [(0, 1, "linear"), (2.3, 1, "inQuad"), (2.42, 0, "linear"), (2.52, 0, "outQuad"), (2.75, 1, "linear"), (4.0, 1, None)]),
            ],
        },
        # 6. Shy / Flustered (3s loop)
        {
            "id": "shy_flustered",
            "duration": 3,
            "loop": True,
            "description": "High-affection bashful reaction: Chest arm, heavy blush, darting eyes, fidgety sway.",
            "tracks": [
                *onehot_const_tracks(ARM_L_GROUP, "PoseL_Chest", 3),
                *onehot_const_tracks(ARM_R_GROUP, "PoseR_Idle", 3),
                *onehot_const_tracks(EYE_GROUP, "Eye_Normal", 3),
                *onehot_const_tracks(MOUTH_GROUP, "Mouth_Pout", 3),
                smooth_track("Blush", [(0, 0.85), (1.5, 1.0), (3, 0.85)]),
                smooth_track("Breath", [(0, 0.1), (0.75, 0.9), (1.5, 0.15), (2.25, 0.95), (3, 0.1)]),
                smooth_track("BodyAngleX", [(0, -3.5), (1.5, 3.5), (3, -3.5)]),
                smooth_track("AngleX", [(0, -10), (1.5, 6), (3, -10)]),
                smooth_track("AngleY", [(0, -10), (1.5, -5), (3, -10)]),
                smooth_track("AngleZ", [(0, -8), (1.5, -2), (3, -8)]),
                smooth_track("EyeBallX", [(0, -0.7), (0.9, 0.65), (1.8, -0.55), (2.5, 0.4), (3, -0.7)]),
                smooth_track("EyeBallY", [(0, -0.25), (1.5, 0.2), (3, -0.25)]),
                smooth_track("BrowLY", [(0, 0.6), (1.5, 0.85), (3, 0.6)]),
                smooth_track("BrowRY", [(0, 0.6), (1.5, 0.85), (3, 0.6)]),
                smooth_track("PoseLSwing", [(0, -2.5), (1.5, 2.5), (3, -2.5)]),
                smooth_track("ArmRSwing", [(0, 4), (1.5, -4), (3, 4)]),
                ease_track("EyeLOpen", [(0, 1, "linear"), (0.95, 1, "inQuad"), (1.03, 0, "linear"), (1.08, 0, "outQuad"), (1.22, 1, "linear"), (3, 1, None)]),
                ease_track("EyeROpen", [(0, 1, "linear"), (0.95, 1, "inQuad"), (1.03, 0, "linear"), (1.08, 0, "outQuad"), (1.22, 1, "linear"), (3, 1, None)]),
            ],
        },
        # 7. Surprised (2.4s loop/hold)
        {
            "id": "surprised",
            "duration": 2.4,
            "loop": True,
            "description": "Shocked reaction: Chest + Open arms, wide surprised eyes, O-mouth.",
            "tracks": [
                *onehot_const_tracks(ARM_L_GROUP, "PoseL_Chest", 2.4),
                *onehot_const_tracks(ARM_R_GROUP, "PoseR_Open", 2.4),
                *onehot_const_tracks(EYE_GROUP, "Eye_Surprised", 2.4),
                *onehot_const_tracks(MOUTH_GROUP, "Mouth_O", 2.4),
                smooth_track("Blush", [(0, 0.50), (1.2, 0.62), (2.4, 0.50)]),
                smooth_track("Breath", [(0, 0.5), (0.6, 1.0), (1.2, 0.45), (1.8, 0.95), (2.4, 0.5)]),
                smooth_track("AngleY", [(0, 8), (1.2, 12), (2.4, 8)]),
                smooth_track("AngleZ", [(0, -5), (1.2, 2), (2.4, -5)]),
                smooth_track("BodyAngleX", [(0, -3.0), (1.2, 1.0), (2.4, -3.0)]),
                smooth_track("PoseRSwing", [(0, -5.0), (1.2, 3.0), (2.4, -5.0)]),
                smooth_track("PoseLSwing", [(0, 3.0), (1.2, -2.0), (2.4, 3.0)]),
            ],
        },
        # 8. Playful Wink (1.2s one-shot overlay)
        {
            "id": "wink",
            "duration": 1.2,
            "loop": False,
            "description": "Playful one-shot wink overlay.",
            "tracks": [
                ease_track("EyeLOpen", [(0, 1, "inQuad"), (0.12, 0, "linear"), (0.68, 0, "outQuad"), (0.92, 1, "linear"), (1.2, 1, None)]),
                ease_track("EyeROpen", [(0, 1, "inOutSine"), (0.22, 0.88, "inOutSine"), (0.72, 0.88, "inOutSine"), (1.05, 1, None)]),
                ease_track("BrowLY", [(0, 0, "inOutSine"), (0.18, -0.55, "inOutSine"), (0.7, -0.55, "inOutSine"), (1.05, 0, None)]),
                ease_track("BrowRY", [(0, 0, "inOutSine"), (0.22, 0.55, "inOutSine"), (0.7, 0.55, "inOutSine"), (1.05, 0, None)]),
                ease_track("AngleZ", [(0, 0, "inOutSine"), (0.25, 9, "inOutSine"), (0.75, 9, "inOutSine"), (1.2, 0, None)]),
                ease_track("AngleX", [(0, 0, "inOutSine"), (0.25, -10, "inOutSine"), (0.75, -10, "inOutSine"), (1.2, 0, None)]),
                ease_track("Blush", [(0, 0, "inOutSine"), (0.25, 0.45, "inOutSine"), (0.75, 0.45, "inOutSine"), (1.2, 0, None)]),
            ],
        },
        # 9. Motion-Masked Transition Showcase: Idle -> Welcome_Present -> Idle (4.4s loop)
        {
            "id": "demo_idle_to_welcome",
            "duration": 4.4,
            "loop": True,
            "description": "Motion-masked arm-swing + fast cross-dissolve + outBack overshoot: Idle -> Welcome_Present -> Idle.",
            "tracks": [
                # Arm L: Idle -> Hip at t=1.08..1.18 (while idle swings inward and Hip snaps in with outBack), return at t=3.18..3.28
                ease_track("PoseL_Idle", [(0, 1, "linear"), (1.07, 1, "inOutSine"), (1.17, 0, "linear"), (3.18, 0, "inOutSine"), (3.28, 1, "linear"), (4.4, 1, None)]),
                ease_track("PoseL_Hip",  [(0, 0, "linear"), (1.07, 0, "inOutSine"), (1.17, 1, "linear"), (3.18, 1, "inOutSine"), (3.28, 0, "linear"), (4.4, 0, None)]),
                const_track("PoseL_Chest", 0, 4.4),
                # Arm R: Idle -> PresentOpen at t=1.07..1.17, return at t=3.18..3.28
                ease_track("PoseR_Idle", [(0, 1, "linear"), (1.07, 1, "inOutSine"), (1.17, 0, "linear"), (3.18, 0, "inOutSine"), (3.28, 1, "linear"), (4.4, 1, None)]),
                ease_track("PoseR_Open", [(0, 0, "linear"), (1.07, 0, "inOutSine"), (1.17, 1, "linear"), (3.18, 1, "inOutSine"), (3.28, 0, "linear"), (4.4, 0, None)]),
                const_track("PoseR_Point", 0, 4.4),
                const_track("PoseR_Think", 0, 4.4),
                # Idle right arm lifts outward/upward toward PresentOpen; left elbow lifts out while forearm tucks IN toward waist!
                ease_track("ArmRSwing", [(0, 0, "inOutSine"), (0.92, 1.5, "inQuad"), (1.17, -18, "linear"), (3.16, -16, "outBack"), (3.56, 0, "inOutSine"), (4.4, 0, None)]),
                ease_track("ElbowRBend", [(0, 0, "inOutSine"), (0.92, 1.0, "inQuad"), (1.17, -20, "linear"), (3.16, -18, "outQuad"), (3.56, 0, "inOutSine"), (4.4, 0, None)]),
                ease_track("ArmLSwing", [(0, 0, "inOutSine"), (0.92, -1.5, "inQuad"), (1.17, 15, "linear"), (3.16, 13, "outBack"), (3.56, 0, "inOutSine"), (4.4, 0, None)]),
                ease_track("ElbowLBend", [(0, 0, "inOutSine"), (0.92, 0.5, "inQuad"), (1.17, -36, "linear"), (3.16, -32, "outQuad"), (3.56, 0, "inOutSine"), (4.4, 0, None)]),
                # Pose arms enter rotated toward the idle arm (1.07: +18 deg) and whip into present pose with outBack overshoot!
                ease_track("PoseRSwing", [(0, 18, "linear"), (1.07, 18, "outBack"), (1.42, -3, "inOutSine"), (2.25, 4.5, "inOutSine"), (3.05, -2, "inQuad"), (3.28, 18, "linear"), (4.4, 18, None)]),
                ease_track("PoseLSwing", [(0, -14, "linear"), (1.07, -14, "outBack"), (1.40, 1.5, "inOutSine"), (2.25, -2.5, "inOutSine"), (3.05, 1.0, "inQuad"), (3.28, -14, "linear"), (4.4, -14, None)]),
                # Eyes: Normal -> Smile smoothly during gesture arrival
                ease_track("Eye_Normal", [(0, 1, "linear"), (1.05, 1, "inOutSine"), (1.22, 0, "linear"), (3.15, 0, "inOutSine"), (3.32, 1, "linear"), (4.4, 1, None)]),
                ease_track("Eye_Smile",  [(0, 0, "linear"), (1.05, 0, "inOutSine"), (1.22, 1, "linear"), (3.15, 1, "inOutSine"), (3.32, 0, "linear"), (4.4, 0, None)]),
                const_track("Eye_Closed", 0, 4.4),
                const_track("Eye_Smug", 0, 4.4),
                const_track("Eye_Surprised", 0, 4.4),
                # Mouth: Default -> happy A/E greet -> Default
                *mouth_sequence_tracks([
                    (0.0, "Mouth_Default"), (1.22, "Mouth_A"), (1.52, "Mouth_E"), (1.82, "Mouth_I"),
                    (2.12, "Mouth_A"), (2.48, "Mouth_Default"), (4.4, "Mouth_Default"),
                ], 4.4),
                # Anticipation + body/head follow-through driving 60Hz hair/coat physics!
                ease_track("BodyAngleX", [(0, 0, "inOutSine"), (0.95, -2.2, "inOutQuad"), (1.38, 4.8, "inOutSine"), (2.3, 2.2, "inOutSine"), (3.15, 4.0, "inOutQuad"), (3.65, 0, "inOutSine"), (4.4, 0, None)]),
                ease_track("AngleX", [(0, 0, "inOutSine"), (0.95, -6, "inOutQuad"), (1.42, 9, "inOutSine"), (2.35, 3, "inOutSine"), (3.15, 6, "inOutQuad"), (3.65, 0, "inOutSine"), (4.4, 0, None)]),
                ease_track("AngleY", [(0, 0, "inOutSine"), (0.95, -5, "outBack"), (1.42, 7, "inOutSine"), (2.35, 1, "inOutSine"), (3.15, 5, "inOutQuad"), (3.65, 0, "inOutSine"), (4.4, 0, None)]),
                ease_track("AngleZ", [(0, 0, "inOutSine"), (0.95, -4, "outBack"), (1.42, 7, "inOutSine"), (2.35, -3, "inOutSine"), (3.15, 4, "inOutQuad"), (3.65, 0, "inOutSine"), (4.4, 0, None)]),
                ease_track("Breath", [(0, 0, "inOutSine"), (0.95, 0.85, "inOutSine"), (1.5, 0.25, "inOutSine"), (2.35, 0.85, "inOutSine"), (3.4, 0.15, "inOutSine"), (4.4, 0, None)]),
                ease_track("Blush", [(0, 0, "linear"), (1.05, 0, "inOutSine"), (1.4, 0.42, "inOutSine"), (3.0, 0.38, "inOutSine"), (3.45, 0, "linear"), (4.4, 0, None)]),
            ],
        },
    ]

    model = {
        "format": "rev2d",
        "version": 1,
        "meta": {
            "name": "furina_dialogue_pro",
            "width": CANVAS_W,
            "height": CANVAS_H,
            "background": "#1c2233",
            "fps": 30,
            "author": "Plan B (Nano Banana 3 + Rev2D PoC)",
            "description": ("Dialogue Pro v14. Shared hair parallax, separate locks and overlapping NB3 underpaint."
                            if V14 else "Dialogue Pro rig with independent arm swings."),
        },
        "parameters": parameters,
        "textures": textures,
        "bones": bb.bones,
        "warps": warps,
        "parts": parts,
        "bindings": bindings,
        "physics": physics,
        "animations": animations,
    }
    return model


def fx_ops(tex_meta):
    """Tears run down from the eyes, the sweat drop slides, the anger mark pops, gloom lines drop."""
    ops = []
    for n in FX:
        tm = tex_meta[f"fx_{n}"]
        cx, cy, top = tm["x"] + tm["w"] / 2, tm["y"] + tm["h"] / 2, tm["y"]
        param = [f"FX_{n.capitalize()}"]
        keys = {
            "tears": [{"at": [0], "scale": [1, 0.12], "pivot": [cx, top]}, {"at": [0.15], "scale": [1, 0.25], "pivot": [cx, top]}, {"at": [1]}],
            "gloom": [{"at": [0], "scale": [1, 0.25], "pivot": [cx, top]}, {"at": [1]}],
            "sweat": [{"at": [0], "translate": [0, -4]}, {"at": [1], "translate": [0, 4]}],
            "anger": [{"at": [0], "scale": [0.5, 0.5], "pivot": [cx, cy]}, {"at": [0.25], "scale": [1.3, 1.3], "pivot": [cx, cy]}, {"at": [1]}],
        }.get(n)
        if keys:
            ops.append({"op": "bind_warp", "warp": f"warp_fx_{n}", "params": param, "keys": keys})
    return ops


def build_ops():
    # Cohesive 3-layer anime 3D head turn:
    # 1) warp_head (268x244, hair/ears/skull frame): gentle ±3.5° yaw / ±2.5° pitch
    # 2) warp_face_plane (148x186, face skin + chin + all features together): ±7.5° yaw / ±5° pitch -> chin & mouth stay 100% locked!
    # 3) warp_face (144x100, eyes/brows/mouth subtle 3D relief): tiny ±2.8° yaw / ±2° pitch -> natural perspective without dislocating from chin!
    head_keys = [
        {"at": [-30, -30], "yaw": -3.5, "pitch": 2.5},  {"at": [0, -30], "pitch": 2.5},  {"at": [30, -30], "yaw": 3.5, "pitch": 2.5},
        {"at": [-30, 0], "yaw": -3.5},                  {"at": [0, 0]},                  {"at": [30, 0], "yaw": 3.5},
        {"at": [-30, 30], "yaw": -3.5, "pitch": -2.5},  {"at": [0, 30], "pitch": -2.5},  {"at": [30, 30], "yaw": 3.5, "pitch": -2.5},
    ]
    face_plane_keys = [
        {"at": [-30, -30], "yaw": -9.0, "pitch": 5.0},  {"at": [0, -30], "pitch": 5.0},  {"at": [30, -30], "yaw": 9.0, "pitch": 5.0},
        {"at": [-30, 0], "yaw": -9.0},                  {"at": [0, 0]},                  {"at": [30, 0], "yaw": 9.0},
        {"at": [-30, 30], "yaw": -9.0, "pitch": -5.0},  {"at": [0, 30], "pitch": -5.0},  {"at": [30, 30], "yaw": 9.0, "pitch": -5.0},
    ]
    face_relief_keys = [
        {"at": [-30, -30], "yaw": -2.8, "pitch": 2.0},  {"at": [0, -30], "pitch": 2.0},  {"at": [30, -30], "yaw": 2.8, "pitch": 2.0},
        {"at": [-30, 0], "yaw": -2.8},                  {"at": [0, 0]},                  {"at": [30, 0], "yaw": 2.8},
        {"at": [-30, 30], "yaw": -2.8, "pitch": -2.0},  {"at": [0, 30], "pitch": -2.0},  {"at": [30, 30], "yaw": 2.8, "pitch": -2.0},
    ]
    return [
        {"op": "bind_warp", "warp": "warp_head", "params": ["AngleX", "AngleY"], "keys": head_keys},
        {"op": "bind_warp", "warp": "warp_face_plane", "params": ["AngleX", "AngleY"], "keys": face_plane_keys},
        {"op": "bind_warp", "warp": "warp_face", "params": ["AngleX", "AngleY"], "keys": face_relief_keys},
        {
            "op": "bind_warp",
            "warp": "warp_torso",
            "params": ["BodyAngleX"],
            "keys": [{"at": [-10], "yaw": -8}, {"at": [0]}, {"at": [10], "yaw": 8}],
        },
        {
            "op": "bind_warp",
            "warp": "warp_torso",
            "params": ["Breath"],
            "keys": [{"at": [0]}, {"at": [1], "scale": [1.016, 1.022], "pivot": [378, 600], "translate": [0, -2.5]}],
        },
        {
            "op": "bind_warp",
            "warp": "warp_hat",
            "params": ["AngleX"],
            "keys": [{"at": [-30], "yaw": -4.5}, {"at": [0]}, {"at": [30], "yaw": 4.5}],
        },
        *[
            {
                "op": "bind_warp",
                "warp": f"warp_{pid}",
                "params": [param],
                "keys": [
                    {"at": [-1], "rotate": -deg, "pivot": list(pivot)},
                    {"at": [0]},
                    {"at": [1], "rotate": deg, "pivot": list(pivot)},
                ],
            }
            for pid, _f, _h, _d, pivot, deg, param, pr in V5_PIECES if pr[0] != "chain"
        ],
        # a chain hung by both ends: the top row of its lattice stays, the rest swings sideways by deg px
        # (and rises a little, the chain is taut at the end of the swing)
        *[
            {
                "op": "bind_warp",
                "warp": f"warp_{pid}",
                "params": [param],
                "keys": [
                    {"at": [-1], "offsets": {str(i): [-deg, -0.4] for i in range(3, 9)}},
                    {"at": [0]},
                    {"at": [1], "offsets": {str(i): [deg, -0.4] for i in range(3, 9)}},
                ],
            }
            for pid, _f, _h, _d, pivot, deg, param, pr in V5_PIECES if pr[0] == "chain"
        ],
        # elbow and wrist hinges of the split left arms
        *[
            {
                "op": "bind_warp",
                "warp": f"warp_{arm}_{seg}",
                "params": [param],
                "keys": [
                    {"at": [-rng], "rotate": -rng, "pivot": list(pivot)},
                    {"at": [0]},
                    {"at": [rng], "rotate": rng, "pivot": list(pivot)},
                ],
            }
            for arm, (elbow, wrist) in ARM_SPLIT_L.items()
            for seg, pivot, param, rng in (("fore", elbow, "PoseLBend", POSE_L_BEND), ("hand", wrist, "PoseLWrist", POSE_L_WRIST))
            if pivot
        ],
        {"op": "follow", "warp": "warp_hat", "follow": "warp_head", "at": [425, 175]},
        # the ears stay on the cheek (see EAR_ANCHOR)
        *[{"op": "follow", "warp": f"warp_ear_{side}", "follow": "warp_face_plane", "at": list(EAR_ANCHOR[side])} for side in "LR"],
        {"op": "follow", "warp": "warp_hat_ribbon", "follow": "warp_head", "at": [485, 234]},
        {"op": "follow", "bone": "bone_ahoge", "follow": "warp_head", "at": [351, 157]},
        # the waist bow is tied onto the coat: its knot rides the coat lattice (turn, breath)
        {"op": "follow", "bone": "bone_waist_bow", "follow": "warp_torso", "at": [345, 558], "scale": True},
        # the arms hang from the coat's shoulders: the shoulder joints ride the coat lattice too, or the
        # coat's breath (it swells from the waist, ~10 px up at the shoulders) left the sleeves behind
        *[
            {"op": "follow", "bone": f"bone_arm_{kind}_{side}", "follow": "warp_torso", "at": list(SHOULDER_PIVOT[side])}
            for side in "LR"
            for kind in ("upper", "pose")
        ],
        *[{"op": "follow", "warp": f"warp_arm_pose_{side}", "follow": "warp_torso", "at": list(SHOULDER_PIVOT[side])} for side in "LR"],
    ]


def main():
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    tex_meta = export_textures()
    model = build_model(tex_meta)
    MODEL_PATH.write_text(json.dumps(model, indent=2), encoding="utf-8", newline="\n")
    print(f"Wrote base model: {MODEL_PATH} ({MODEL_PATH.stat().st_size:,} bytes)")

    ops = build_ops() + fx_ops(tex_meta)
    OPS_PATH.write_text(json.dumps(ops, indent=2), encoding="utf-8", newline="\n")

    res = subprocess.run(
        ["node", str(REV2D_BIN), "ops", str(MODEL_PATH), str(OPS_PATH)],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    print(res.stdout)
    if res.stderr:
        print("STDERR:", res.stderr)
    if res.returncode != 0:
        sys.exit(res.returncode)

    val = subprocess.run(
        ["node", str(REV2D_BIN), "validate", str(MODEL_PATH)],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    print(val.stdout)
    if val.stderr:
        print("STDERR:", val.stderr)
    sys.exit(val.returncode)


if __name__ == "__main__":
    main()
