/**
 * How much some parameters move while the performer plays a few states (no rendering).
 *
 *   node ../Rev2D/node_modules/tsx/dist/cli.mjs tools/probe_params.ts ../furina_model/furina_dialogue_pro.r2d.json \
 *     "idle@0,smug@8,laugh@14,surprised@20,curtain@26" 32 BodyAngleX,Breath,PhysBowSway
 *
 * Per parameter and state: min / max and the mean absolute change per second.
 */
import path from 'node:path';
import { loadModelFile } from '../../Rev2D/src/node/load.ts';
import { Performer } from '../src/performer.ts';

const [modelArg, statesArg, durArg, idsArg] = process.argv.slice(2);
const loaded = await loadModelFile(path.resolve(modelArg));
if (!loaded.rig) throw new Error('model failed to load');
const player = loaded.rig.player();
const perf = new Performer();
const states = statesArg.split(',').map((s) => {
  const [id, t] = s.split('@');
  return { id, t: Number(t) };
});
const ids = idsArg.split(',');
const FPS = 60;
const dur = Number(durArg);
const stats = new Map<string, { min: number; max: number; travel: number; n: number }>();
const prev: Record<string, number> = {};
let si = -1;
for (let f = 0; f <= dur * FPS; f++) {
  const now = f / FPS;
  while (si + 1 < states.length && states[si + 1].t <= now) perf.transitionTo(states[++si].id, now);
  const { animations, params } = perf.buildFrame(now, 1 / FPS);
  const pose = player.update({ time: now, animations, params, physics: true });
  if (now < 1) continue;
  for (const id of ids) {
    const v = pose.params[id] ?? 0;
    const key = `${states[si].id}\t${id}`;
    const s = stats.get(key) ?? { min: v, max: v, travel: 0, n: 0 };
    s.min = Math.min(s.min, v);
    s.max = Math.max(s.max, v);
    if (id in prev) s.travel += Math.abs(v - prev[id]);
    s.n++;
    stats.set(key, s);
    prev[id] = v;
  }
}
for (const [key, s] of stats) {
  console.log(`${key}\t${s.min.toFixed(3)} .. ${s.max.toFixed(3)}\tspeed ${((s.travel / s.n) * FPS).toFixed(3)}/s`);
}
