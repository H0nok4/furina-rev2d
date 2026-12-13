/**
 * From rev2d_poc run
 * node Rev2D/node_modules/tsx/dist/cli.mjs tools_split/check_seams_v14.ts
 *
 * Probe real rendered alpha at the internal seams of either cut. Keep head
 * motion and the sampling mask identical in each pair. No image edits.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildRenderList, type Pose, type Rig, type ImageRGBA } from '../Rev2D/src/core/index.ts';
import { loadModelFile } from '../Rev2D/src/node/load.ts';
import { composeSheet, encodePNG, renderImage, type SheetCell } from '../Rev2D/src/render/index.ts';
import { Performer } from '../ryzachat_demo/src/performer.ts';

const out = '_split/v14_metrics';
const states = ['idle', 'smug', 'surprised', 'shy', 'think', 'annoyed', 'welcome'];
const fps = 60, sampleStep = 5, stateSeconds = 2;
const inset = 14, band = 7;
const front = (id: string) => /^hs_(b_|l_|r_|k_crown)/.test(id) || id.startsWith('hair_curl_');
type Assets = { rig: Rig; textures: Record<string, ImageRGBA> };

async function load(file: string): Promise<Assets> {
  const { rig, textures, diagnostics } = await loadModelFile(file);
  if (!rig) throw Error(file + ' ' + diagnostics.map(d => d.message).join(', '));
  return { rig, textures };
}

// Read untransformed, topmost opaque texels before filtering. Computing the
// union of both versions' seam bands includes new cuts as well as removed cuts.
function ownership({ rig, textures }: Assets) {
  const { width, height } = rig.model.meta;
  const labels = new Uint16Array(width * height);
  let label = 0;
  for (const id of rig.pose({ physics: false }).drawOrder) {
    if (!front(id)) continue;
    const s = rig.model.parts.find(p => p.id === id)!.shape;
    if (s.type !== 'image') throw Error('Expected an image for ' + id);
    const t = textures[s.texture];
    if (s.w !== t.width || s.h !== t.height || !Number.isInteger(s.x) || !Number.isInteger(s.y)) {
      throw Error('Expected 1:1 registration for ' + id);
    }
    label++;
    for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) {
      if (t.data[(y * t.width + x) * 4 + 3] === 255) labels[(s.y + y) * width + s.x + x] = label;
    }
  }
  return labels;
}

function commonProbe(a: Assets, b: Assets) {
  const u = ownership(a), v = ownership(b);
  const w = a.rig.model.meta.width;
  if (w !== b.rig.model.meta.width || u.length !== v.length) throw Error('Canvas mismatch');
  const disk = (r: number) => {
    const offsets: number[] = [];
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= r * r) offsets.push(y * w + x);
    }
    return offsets;
  };
  const edge = disk(inset), near = disk(band);
  const probes: [number, number][] = [];
  for (let y = 148; y < 280; y++) for (let x = 255; x < 500; x++) {
    const i = y * w + x;
    if (!u[i] || !v[i] || edge.some(d => !u[i + d] || !v[i + d])) continue;
    if (near.some(d => u[i + d] !== u[i] || v[i + d] !== v[i])) probes.push([x + .5, y + .5]);
  }
  if (!probes.length) throw Error('Empty mask');
  return probes;
}

const count = () => ({ samples: 0, below250: 0, below128: 0, lostAlpha: 0 });
type Count = ReturnType<typeof count>;
function measure(im: ImageRGBA, pixels: Set<number>) {
  const c = count();
  for (const i of pixels) {
    const a = im.data[4 * i + 3];
    c.samples++;
    if (a < 250) c.below250++;
    if (a < 128) c.below128++;
    c.lostAlpha += 255 - a;
  }
  return c;
}
function totals(data: Count[]) {
  const sum = count();
  for (const c of data) for (const key of Object.keys(sum) as (keyof Count)[]) sum[key] += c[key];
  const round = (n: number) => +n.toFixed(5);
  return { ...sum, below250Percent: round(100 * sum.below250 / sum.samples),
           meanMissingPixelsPerFrame: round(sum.lostAlpha / (255 * data.length)),
           worstMissingPixels: round(Math.max(...data.map(c => c.lostAlpha)) / 255) };
}

async function main() {
  const [old, current] = await Promise.all([load('furina_model/furina_dialogue_pro.r2d.json'),
                                           load('furina_model/v14/furina_dialogue_pro.r2d.json')]);
  await mkdir(out, { recursive: true });
  const probes = commonProbe(old, current);
  const examples: SheetCell[] = [];
  function pair(name: string, group: string, before: Pose, after: Pose, picture = false) {
    // Alpha tests on the fringe cannot catch the hat obscuring the ahoge.
    const ahoge = after.drawOrder.indexOf('ahoge');
    if (ahoge < 0 || !after.drawOrder.includes('hat_main') ||
        after.drawOrder.some((id, i) => /^(hat_|dangle_hat_)/.test(id) && i > ahoge)) {
      throw Error('Ahoge must draw above the hat in v14: ' + name);
    }
    // Both rigs have the same skull motion. Test at the very same screen pixels,
    // without accidentally following one side of an opening seam.
    if (before.warps.warp_head.points.some((p, i) => Math.abs(p - after.warps.warp_head.points[i]) > .001))
      throw Error('Different head poses in ' + name);
    const [cx, cy] = old.rig.mapPoint(before, 'warp:warp_head', 378, 215);
    const x0 = Math.round(cx) - 150, y0 = Math.round(cy) - 100, width = 300, height = 200;
    const pixels = new Set<number>();
    for (const [x, y] of probes) {
      const [wx, wy] = old.rig.mapPoint(before, 'warp:warp_head', x, y);
      const ix = Math.floor(wx) - x0, iy = Math.floor(wy) - y0;
      if (ix < 0 || ix >= width || iy < 0 || iy >= height) throw Error('Probe out of frame');
      pixels.add(iy * width + ix);
    }
    const capture = ({rig, textures}: Assets, pose: Pose, version: string) => {
      const list = buildRenderList(rig, pose);
      const render = (includeUnder: boolean) => renderImage({
        ...list, draws: list.draws.filter(d => front(d.partId) || (includeUnder && d.partId === 'hair_under'))
      }, textures, { viewBox: [x0, y0, width, height], scale: 1, supersample: 2, background: [0,0,0,0] });
      const locks = render(false), hair = render(true);
      const result = { strands: measure(locks, pixels), withUnder: measure(hair, pixels) };
      if (picture) {
        const d = locks.data;
        for (let i = 0; i < width * height; i++) {
          const k = i * 4;
          if (!pixels.has(i)) {
            const f = .42 * d[k+3] / 255;
            d[k] *= f; d[k+1] *= f; d[k+2] *= f;
          } else if (hair.data[k+3] < 250) {
            d[k] = 255; d[k+1] = 35; d[k+2] = 60;
          } else if (d[k+3] < 250) {
            d[k] = 255; d[k+1] = 160; d[k+2] = 0;
          } else {
            d[k] *= .4; d[k+1] = .6*d[k+1]+83; d[k+2] = .6*d[k+2]+90;
          }
          d[k+3] = 255;
        }
        examples.push({ image: locks, caption: version + '   ' + name,
          subcaption: 'strands <250 = ' + result.strands.below250 + '   with base <250 = ' + result.withUnder.below250 });
      }
      return result;
    };
    return { name, group, x: before.params.AngleX, y: before.params.AngleY,
             v13: capture(old, before, 'v13'), v14: capture(current, after, 'v14') };
  }
  const frames: ReturnType<typeof pair>[] = [];
  for (const x of [0,-30,30]) for (const y of [0,-30,30]) {
    const options = { params: { AngleX: x, AngleY: y }, physics: false };
    frames.push(pair('X ' + x + ' Y ' + y, 'angles', old.rig.pose(options), current.rig.pose(options),
                     x === 0 && y === 0 || x === -30 && y === 30 || x === 30 && y === -30));
  }
  const ctrl = new Performer(old.rig), p = old.rig.player(), q = current.rig.player();
  for (let f = 0; f < states.length * stateSeconds * fps; f++) {
    const t = f / fps, phase = f % (stateSeconds * fps), state = states[Math.floor(t / stateSeconds)];
    if (f && !phase) ctrl.transitionTo(state, t);
    const options = { time: t, ...ctrl.buildFrame(t, 1 / fps), physics: true };
    const a = p.update(options), b = q.update(options);
    if (f % sampleStep === 0) frames.push(pair(state + ' +' + (phase / fps).toFixed(3) + 's', state, a, b,
                                             state === 'smug' && phase === 20));
  }
  const summary = Object.fromEntries(['all', 'motion', 'angles', ...states].map(group => {
    const rows = frames.filter(f => group === 'all' || (group === 'motion' ? f.group !== 'angles' : f.group === group));
    const aggregate = (version: 'v13' | 'v14') => ({
      strands: totals(rows.map(r => r[version].strands)), withUnder: totals(rows.map(r => r[version].withUnder))
    });
    return [group, { frames: rows.length, v13: aggregate('v13'), v14: aggregate('v14') }];
  }));
  const method = {
    scope: '前发和发根的内部接缝。原图 x=255..499、y=148..279。两版共同不透明区域向内缩 14 px，再取两版任一分层交界 7 px 内的并集。',
    sampling: '用相同 warp_head 投影原图像素中心，每对姿势共用同一组去重后的屏幕像素。Rev2D CPU 透明背景，原尺寸，2×2 超采样。',
    poses: '9 种固定角度不带物理。另以 60 Hz 按顺序表演，每状态 2 秒，每 5 帧取样一次，两版使用共同驱动输入和独立物理。',
    interpretation: 'strands 仅含可见发束与自身补画。withUnder 另含 hair_under。below250 与 below128 分别统计 alpha 小于 250 和 128 的采样像素。lostAlpha 为 255-alpha 总和，除 255 和帧数得到每帧等效缺失面积。',
    limits: '测的是内部遮盖率。漏到衬层未必视觉上成缝，完全不透明仍可能色差或双描边。未评估外轮廓、下部发梢、耳颈、脸部和浏览器缩放。图中亮青为取样范围，橙色为衬层补上的缺口，红色为加衬层仍低于阈值。',
    probes: probes.length, inset, band, fps, sampleStep, stateSeconds, states
  };
  await writeFile(path.join(out, 'metrics.json'), JSON.stringify({ method, summary, frames }, null, 2));
  await writeFile(path.join(out, 'sampling.png'), encodePNG(composeSheet(examples, { columns: 2, scale: 2, textScale: 2,
    title: 'Cyan: tested   Orange: covered by base   Red: alpha <250 with base' })));
  console.log(JSON.stringify({ probes: probes.length, ...summary.all }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
