/**
 * 从 rev2d_poc 运行
 * node Rev2D/node_modules/tsx/dist/cli.mjs tools_split/render_compare_v14.ts furina_model/furina_dialogue_pro.r2d.json _split/v14_before
 *
 * 单帧按 2 倍分辨率直接渲染，拼图按 1 倍分辨率独立采样。
 * 固定时间步长，依次模拟待机和得意，使不同模型可以逐帧比较。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildRenderList, type Pose } from '../Rev2D/src/core/index.ts';
import { loadModelFile } from '../Rev2D/src/node/load.ts';
import { composeSheet, encodePNG, renderImage, type SheetCell } from '../Rev2D/src/render/index.ts';
import { Performer } from '../ryzachat_demo/src/performer.ts';

const viewBox: [number, number, number, number] = [156, 0, 432, 440];
const fps = 60;
const switchFrame = fps * 2;
const offsets = [-90, -48, -1, 4, 8, 12, 16, 20, 24, 32, 44, 60];

async function main() {
  const [model, out] = process.argv.slice(2);
  if (!model || !out) throw new Error('Expected <model.r2d.json> <output-directory>');
  const { rig, textures, diagnostics } = await loadModelFile(path.resolve(model));
  if (!rig || diagnostics.some(d => d.severity === 'error')) {
    throw new Error(diagnostics.map(d => d.message).join('\n') || 'Unable to load rig');
  }
  await mkdir(out, { recursive: true });

  const save = (name: string, image: ReturnType<typeof renderImage>) =>
    writeFile(path.join(out, name + '.png'), encodePNG(image));
  const frames: Record<string, { time: number; params: Pose['params'] }> = {};
  const capture = async (name: string, pose: Pose, caption: string): Promise<SheetCell> => {
    const list = buildRenderList(rig, pose, { background: '#10192d' });
    const render = (scale: number) => renderImage(list, textures, { viewBox, scale, supersample: 1 });
    await save(name, render(2));
    frames[name] = { time: pose.time, params: pose.params };
    return { image: render(1), caption };
  };

  const angles: SheetCell[] = [];
  for (const y of [30, 0, -30]) {
    for (const x of [-30, 0, 30]) {
      const pose = rig.pose({ params: { AngleX: x, AngleY: y }, physics: false });
      const name = x === 0 && y === 0 ? 'rest' : `x${x}_y${y}`;
      angles.push(await capture(name, pose, `X ${x}  Y ${y}`));
    }
  }
  await save('angles', composeSheet(angles, { columns: 3, textScale: 2 }));

  const performer = new Performer(rig);
  const player = rig.player();
  const motion: SheetCell[] = [];
  for (let f = 0; f <= switchFrame + Math.max(...offsets); f++) {
    const t = f / fps;
    if (f === switchFrame) performer.transitionTo('smug', t);
    const { params, animations } = performer.buildFrame(t, 1 / fps);
    const pose = player.update({ time: t, params, animations, physics: true });
    const offset = f - switchFrame;
    if (!offsets.includes(offset)) continue;
    const state = offset < 0 ? 'idle' : 'smug';
    const frame = offset < 0 ? f : offset;
    const name = `${state}_${String(frame).padStart(3, '0')}`;
    motion.push(await capture(name, pose, `${state} +${(frame / fps).toFixed(3)}s`));
  }
  await save('motion', composeSheet(motion, { columns: 3, textScale: 2 }));
  await writeFile(path.join(out, 'frames.json'), JSON.stringify({ viewBox, fps, switchFrame, frames }, null, 2));
  console.log(`${Object.keys(frames).length} frames in ${out}`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
