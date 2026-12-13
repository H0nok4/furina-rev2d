"""Local corrections in the original 756 x 1344 canvas, before texture cropping."""
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


_ROOT = Path(__file__).resolve().parents[2] / "art"
# (left, top, right exclusive, bottom exclusive, largest detached area).
# These are reviewed fragments of the old cutouts, not a global despeckle rule.
_ISLANDS = {
    "expr_eye_surprised": ((314, 249, 363, 294, 19), (392, 249, 442, 292, 25)),
    "expr_eye_smug": ((316, 253, 365, 289, 1), (389, 259, 439, 289, 1)),
    "expr_brow_smug": ((357, 251, 359, 252, 2),),
    "arm_L_hip_mid_upper": ((221, 518, 231, 524, 10), (141, 554, 142, 555, 1)),
    "arm_L_hip_fore": ((245, 489, 251, 495, 21),),
    "arm_L_hip_mid_fore": ((213, 512, 222, 521, 22),),
    "ahoge": ((342, 160, 345, 161, 1),),
}
# The legacy ear layers stop on row 298. These two short runs per side
# continue the earlobes in the drawing and were previously attached to k_inner.
_EAR_RUNS = {
    "ear_L": ((299, 324, 328), (300, 326, 328)),
    "ear_R": ((299, 429, 433), (300, 428, 430)),
}
_BROW = (389, 256, 409, 259)


def _drop_islands(arr, x0, y0, x1, y1, max_area):
    # A one-pixel guard makes anything touching an outside stroke ineligible.
    tile = arr[y0 - 1:y1 + 1, x0 - 1:x1 + 1]
    mask = (tile[..., 3] > 0).astype(np.uint8)
    _, ids, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    h, w = mask.shape
    for label, (x, y, width, height, area) in enumerate(stats[1:], 1):
        if area <= max_area and x > 0 and y > 0 and x + width < w and y + height < h:
            tile[ids == label] = 0


def clean_details(pid: str, arr: np.ndarray) -> np.ndarray:
    """Return an RGBA layer without modifying the caller's full-canvas array."""
    name = pid[:-2] if pid.startswith("expr_eye_") and pid.endswith(("_L", "_R")) else pid
    if arr.shape != (1344, 756, 4) or (name not in _ISLANDS and name not in _EAR_RUNS):
        return arr
    out = arr.copy()
    if name in _EAR_RUNS:
        # This original-pixel plate is local to the project, including on machines
        # without the full standing illustration in the parent directory.
        with Image.open(_ROOT / "layers_v13/back_k_inner_visible.png") as plate:
            for y, x0, x1 in _EAR_RUNS[name]:
                src = np.asarray(plate.crop((x0, y, x1, y + 1)).convert("RGBA"))[0]
                dst = out[y, x0:x1]
                if not out[y - 1, x0 - 1:x1 + 1, 3].any():
                    continue
                take = (dst[:, 3] == 0) & (src[:, 3] > 0)
                dst[take] = src[take]
        return out
    if name in ("expr_eye_smug", "expr_brow_smug"):
        # A single eyebrow ran across the old split at y=256. Both exports
        # read the same source, independent of the order of texture writes.
        x0, y0, x1, y1 = _BROW
        dst = out[y0:y1, x0:x1]
        with Image.open(_ROOT / "layers_dialogue_pro/15_expr_eye_smug.png") as eyes:
            src = np.asarray(eyes.crop(_BROW).convert("RGBA"))
        if name == "expr_brow_smug":
            move = (src[..., 3] > 0) & (dst[..., 3] == 0)
            dst[move] = src[move]
        else:
            dst[(src[..., 3] > 0) & np.all(dst == src, axis=-1)] = 0
    for box in _ISLANDS[name]:
        _drop_islands(out, *box)
    return out
