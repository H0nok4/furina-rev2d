"""Plot key parameters of recorder traces side by side (PIL only, no matplotlib).

    python plot_trace.py out.png _rec/v1/trace.json _rec/v2/trace.json
"""
import json
import sys

from PIL import Image, ImageDraw

out = sys.argv[1]
runs = [(p.replace("\\", "/").split("/")[-2], json.load(open(p, encoding="utf-8"))) for p in sys.argv[2:]]
groups = [
    ("head", [("AngleX", -20, 20), ("AngleY", -20, 20), ("AngleZ", -20, 20)]),
    ("body, breath", [("BodyAngleX", -8, 8), ("Breath", -1, 1)]),
    ("eyes", [("EyeLOpen", -0.1, 1.1), ("EyeBallX", -1, 1), ("EyeBallY", -1, 1)]),
    ("mouth", [("MouthOpen", -0.1, 1.1), ("Mouth_A", -0.1, 1.1), ("Mouth_Default", -0.1, 1.1)]),
    ("arms", [("ArmRSwing", -30, 30), ("PoseRSwing", -24, 24), ("PoseLSwing", -24, 24)]),
]
COLORS = [(230, 90, 70), (70, 150, 230), (90, 190, 90)]
PW, PH, PAD = 900, 120, 24
img = Image.new("RGB", (len(runs) * (PW + PAD) + PAD, len(groups) * (PH + PAD) + PAD), (250, 250, 250))
d = ImageDraw.Draw(img)
events = (2.0, 6.2, 10.4, 12.0, 15.2, 17.6)
for c, (name, rows) in enumerate(runs):
    t0, t1 = rows[0]["t"], rows[-1]["t"]
    for g, (title, chans) in enumerate(groups):
        x0, y0 = PAD + c * (PW + PAD), PAD + g * (PH + PAD)
        d.rectangle([x0, y0, x0 + PW, y0 + PH], outline=(180, 180, 180), fill=(255, 255, 255))
        for ev in events:
            ex = x0 + (ev - t0) / (t1 - t0) * PW
            d.line([ex, y0, ex, y0 + PH], fill=(200, 200, 200))
        label = f"{name}: {title}  " + "  ".join(f"{cid}" for cid, _, _ in chans)
        d.text((x0 + 4, y0 - 14), label, fill=(40, 40, 40))
        for k, (cid, lo, hi) in enumerate(chans):
            if cid not in rows[0]:
                continue
            pts = [
                (x0 + (r["t"] - t0) / (t1 - t0) * PW, y0 + PH - (r.get(cid, 0) - lo) / (hi - lo) * PH)
                for r in rows
            ]
            d.line(pts, fill=COLORS[k], width=1)
            d.text((x0 + PW - 90, y0 + 4 + 12 * k), cid, fill=COLORS[k])
img.save(out)
print(out)
