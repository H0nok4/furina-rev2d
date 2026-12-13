/** Rest-pose manifest and a reference PNG for export_psd_v14.py. */
import path from 'node:path';
import { buildRenderList } from '../Rev2D/src/core/index.ts';
import { loadModelFile } from '../Rev2D/src/node/load.ts';
import { encodePNG, renderImage } from '../Rev2D/src/render/index.ts';

async function main() {
  const { rig, textures, diagnostics } = await loadModelFile(path.resolve(process.argv[2]));
  if (!rig || diagnostics.some(d => d.severity === 'error')) {
    throw new Error(diagnostics.map(d => d.message).join('\n') || 'Unable to load rig');
  }
  // Several default eye and mouth layers have opacity=0 in the JSON. Bindings
  // switch them on. Use the compiled pose, including the actual draw order.
  const pose = rig.pose({ physics: false });
  const draw = buildRenderList(rig, pose);
  const parts = rig.model.parts.map(part => {
    const { id, shape } = part;
    const p = pose.parts[id];
    if (shape.type !== 'image' || part.blend !== 'normal' || part.maskInvert ||
        p.tint.some(c => c !== 1) || !Number.isInteger(shape.x) || !Number.isInteger(shape.y)) {
      throw new Error(`Unsupported PSD part: ${id}`);
    }
    const texture = textures[shape.texture];
    if (texture.width !== shape.w || texture.height !== shape.h) {
      throw new Error(`Unexpected texture size for ${id}`);
    }
    const visible = pose.drawOrder.includes(id);
    // Hidden mouth shapes and effects can be squashed by their "off" bindings.
    // Keep their original, full-sized editable images at setup coordinates.
    if (visible) {
      const { cols, rows, x, y, w, h } = shape;
      const points = p.fill;
      if (!points || points.length !== 2 * (cols + 1) * (rows + 1)) {
        throw new Error(`Expected regular grid for ${id}`);
      }
      let i = 0;
      for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
        if (Math.abs(points[i++] - x - w * c / cols) > 0.001 ||
            Math.abs(points[i++] - y - h * r / rows) > 0.001) {
          throw new Error(`Deformed rest pose for ${id}. Verify before exporting.`);
        }
      }
    }
    return { id, z: p.z, visible, opacity: visible ? Math.round(255 * p.opacity) : 255 };
  }).sort((a, b) => a.z - b.z);
  const order = parts.filter(p => p.visible).map(p => p.id);
  if (order.some((id, i) => id !== pose.drawOrder[i])) throw new Error('Unexpected draw order');
  const rest = renderImage(draw, textures, { scale: 1, supersample: 1, background: [0, 0, 0, 0] });
  process.stdout.write(JSON.stringify({ parts, png: Buffer.from(encodePNG(rest)).toString('base64') }));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
