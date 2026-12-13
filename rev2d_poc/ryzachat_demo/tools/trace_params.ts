/**
 * Print parameter values over time while the performer plays a few states (every `step` frames).
 *
 *   node ../Rev2D/node_modules/tsx/dist/cli.mjs tools/trace_params.ts ../furina_model/furina_dialogue_pro.r2d.json \
 *     "idle@0,welcome@4,emote:sob@6,touch:body@8" 10 PhysShoulderBowR,PoseRSwing [step=6]
 *
 * "emote:<name>" plays an emote, "touch:<head|face|body>" a touch reaction; anything else is a state.
 */
import path from 'node:path';
import { loadModelFile } from '../../Rev2D/src/node/load.ts';
import { Performer } from '../src/performer.ts';

const [modelArg, statesArg, durArg, idsArg, stepArg] = process.argv.slice(2);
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
const step = Number(stepArg ?? 6);
let si = -1;
let state = '';
console.log(['t', 'state', ...ids].join('\t'));
for (let f = 0; f <= Number(durArg) * FPS; f++) {
  const now = f / FPS;
  while (si + 1 < states.length && states[si + 1].t <= now) {
    const id = states[++si].id;
    if (id.startsWith('emote:')) perf.emote(id.slice(6), now);
    else if (id.startsWith('touch:')) perf.touch(id.slice(6) as 'head' | 'face' | 'body', now);
    else perf.transitionTo(id, now);
    state = id;
  }
  const { animations, params } = perf.buildFrame(now, 1 / FPS);
  const pose = player.update({ time: now, animations, params, physics: true });
  if (f % step) continue;
  console.log([now.toFixed(2), state, ...ids.map((id) => (pose.params[id] ?? 0).toFixed(2))].join('\t'));
}
