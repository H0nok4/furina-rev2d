"""Build the registered Live2D hair layers. 'refs' exports the local NB3 inputs only."""
import json
from pathlib import Path
import sys
import numpy as np
import cv2
from PIL import Image

POC = Path(__file__).resolve().parents[1]
PB = POC.parent / 'art'
OLD = PB / 'layers_v13'
OUT = PB / 'layers_v14'
RAW = PB / '_raw_v14'
BOX = (249, 131, 505, 387)
X0, Y0, X1, Y1 = BOX
Y, X = np.mgrid[Y0:Y1, X0:X1]
SIZE = (756, 1344)
DRAWING = PB / 'furina_live2d_standing_transparent.png'


def read(path):
    with Image.open(path) as im:
        assert im.size == SIZE, path
        return np.array(im.convert('RGBA').crop(BOX))


def v13_guide():
    order = json.loads((OLD / 'order.json').read_text())
    index = np.load(OLD / 'owner.npy')[Y0:Y1, X0:X1]
    names = [s or layer for layer, s in order] + ['']
    return np.array(names)[index]


def references():
    RAW.mkdir(exist_ok=True)
    guide = v13_guide()
    canvas = Image.new('RGBA', (256, 256), (0, 255, 0, 255))
    art = read(DRAWING)
    art[guide == ''] = 0
    canvas.alpha_composite(Image.fromarray(art))
    canvas = canvas.convert('RGB')
    canvas.resize((1024, 1024), Image.Resampling.LANCZOS).save(RAW / 'hair_ref.png')
    rgb = np.array(canvas)
    # Mark the hidden side-hair surface in the coordinate system of the painting.
    mask = np.isin(guide, ['b_sweepR', 'b_underR', 'b_mid', 'l_main'])
    mask &= (Y > 175) & ((X < 347) | (X > 390))
    rgb[mask] = (255, 0, 255)
    Image.fromarray(rgb).resize((1024, 1024), Image.Resampling.LANCZOS).save(RAW / 'side_guide.png')
    rgb = np.array(canvas)
    rgb[guide == 'b_sweepR'] = (255, 0, 255)
    Image.fromarray(rgb).resize((1024, 1024), Image.Resampling.LANCZOS).save(RAW / 'sweep_guide.png')
    # The thin lower white lock is distinct from the broad right temple.
    mask = (guide == 'b_underR') & (Y > .86 * (X - 370) + 191)
    rgb = np.array(canvas)[28:156, 88:216]
    rgb[~mask[28:156, 88:216]] = [0,255,0]
    Image.fromarray(rgb).resize((1024, 1024), Image.Resampling.LANCZOS).save(RAW / 'lower_guide.png')


# Back to front. Anchor -> physical tip, extra paint radius, parent, bend gain.
# Unlike v13 neither silhouette length nor physics depends on an unrelated old cut.
PARTS = {
    'back': {'k_inner': ((378, 195), None, 0, None, 0)},
    'sideR': {
        'r_lowIn': ((448, 281), (438, 337), 8, 'r_body', .62),
        'r_lowOut': ((469, 279), (472, 327), 8, 'r_body', .82),
        'r_flick': ((459, 215), (483, 234), 6, 'r_body', .95),
        'r_out': ((460, 246), (489, 305), 10, 'r_body', .80),
        'r_body': ((408, 192), (471, 307), 15, None, .41),
    },
    'sideL': {
        'l_lowIn': ((314, 282), (325, 333), 9, 'l_main', .62),
        'l_side': ((274, 265), (256, 255), 8, 'l_main', .87),
        'l_lowOut': ((281, 283), (281, 328), 9, 'l_main', .82),
        'l_lowM': ((315, 274), (302, 321), 8, 'l_main', .77),
        'l_flick': ((304, 209), (270, 229), 7, 'l_main', 1.0),
        'l_main': ((344, 192), (281, 269), 7, None, .53),
    },
    'bangs': {
        'b_underR': ((366, 194), (448, 277), 12, None, .64),
        'b_mid': ((357, 192), (418, 295), 7, None, .91),
        'b_sweepR': ((373, 192), (480, 240), 6, None, .61),
        'b_root': ((378, 166), None, 0, None, 0),
    },
}
STEMS = {k: layer + '_' + k for layer, items in PARTS.items() for k in items}
STEMS.update(curlL='curlL', curlR='curlR')
ORDER = ['curlR', 'curlL'] + [k for k in STEMS if not k.startswith(('curl', 'k_'))]


def boundary(*knots):
    # Each knot is (y,x). Only cut where there is a painted contour.
    return np.interp(Y, *np.asarray(knots).T)


def biggest(mask):
    n, labels, st, _ = cv2.connectedComponentsWithStats(mask.astype('uint8'), 8)
    assert n > 1
    return labels == (1 + np.argmax(st[1:, cv2.CC_STAT_AREA]))


def dist(mask):
    return cv2.distanceTransform((~mask).astype('uint8'), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)


def repartition(art):
    prev = v13_guide()
    g = prev.astype('U16')
    hair = g != ''
    # The two small blue wisps end at their natural contours. The old layer
    # map cut through the white surface all the way to the roots.
    left = hair & (X < 346) & (Y < 304)
    g[np.isin(g, ['l_flick', 'l_main', 'l_side'])] = 'l_main'
    g[left & (Y >= 195) & (Y < 237) & (X < boundary(
        (195,303),(203,304),(219,298),(232,293),(237,282)))] = 'l_flick'
    g[left & (Y >= 248) & (Y < 277) & (X < boundary(
        (248,267),(260,271),(266,274),(275,266)))] = 'l_side'
    # Keep the lock pointing out past the cheek intact. Split at the underside
    # of the white sweep, not at the vertical seams of the old palette.
    left_base = left & (Y >= 263) & (X < 321) & (Y < 304)
    under = left_base & ((X < 280) | (Y > np.interp(X, [280,282,287,294,300,309,317,321],
                                                      [270,274,276,278,278,276,273,271])))
    g[under & (g == 'l_main') & (X < 286)] = 'l_lowOut'
    g[under & (g == 'l_main')] = 'l_lowM'
    # The curled white outer tip belongs to the blue underside it grows from.
    g[hair & (X < boundary((303,283),(308,288),(312,295),(318,303))) & (Y >= 303)] = 'l_lowOut'
    g[hair & (X < 327) & (X >= 303) & (Y >= 313) & (g == 'l_lowM')] = 'l_lowIn'
    # The temple above and below the blue lock is a continuous piece.
    g[np.isin(g, ['r_front','b_outR','b_outL','k_crownR','k_crownL'])] = 'r_body'
    g[(g == 'r_out') & (Y < 240)] = 'r_body'
    g[(g == 'b_underR') & (Y < 241) & (X >= boundary(
        (175,379),(200,390),(212,399),(221,415),(230,430),(240,455)))] = 'r_body'
    g[(g == 'b_mid') & (Y < 250) & (X > boundary(
        (195,363),(211,362),(223,363),(234,366),(240,368),(246,373),(250,376)))] = 'b_underR'
    g[(g == 'b_underR') & (Y >= 254) & (X > boundary(
        (254,404),(259,410),(264,416),(270,425),(275,439),(278,449),(281,435)))] = 'r_body'
    rim = (g == 'b_sweepR') & (Y > np.interp(X,
           [370,380,390,400,410,417,430,440,448,456,461,470,478,480],
           [220,231,240,250,257,260,261,261,260,259,257,253,246,241]))
    g[rim & (X < 414)] = 'b_underR'
    g[rim & (X >= 414) & (X < 461)] = 'r_body'
    g[rim & (X >= 461)] = 'r_out'
    # The old k_inner islands carry antialiased fragments of the jaw,
    # ear and collar. Keep their unambiguous blue interiors only.
    r, green, b = art[..., :3].astype(np.int16).transpose(2,0,1)
    clean_blue = (green >= r + 22) & (b >= green + 17) & (green > 136) & (Y < 326)
    jaw = (prev == 'k_inner') & ~clean_blue
    # Warm rim on each inner curl is an imprint of the old ears.
    jaw |= np.isin(prev, ['l_lowIn','r_lowIn']) & (r > green + 5) & (Y < 300)
    g[prev == 'k_inner'] = 'nape'
    # At the top of each white ringlet the legacy mask picked up 2–4 px
    # of blue nape. The painted dark curve travels with the ringlet.
    g[(g=='curlL') & (Y<337) & (X > boundary(
        (320,336),(322,338),(325,340),(328,342),(330,343),(333,344),(336,345)))] = 'nape'
    g[(g=='curlR') & (Y<339) & (X < boundary(
        (320,423),(322,421),(325,418),(328,416),(330,415),(333,413),(337,412)))] = 'nape'
    g[jaw] = ''
    g[hair & (Y < 193)] = 'b_root'
    # There are no 1% opacity dummies. Reassign every disconnected sliver to
    # an adjacent real lock without losing a pixel or enlarging the silhouette.
    assert set(np.unique(g)) == set(ORDER) | {'','nape'}, set(np.unique(g))
    for _ in range(4):
        bad = np.zeros_like(hair)
        for k in ORDER:
            m = g == k
            _, cc, stats, _ = cv2.connectedComponentsWithStats(m.astype('uint8'), 8)
            # The two large surfaces of r_body meet *behind* the blue fringe.
            bad |= m & (stats[cc,4] < 50)
        if not bad.any():
            break
        keep = (g != '') & (g != 'nape') & ~bad
        _, idx = cv2.distanceTransformWithLabels((~keep).astype('uint8'), cv2.DIST_L2, 5,
                                                 labelType=cv2.DIST_LABEL_PIXEL)
        lut = np.full(idx.max()+1, '', g.dtype)
        lut[idx[keep]] = g[keep]
        g[bad] = lut[idx[bad]]
    assert np.array_equal(g != '', hair & ~jaw)
    return g


def save(name, data):
    out = Image.new('RGBA', SIZE)
    data = data.copy()
    data[data[..., 3] == 0] = 0
    out.paste(Image.fromarray(data), BOX)
    out.save(OUT / (name + '.png'))


def interior(rgb, allowed):
    """Fetch the closest clean NB brush sample outside the key or ink contour."""
    if not allowed.any():
        raise ValueError('No interior samples in the registered patch')
    _, idx = cv2.distanceTransformWithLabels((~allowed).astype('uint8'), cv2.DIST_L2, 5,
                                             labelType=cv2.DIST_LABEL_PIXEL)
    lut = np.zeros((idx.max()+1,2), np.float32)
    lut[idx[allowed]] = np.column_stack(np.nonzero(allowed))[:,::-1]
    # Smooth the UV field only. The artwork itself stays sharp.
    uv = cv2.boxFilter(lut[idx], -1, (7,7))
    safe = lut[idx]
    outside = ~allowed[np.rint(uv[...,1]).astype(int),np.rint(uv[...,0]).astype(int)]
    uv[outside] = safe[outside]
    return cv2.remap(rgb,uv,None,cv2.INTER_NEAREST)


def plates():
    # 4x green plate and 8x native-alpha patch. Never key the original art.
    side = np.asarray(Image.open(RAW / 'side.png').convert('RGB').resize((256,256), Image.Resampling.BOX))
    lower = Image.open(RAW / 'lower.png').convert('RGBA').resize((128,128), Image.Resampling.BOX)
    patch = np.zeros((256,256,4), np.uint8)
    patch[28:156,88:216] = np.array(lower)
    good = (side.min(2) > 148) & (side[:,:,1].astype(int) <= side[:,:,2].astype(int) + 3)
    good = cv2.erode(good.astype('uint8'), np.ones((3,3),'uint8')).astype(bool)
    return (interior(side, good),
            interior(patch[:,:,:3], (patch[:,:,3] > 250) & (patch[:,:,:3].min(2) > 210)))


def paint_under(k, visible, side, lower):
    if k in ('r_body','l_main','l_flick','l_side','b_sweepR','r_out','r_flick','l_lowM'):
        return side
    if k in ('b_underR', 'b_mid', 'curlL', 'curlR'):
        return lower
    # Retain the existing registered NB individual paintings only where their
    # clean interiors are near a junction. Discard contours of hidden tips.
    asset = read(OLD / (STEMS[k] + '.png'))
    valid = (asset[...,3] > 246) & (asset[...,:3].min(2) > 106)
    valid &= (asset[...,1].astype(int) - asset[...,2].astype(int) < 8)
    hidden = valid & ~visible
    if 'lowIn' in k:
        hidden = valid & (asset[...,0] < 180) & (Y > 288)
    if hidden.any():
        return interior(asset[...,:3], hidden)
    return side


def rear(art, visible):
    # Keep the old back-hair depth motion within an ellipse behind the skull.
    # The previous angular cutout surfaced at x305 and x452 on opposite turns.
    back = read(OLD / 'back_k_inner.png')
    # Transfer the blue islands to the nape and the earlobe ink to the ears.
    old_visible = read(OLD/'back_k_inner_visible.png')[...,3] > 0
    clean = (back[...,3] > 250) & ~old_visible
    back[old_visible,:3] = interior(back[...,:3],clean)[old_visible]
    back[old_visible,3] = 255
    d = np.hypot((X - 378) / 74, (Y - 255) / 76)
    back[...,3] = np.rint(back[...,3] * np.clip((1 - d)*55,0,1))
    back[~biggest(back[...,3] > 0)] = 0
    save('back_k_inner', back)
    # Taper the old nape *inside* the collar line rather than clipping at
    # each curl, which had left isolated triangular slivers below the ears.
    # Take a continuous region of the original NB painting before its old
    # pose-dependent cut. Map it behind both ears, the jaw AND the neck.
    raw = Image.open(PB / '_raw_v13/nape_layer_2.png').convert('RGB')
    panel = np.asarray(raw.crop((404,520,748,690)).resize((146,86),Image.Resampling.BOX))
    nape = np.zeros_like(back)
    nape[266-Y0:352-Y0,305-X0:451-X0,:3] = panel
    nape_rgb = nape[...,:3].astype('float32')
    nape_rgb = (nape_rgb - [93,137,190]) * .53 + [132,168,203]
    nape_rgb *= np.interp(Y, [270,298,328,338,352], [.83,.93,1,.78,.56])[...,None]
    nape[...,:3] = np.clip(nape_rgb,0,255).astype('uint8')
    # The underside falls in short scallops behind the collar. Sample this
    # occlusion mask at 4x for subpixel coverage when the head tilts.
    alpha = 0
    for dx in (.125,.375,.625,.875):
        for dy in (.125,.375,.625,.875):
            u = abs(X+dx-378.)
            bottom = 349 - .0069*u**2 + 1.8*np.sin(.33*u)
            half = np.interp(Y+dy,[266,274,298,313,320,334],[45,62,69,65,59,48])
            alpha = alpha + ((u < half) & (Y >= 266) & (Y + dy < bottom)).astype(int)
    nape[...,3] = np.rint(255*alpha/16)
    nape[visible] = art[visible]
    save('back_nape_visible',np.where(visible[...,None], art, 0))
    save('back_nape', nape)
    # The detached dark strips in the old underpainting are actually hat.
    base = read(OLD / 'hair_under.png')
    r, green, b = base[...,:3].astype(np.int16).transpose(2,0,1)
    base[(green > np.maximum(r,b) + 10) & (base[...,3] < 32)] = 0
    base[~biggest(base[...,3] > 5)] = 0
    # A short cut inherited from the ahoge formerly left a black notch at
    # the brim. Only take the continuous crown of the second NB plate.
    crown = np.array(Image.open(RAW / 'sweep.png').convert('RGB').resize((256,256),Image.Resampling.BOX))
    good = (crown.min(2) > 160) & (crown[...,1].astype(int) < crown[...,2].astype(int)+5)
    hidden = (X >= 334) & (X <= 424) & (Y <= 172) & (Y >= 145 + .0075*(X-377)**2)
    base[hidden,:3] = interior(crown,good)[hidden]
    base[hidden,3] = 255
    save('hair_under', base)


def assemble():
    OUT.mkdir(exist_ok=True)
    art = read(DRAWING)
    guide = repartition(art)
    side, lower = plates()
    rear(art,guide=='nape')
    data = {k: rec for items in PARTS.values() for k, rec in items.items()}
    rank = np.full(X.shape, -1)
    for i,k in enumerate(ORDER):
        rank[guide == k] = i
    composite = Image.fromarray(np.where((guide=='nape')[...,None],art,0))
    notes = {}
    for i,k in enumerate(ORDER):
        m = rank == i
        assert k == 'r_body' or np.array_equal(biggest(m),m), k
        stem = STEMS[k]
        raw = np.where(m[...,None], art, 0)
        save(stem + '_visible',raw)
        layer = raw.copy()
        depth = 7 if k.startswith('curl') else data[k][2]
        if depth:
            # Restriction to a fully opaque occluder is deliberate: outside the
            # overlap the source edge keeps its own anti-aliasing.
            radius = dist(m)
            covered = (rank > i) & (art[...,3] == 255)
            weight = np.clip(depth + .6 - radius, 0, 1) * covered
            if k in ('b_mid','b_underR','b_sweepR','l_main','r_body'):
                # Overlap the uncut crown where both meshes are pinned.
                weight = np.where((rank == len(ORDER)-1) & (radius < 7) &
                                  (art[...,3] == 255), 1, weight)
            if k == 'l_flick':
                weight[(X < 287) | (Y > 232)] = 0
            if k == 'l_side':
                weight[(Y>274) | (X>279)] = 0
            if k == 'r_flick':
                weight[(Y>234) | (X>466)] = 0
            if k.startswith('curl'):
                weight[(Y > 340) | (X < 316) | (X >= 438) | ((X >= 354) & (X < 403))] = 0
            if k == 'b_underR':
                weight[(guide=='b_mid') & (Y > 231)] = 0
                weight[X > boundary((210,378),(235,396),(249,408),(260,416),(277,450))] = 0
            if k == 'r_body':
                temple = (X > boundary((194,391),(228,400),(253,411),(279,433))) & (X < 466)
                weight[temple & (Y<278) & covered & (guide!='b_root')] = 1
                weight[(X < 381) | (X > 470)] = 0
            use = weight > 0
            donor = paint_under(k,m,side,lower)
            layer[use,:3] = donor[use]
            layer[use,3] = np.rint(255*weight[use]).astype(np.uint8)
            layer[use & (guide == 'b_root')] = art[use & (guide == 'b_root')]
        layer[~biggest(layer[...,3] > 0)] = 0
        assert np.array_equal(layer[m],art[m])
        save(stem,layer)
        composite.alpha_composite(Image.fromarray(layer))
        notes[k] = dict(original=int(m.sum()),underlap=int(((layer[...,3]>0)&~m).sum()))
    for k in ('back_nape','back_k_inner','hair_under'):
        n = int((guide=='nape').sum()) if k == 'back_nape' else 0
        notes[k] = dict(original=n,underlap=int((read(OUT/(k+'.png'))[...,3]>0).sum())-n)
    # Only audit finished hair layers. An isolated highlight in the eyes,
    # or a disjoint visible area of a covered lock, can be intentional.
    for k in notes:
        img = read(OUT/(STEMS.get(k,k)+'.png'))
        r, green, b, alpha = img.astype(np.int16).transpose(2,0,1)
        assert not ((green > np.maximum(r,b)+10) & (alpha > 0)).any(), ('chroma key',k)
        for threshold in (0,24,128):
            mask = alpha > threshold
            assert np.array_equal(mask,biggest(mask)), ('island',k,threshold)
    out = np.asarray(composite)
    assert np.array_equal(out[guide != ''], art[guide != ''])
    assert not out[guide == '',3].any()
    for layer,items in PARTS.items():
        specs = []
        for k,(root,tip,_,parent,gain) in reversed(list(items.items())):
            spec = dict(id=k, name=k, root=root, gain=gain)
            if tip:
                spec['tip'] = tip
            else:
                spec['still'] = True
            if parent:
                spec['parent'] = parent
            specs.append(spec)
        (OUT / (layer+'_strands.json')).write_text(json.dumps(dict(layer=layer,
            source='tools_split/hair_v14.py',strands=specs), indent=2),encoding='utf-8',newline='\n')
    (OUT/'split.json').write_text(json.dumps(notes,indent=2),encoding='utf-8',newline='\n')
    print('Original hair samples:', (guide != '').sum(), 'exact;', sum(n['underlap'] for n in notes.values()), 'underpaint samples')
    print('Wrote',OUT)


if __name__ == '__main__':
    if sys.argv[1:] == ['refs']:
        references()
    elif not sys.argv[1:]:
        assemble()
    else:
        raise SystemExit(__doc__)
