/**
 * Offline recorder: runs a stage controller through a scripted RyzaChat session headlessly and
 * writes a GIF, transition contact sheets and a per-frame parameter trace.
 *
 *   node Rev2D/node_modules/tsx/dist/cli.mjs ryzachat_demo/tools/record.ts \
 *     --engine ryzachat_demo/src/performer.ts --model furina_model/furina_dialogue_pro.r2d.json --out <dir>
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildRenderList, type AnimationLayer } from '../../Rev2D/src/core/index.ts';
import { loadModelFile } from '../../Rev2D/src/node/load.ts';
import { parseLine } from '../src/lines.ts';
import { composeSheet, encodeGIF, encodePNG, renderImage, type SheetCell } from '../../Rev2D/src/render/index.ts';

interface StageController {
  transitionTo(stateId: string, now: number): unknown;
  buildFrame(now: number, dt: number): { animations: AnimationLayer[]; params: Record<string, number> };
  setSpeechState(speaking: boolean, charIndex: number, currentChar: string, now?: number): void;
  setPointerNormalized(nx: number, ny: number): void;
}

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  if (fallback === undefined) throw new Error(`missing --${name}`);
  return fallback;
}

const enginePath = path.resolve(arg('engine'));
const modelPath = path.resolve(arg('model'));
const outDir = path.resolve(arg('out'));
const FPS = Number(arg('fps', '30'));
const DURATION_ARG = Number(arg('duration', '20'));
/** Transition sheets: frame step and optional view box "x,y,w,h" (default: the bust framing). */
const SHEET_EVERY = Number(arg('every', '2'));
const SHEET_VIEW = arg('view', '') ? (arg('view').split(',').map(Number) as [number, number, number, number]) : null;
const BUST: [number, number, number, number] = [75, 18, 545, 802];
const FACE: [number, number, number, number] = [290, 205, 180, 140];

type Event =
  | { t: number; kind: 'state'; id: string }
  | { t: number; kind: 'say'; text: string }
  | { t: number; kind: 'pointer'; x: number; y: number };

const SCRIPT: Event[] = [
  { t: 0, kind: 'pointer', x: 0.05, y: 0.1 },
  { t: 2.0, kind: 'state', id: 'welcome' },
  { t: 2.0, kind: 'say', text: '欢迎光临！今天也是完美无瑕的演出日，请随意入座吧！' },
  { t: 6.2, kind: 'state', id: 'smug' },
  { t: 6.2, kind: 'say', text: '哼哼，听好了！这可是水神大人亲自总结出的必胜法则！' },
  { t: 10.0, kind: 'pointer', x: -0.6, y: 0.3 },
  { t: 10.4, kind: 'state', id: 'think' },
  { t: 12.0, kind: 'state', id: 'shy' },
  { t: 12.0, kind: 'say', text: '笨、笨蛋，别盯着看那么久啊！' },
  { t: 15.0, kind: 'pointer', x: 0.1, y: 0.0 },
  { t: 15.2, kind: 'state', id: 'surprised' },
  { t: 15.2, kind: 'say', text: '诶？！等等等一下——' },
  { t: 17.6, kind: 'state', id: 'idle' },
];
const DURATION = DURATION_ARG;
// --states "think@0.5,idle@2.5" replaces the scripted session with bare state changes
const STATES_ARG = arg('states', '');
if (STATES_ARG) {
  SCRIPT.length = 0;
  for (const item of STATES_ARG.split(',')) {
    const [id, t] = item.split('@');
    SCRIPT.push({ t: Number(t), kind: 'state', id }); // "touch:face" ids are touches, see below
  }
}
// --says "cry@0.5={panic}诶？！{cry}呜……|laugh@6=..." : a mood change and a (tagged) line at once
const SAYS_ARG = arg('says', '');
if (SAYS_ARG) {
  if (!STATES_ARG) SCRIPT.length = 0;
  for (const item of SAYS_ARG.split('|')) {
    const [head, ...rest] = item.split('=');
    const [id, t] = head.split('@');
    SCRIPT.push({ t: Number(t), kind: 'state', id });
    SCRIPT.push({ t: Number(t) + 0.05, kind: 'say', text: rest.join('=') });
  }
}
const CHAR_INTERVAL = 0.062;

async function main() {
  const loaded = await loadModelFile(modelPath);
  if (!loaded.rig || !loaded.model) {
    throw new Error(loaded.diagnostics.map((d) => `${d.severity}: ${d.message}`).join('\n'));
  }
  const rig = loaded.rig;
  const mod = await import(pathToFileURL(enginePath).href);
  const Ctor = mod.RyzaStageController ?? mod.Performer;
  const ctrl: StageController = new Ctor(rig);
  const player = rig.player();
  await mkdir(outDir, { recursive: true });

  // Expand speech into per-character events (same 62 ms typewriter as main.ts).
  const charEvents: { t: number; idx: number; ch: string; end: boolean }[] = [];
  const emoteEvents: { t: number; name: string; dur: number }[] = [];
  for (const ev of SCRIPT) {
    if (ev.kind !== 'say') continue;
    const spoken = parseLine(ev.text);
    const total = [...spoken.text].length * CHAR_INTERVAL;
    spoken.emotes.forEach((e, k) => {
      const t = ev.t + e.at * CHAR_INTERVAL;
      emoteEvents.push({ t, name: e.name, dur: k < spoken.emotes.length - 1 ? 8 : Math.max(2, ev.t + total - t + 1.2) });
    });
    ev.text = spoken.text;
    [...ev.text].forEach((ch, i, arr) => {
      charEvents.push({ t: ev.t + (i + 1) * CHAR_INTERVAL, idx: i + 1, ch, end: false });
      if (i === arr.length - 1) charEvents.push({ t: ev.t + (i + 1) * CHAR_INTERVAL + 0.12, idx: 0, ch: '', end: true });
    });
  }

  const dt = 1 / FPS;
  const frames = Math.round(DURATION * FPS);
  const bust: ReturnType<typeof renderImage>[] = [];
  const face: ReturnType<typeof renderImage>[] = [];
  const zoom: ReturnType<typeof renderImage>[] = [];
  const trace: Record<string, number>[] = [];
  let si = 0;
  let ci = 0;
  const sorted = [...SCRIPT].sort((a, b) => a.t - b.t);
  const traceIds = rig.compiled.params.ids;

  for (let f = 0; f < frames; f++) {
    const now = f * dt;
    while (si < sorted.length && sorted[si].t <= now + 1e-9) {
      const ev = sorted[si++];
      if (ev.kind === 'state' && ev.id.startsWith('touch:')) (ctrl as any).touch(ev.id.slice(6), now, 1);
      else if (ev.kind === 'state') ctrl.transitionTo(ev.id, now);
      else if (ev.kind === 'pointer') ctrl.setPointerNormalized(ev.x, ev.y);
    }
    for (const em of emoteEvents) if (em.t > now - dt + 1e-9 && em.t <= now + 1e-9) (ctrl as any).emote?.(em.name, now, em.dur);
    while (ci < charEvents.length && charEvents[ci].t <= now + 1e-9) {
      const ce = charEvents[ci++];
      ctrl.setSpeechState(!ce.end, ce.idx, ce.ch, ce.t);
    }
    const { animations, params } = ctrl.buildFrame(now, dt);
    const pose = player.update({ time: now, animations, params, physics: true });
    const list = buildRenderList(rig, pose, { background: '#10192d' });
    bust.push(renderImage(list, loaded.textures, { viewBox: BUST, scale: 0.5, supersample: 1 }));
    face.push(renderImage(list, loaded.textures, { viewBox: FACE, scale: 1.5, supersample: 1 }));
    if (SHEET_VIEW) zoom.push(renderImage(list, loaded.textures, { viewBox: SHEET_VIEW, scale: 1, supersample: 1 }));
    const row: Record<string, number> = { t: now };
    for (const id of traceIds) row[id] = Math.round(pose.params[id] * 1000) / 1000;
    trace.push(row);
    if (f % 60 === 0) process.stdout.write(`frame ${f}/${frames}\r`);
  }

  await writeFile(path.join(outDir, 'session.gif'), encodeGIF(bust, { fps: FPS }));
  await writeFile(path.join(outDir, 'face.gif'), encodeGIF(face, { fps: FPS }));
  await writeFile(path.join(outDir, 'trace.json'), JSON.stringify(trace));

  // Contact sheets: 10 frames (every 2nd frame) from each state change.
  for (const ev of sorted.filter((e) => e.kind === 'state')) {
    const start = Math.round((ev as { t: number }).t * FPS);
    const cells: SheetCell[] = [];
    const src = SHEET_VIEW ? zoom : bust;
    for (let k = 0; k < 12; k++) {
      const fi = start + k * SHEET_EVERY;
      if (fi >= src.length) break;
      cells.push({ image: src[fi], caption: `+${((k * SHEET_EVERY) / FPS).toFixed(3)}s` });
    }
    const id = (ev as { id: string }).id.replace(':', '_') + '_' + Math.round((ev as { t: number }).t * 10);
    if (cells.length === 0) continue;
    await writeFile(path.join(outDir, `tr_${id}.png`), encodePNG(composeSheet(cells, { columns: 6, title: `-> ${id}` })));
  }
  // Talking face strip: 1 s of the welcome line, every frame.
  const talk0 = Math.min(Math.round(2.3 * FPS), face.length - 24);
  const cells: SheetCell[] = [];
  for (let k = 0; k < 24; k++) cells.push({ image: face[talk0 + k], caption: `${((talk0 + k) / FPS).toFixed(2)}` });
  await writeFile(path.join(outDir, 'talk_face.png'), encodePNG(composeSheet(cells, { columns: 8, title: 'talking face (30 fps)' })));
  console.log(`\nwrote ${outDir}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
