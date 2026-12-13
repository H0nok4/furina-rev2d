/** Per-frame cost of the rig: pose (params + physics + deformers) and render-list build, 60 fps. */
import path from 'node:path';
import { loadModelFile } from '../../Rev2D/src/node/load.ts';
import { buildRenderList } from '../../Rev2D/src/core/index.ts';

const file = path.resolve(process.argv[2]);
const loaded = await loadModelFile(file);
if (!loaded.rig) throw new Error('model failed to load');
const rig = loaded.rig;
const player = rig.player();
const frames = 600;
let tPose = 0;
let tList = 0;
for (let f = 0; f < frames; f++) {
  const now = f / 60;
  const params = { AngleX: 20 * Math.sin(now * 1.3), AngleZ: 8 * Math.sin(now * 0.9), BodyAngleX: 5 * Math.sin(now * 0.7) };
  const a = performance.now();
  const pose = player.update({ time: now, animations: [], params, physics: true });
  const b = performance.now();
  buildRenderList(rig, pose, { background: '#10192d' });
  const c = performance.now();
  if (f >= 60) { tPose += b - a; tList += c - b; }
}
const n = frames - 60;
console.log(`${path.basename(file)}: pose ${(tPose / n).toFixed(2)} ms, render list ${(tList / n).toFixed(2)} ms per frame`);
