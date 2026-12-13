from pathlib import Path
import numpy as np
import cv2
from PIL import Image,ImageDraw
import sys
HERE=Path(__file__).resolve().parent
PB=HERE.parents[1] / 'art'
sys.path.insert(0,str(HERE))
from clean_details_v14 import clean_details
files={
  'expr_eye_smug':('layers_dialogue_pro/15_expr_eye_smug.png', -47),
  'expr_brow_smug':('layers_dialogue_pro/11_expr_brow_smug.png', +42),
  'expr_eye_surprised':('layers_dialogue_pro/14_expr_eye_surprised.png', -107),
  'ahoge':('layers_dialogue_pro/05_ahoge.png', -2),
  'arm_L_hip_mid_upper':('layers_v7/arm_L_hip_mid_upper_body.png', -12),
  'arm_L_hip_fore':('layers_v5/arm_L_hip_fore_nb.png', -21),
  'arm_L_hip_mid_fore':('layers_v5/arm_L_hip_mid_fore.png', -22),
  'ear_L':('layers_v4/ear_L.png',6),
  'ear_R':('layers_v4/ear_R.png',6),
  'eye_highlight_L':('layers_dialogue_pro/19_eye_highlight_L.png',0)}
before={}; after={}
for pid,(path,expected) in files.items():
 orig=np.asarray(Image.open(PB/path).convert('RGBA'))
 dst=clean_details(pid,orig)
 before[pid]=orig;after[pid]=dst
 assert dst.shape==orig.shape and dst.dtype==orig.dtype
 delta=np.count_nonzero(dst[...,3])-np.count_nonzero(orig[...,3])
 changed=np.count_nonzero(np.any(dst!=orig,axis=-1))
 count=cv2.connectedComponents((dst[...,3]>0).astype(np.uint8),connectivity=8)[0]-1
 print(pid,'delta',delta,'changed',changed,'remaining regions',count)
 assert delta==expected,(pid,delta,expected)
 assert np.array_equal(clean_details(pid,dst),dst)
 if pid.startswith('expr_eye_'):
   both=dst.copy()
   for side,x0,x1 in [('L',0,378),('R',378,756)]:
      solo=np.zeros_like(orig); solo[:,x0:x1]=orig[:,x0:x1]
      corrected=clean_details(pid+'_'+side,solo)
      assert np.array_equal(corrected[:,x0:x1],both[:,x0:x1])
      assert not corrected[:,:x0].any() and not corrected[:,x1:].any()
 if pid.startswith('ear_'):
   art=np.asarray(Image.open(PB/'furina_live2d_standing_transparent.png').convert('RGBA'))
   mask=dst[...,3]>orig[...,3]
   assert np.array_equal(art[mask],dst[mask])
src=(slice(256,259),slice(389,409))
assert np.array_equal(before['expr_eye_smug'][src],after['expr_brow_smug'][src])
assert not after['expr_eye_smug'][src].any()
out=Image.new("RGBA",(900,810),"#383545")
draw=ImageDraw.Draw(out)
for row,(pid,box) in enumerate([('expr_eye_surprised',(307,245,448,300)),('expr_eye_smug',(307,245,448,300)),('expr_brow_smug',(307,228,448,273)),('ear_R',(411,281,441,310))]):
 for col,data in enumerate([before,after]):
    img=Image.fromarray(data[pid]).crop(box)
    factor=min(450//img.width,180//img.height)
    out.alpha_composite(img.resize((img.width*factor,img.height*factor),Image.Resampling.NEAREST),(450*col,200*row+15))
    draw.text((450*col,200*row),('BEFORE' if col==0 else 'AFTER')+' '+pid)
report=HERE.parent / '_split' / 'audit_v14'
report.mkdir(exist_ok=True, parents=True)
out.save(report/'details.png')
