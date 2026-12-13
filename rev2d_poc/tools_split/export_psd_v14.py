"""Export a layered PSD from the Rev2D model, then reopen and verify it.

From rev2d_poc with the existing Rev2D node_modules:
  python -m pip install 'psd-tools[composite]==1.28.0'
  python tools_split/export_psd_v14.py furina_model/v14/furina_dialogue_pro.r2d.json furina_v14.psd --proof _split/v14_psd

Layer names are Rev2D part IDs. Only the default pose is visible. Enable
alternate arms, effects and expressions by switching their visibility.
"""
import argparse
import base64
from io import BytesIO
import json
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image
from psd_tools import PSDImage
from psd_tools.constants import Compression


def group_name(name):
    """Partition consecutive parts without changing painter's order."""
    if name == 'hat_ribbon_back' or name.startswith(('hs_k_', 'hair_back')):
        return 'Back hair and ribbon'
    if name.startswith('coat_'):
        return 'Coat tails'
    if name.startswith(('arm_', 'sbow_arm_')):
        if name.startswith(('arm_upper_', 'arm_forearm_', 'sbow_arm_upper_')):
            return 'Arms - rest'
        if name.endswith('_upper') or name.startswith(('arm_R_present', 'arm_R_open', 'arm_R_point', 'sbow_')):
            return 'Arms - alternate rear'
        return 'Arms - alternate front'
    if name.startswith(('leg_', 'shorts_', 'dangle_garter')):
        return 'Legs and shorts'
    if name.startswith(('waist_', 'tassel_', 'dangle_bow_', 'bow_')):
        return 'Waist ribbon'
    if name.startswith(('ear_', 'face_', 'fx_tears', 'fx_blush')):
        return 'Face and ears'
    if name.startswith('mouth_'):
        return 'Mouth'
    if name.startswith(('eye_', 'expr_eye_')):
        return 'Eye ' + name[-1]
    if name.endswith('_over') or name.startswith('fx_'):
        return 'Expression overlays'
    if name.startswith(('brow_', 'expr_brow_')):
        return 'Eyebrows'
    if name.startswith(('hair_under', 'hair_curl')):
        return 'Underlayer and curls'
    if name.startswith(('hs_l_', 'hs_r_')):
        return 'Side hair ' + name[3].upper()
    if name.startswith('hs_b_'):
        return 'Bangs'
    if name == 'ahoge':
        return 'Ahoge'
    if name.startswith(('hat_', 'dangle_hat')):
        return 'Hat'
    return 'Torso and jewelry'


def read_pose(model_path):
    script = Path(__file__).resolve()
    tsx = script.parents[1] / 'Rev2D/node_modules/tsx/dist/cli.mjs'
    data = json.loads(subprocess.check_output(['node', tsx, script.with_suffix('.ts'), model_path]))
    native = Image.open(BytesIO(base64.b64decode(data['png']))).convert('RGBA')
    return data['parts'], native


def compare(image, native):
    """Use both dark and light backdrops so transparent RGB does not count."""
    a = np.asarray(image, dtype=np.float32)
    b = np.asarray(native, dtype=np.float32)
    alpha_diff = a[..., 3:] - b[..., 3:]
    black = (a[..., :3] * a[..., 3:] - b[..., :3] * b[..., 3:]) / 255
    error = np.maximum(np.abs(black), np.abs(black - alpha_diff))
    foreground = (a[..., 3] > 0) | (b[..., 3] > 0)
    return {
        'foreground_mae_255': round(float(error[foreground].mean()), 5),
        'max_channel_error_255': round(float(error.max()), 3),
        'pixels_over_3': int(np.sum(error.max(axis=2) > 3)),
    }


def export(model_path, output, proof):
    if output.suffix.lower() != '.psd':
        raise ValueError('Expected a .psd output path')
    pose, native = read_pose(model_path)
    model = json.loads(model_path.read_text(encoding='utf-8'))
    parts = {p['id']: p for p in model['parts']}
    textures = {t['id']: model_path.parent / t['path'] for t in model['textures']}
    doc = PSDImage.new('RGBA', native.size, color=(0, 0, 0, 0))
    # psd-tools 1.28 otherwise uses the initial RGB as an opaque backdrop.
    doc.background_color = None
    group = None
    expected = []
    empty = []
    for state in pose:
        name = state['id']
        shape = parts[name]['shape']
        image = Image.open(textures[shape['texture']]).convert('RGBA')
        if not image.getbbox():
            empty.append(name)
            continue
        label = group_name(name)
        if group is None or group.name != label:
            group = doc.create_group(name=label, open_folder=False)
            base = None
        mask = parts[name].get('mask')
        if mask and mask != [base]:
            raise ValueError(f'{name} mask {mask} is not a Photoshop clipping stack')
        if not mask:
            base = name
        layer = group.create_pixel_layer(
            image, name=name, left=shape['x'], top=shape['y'],
            compression=Compression.RLE, opacity=state['opacity'],
        )
        layer.visible = state['visible']
        layer.clipping = bool(mask)
        expected.append((label, name, layer.left, layer.top, state['visible'], state['opacity'], bool(mask)))

    # Round-trip the serialized document before writing the deliverable.
    buffer = BytesIO()
    doc.save(buffer)
    buffer.seek(0)
    reopened = PSDImage.open(buffer)
    layers = [layer for group in reopened for layer in group]
    actual = [(l.parent.name, l.name, l.left, l.top, l.is_visible(), l.opacity, l.clipping) for l in layers]
    if reopened.size != native.size or expected != actual:
        raise ValueError('PSD layer placement, clipping, order or visibility has changed')
    for layer in layers:
        texture = textures[parts[layer.name]['shape']['texture']]
        with Image.open(texture) as image:
            if not np.array_equal(np.asarray(image.convert('RGBA')), np.asarray(layer.topil())):
                raise ValueError(f'Round-trip texture mismatch for {layer.name}')
    # Check the flattened compatibility preview AND a recomposite from parsed layers.
    merged = reopened.topil()
    composite = reopened.composite(force=True)
    if merged.mode != 'RGBA' or composite.mode != 'RGBA':
        raise ValueError('PSD lost transparency')
    stats = {
        'canvas': list(native.size), 'groups': len(reopened), 'layers': len(layers),
        'visible': sum(l.is_visible() for l in layers), 'hidden': sum(not l.is_visible() for l in layers),
        'clipped': [l.name for l in layers if l.clipping], 'skipped_empty': empty,
        'merged_vs_native': compare(merged, native), 'layers_vs_native': compare(composite, native),
    }
    report = json.dumps(stats, indent=2)
    print(report)
    if proof:
        proof.mkdir(parents=True, exist_ok=True)
        native.save(proof / 'rest_rev2d.png')
        composite.save(proof / 'rest_psd.png')
        (proof / 'psd_check.json').write_text(report + '\n', encoding='utf-8')
    if max(stats[k]['foreground_mae_255'] for k in ('merged_vs_native', 'layers_vs_native')) > 0.5:
        raise ValueError('Unexpected PSD composite deviation, check --proof images')
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(buffer.getvalue())
    print(f'Wrote {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('model', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--proof', type=Path, help='Write reference, recomposite and verification JSON here')
    args = parser.parse_args()
    export(args.model, args.output, args.proof)
