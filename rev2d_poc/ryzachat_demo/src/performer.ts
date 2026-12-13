/**
 * Performer: drives the Furina rig procedurally instead of playing looping clips.
 *
 * Every frame each parameter is a spring chasing a target. Targets are the sum of
 *   mood pose (static bias per state) + living noise (non-periodic) + gaze + speech accents + pulses.
 * The springs give ease-in/out, lag between body -> head -> eyes and small overshoots for free,
 * so nothing moves in lockstep and nothing loops on a fixed beat.
 *
 * Sprite swaps are hidden instead of cross-faded:
 *   - eye style (normal / smile / smug / surprised) swaps while the eyes are shut in a blink
 *   - mouth shapes swap while the jaw is nearly closed between syllables
 *   - arms swap in one or two frames at the fastest point of a whip, then the new arm settles
 */
import type { AnimationLayer, Rig } from '../../Rev2D/src/core/index.ts';

// ---------------------------------------------------------------- utilities

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
function smooth01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/** Deterministic PRNG (mulberry32) so recordings are reproducible. */
class Rng {
  constructor(private s: number) {}
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

/** Smooth 1D value noise in about [-1, 1]; two octaves so it never repeats visibly. */
class Noise1D {
  private readonly table: Float64Array;
  constructor(rng: Rng) {
    this.table = new Float64Array(256);
    for (let i = 0; i < 256; i++) this.table[i] = rng.range(-1, 1);
  }
  private octave(t: number): number {
    const i = Math.floor(t);
    const f = t - i;
    const a = this.table[i & 255];
    const b = this.table[(i + 1) & 255];
    const u = f * f * f * (f * (f * 6 - 15) + 10);
    return a + (b - a) * u;
  }
  at(t: number): number {
    return 0.68 * this.octave(t) + 0.32 * this.octave(t * 2.13 + 17.7);
  }
}

/** Damped spring (frequency in Hz, damping ratio). Integrated in fixed sub-steps for stability. */
class Spring {
  v = 0;
  target: number;
  constructor(public x: number, public f: number, public zeta: number) {
    this.target = x;
  }
  tune(f: number, zeta: number): void {
    this.f = f;
    this.zeta = zeta;
  }
  step(dt: number): number {
    const w = 2 * Math.PI * this.f;
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = w * w * (this.target - this.x) - 2 * this.zeta * w * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

// ---------------------------------------------------------------- moods

export type ArmLKind = 'idle' | 'hip' | 'chest' | 'wipe';
export type ArmRKind = 'idle' | 'open' | 'point' | 'think' | 'laugh';
type EyeStyle = 'Eye_Normal' | 'Eye_Smile' | 'Eye_Smug' | 'Eye_Surprised' | 'Eye_Teary' | 'Eye_Sparkle' | 'Eye_Shock' | 'Eye_Squeeze';
type RestMouth = 'Mouth_Default' | 'Mouth_Smug' | 'Mouth_Pout' | 'Mouth_Wavy' | 'Mouth_Cat' | 'Mouth_Frown' | 'Mouth_Grit' | 'Mouth_Sob';
export type Fx = 'tears' | 'sweat' | 'anger' | 'gloom' | 'blushlines';

/**
 * One face: eye drawing, resting mouth, brows (height, shape -1 angry .. 1 worried, shown through
 * the bangs), blush and effect overlays. A mood has one; an emote lays one over it for a while.
 */
export interface Expression {
  eyes?: EyeStyle;
  mouth?: RestMouth;
  eyeOpen?: number;
  brow?: [number, number];
  browForm?: [number, number];
  browOver?: number;
  blush?: number;
  fx?: Partial<Record<Fx, number>>;
}
type Vowel = 'Mouth_A' | 'Mouth_I' | 'Mouth_U' | 'Mouth_E' | 'Mouth_O';
type Channel = 'body' | 'hx' | 'hy' | 'hz' | 'breath' | 'browL' | 'browR' | 'poseL' | 'poseR' | 'bendL' | 'bendR' | 'wristL' | 'blush' | 'bow';

interface Pulse {
  ch: Channel;
  amp: number;
  start: number;
  dur: number;
  /** bump: smooth rise and fall; hit: fast rise, slow fall */
  shape: 'bump' | 'hit';
}

export interface FurinaStateSpec {
  id: string;
  label: string;
  armL: ArmLKind;
  armR: ArmRKind;
  eyes: EyeStyle;
  mouth: RestMouth;
  /** Vowel held open when not speaking (surprised "o"). */
  holdVowel?: { vowel: Vowel; open: number };
  blush: number;
  brow: [number, number];
  head: { x: number; y: number; z: number };
  body: number;
  gaze: { x: number; y: number };
  /** How much the pointer steers the gaze (0..1). */
  gazeFollow: number;
  /** Amplitude of the living noise. */
  energy: number;
  /** Breaths per second. */
  breathRate: number;
  eyeOpen: number;
  /** Seconds between eye saccades [min, max]. */
  saccade: [number, number];
  /** Resting swing of the pose arms (deg). */
  poseBias: [number, number];
  entry: Omit<Pulse, 'start'>[];
  sampleLines: string[];
  /** The same lines in Japanese (voiced by the local GPT-SoVITS). */
  sampleLinesJa: string[];
  /** Extra face of the mood (brow shape, effects); also its idle business (see moodBeat). */
  face?: Expression;
}

export const FURINA_STATES: FurinaStateSpec[] = [
  {
    id: 'idle',
    label: '待机',
    armL: 'idle',
    armR: 'idle',
    eyes: 'Eye_Normal',
    mouth: 'Mouth_Default',
    blush: 0,
    brow: [0.1, 0.1],
    head: { x: 0, y: 1, z: -1.5 },
    body: 0,
    gaze: { x: 0, y: 0 },
    gazeFollow: 1,
    energy: 1,
    breathRate: 0.27,
    eyeOpen: 1,
    saccade: [0.8, 2.6],
    poseBias: [0, 0],
    entry: [
      { ch: 'hy', amp: -2, dur: 0.7, shape: 'bump' },
      { ch: 'breath', amp: 0.25, dur: 0.9, shape: 'bump' },
    ],
    sampleLines: ['哼哼，既然来到我的舞台，就别移开视线哦。', '怎么，站着发呆？是在构思下一幕的剧本吗？'],
    sampleLinesJa: ['ふふん、僕の舞台に来たからには、目を逸らしちゃダメだよ。', 'どうしたの、ぼーっと立っちゃって？次の幕の脚本でも考えてるのかい？'],
  },
  {
    id: 'welcome',
    label: '迎宾',
    armL: 'hip',
    armR: 'open',
    eyes: 'Eye_Smile',
    mouth: 'Mouth_Default',
    blush: 0.38,
    brow: [0.45, 0.45],
    head: { x: 3, y: 3.5, z: 5 },
    body: 2,
    gaze: { x: 0.05, y: 0.05 },
    gazeFollow: 0.8,
    energy: 1.2,
    breathRate: 0.3,
    eyeOpen: 1,
    saccade: [0.9, 2.4],
    poseBias: [0, 0],
    entry: [
      { ch: 'breath', amp: 0.55, dur: 0.45, shape: 'hit' },
      { ch: 'body', amp: 2.5, dur: 0.8, shape: 'hit' },
      { ch: 'hz', amp: 4, dur: 0.9, shape: 'hit' },
      { ch: 'hy', amp: 3, dur: 0.6, shape: 'bump' },
      { ch: 'poseR', amp: -4, dur: 0.6, shape: 'bump' },
      // a little bow to the guest
      { ch: 'bow', amp: 0.35, dur: 1.4, shape: 'bump' },
    ],
    sampleLines: ['欢迎光临！今天也是完美无瑕的演出日，请随意入座吧！', '哎呀，你来得正好——这场下午茶的主角可算到齐了！'],
    sampleLinesJa: ['ようこそ！今日も完璧な公演日和だよ。さあ、好きな席に座って！', 'おや、ちょうどいいところに来たね。これでお茶会の主役が揃ったよ！'],
  },
  {
    id: 'smug',
    label: '得意',
    armL: 'hip',
    armR: 'point',
    eyes: 'Eye_Smug',
    mouth: 'Mouth_Smug',
    blush: 0,
    brow: [0, 0],
    head: { x: 5, y: 8, z: -6 },
    body: -2,
    gaze: { x: 0.05, y: -0.2 },
    gazeFollow: 0.6,
    energy: 1.05,
    breathRate: 0.25,
    eyeOpen: 1,
    saccade: [1.2, 3.0],
    poseBias: [0, 0],
    entry: [
      { ch: 'hy', amp: -5, dur: 0.35, shape: 'bump' },
      { ch: 'hz', amp: -4, dur: 1.0, shape: 'hit' },
      { ch: 'body', amp: -2, dur: 0.9, shape: 'hit' },
      { ch: 'breath', amp: 0.5, dur: 0.7, shape: 'bump' },
    ],
    sampleLines: ['哼哼，听好了！这可是水神大人亲自总结出的必胜法则！', '我就知道你会佩服得五体投地——掌声不用太客气哦！'],
    sampleLinesJa: ['ふふん、よく聞きたまえ！これは水神様が直々にまとめた、必勝の法則なんだから！', 'キミが感服するのは分かってたよ。拍手なら遠慮はいらないからね！'],
  },
  {
    id: 'think',
    label: '思考',
    armL: 'idle',
    armR: 'think',
    eyes: 'Eye_Normal',
    mouth: 'Mouth_Pout',
    blush: 0,
    brow: [0.35, -0.2],
    head: { x: -5, y: 7, z: 7 },
    body: -1.5,
    gaze: { x: 0.55, y: 0.6 },
    gazeFollow: 0.2,
    energy: 0.7,
    breathRate: 0.22,
    eyeOpen: 0.86,
    saccade: [1.4, 3.2],
    poseBias: [0, 0],
    entry: [
      { ch: 'hz', amp: 3, dur: 1.2, shape: 'bump' },
      { ch: 'hx', amp: -3, dur: 1.0, shape: 'bump' },
    ],
    sampleLines: ['嗯……这个问题嘛，让我想想怎么回答才足够有戏剧张力……', '稍等片刻，绝妙的点子正在脑海里排练呢……'],
    sampleLinesJa: ['うーん…その質問だけど、どう答えたら一番ドラマチックになるか、考えさせて…', 'ちょっと待ってて。素晴らしいアイデアが、いま頭の中でリハーサル中なんだ…'],
  },
  {
    id: 'shy',
    label: '害羞',
    armL: 'chest',
    armR: 'idle',
    eyes: 'Eye_Normal',
    mouth: 'Mouth_Pout',
    blush: 0.95,
    brow: [0.65, 0.65],
    head: { x: -9, y: -7, z: -6 },
    body: -2.5,
    gaze: { x: -0.55, y: -0.35 },
    gazeFollow: 0.3,
    energy: 1.45,
    breathRate: 0.36,
    eyeOpen: 0.92,
    saccade: [0.35, 1.1],
    poseBias: [0, 0],
    entry: [
      { ch: 'hy', amp: -4, dur: 0.6, shape: 'hit' },
      { ch: 'body', amp: -2, dur: 0.7, shape: 'hit' },
      { ch: 'breath', amp: 0.45, dur: 0.5, shape: 'hit' },
    ],
    sampleLines: ['唔、突然这么直白地夸我……就算是我也会稍微有点不好意思的啦！', '笨、笨蛋，别盯着看那么久啊！小蛋糕分你一半就是了……'],
    sampleLinesJa: ['うっ、いきなりそんなに素直に褒められたら…僕だって、ちょっとは照れちゃうよ！', 'ば、バカ、そんなにじっと見ないでよ！ケーキなら半分あげるから…'],
  },
  {
    id: 'surprised',
    label: '惊讶',
    armL: 'chest',
    armR: 'open',
    eyes: 'Eye_Surprised',
    mouth: 'Mouth_Default',
    holdVowel: { vowel: 'Mouth_O', open: 0.6 },
    blush: 0.45,
    brow: [0.95, 0.95],
    head: { x: 0, y: 9, z: -3 },
    body: -3,
    gaze: { x: 0, y: 0.1 },
    gazeFollow: 0.5,
    energy: 0.55,
    breathRate: 0.42,
    eyeOpen: 1,
    saccade: [1.5, 3.5],
    poseBias: [0, 0],
    entry: [
      { ch: 'body', amp: -4, dur: 0.45, shape: 'hit' },
      { ch: 'hy', amp: 6, dur: 0.5, shape: 'hit' },
      { ch: 'breath', amp: 0.9, dur: 0.4, shape: 'hit' },
      { ch: 'browL', amp: 0.3, dur: 0.5, shape: 'hit' },
      { ch: 'browR', amp: 0.3, dur: 0.5, shape: 'hit' },
    ],
    sampleLines: ['诶？！等等等一下——这个剧情展开完全不在剧本里啊！', '哇啊！别突然从背后冒出来吓人啦，礼帽都要掉下来了！'],
    sampleLinesJa: ['えっ？！ちょ、ちょっと待って！こんな展開、脚本にはなかったよ！', 'わあっ！いきなり後ろから出てこないでよ、帽子が落ちちゃうじゃないか！'],
    face: { browOver: 0.7 },
  },
  {
    // offended: head turned away with the chin up, eyes still on you, gritted teeth
    id: 'annoyed',
    label: '生气',
    armL: 'hip',
    armR: 'point',
    eyes: 'Eye_Smug',
    mouth: 'Mouth_Grit',
    blush: 0.2,
    brow: [-0.3, -0.3],
    head: { x: -10, y: 6, z: 6 },
    body: 2,
    gaze: { x: 0.45, y: 0 },
    gazeFollow: 0.4,
    energy: 1.1,
    breathRate: 0.33,
    eyeOpen: 0.85,
    saccade: [1.4, 3.2],
    poseBias: [0, 0],
    entry: [
      { ch: 'hx', amp: -10, dur: 0.8, shape: 'hit' },
      { ch: 'hy', amp: 4, dur: 0.6, shape: 'hit' },
      { ch: 'breath', amp: 0.6, dur: 0.4, shape: 'hit' },
    ],
    sampleLines: ['哼！竟敢对水神如此无礼，判你在台下罚站三幕！', '我、我才没有生气！{pout}只是对你的态度非常、非常不满而已！'],
    sampleLinesJa: ['ふん！水神に向かってなんて無礼な！罰として三幕の間、舞台の下で立ってなさい！', 'お、怒ってなんかないよ！{pout}ただキミの態度が、とっても、とっても不満なだけだから！'],
    face: { browForm: [-1, -1], browOver: 1, fx: { anger: 1 } },
  },
];

/**
 * Faces an emote lays over the mood for a moment (mid-line expression changes, touch reactions).
 * Named so dialogue can tag them: {laugh} {cry} {sob} {panic} {annoyed} {sulk} {sparkle} ...
 */
export const EXPRESSIONS: Record<string, Expression> = {
  laugh: { eyes: 'Eye_Smile', mouth: 'Mouth_Cat', brow: [0.5, 0.5], blush: 0.25 },
  smug: { eyes: 'Eye_Smug', mouth: 'Mouth_Cat', brow: [0.45, -0.1] },
  happy: { eyes: 'Eye_Smile', mouth: 'Mouth_Default', brow: [0.4, 0.4], blush: 0.2 },
  panic: { eyes: 'Eye_Shock', mouth: 'Mouth_Wavy', brow: [0.85, 0.85], browForm: [1, 1], browOver: 1, fx: { sweat: 1 } },
  cry: { eyes: 'Eye_Teary', mouth: 'Mouth_Frown', brow: [0.45, 0.45], browForm: [1, 1], browOver: 1, blush: 0.4, fx: { tears: 1 } },
  sob: { eyes: 'Eye_Squeeze', mouth: 'Mouth_Sob', brow: [0.5, 0.5], browForm: [1, 1], browOver: 1, blush: 0.5, fx: { tears: 1 } },
  annoyed: { eyes: 'Eye_Smug', eyeOpen: 0.85, mouth: 'Mouth_Grit', brow: [-0.3, -0.3], browForm: [-1, -1], browOver: 1, fx: { anger: 1 } },
  sulk: { eyes: 'Eye_Normal', eyeOpen: 0.72, mouth: 'Mouth_Frown', brow: [0.2, 0.2], browForm: [0.7, 0.7], browOver: 0.7, fx: { gloom: 1 } },
  sparkle: { eyes: 'Eye_Sparkle', mouth: 'Mouth_Cat', brow: [0.6, 0.6], blush: 0.5, fx: { blushlines: 0.5 } },
  flustered: { eyes: 'Eye_Squeeze', mouth: 'Mouth_Wavy', brow: [0.7, 0.7], browForm: [1, 1], browOver: 0.8, blush: 0.9, fx: { blushlines: 1, sweat: 0.7 } },
  shock: { eyes: 'Eye_Shock', mouth: 'Mouth_Default', brow: [0.95, 0.95], browOver: 0.8 },
  pout: { eyes: 'Eye_Normal', mouth: 'Mouth_Pout', brow: [-0.15, -0.15], browForm: [-0.6, -0.6], browOver: 0.6, blush: 0.3 },
};

/** Arms an emote reaches for (held for a moment): the "ohohoho" hand, a tear wiped away. */
const EMOTE_ARMS: Record<string, { L?: ArmLKind; R?: ArmRKind }> = {
  laugh: { R: 'laugh' },
  sob: { L: 'wipe' },
};

/** Body language that goes with an emote (pulses on top of the face). */
const EMOTE_MOVES: Record<string, Omit<Pulse, 'start'>[]> = {
  laugh: [
    { ch: 'hy', amp: 4, dur: 0.5, shape: 'hit' },
    { ch: 'breath', amp: 0.5, dur: 0.35, shape: 'hit' },
    { ch: 'body', amp: -1.5, dur: 0.6, shape: 'bump' },
  ],
  panic: [
    { ch: 'hx', amp: 7, dur: 0.35, shape: 'hit' },
    { ch: 'body', amp: 3, dur: 0.4, shape: 'hit' },
    { ch: 'breath', amp: 0.6, dur: 0.3, shape: 'hit' },
  ],
  cry: [
    { ch: 'hy', amp: -5, dur: 0.9, shape: 'bump' },
    { ch: 'breath', amp: 0.4, dur: 0.5, shape: 'bump' },
  ],
  sob: [
    { ch: 'hy', amp: -6, dur: 0.5, shape: 'hit' },
    { ch: 'breath', amp: 0.8, dur: 0.35, shape: 'hit' },
    { ch: 'body', amp: -1.5, dur: 0.4, shape: 'hit' },
  ],
  annoyed: [
    { ch: 'hx', amp: -9, dur: 0.9, shape: 'hit' },
    { ch: 'hy', amp: 4, dur: 0.7, shape: 'hit' },
    { ch: 'breath', amp: 0.6, dur: 0.4, shape: 'hit' },
  ],
  sulk: [{ ch: 'hy', amp: -5, dur: 1.2, shape: 'bump' }],
  sparkle: [
    { ch: 'hy', amp: 4, dur: 0.5, shape: 'hit' },
    { ch: 'body', amp: 2.5, dur: 0.7, shape: 'hit' },
  ],
  flustered: [
    { ch: 'hz', amp: 5, dur: 0.6, shape: 'hit' },
    { ch: 'hy', amp: -4, dur: 0.5, shape: 'hit' },
    { ch: 'body', amp: -2, dur: 0.5, shape: 'hit' },
  ],
  shock: [
    { ch: 'body', amp: -3, dur: 0.4, shape: 'hit' },
    { ch: 'hy', amp: 5, dur: 0.4, shape: 'hit' },
  ],
  smug: [{ ch: 'hz', amp: -4, dur: 0.9, shape: 'hit' }],
};

const STATE_BY_ID = new Map(FURINA_STATES.map((s) => [s.id, s]));

// ---------------------------------------------------------------- arms

interface ArmConfig<K extends string> {
  /** Opacity parameter of every drawing: the poses and the in-between key drawings. */
  weightParam: Record<string, string>;
  swingParam: string;
  elbowParam: string;
  poseParam: string;
  /** Elbow of the gesture arms (only drawn on some poses), its range and spring [Hz, damping]. */
  bendParam?: string;
  bendRange?: number;
  bendTune?: [number, number];
  /** Wrist of the gesture arms. */
  wristParam?: string;
  /** Idle-arm whip toward each pose before the swap (deg). */
  whip: Record<K, { swing: number; elbow: number }>;
  /** Pose-arm angle at the swap (rotated toward the idle arm, deg). */
  entry: Record<K, number>;
  /** In-between drawing (Nano Banana 3) shown for a few frames on the way idle <-> pose. */
  mid: Partial<Record<K, string>>;
  /** In-between for a direct pose -> pose change, keyed "from>to". */
  bridge: Partial<Record<string, Bridge>>;
}

interface Bridge {
  draw: string;
  /** Shoulder rotation of the in-between while it is up: [on appearing, heading to] (deg). */
  sweep: [number, number];
  /** Shoulder rotation the final pose appears at (settles to 0 with a small overshoot). */
  enter: number;
}

const ARM_L: ArmConfig<ArmLKind> = {
  weightParam: { idle: 'PoseL_Idle', hip: 'PoseL_Hip', chest: 'PoseL_Chest', wipe: 'PoseL_Wipe', hipMid: 'PoseL_HipMid', chestMid: 'PoseL_ChestMid' },
  swingParam: 'ArmLSwing',
  elbowParam: 'ElbowLBend',
  poseParam: 'PoseLSwing',
  // hip / chest arms are cut at the elbow and wrist; the elbow follows the shoulder's dynamics so
  // it can cancel the shoulder sway and keep the hand where it rests
  bendParam: 'PoseLBend',
  bendRange: 12,
  bendTune: [2.4, 0.45],
  wristParam: 'PoseLWrist',
  // hip: elbow out, hand in. chest: tuck the arm toward the torso, the chest arm crosses in front.
  whip: { idle: { swing: 0, elbow: 0 }, hip: { swing: 14, elbow: -40 }, chest: { swing: -8, elbow: -45 }, wipe: { swing: -8, elbow: -45 } },
  entry: { idle: 0, hip: -13, chest: -15, wipe: -15 },
  // wiping a tear: the same fold as the hand on the chest, raised on to the eye
  mid: { hip: 'hipMid', chest: 'chestMid', wipe: 'chestMid' },
  // hand slides up from the hip past the stomach to the chest (and back)
  bridge: {
    'hip>chest': { draw: 'chestMid', sweep: [-4, 2], enter: -4 },
    'chest>hip': { draw: 'chestMid', sweep: [2, -4], enter: -4 },
    'hip>wipe': { draw: 'chestMid', sweep: [-4, 2], enter: -4 },
    'wipe>hip': { draw: 'chestMid', sweep: [2, -4], enter: -4 },
  },
};

const ARM_R: ArmConfig<ArmRKind> = {
  weightParam: {
    idle: 'PoseR_Idle', open: 'PoseR_Open', point: 'PoseR_Point', think: 'PoseR_Think', laugh: 'PoseR_Laugh',
    openMid: 'PoseR_OpenMid', pointMid: 'PoseR_PointMid', thinkMid: 'PoseR_ThinkMid', raiseThinkMid: 'PoseR_RaiseThinkMid',
  },
  swingParam: 'ArmRSwing',
  elbowParam: 'ElbowRBend',
  poseParam: 'PoseRSwing',
  bendParam: 'PoseRBend',
  // open / point: raise the arm out with the forearm up. think: tuck in toward the body, the
  // in-between then brings the forearm up in front of the chest.
  whip: { idle: { swing: 0, elbow: 0 }, open: { swing: -16, elbow: -40 }, point: { swing: -12, elbow: -45 }, think: { swing: 8, elbow: 30 }, laugh: { swing: 8, elbow: 30 } },
  entry: { idle: 0, open: 18, point: 16, think: 15, laugh: 15 },
  // the "ohohoho" hand comes up the same way as the hand to the chin
  mid: { open: 'openMid', point: 'pointMid', think: 'thinkMid', laugh: 'thinkMid' },
  // raised hand <-> chin: the in-between (hand beside the cheek) swings in about the shoulder
  // from the raised side, so the hand travels across instead of jumping.
  bridge: {
    'open>think': { draw: 'raiseThinkMid', sweep: [22, 5], enter: 4 },
    'point>think': { draw: 'raiseThinkMid', sweep: [22, 5], enter: 4 },
    'think>open': { draw: 'raiseThinkMid', sweep: [3, 20], enter: -10 },
    'think>point': { draw: 'raiseThinkMid', sweep: [3, 20], enter: -10 },
    'open>point': { draw: 'pointMid', sweep: [-4, 0], enter: 5 },
    'point>open': { draw: 'openMid', sweep: [-6, 0], enter: 6 },
    'open>laugh': { draw: 'raiseThinkMid', sweep: [22, 5], enter: 4 },
    'point>laugh': { draw: 'raiseThinkMid', sweep: [22, 5], enter: 4 },
    'laugh>open': { draw: 'raiseThinkMid', sweep: [3, 20], enter: -10 },
    'laugh>point': { draw: 'raiseThinkMid', sweep: [3, 20], enter: -10 },
  },
};

/** How long an in-between drawing stays up (about 4 frames at 60 fps). */
const ARM_MID_HOLD = 0.075;

interface ArmKey {
  at: number;
  show: string;
  /** Pose-arm rotation reset when this drawing appears (null: keep the motion going). */
  pose?: { x: number; v: number; f: number; zeta: number } | null;
  /** Idle-arm pose when the hanging arm reappears. */
  idle?: { swing: number; elbow: number };
  /** Shoulder rotation the drawing heads for while it is up. */
  sweepTo?: number;
}

class ArmController<K extends string> {
  visible = 'idle';
  private target: K;
  private keys: ArmKey[] = [];
  /** Shoulder target while a transition is under way (null: follow the mood). */
  private poseHold: number | null = null;
  readonly swing = new Spring(0, 1.0, 0.35);
  readonly elbow = new Spring(0, 1.4, 0.45);
  readonly pose = new Spring(0, 2.4, 0.45);
  readonly bend = new Spring(0, 3.2, 0.45);
  readonly wrist = new Spring(0, 7, 0.55);

  constructor(private readonly cfg: ArmConfig<K>, start: K) {
    this.target = start;
    this.visible = start;
    if (cfg.bendTune) this.bend.tune(...cfg.bendTune);
  }

  request(to: K, now: number): void {
    if (to === this.target) return;
    const from = this.target;
    this.target = to;
    this.keys = [];
    const { entry, whip, mid } = this.cfg;
    this.poseHold = null;
    if (from === 'idle') {
      // Whip the hanging arm toward the silhouette of the coming pose, then flip through the
      // in-between drawing while the shoulder keeps rotating into the final pose.
      this.swing.tune(5, 0.85);
      this.elbow.tune(5, 0.85);
      this.swing.target = whip[to].swing;
      this.elbow.target = whip[to].elbow;
      const m = mid[to];
      if (m) {
        const a = entry[to] * 0.45;
        this.keys.push({ at: now + 0.07, show: m, pose: { x: a, v: -a / 0.09, f: 3.2, zeta: 0.5 } });
        this.keys.push({ at: now + 0.07 + ARM_MID_HOLD, show: to, pose: null });
      } else {
        this.keys.push({ at: now + 0.12, show: to, pose: { x: entry[to], v: -entry[to] * 5, f: 2.6, zeta: 0.42 } });
      }
    } else if (to === 'idle') {
      // Swing the pose arm toward the hanging position, flip back through the in-between.
      this.pose.tune(6, 0.9);
      this.poseHold = entry[from] * 0.6;
      const m = mid[from];
      if (m) {
        this.keys.push({ at: now + 0.05, show: m });
        this.keys.push({ at: now + 0.05 + ARM_MID_HOLD, show: 'idle', idle: whip[from] });
      } else {
        this.keys.push({ at: now + 0.09, show: 'idle', idle: whip[from] });
      }
    } else {
      const b = this.cfg.bridge[`${from}>${to}`];
      if (b && this.cfg.weightParam[b.draw]) {
        // pose -> in-between (sweeping about the shoulder) -> pose
        this.pose.tune(6, 0.9);
        this.poseHold = entry[from] * 0.35;
        this.keys.push({ at: now + 0.05, show: b.draw, pose: { x: b.sweep[0], v: 0, f: 5.5, zeta: 0.85 }, sweepTo: b.sweep[1] });
        this.keys.push({ at: now + 0.05 + ARM_MID_HOLD, show: to, pose: { x: b.enter, v: -b.enter * 6, f: 2.6, zeta: 0.42 } });
      } else {
        this.pose.tune(6, 0.9);
        this.poseHold = entry[from];
        const e = entry[to] * 0.65;
        this.keys.push({ at: now + 0.09, show: to, pose: { x: e, v: -e * 5, f: 2.6, zeta: 0.42 } });
      }
    }
  }

  update(now: number, dt: number, bias: { swing: number; elbow: number; pose: number; bend?: number; wrist?: number }): void {
    while (this.keys.length && now >= this.keys[0].at) {
      // a swap is a cut hidden by the motion, on the same frame as the joints reset for the new
      // drawing (a fade would show the old drawing one frame at the new angle: a twitch)
      const k = this.keys.shift()!;
      const wasIdle = this.visible === 'idle';
      this.visible = k.show;
      if (k.pose) {
        this.pose.x = k.pose.x;
        this.pose.v = k.pose.v;
        this.pose.tune(k.pose.f, k.pose.zeta);
      } else if (k.pose === null) {
        this.pose.tune(2.6, 0.42);
      }
      // while a drawing is up mid-transition the shoulder heads for its sweep target; the final
      // pose settles on the mood's bias
      this.poseHold = k.sweepTo ?? (k.show === this.target ? null : this.poseHold);
      if (k.idle) {
        this.swing.x = k.idle.swing;
        this.elbow.x = k.idle.elbow;
        this.swing.v = 0;
        this.elbow.v = 0;
        this.swing.tune(1.3, 0.5);
        this.elbow.tune(1.6, 0.55);
        this.pose.x = 0;
        this.pose.v = 0;
      } else if (wasIdle) {
        this.swing.tune(1.0, 0.35);
        this.elbow.tune(1.4, 0.45);
      }
    }
    if (!this.keys.length) {
      this.swing.target = bias.swing;
      this.elbow.target = bias.elbow;
      this.pose.target = bias.pose;
      if (this.visible !== 'idle' && this.pose.f > 3.5) this.pose.tune(2.4, 0.45);
    } else if (this.poseHold !== null) {
      this.pose.target = this.poseHold;
    } else if (this.target !== 'idle' && this.visible !== 'idle') {
      // heading into a pose: the in-between rotates on into it
      this.pose.target = bias.pose;
    }
    this.swing.step(dt);
    this.elbow.step(dt);
    this.pose.step(dt);
    this.bend.target = bias.bend ?? 0;
    this.bend.step(dt);
    this.wrist.target = bias.wrist ?? 0;
    this.wrist.step(dt);
  }

  write(params: Record<string, number>, now: number): void {
    for (const p of Object.values(this.cfg.weightParam)) params[p] = 0;
    params[this.cfg.weightParam[this.visible]] = 1;
    params[this.cfg.swingParam] = clamp(this.swing.x, -30, 30);
    params[this.cfg.elbowParam] = clamp(this.elbow.x, -45, 35);
    params[this.cfg.poseParam] = clamp(this.pose.x, -24, 24);
    const br = this.cfg.bendRange ?? 15;
    if (this.cfg.bendParam) params[this.cfg.bendParam] = clamp(this.bend.x, -br, br);
    if (this.cfg.wristParam) params[this.cfg.wristParam] = clamp(this.wrist.x, -18, 18);
  }
}

// ---------------------------------------------------------------- performer

const EYE_STYLES: EyeStyle[] = ['Eye_Normal', 'Eye_Smile', 'Eye_Smug', 'Eye_Surprised', 'Eye_Teary', 'Eye_Sparkle', 'Eye_Shock', 'Eye_Squeeze'];
const REST_MOUTHS: RestMouth[] = ['Mouth_Default', 'Mouth_Smug', 'Mouth_Pout', 'Mouth_Wavy', 'Mouth_Cat', 'Mouth_Frown', 'Mouth_Grit', 'Mouth_Sob'];
const FX_LIST: Fx[] = ['tears', 'sweat', 'anger', 'gloom', 'blushlines'];
const FX_PARAM: Record<Fx, string> = { tears: 'FX_Tears', sweat: 'FX_Sweat', anger: 'FX_Anger', gloom: 'FX_Gloom', blushlines: 'FX_Blushlines' };
/** How fast an effect comes in / goes away (units per second): tears well up slowly and dry fast,
 * the anger mark pops in (its lattice overshoots on the way) and the sweat drop slides down. */
const FX_RATE: Record<Fx, [number, number]> = { tears: [0.7, 2.5], sweat: [2.2, 3], anger: [3.2, 4], gloom: [1.3, 2.5], blushlines: [3, 2] };
const VOWELS: Vowel[] = ['Mouth_A', 'Mouth_I', 'Mouth_U', 'Mouth_E', 'Mouth_O'];
const VOWEL_WEIGHT: Record<Vowel, number> = { Mouth_A: 0.3, Mouth_I: 0.2, Mouth_U: 0.13, Mouth_E: 0.2, Mouth_O: 0.17 };
const VOWEL_OPEN: Record<Vowel, number> = { Mouth_A: 0.95, Mouth_I: 0.6, Mouth_U: 0.62, Mouth_E: 0.75, Mouth_O: 0.85 };
/** Half-open drawing of each vowel (Nano Banana 3 in-betweens). */
const HALF_OF: Record<Vowel, string> = {
  Mouth_A: 'MouthHalf_A', Mouth_I: 'MouthHalf_I', Mouth_U: 'MouthHalf_U', Mouth_E: 'MouthHalf_E', Mouth_O: 'MouthHalf_O',
};
const MOUTH_PARAMS = [...REST_MOUTHS, ...VOWELS, ...Object.values(HALF_OF)];
/** Jaw thresholds of the mouth drawings (up / down, so a jaw hovering at a threshold never flickers). */
const MOUTH_HALF_UP = 0.14;
const MOUTH_HALF_DOWN = 0.1;
const MOUTH_OPEN_UP = 0.5;
const MOUTH_OPEN_DOWN = 0.42;
/** A mouth drawing stays up at least this long (3 frames at 60 fps). */
const MOUTH_HOLD = 0.05;

const PUNCT = /[，。！？、…\s,.!?—~；：;:“”"（）()]/;

interface Blink {
  start: number;
  close: number;
  hold: number;
  open: number;
  /** 'both' or one eye ('L' = EyeLOpen, the eye on screen right) */
  eye: 'both' | 'L';
}

export class Performer {
  gazeEnabled = true;
  currentState: FurinaStateSpec = FURINA_STATES[0];

  private readonly rng = new Rng(20261211);
  private readonly noise: Record<string, Noise1D>;
  private now = 0;

  // body & head
  private readonly body = new Spring(0, 1.1, 0.75);
  private readonly hx = new Spring(0, 1.8, 0.8);
  private readonly hy = new Spring(0, 2.0, 0.75);
  private readonly hz = new Spring(0, 1.5, 0.7);
  private readonly gazeHeadX = new Spring(0, 1.4, 0.9);
  private readonly gazeHeadY = new Spring(0, 1.4, 0.9);
  private readonly energy = new Spring(1, 0.7, 1);
  private readonly talkEnergy = new Spring(0, 2, 1);
  private breathPhase = 0.15;
  private readonly breathDepth = new Spring(0.85, 1, 1);

  // eyes
  private readonly eyeX = new Spring(0, 11, 0.95);
  private readonly eyeY = new Spring(0, 11, 0.95);
  private fixX = 0;
  private fixY = 0;
  private nextSaccade = 0.6;
  private readonly eyeBase = new Spring(1, 4, 1);
  private blinks: Blink[] = [];
  private nextBlink = 1.4;
  private style: Record<EyeStyle, number> = {
    Eye_Normal: 1, Eye_Smile: 0, Eye_Smug: 0, Eye_Surprised: 0, Eye_Teary: 0, Eye_Sparkle: 0, Eye_Shock: 0, Eye_Squeeze: 0,
  };
  private readonly browFormL = new Spring(0, 3, 0.85);
  private readonly browFormR = new Spring(0, 3, 0.85);
  private readonly browOver = new Spring(0, 2.5, 1);
  private fx: Record<Fx, number> = { tears: 0, sweat: 0, anger: 0, gloom: 0, blushlines: 0 };
  private pendingStyle: EyeStyle | null = null;
  private shyGlanceUntil = 0;
  private nextShyGlance = 0;

  // brows / blush
  private readonly browL = new Spring(0.1, 4, 0.8);
  private readonly browR = new Spring(0.1, 4, 0.8);
  private readonly blush = new Spring(0, 0.9, 1);
  private readonly bow = new Spring(0, 1.8, 0.85);

  // mouth
  /** The one mouth drawing on screen, its opening level (0 closed, 1 half, 2 open) and since when. */
  private mouthShown: string = 'Mouth_Default';
  private mouthLevel: 0 | 1 | 2 = 0;
  private mouthSince = -1;
  private vowelTarget: Vowel = 'Mouth_A';
  private readonly jaw = new Spring(0, 14, 0.95);
  private talkingUntil = -1;
  private pauseUntil = 0;
  private phraseStart = true;
  private syllable: { start: number; dur: number; peak: number } | null = null;
  private syllablesSinceAccent = 0;
  private mouthDrive: (() => { open: number; vowel: Vowel } | null) | null = null;

  // arms
  private readonly armL = new ArmController<ArmLKind>(ARM_L, 'idle');
  private readonly armR = new ArmController<ArmRKind>(ARM_R, 'idle');

  private pulses: Pulse[] = [];
  /** Short-lived expression on top of the mood (touch reactions, idle beats). */
  private override: (Expression & { until: number }) | null = null;
  /** Gaze held somewhere for a moment (idle look-around). */
  private look: { x: number; y: number; until: number } | null = null;
  private nextBeat = 9;
  /** Recent touches per kind (escalation) and the arm pose a touch reaction holds for a moment. */
  private touchLog: Record<'head' | 'face' | 'body', number[]> = { head: [], face: [], body: [] };
  private touchArms: { L?: ArmLKind; R?: ArmRKind; until: number } | null = null;
  private pointerX = 0;
  private pointerY = 0;

  constructor(_rig: Rig) {
    const keys = ['body', 'hx', 'hy', 'hz', 'armL', 'armR', 'elbL', 'elbR', 'poseL', 'poseR', 'breath', 'brow', 'bendL', 'wristL'];
    this.noise = Object.fromEntries(keys.map((k) => [k, new Noise1D(this.rng)]));
  }

  // ------------------------------------------------------------ inputs

  setPointerNormalized(nx: number, ny: number): void {
    this.pointerX = clamp(nx, -1, 1);
    this.pointerY = clamp(ny, -1, 1);
  }

  /**
   * A touch on the character: 'head' (pat), 'face' (poke), 'body' (poke). side = -1 / +1 for the
   * screen half that was touched, so she leans into a pat and away from a poke. Repeated touches
   * of the same kind within a few seconds escalate (returns the level, 1..3). `stroke` = the
   * pointer keeps moving over the head while pressed: she nuzzles into the hand.
   */
  touch(kind: 'head' | 'face' | 'body', now: number, side = 0, stroke = false): number {
    const sgn = side || (this.rng.chance(0.5) ? 1 : -1);
    this.nextBeat = now + this.rng.range(8, 14);
    const log = (this.touchLog[kind] = this.touchLog[kind].filter((t) => now - t < 6));
    if (stroke) {
      // nuzzle: a small dip into the hand each stroke, keep the happy face up
      this.pulse('hy', -2.5, 0.45, 'bump', now);
      this.pulse('hz', 2.5 * sgn, 0.6, 'bump', now);
      this.pulse('blush', 0.15, 1.2, 'bump', now);
      if (this.override) this.override.until = Math.max(this.override.until, now + 0.8);
      if (this.touchArms) this.touchArms.until = Math.max(this.touchArms.until, now + 0.8);
      return log.length;
    }
    log.push(now);
    const level = Math.min(3, log.length);

    const frown = (dur: number) => {
      this.pulse('browL', -0.7, dur, 'bump', now);
      this.pulse('browR', -0.7, dur, 'bump', now);
    };
    const wag = (times: number) => {
      for (let i = 0; i < times; i++) this.pulse('bendR', 9, 0.26, 'hit', now, 0.35 + i * 0.3);
    };
    const huff = (dur: number) => {
      // turn the head away from the poke and keep the eyes off you for a moment
      this.look = { x: -0.85 * sgn, y: -0.15, until: now + dur };
      this.pulse('hx', -16 * sgn, dur, 'bump', now);
      this.pulse('hz', -6 * sgn, dur, 'bump', now);
      this.pulse('hy', 7, dur, 'bump', now); // chin up: "hmph!"
      this.pulse('body', -3.5 * sgn, dur, 'bump', now);
      this.pulse('breath', 0.6, 0.5, 'hit', now);
      this.override = { ...EXPRESSIONS.annoyed, eyeOpen: 0.72, until: now + dur };
      this.touchArms = { L: 'hip', R: 'idle', until: now + dur };
      frown(dur);
    };

    if (kind === 'head') {
      if (level === 3) {
        // "patting costs extra": smug, hand on hip, wagging finger
        this.override = { ...EXPRESSIONS.smug, until: now + 2.6 };
        this.touchArms = { L: 'hip', R: 'point', until: now + 2.8 };
        this.pulse('hz', -6 * sgn, 1.4, 'bump', now);
        this.pulse('hy', 5, 1.2, 'bump', now);
        wag(3);
      } else {
        this.override = level === 2
          ? { eyes: 'Eye_Smile', blush: 0.7, fx: { blushlines: 0.8 }, until: now + 2.6 }
          : { eyes: 'Eye_Smile', until: now + 1.9 };
        this.touchArms = { L: 'chest', until: now + (level === 2 ? 2.8 : 2.2) };
        this.pulse('hz', 5 * sgn, 1.3, 'bump', now);
        this.pulse('hy', -4, 1.1, 'bump', now);
        this.pulse('blush', level === 2 ? 0.7 : 0.5, 2.6, 'bump', now);
        this.pulse('browL', 0.3, 1.2, 'bump', now);
        this.pulse('browR', 0.3, 1.2, 'bump', now);
        this.pulse('breath', 0.4, 0.9, 'bump', now);
        if (level === 2) {
          // happy little sway
          for (let i = 0; i < 3; i++) this.pulse('body', (i % 2 ? -3 : 3) * sgn, 0.8, 'bump', now, i * 0.7);
        }
      }
    } else if (kind === 'face') {
      if (level === 1) {
        // flinch away, hand to the poked cheek
        this.override = { mouth: 'Mouth_Pout', until: now + 1.8 };
        this.touchArms = { R: 'think', until: now + 1.9 };
        this.blinks.push({ start: now, close: 0.05, hold: 0.12, open: 0.16, eye: 'both' });
        this.pulse('hx', -8 * sgn, 0.75, 'hit', now);
        this.pulse('hz', -4 * sgn, 0.9, 'hit', now);
        this.pulse('blush', 0.35, 1.8, 'bump', now);
        this.pulse('browL', 0.4, 0.6, 'hit', now);
        this.pulse('browR', 0.4, 0.6, 'hit', now);
      } else if (level === 2) {
        // scold: hand on hip, finger wag, frown
        this.override = { ...EXPRESSIONS.pout, until: now + 2.4 };
        this.touchArms = { L: 'hip', R: 'point', until: now + 2.6 };
        this.pulse('hy', -3, 0.4, 'hit', now);
        this.pulse('body', 2 * sgn, 0.9, 'hit', now);
        frown(2.2);
        wag(3);
      } else {
        huff(2.8);
      }
    } else {
      if (level === 1) {
        // startled jump: hand to the chest, the other flung open
        this.override = { ...EXPRESSIONS.shock, fx: { sweat: 0.8 }, until: now + 1.3 };
        this.touchArms = { L: 'chest', R: 'open', until: now + 1.6 };
        this.pulse('body', -4, 0.6, 'hit', now);
        this.pulse('hy', 5, 0.55, 'hit', now);
        this.pulse('breath', 0.8, 0.45, 'hit', now);
        this.pulse('blush', 0.5, 2.0, 'bump', now);
        this.pulse('browL', 0.5, 0.7, 'hit', now);
        this.pulse('browR', 0.5, 0.7, 'hit', now);
      } else if (level === 2) {
        this.override = { ...EXPRESSIONS.pout, fx: { anger: 1 }, until: now + 2.4 };
        this.touchArms = { L: 'hip', R: 'point', until: now + 2.6 };
        this.pulse('body', -2.5, 0.6, 'hit', now);
        frown(2.2);
        wag(3);
      } else {
        huff(2.8);
      }
    }
    return level;
  }

  /** Small unprompted business while idle, so standing still never looks frozen. */
  private idleBeat(now: number): void {
    const r = this.rng.next();
    if (r < 0.32) {
      const x = (this.rng.chance(0.5) ? 1 : -1) * this.rng.range(0.55, 0.8);
      this.look = { x, y: this.rng.range(-0.15, 0.3), until: now + this.rng.range(1.1, 1.7) };
    } else if (r < 0.55) {
      this.pulse('breath', 0.7, 1.9, 'bump', now);
      this.pulse('hy', -3, 1.7, 'bump', now);
      this.pulse('body', -1, 1.8, 'bump', now);
      this.override = { eyeOpen: 0.7, until: now + 1.4 };
    } else if (r < 0.78) {
      this.pulse('body', 2.8, 1.1, 'bump', now);
      this.pulse('hz', -4, 1.1, 'bump', now);
      this.pulse('body', -2.8, 1.1, 'bump', now, 0.9);
      this.pulse('hz', 4, 1.1, 'bump', now, 0.9);
    } else {
      this.override = { mouth: 'Mouth_Smug', until: now + 2.2 };
      this.pulse('hz', -4, 1.6, 'bump', now);
      this.pulse('hy', 3, 1.6, 'bump', now);
      this.pulse('browL', 0.3, 1.4, 'bump', now);
      this.pulse('browR', 0.15, 1.4, 'bump', now);
    }
  }

  /** Lay a named face (EXPRESSIONS) over the mood for `dur` seconds, with its body language. */
  emote(name: string, now: number, dur = 2.6): void {
    const face = EXPRESSIONS[name];
    if (!face) return;
    this.override = { ...face, until: now + dur };
    for (const q of EMOTE_MOVES[name] ?? []) this.pulse(q.ch, q.amp, q.dur, q.shape, now);
    const arms = EMOTE_ARMS[name];
    if (arms) {
      this.touchArms = { ...arms, until: now + Math.min(dur, 2.6) };
      // rubbing the eye: the forearm works back and forth a few times
      if (arms.L === 'wipe') for (let i = 0; i < 3; i++) this.pulse('bendL', i % 2 ? 3 : -3, 0.32, 'bump', now, 0.45 + i * 0.3);
    }
    this.nextBeat = Math.max(this.nextBeat, now + dur + 1);
  }

  /** The mood's own business while it waits; false for moods that have none. */
  private moodBeat(now: number, m: FurinaStateSpec): boolean {
    switch (m.id) {
      case 'annoyed':
        this.pulse('hx', -6, 0.8, 'hit', now);
        this.pulse('breath', 0.6, 0.4, 'hit', now);
        this.pulse('hy', 3, 0.6, 'hit', now);
        this.nextBeat = now + this.rng.range(3, 5.5);
        return true;
      default:
        return false;
    }
  }

  triggerWink(now: number): void {
    this.blinks.push({ start: now, close: 0.09, hold: 0.42, open: 0.2, eye: 'L' });
    this.pulse('hz', 6, 0.95, 'bump', now);
    this.pulse('hx', -4, 0.95, 'bump', now);
    this.pulse('browL', -0.5, 0.8, 'bump', now);
    this.pulse('browR', 0.45, 0.8, 'bump', now);
    this.pulse('blush', 0.3, 1.2, 'bump', now);
  }

  setSpeechState(speaking: boolean, _charIndex: number, ch: string, at?: number): void {
    const now = at ?? this.now;
    if (!speaking) {
      this.talkingUntil = now + 0.05;
      return;
    }
    if (PUNCT.test(ch)) {
      const long = /[。！？!?.…—]/.test(ch);
      this.pauseUntil = now + (long ? 0.32 : 0.2);
      this.phraseStart = true;
      if (ch === '！' || ch === '!') {
        this.pulse('browL', 0.35, 0.5, 'hit', now);
        this.pulse('browR', 0.35, 0.5, 'hit', now);
        this.pulse('hy', 3, 0.5, 'hit', now);
        this.pulse('body', 1.2, 0.6, 'hit', now);
        if ((this.touchArms?.L ?? this.currentState.armL) === 'hip') this.flareHip(now, 3.5);
      } else if (ch === '？' || ch === '?') {
        this.pulse('hz', this.rng.chance(0.5) ? 5 : -5, 0.9, 'bump', now);
        this.pulse('browL', 0.3, 0.8, 'bump', now);
      } else if (ch === '。' || ch === '.') {
        this.pulse('hy', -2.5, 0.55, 'bump', now);
      } else if (ch === '…') {
        this.fixX = this.currentState.gaze.x + this.rng.range(-0.4, 0.4);
        this.fixY = -0.25;
        this.nextSaccade = now + 0.6;
      }
      this.talkingUntil = Math.max(this.talkingUntil, now + 0.3);
      return;
    }
    this.talkingUntil = Math.max(this.talkingUntil, now + 0.22);
    this.accent(now);
  }

  /**
   * Hand the mouth to a voiced / timed line: called every frame, returns the jaw opening and
   * mouth shape, or null when the line is over (the built-in syllable generator takes over again).
   */
  setMouthDrive(drive: (() => { open: number; vowel: string } | null) | null): void {
    this.mouthDrive = drive as typeof this.mouthDrive;
  }

  transitionTo(stateId: string, now: number): FurinaStateSpec {
    const next = STATE_BY_ID.get(stateId) ?? FURINA_STATES[0];
    const same = next.id === this.currentState.id;
    const prevL = this.touchArms?.L ?? this.currentState.armL;
    this.currentState = next;
    if (next.armL !== prevL && next.armL !== 'idle') {
      // the hand lands on the hip / chest with the fingers still lifted and settles onto it
      this.pulse('wristL', -6, 0.8, 'bump', now, 0.1);
    }
    for (const p of next.entry) this.pulse(p.ch, p.amp * (same ? 0.5 : 1), p.dur, p.shape, now);
    if (same) return next;

    this.armL.request(next.armL, now);
    this.armR.request(next.armR, now);

    const styleNow = (Object.keys(this.style) as EyeStyle[]).reduce((a, b) => (this.style[a] >= this.style[b] ? a : b));
    if (next.eyes !== styleNow) {
      this.pendingStyle = next.eyes;
      const fast = next.eyes === 'Eye_Surprised';
      this.startBlink(now, fast ? 0.05 : 0.07, fast ? 0.03 : 0.05, fast ? 0.1 : 0.15);
    } else if (this.rng.chance(0.5)) {
      this.startBlink(now + 0.05);
    }
    this.fixX = next.gaze.x;
    this.fixY = next.gaze.y;
    this.nextSaccade = now + 0.25;
    this.nextShyGlance = now + 1.6;
    return next;
  }

  // ------------------------------------------------------------ frame

  buildFrame(now: number, dt: number): { animations: AnimationLayer[]; params: Record<string, number> } {
    this.now = now;
    const m = this.currentState;
    const n = this.noise;
    const p: Record<string, number> = {};

    // Energy: mood amplitude, a bit livelier while talking.
    const talking = now < this.talkingUntil;
    this.talkEnergy.target = talking ? 1 : 0;
    this.talkEnergy.step(dt);
    this.energy.target = m.energy;
    const e = this.energy.step(dt) + 0.3 * this.talkEnergy.x;

    // ---- gaze (eyes lead with saccades, head follows slowly)
    let wantX = m.gaze.x;
    let wantY = m.gaze.y;
    if (this.gazeEnabled) {
      let follow = m.gazeFollow;
      if (m.id === 'shy') {
        if (now >= this.nextShyGlance && now >= this.shyGlanceUntil) {
          this.shyGlanceUntil = now + this.rng.range(0.5, 0.8);
          this.nextShyGlance = this.shyGlanceUntil + this.rng.range(1.6, 3.2);
        }
        if (now < this.shyGlanceUntil) {
          follow = 1;
          wantX = 0;
          wantY = 0;
        }
      }
      wantX += this.pointerX * follow;
      wantY += this.pointerY * follow;
    }
    if (this.look && now < this.look.until) {
      wantX = this.look.x;
      wantY = this.look.y;
    }
    wantX = clamp(wantX, -1, 1);
    wantY = clamp(wantY, -1, 1);
    const off = Math.hypot(wantX - this.fixX, wantY - this.fixY);
    if (now >= this.nextSaccade || off > 0.2) {
      const micro = off > 0.2 ? 0.02 : 0.07;
      this.fixX = wantX + this.rng.range(-micro, micro);
      this.fixY = wantY + this.rng.range(-micro, micro) * 0.6;
      this.nextSaccade = now + this.rng.range(m.saccade[0], m.saccade[1]);
      if (off > 0.45 && this.rng.chance(0.35)) this.startBlink(now);
    }
    this.gazeHeadX.target = 10 * wantX;
    this.gazeHeadY.target = 7 * wantY;
    this.gazeHeadX.step(dt);
    this.gazeHeadY.step(dt);
    // Eyes point at the fixation in head space: as the head turns toward it, the eyes recentre.
    this.eyeX.target = clamp(this.fixX - 0.45 * (this.gazeHeadX.x / 10), -1, 1);
    this.eyeY.target = clamp(this.fixY - 0.4 * (this.gazeHeadY.x / 7), -1, 1);
    this.eyeX.step(dt);
    this.eyeY.step(dt);

    // ---- breath (inhale quicker than exhale, rate wanders)
    const rate = m.breathRate * (1 + 0.15 * n.breath.at(now * 0.11)) * (talking ? 0.85 : 1);
    this.breathPhase = (this.breathPhase + dt * rate) % 1;
    const ph = this.breathPhase;
    const breathCurve = ph < 0.4 ? smooth01(ph / 0.4) : 1 - smooth01((ph - 0.4) / 0.6);
    this.breathDepth.target = 0.75 + 0.2 * e;
    this.breathDepth.step(dt);

    // ---- body & head targets (noise std is about 0.35 x amplitude)
    this.body.target = m.body + 3.2 * e * n.body.at(now * 0.21) + this.pulseSum('body', now);
    this.hx.target = m.head.x + 8 * e * n.hx.at(now * 0.33 + 3) + this.pulseSum('hx', now);
    this.hy.target = m.head.y + 5 * e * n.hy.at(now * 0.41 + 7) + this.pulseSum('hy', now);
    this.hz.target = m.head.z + 6 * e * n.hz.at(now * 0.29 + 11) - 0.35 * this.body.x + this.pulseSum('hz', now);

    // ---- overrides and idle beats
    if (this.override && now >= this.override.until) this.override = null;
    if (this.look && now >= this.look.until) this.look = null;
    const restL = this.touchArms?.L ?? m.armL;
    if (m.id === 'idle' && !talking && !this.override && now >= this.nextBeat) {
      this.idleBeat(now);
      this.nextBeat = now + this.rng.range(7, 13);
    } else if (!talking && !this.override && now >= this.nextBeat && this.moodBeat(now, m)) {
      // (the mood's own business: sniffles, laughs, darting looks, huffs)
    } else if (!talking && !this.override && now >= this.nextBeat && restL !== 'idle') {
      // waiting with a hand on the hip: it resettles; on the chest: a small fidget
      if (restL === 'hip') this.resettleHip(now, this.rng.range(0.8, 1.1));
      else this.pulse('wristL', this.rng.range(-6, 4), 0.9, 'bump', now);
      this.nextBeat = now + this.rng.range(4.5, 8);
    }

    // ---- speech
    this.updateSpeech(now, dt, talking, m);

    for (const s of [this.body, this.hx, this.hy, this.hz]) s.step(dt);

    // ---- blink & eye style
    this.scheduleBlinks(now, m);
    const [shutL, shutR] = this.blinkShut(now);
    // any change of eye drawing (mood or override) happens behind a blink; if the face changes
    // again before the blink gets there, the blink swaps straight to the latest drawing
    const wantEyes = this.override?.eyes ?? m.eyes;
    if (this.pendingStyle && this.pendingStyle !== wantEyes && this.style[wantEyes] < 0.5) this.pendingStyle = wantEyes;
    if (this.pendingStyle && Math.min(shutL, shutR) > 0.9) {
      for (const s of EYE_STYLES) this.style[s] = s === this.pendingStyle ? 1 : 0;
      this.pendingStyle = null;
    }
    if (!this.pendingStyle && this.style[wantEyes] < 0.5) {
      this.pendingStyle = wantEyes;
      this.startBlink(now, 0.06, 0.04, 0.14);
    }
    const o = this.override;
    this.eyeBase.target = o?.eyeOpen ?? m.eyeOpen;
    this.eyeBase.step(dt);

    // ---- brows / blush / effects: the emote's face over the mood's
    const browNoise = 0.08 * e * n.brow.at(now * 0.3);
    const blinkDip = -0.12 * Math.max(shutL, shutR);
    const brow = o?.brow ?? m.brow;
    const form = o?.browForm ?? m.face?.browForm ?? [0, 0];
    this.browL.target = brow[0] + browNoise + this.pulseSum('browL', now) + blinkDip;
    this.browR.target = brow[1] + browNoise + this.pulseSum('browR', now) + blinkDip;
    this.browFormL.target = form[0];
    this.browFormR.target = form[1];
    this.browOver.target = o?.browOver ?? m.face?.browOver ?? 0;
    this.blush.target = Math.max(o?.blush ?? 0, m.blush) + this.pulseSum('blush', now);
    this.bow.target = clamp(this.pulseSum('bow', now), 0, 1);
    this.bow.step(dt);
    for (const s of [this.browL, this.browR, this.browFormL, this.browFormR, this.browOver, this.blush]) s.step(dt);
    const fxWant = o?.fx ?? m.face?.fx ?? {};
    for (const f of FX_LIST) {
      const want = fxWant[f] ?? 0;
      const [up, down] = FX_RATE[f];
      this.fx[f] = moveToward(this.fx[f], want, (want > this.fx[f] ? up : down) * dt);
    }

    // ---- arms (hanging arms lag the body like pendulums); a touch reaction may hold a pose
    if (this.touchArms && now >= this.touchArms.until) this.touchArms = null;
    this.armL.request(this.touchArms?.L ?? m.armL, now);
    // hands resting on the body (hip, chest, chin) barely swing, or they would slide off it
    const wantL = this.touchArms?.L ?? m.armL;
    const wantR = this.touchArms?.R ?? m.armR;
    // The hip hand is planted: the elbow sways about the shoulder while forearm and hand turn back
    // against it (about half the hand's drift cancels in 2D). The chest hand rests close to the
    // shoulder, so its elbow moves a little less.
    const swayL = wantL === 'hip' ? 2.4 : wantL === 'chest' || wantL === 'wipe' ? 1.0 : 3.5;
    const swayR = wantR === 'think' || wantR === 'laugh' ? 0.8 : 3.5;
    this.armR.request(this.touchArms?.R ?? m.armR, now);
    const lag = -0.06 * this.body.v;
    const swayNoiseL = swayL * e * n.poseL.at(now * 0.37);
    const plantL = wantL === 'hip' ? 1 : 0;
    this.armL.update(now, dt, {
      swing: 3.5 * e * n.armL.at(now * 0.3) + lag,
      elbow: 5 * e * n.elbL.at(now * 0.35),
      pose: m.poseBias[0] + swayNoiseL + this.pulseSum('poseL', now),
      bend: -1.2 * plantL * swayNoiseL + (wantL === 'chest' ? 1.6 : 2) * e * n.bendL.at(now * 0.45) + this.pulseSum('bendL', now),
      wrist: 0.25 * plantL * swayNoiseL + 3 * e * n.wristL.at(now * 0.6) + this.pulseSum('wristL', now),
    });
    this.armR.update(now, dt, {
      swing: 3.5 * e * n.armR.at(now * 0.3 + 5) - lag,
      elbow: 5 * e * n.elbR.at(now * 0.35 + 5),
      pose: m.poseBias[1] + swayR * e * n.poseR.at(now * 0.37 + 5) + this.pulseSum('poseR', now),
      bend: 3 * e * n.elbR.at(now * 0.5 + 11) + this.pulseSum('bendR', now),
    });

    // ---- write parameters
    p.BodyAngleX = clamp(this.body.x, -10, 10);
    p.AngleX = clamp(this.hx.x + this.gazeHeadX.x, -30, 30);
    p.AngleY = clamp(this.hy.x + this.gazeHeadY.x, -30, 30);
    p.AngleZ = clamp(this.hz.x, -30, 30);
    p.EyeBallX = this.eyeX.x;
    p.EyeBallY = this.eyeY.x;
    p.Breath = clamp(breathCurve * this.breathDepth.x + this.pulseSum('breath', now), 0, 1);
    p.EyeLOpen = clamp(this.eyeBase.x * (1 - shutL), 0, 1);
    p.EyeROpen = clamp(this.eyeBase.x * (1 - shutR), 0, 1);
    p.EyeHighlight = 1;
    for (const s of EYE_STYLES) p[s] = this.style[s];
    p.Eye_Closed = 0;
    p.BrowLY = clamp(this.browL.x, -1, 1);
    p.BrowRY = clamp(this.browR.x, -1, 1);
    p.Blush = clamp(this.blush.x, 0, 1);
    p.BrowLForm = clamp(this.browFormL.x, -1, 1);
    p.BrowRForm = clamp(this.browFormR.x, -1, 1);
    p.BrowOver = clamp(this.browOver.x, 0, 1);
    p.Bow = clamp(this.bow.x, 0, 1);
    for (const f of FX_LIST) p[FX_PARAM[f]] = this.fx[f];
    for (const q of MOUTH_PARAMS) p[q] = q === this.mouthShown ? 1 : 0;
    p.MouthOpen = clamp(this.jaw.x, 0, 1);
    this.armL.write(p, now);
    this.armR.write(p, now);

    this.pulses = this.pulses.filter((q) => now < q.start + q.dur);
    return { animations: [], params: p };
  }

  // ------------------------------------------------------------ pieces

  private pulse(ch: Channel, amp: number, dur: number, shape: Pulse['shape'], now: number, delay = 0): void {
    this.pulses.push({ ch, amp, dur, shape, start: now + delay });
  }

  /**
   * The hand on the hip resettles: the elbow eases out and back while the fingers lift a little and
   * come down again. One slow move: the hand is a single rigid drawing, so quick wrist taps read as
   * a twitch.
   */
  private resettleHip(now: number, amp = 1, delay = 0): void {
    this.flareHip(now, 2.5 * amp, delay, 1.6);
    this.pulse('wristL', -4 * amp, 1.0, 'bump', now, delay + 0.3);
  }

  /**
   * Elbow flares out about the shoulder while forearm and hand turn back: the hand stays put.
   * dur 0 = a quick pop (a startle); otherwise a smooth swell over dur seconds.
   */
  private flareHip(now: number, amp = 3, delay = 0, dur = 0): void {
    const [d, shape] = dur ? [dur, 'bump' as const] : [0.5, 'hit' as const];
    this.pulse('poseL', amp, d, shape, now, delay);
    this.pulse('bendL', -1.2 * amp, d, shape, now, delay);
    this.pulse('wristL', 0.25 * amp, d, shape, now, delay);
  }

  private pulseSum(ch: Channel, now: number): number {
    let sum = 0;
    for (const q of this.pulses) {
      if (q.ch !== ch) continue;
      const u = (now - q.start) / q.dur;
      if (u <= 0 || u >= 1) continue;
      sum += q.amp * (q.shape === 'bump' ? Math.sin(Math.PI * u) ** 2 : u < 0.22 ? smooth01(u / 0.22) : 1 - smooth01((u - 0.22) / 0.78));
    }
    return sum;
  }

  private startBlink(at: number, close = 0.075, hold = 0.035, open = 0.14): void {
    const busy = this.blinks.some((b) => b.eye === 'both' && at < b.start + b.close + b.hold + b.open);
    if (busy && !this.pendingStyle) return;
    this.blinks.push({ start: at, close, hold, open, eye: 'both' });
    this.nextBlink = at + this.rng.range(2.2, 5.5);
  }

  private scheduleBlinks(now: number, m: FurinaStateSpec): void {
    if (now < this.nextBlink) return;
    const smiling = this.style.Eye_Smile > 0.5 || this.style.Eye_Squeeze > 0.5;
    if (!smiling || this.pendingStyle) {
      this.startBlink(now);
      if (this.rng.chance(m.id === 'shy' ? 0.4 : 0.18)) {
        this.blinks.push({ start: now + 0.3, close: 0.07, hold: 0.03, open: 0.13, eye: 'both' });
      }
    }
    this.nextBlink = now + this.rng.range(2.2, 5.5) * (m.id === 'shy' ? 0.6 : 1);
  }

  /** Closedness of [EyeL, EyeR] (0 open, 1 shut). */
  private blinkShut(now: number): [number, number] {
    let l = 0;
    let r = 0;
    this.blinks = this.blinks.filter((b) => now < b.start + b.close + b.hold + b.open + 0.05);
    for (const b of this.blinks) {
      const u = now - b.start;
      if (u < 0) continue;
      let c: number;
      if (u < b.close) c = (u / b.close) ** 2;
      else if (u < b.close + b.hold) c = 1;
      else if (u < b.close + b.hold + b.open) c = (1 - (u - b.close - b.hold) / b.open) ** 3;
      else c = 0;
      if (b.eye === 'L') {
        l = Math.max(l, c);
        r = Math.max(r, c * 0.16);
      } else {
        l = Math.max(l, c);
        r = Math.max(r, c);
      }
    }
    return [l, r];
  }

  private updateSpeech(now: number, dt: number, talking: boolean, m: FurinaStateSpec): void {
    let jawTarget = 0;
    const driven = this.mouthDrive?.() ?? null;
    if (driven) {
      // a voiced / timed line: the jaw follows the audio loudness, the shape follows the pinyin
      this.syllable = null;
      jawTarget = driven.open;
      this.vowelTarget = driven.vowel;
      this.jaw.tune(20, 0.9);
    } else if (talking && now >= this.pauseUntil) {
      this.jaw.tune(14, 0.95);
      if (!this.syllable || now >= this.syllable.start + this.syllable.dur) {
        this.startSyllable(now, m);
      }
    } else if (this.syllable && now >= this.syllable.start + this.syllable.dur) {
      this.syllable = null;
    }
    if (driven) {
      // jaw target already set
    } else if (this.syllable) {
      const u = (now - this.syllable.start) / this.syllable.dur;
      const env = u < 0.35 ? smooth01(u / 0.35) : 1 - smooth01((u - 0.35) / 0.65);
      jawTarget = this.syllable.peak * env;
    } else if (m.holdVowel) {
      jawTarget = m.holdVowel.open;
      this.vowelTarget = m.holdVowel.vowel;
    }
    this.jaw.target = jawTarget;
    this.jaw.step(dt);

    // Limited-animation lip sync: one mouth drawing at a time - the resting mouth, the half-open or
    // the open drawing of the current vowel - cut, never cross-faded, and held a few frames. The
    // jaw steps up one level at a time (closed -> half -> open) and may snap shut from open.
    const j = this.jaw.x;
    let level = this.mouthLevel;
    if (level === 0 && j > MOUTH_HALF_UP) level = 1;
    else if (level === 1 && j > MOUTH_OPEN_UP) level = 2;
    else if (level === 2 && j < MOUTH_HALF_DOWN) level = 0;
    else if (level === 2 && j < MOUTH_OPEN_DOWN) level = 1;
    else if (level === 1 && j < MOUTH_HALF_DOWN) level = 0;
    const restMouth = this.override?.mouth ?? m.mouth;
    const want = level === 0 ? restMouth : level === 1 ? HALF_OF[this.vowelTarget] : this.vowelTarget;
    if (want !== this.mouthShown && now - this.mouthSince >= MOUTH_HOLD) {
      this.mouthShown = want;
      this.mouthLevel = level;
      this.mouthSince = now;
    }
  }

  private startSyllable(now: number, m: FurinaStateSpec): void {
    let pick: Vowel = this.vowelTarget;
    for (let tries = 0; tries < 3 && pick === this.vowelTarget; tries++) {
      let r = this.rng.next();
      for (const v of VOWELS) {
        r -= VOWEL_WEIGHT[v];
        if (r <= 0) {
          pick = v;
          break;
        }
      }
    }
    this.vowelTarget = pick;
    const light = this.rng.chance(0.15);
    const dur = this.rng.range(0.13, 0.2);
    this.syllable = { start: now, dur, peak: (light ? 0.35 : VOWEL_OPEN[pick]) * this.rng.range(0.8, 1.0) };
    void m;
  }

  /** Body language on a spoken character: a nod and brow lift at phrase starts, small accents after. */
  private accent(now: number): void {
    const m = this.currentState;
    const armL = this.touchArms?.L ?? m.armL;
    this.syllablesSinceAccent++;
    if (this.phraseStart) {
      this.phraseStart = false;
      this.syllablesSinceAccent = 0;
      this.pulse('hy', -3, 0.42, 'bump', now);
      this.pulse('browL', 0.22, 0.5, 'bump', now);
      this.pulse('browR', 0.22, 0.5, 'bump', now);
      if (m.armR === 'open') this.pulse('bendR', 8, 0.5, 'bump', now); // offer the palm
      if (m.armR === 'point') this.pulse('bendR', 9, 0.3, 'hit', now); // wag the finger
      if (armL === 'hip' && this.rng.chance(0.5)) this.flareHip(now, 2.5, 0, 0.9);
      if (armL === 'chest') this.pulse('wristL', -4.5, 0.34, 'bump', now); // taps the chest: "I ..."
    } else if (this.syllablesSinceAccent >= 3 && this.rng.chance(0.3)) {
      if (armL === 'hip' && this.rng.chance(0.4)) this.pulse('wristL', -3, 0.7, 'bump', now);
      if (armL === 'chest' && this.rng.chance(0.5)) this.pulse('wristL', 4, 0.4, 'bump', now);
      this.syllablesSinceAccent = 0;
      const pickCh = this.rng.next();
      if (pickCh < 0.45) this.pulse('hy', -2.2, 0.35, 'bump', now);
      else if (pickCh < 0.75) this.pulse('hx', this.rng.range(-2.5, 2.5), 0.5, 'bump', now);
      else this.pulse('hz', this.rng.range(-2.5, 2.5), 0.6, 'bump', now);
      if (m.armR === 'point') this.pulse('bendR', 7, 0.26, 'hit', now);
      if (m.armR === 'open') this.pulse('bendR', 5, 0.4, 'bump', now);
    }
  }
}

function moveToward(v: number, target: number, maxStep: number): number {
  return v < target ? Math.min(target, v + maxStep) : Math.max(target, v - maxStep);
}
