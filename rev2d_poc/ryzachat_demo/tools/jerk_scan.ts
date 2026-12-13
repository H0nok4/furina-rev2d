/**
 * Twitch finder: plays a long scripted session (every state held with a spoken line, emotes, touches)
 * without rendering and lists the fastest moments of each joint. A hand or forearm is one rigid
 * drawing, so a quick turn of it reads as a twitch unless it belongs to a deliberate move (a state
 * change, an emote, a touch): those moments are marked.
 *
 *   node ../Rev2D/node_modules/tsx/dist/cli.mjs tools/jerk_scan.ts ../furina_model/furina_dialogue_pro.r2d.json [hold=14]
 */
import path from 'node:path';
import { loadModelFile } from '../../Rev2D/src/node/load.ts';
import { parseLine } from '../src/lines.ts';
import { Performer } from '../src/performer.ts';

const [modelArg, holdArg] = process.argv.slice(2);
const HOLD = Number(holdArg ?? 14);
const FPS = 60;
const CHAR = 0.062;
const LINES: Record<string, string> = {
  idle: '嗯……今天的观众好像来得有点晚呢。',
  welcome: '欢迎光临！今天也是完美无瑕的演出日，请随意入座吧！',
  smug: '哼哼，听好了！这可是水神大人亲自总结出的必胜法则！',
  think: '让我想想……这个问题嘛，答案其实很简单。',
  shy: '笨、笨蛋，别盯着看那么久啊！',
  surprised: '诶？！等等等一下——',
  annoyed: '真是的，你到底有没有在听我说话！',
};
// [joint, deg/s that already looks quick for it, the drawings it moves (counts only while one shows)]
const POSE_L = ['PoseL_Hip', 'PoseL_Chest', 'PoseL_Wipe', 'PoseL_HipMid', 'PoseL_ChestMid'];
const POSE_R = ['PoseR_Open', 'PoseR_Point', 'PoseR_Think', 'PoseR_Laugh', 'PoseR_OpenMid', 'PoseR_PointMid', 'PoseR_ThinkMid', 'PoseR_RaiseThinkMid'];
const JOINTS: [string, number, string[]][] = [
  ['PoseLWrist', 40, ['PoseL_Hip', 'PoseL_Chest']], ['PoseLBend', 50, POSE_L], ['PoseLSwing', 50, POSE_L],
  ['PoseRBend', 60, ['PoseR_Open', 'PoseR_Point']], ['PoseRSwing', 60, POSE_R],
  ['ArmLSwing', 60, ['PoseL_Idle']], ['ArmRSwing', 60, ['PoseR_Idle']],
  ['BodyAngleX', 30, []], ['AngleX', 90, []], ['AngleY', 90, []], ['AngleZ', 60, []],
];
const WEIGHTS = ['PoseL_Idle', 'PoseR_Idle', ...POSE_L, ...POSE_R];

type Ev = { t: number; kind: 'state' | 'touch' | 'emote' | 'say'; id: string };
const script: Ev[] = [];
let t = 1;
for (const id of Object.keys(LINES)) {
  script.push({ t, kind: 'state', id }, { t: t + 0.05, kind: 'say', id: LINES[id] });
  script.push({ t: t + 7, kind: 'touch', id: 'body' });
  script.push({ t: t + 10, kind: 'touch', id: 'head' });
  t += HOLD;
}
for (const [id, line] of [['idle', '{laugh}哦呵呵呵，这点小事当然难不倒我！'], ['shy', '{sob}呜……才、才没有哭呢……'], ['welcome', '{panic}诶？！'], ['smug', '{sob}呜呜……'], ['welcome', '{laugh}哼哼哼！']]) {
  script.push({ t, kind: 'state', id }, { t: t + 0.05, kind: 'say', id: line });
  t += 9;
}
const DUR = t + 2;

const loaded = await loadModelFile(path.resolve(modelArg));
if (!loaded.rig) throw new Error('model failed to load');
const player = loaded.rig.player();
const perf = new Performer();

const chars: { t: number; idx: number; ch: string; end: boolean }[] = [];
const emotes: { t: number; name: string; dur: number }[] = [];
const marks: { t: number; what: string }[] = [];
for (const ev of script) {
  if (ev.kind !== 'say') {
    marks.push({ t: ev.t, what: `${ev.kind} ${ev.id}` });
    continue;
  }
  const spoken = parseLine(ev.id);
  const total = [...spoken.text].length * CHAR;
  spoken.emotes.forEach((e, k) => {
    const at = ev.t + e.at * CHAR;
    emotes.push({ t: at, name: e.name, dur: k < spoken.emotes.length - 1 ? 8 : Math.max(2, ev.t + total - at + 1.2) });
    marks.push({ t: at, what: `emote ${e.name}` });
  });
  [...spoken.text].forEach((ch, i, arr) => {
    chars.push({ t: ev.t + (i + 1) * CHAR, idx: i + 1, ch, end: false });
    if (i === arr.length - 1) chars.push({ t: ev.t + (i + 1) * CHAR + 0.12, idx: 0, ch: '', end: true });
  });
}

const series: Record<string, number[]> = Object.fromEntries([...JOINTS.map(([j]) => j), ...WEIGHTS].map((j) => [j, []]));
const stateAt: string[] = [];
let si = 0;
let ci = 0;
let state = '';
const sorted = script.filter((e) => e.kind !== 'say').sort((a, b) => a.t - b.t);
for (let f = 0; f <= DUR * FPS; f++) {
  const now = f / FPS;
  while (si < sorted.length && sorted[si].t <= now + 1e-9) {
    const ev = sorted[si++];
    if (ev.kind === 'touch') perf.touch(ev.id as 'head' | 'face' | 'body', now, 1);
    else {
      perf.transitionTo(ev.id, now);
      state = ev.id;
    }
  }
  for (const em of emotes) if (em.t > now - 1 / FPS + 1e-9 && em.t <= now + 1e-9) perf.emote(em.name, now, em.dur);
  while (ci < chars.length && chars[ci].t <= now + 1e-9) {
    const c = chars[ci++];
    perf.setSpeechState(!c.end, c.idx, c.ch, c.t);
  }
  const { animations, params } = perf.buildFrame(now, 1 / FPS);
  const pose = player.update({ time: now, animations, params, physics: true });
  for (const j of Object.keys(series)) series[j].push(pose.params[j] ?? 0);
  stateAt.push(state);
}

// a drawing swap (pose weight crossing 1/2) is a deliberate move too: the arm lands with a swing
for (const w of WEIGHTS) {
  const s = series[w];
  for (let i = 1; i < s.length; i++) if ((s[i] >= 0.5) !== (s[i - 1] >= 0.5)) marks.push({ t: i / FPS, what: `swap ${w}` });
}
// DUMP=a-b prints every tracked value between a and b seconds
if (process.env.DUMP) {
  const [a, b] = process.env.DUMP.split('-').map(Number);
  const keys = Object.keys(series).filter((k) => series[k].some((x, i) => i >= a * FPS && i <= b * FPS && Math.abs(x) > 1e-3));
  console.log(['t', ...keys].join('	'));
  for (let i = Math.round(a * FPS); i <= b * FPS; i++) console.log([(i / FPS).toFixed(3), ...keys.map((k) => series[k][i].toFixed(2))].join('	'));
}
const near = (tt: number) => marks.filter((m) => tt >= m.t - 0.05 && tt <= m.t + 1.0).map((m) => m.what);
// the drawing of the group on screen at frame i ('' = none of them)
const showing = (ws: string[], i: number) => ws.find((w) => series[w][i] >= 0.5) ?? '';
const kept = (ws: string[], i: number) => !ws.length || (showing(ws, i) !== '' && showing(ws, i) === showing(ws, i + 1));
for (const [j, quick, ws] of JOINTS) {
  const s = series[j];
  // speed only while the same drawing shows in both frames (a jump at a swap is a cut, not a move)
  const v = s.slice(1).map((x, i) => (kept(ws, i) ? Math.abs(x - s[i]) * FPS : 0));
  // peaks above the "quick" line, one per half second
  const peaks: { t: number; v: number }[] = [];
  for (let i = 1; i < v.length - 1; i++) {
    if (v[i] < quick || v[i] < v[i - 1] || v[i] < v[i + 1]) continue;
    const tt = (i + 1) / FPS;
    const last = peaks[peaks.length - 1];
    if (last && tt - last.t < 0.5) {
      if (v[i] > last.v) peaks[peaks.length - 1] = { t: tt, v: v[i] };
    } else peaks.push({ t: tt, v: v[i] });
  }
  const free = peaks.filter((p) => !near(p.t).length);
  const max = Math.max(...v);
  console.log(`${j.padEnd(11)} max ${max.toFixed(0).padStart(4)} deg/s on screen, ${peaks.length} quick moments (> ${quick}), ${free.length} outside any state change / emote / touch`);
  for (const p of free.slice(0, 8)) console.log(`    ${p.t.toFixed(2)}s  ${p.v.toFixed(0)} deg/s  in ${stateAt[Math.round(p.t * FPS)]}`);
  // the fastest ones anyway (a snap of one drawing in a frame shows even inside a deliberate move)
  for (const p of [...peaks].sort((a, b) => b.v - a.v).filter((p) => p.v > 3 * quick).slice(0, 4)) {
    const i = Math.round(p.t * FPS) - 1;
    console.log(`    snap ${p.t.toFixed(2)}s  ${p.v.toFixed(0)} deg/s (${s[i].toFixed(1)} -> ${s[i + 1].toFixed(1)}) on ${showing(ws, i) || 'body'}  after ${near(p.t).join(', ')}`);
  }
}
