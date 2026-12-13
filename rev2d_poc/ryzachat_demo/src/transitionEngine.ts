import type { AnimationLayer, Rig } from '../../Rev2D/src/core/index.ts';
import { evaluateParams, resolveInputs } from '../../Rev2D/src/core/rig/sampling.ts';

export type ArmLKind = 'idle' | 'hip' | 'chest';
export type ArmRKind = 'idle' | 'open' | 'point' | 'think';
export type TransitionMode = 'motion-masked' | 'hard-cut';

export interface FurinaStateSpec {
  id: string;
  label: string;
  anim: string;
  armL: ArmLKind;
  armR: ArmRKind;
  /** Entry angle offset (deg) for PoseLSwing / PoseRSwing so incoming arm matches motion direction. */
  entryPoseL: number;
  entryPoseR: number;
  /** Idle arm whip direction when transitioning to/from this pose. */
  whipIdleL: { swing: number; elbow: number };
  whipIdleR: { swing: number; elbow: number };
  /** Extra torso/head anticipation pulse on state entry. */
  impulse: { bodyX: number; angleZ: number; angleY: number; breath: number };
  sampleLines: string[];
}

export const FURINA_STATES: FurinaStateSpec[] = [
  {
    id: 'idle',
    label: '待机',
    anim: 'idle',
    armL: 'idle',
    armR: 'idle',
    entryPoseL: 0,
    entryPoseR: 0,
    whipIdleL: { swing: 0, elbow: 0 },
    whipIdleR: { swing: 0, elbow: 0 },
    impulse: { bodyX: 0, angleZ: 0, angleY: 0, breath: 0.2 },
    sampleLines: [
      '哼哼，既然来到我的舞台，就别移开视线哦。',
      '怎么，站着发呆？是在构思下一幕的剧本吗？',
    ],
  },
  {
    id: 'welcome',
    label: '迎宾',
    anim: 'welcome_present',
    armL: 'hip',
    armR: 'open',
    entryPoseL: -13,
    entryPoseR: 18,
    whipIdleL: { swing: 15, elbow: -34 },
    whipIdleR: { swing: -18, elbow: -20 },
    impulse: { bodyX: 2.2, angleZ: 4.5, angleY: 4, breath: 0.45 },
    sampleLines: [
      '欢迎光临！今天也是完美无瑕的演出日，请随意入座吧！',
      '哎呀，你来得正好——这场下午茶的主角可算到齐了！',
    ],
  },
  {
    id: 'smug',
    label: '得意',
    anim: 'smug_lecture',
    armL: 'hip',
    armR: 'point',
    entryPoseL: -12,
    entryPoseR: 16,
    whipIdleL: { swing: 15, elbow: -34 },
    whipIdleR: { swing: -20, elbow: -24 },
    impulse: { bodyX: -1.8, angleZ: -5.5, angleY: 5.5, breath: 0.4 },
    sampleLines: [
      '哼哼，听好了！这可是水神大人亲自总结出的必胜法则！',
      '我就知道你会佩服得五体投地——掌声不用太客气哦！',
    ],
  },
  {
    id: 'think',
    label: '思考',
    anim: 'ai_thinking',
    armL: 'idle',
    armR: 'think',
    entryPoseL: 0,
    entryPoseR: 15,
    whipIdleL: { swing: 0, elbow: 0 },
    whipIdleR: { swing: -15, elbow: -28 },
    impulse: { bodyX: -1.2, angleZ: 4.5, angleY: 3.5, breath: 0.3 },
    sampleLines: [
      '嗯……这个问题嘛，让我想想怎么回答才足够有戏剧张力……',
      '稍等片刻，绝妙的点子正在脑海里排练呢……',
    ],
  },
  {
    id: 'shy',
    label: '害羞',
    anim: 'shy_flustered',
    armL: 'chest',
    armR: 'idle',
    entryPoseL: -15,
    entryPoseR: 0,
    whipIdleL: { swing: 12, elbow: -40 },
    whipIdleR: { swing: 0, elbow: 0 },
    impulse: { bodyX: -2.0, angleZ: -4.0, angleY: -5.0, breath: 0.55 },
    sampleLines: [
      '唔、突然这么直白地夸我……就算是我也会稍微有点不好意思的啦！',
      '笨、笨蛋，别盯着看那么久啊！小蛋糕分你一半就是了……',
    ],
  },
  {
    id: 'surprised',
    label: '惊讶',
    anim: 'surprised',
    armL: 'chest',
    armR: 'open',
    entryPoseL: -16,
    entryPoseR: 19,
    whipIdleL: { swing: 14, elbow: -40 },
    whipIdleR: { swing: -20, elbow: -22 },
    impulse: { bodyX: -3.2, angleZ: -6.5, angleY: 9.0, breath: 0.85 },
    sampleLines: [
      '诶？！等等等一下——这个剧情展开完全不在剧本里啊！',
      '哇啊！别突然从背后冒出来吓人啦，礼帽都要掉下来了！',
    ],
  },
];

export const STATE_BY_ID = new Map(FURINA_STATES.map((s) => [s.id, s]));

const ARM_L_PARAM: Record<ArmLKind, string> = {
  idle: 'PoseL_Idle',
  hip: 'PoseL_Hip',
  chest: 'PoseL_Chest',
};

const ARM_R_PARAM: Record<ArmRKind, string> = {
  idle: 'PoseR_Idle',
  open: 'PoseR_Open',
  point: 'PoseR_Point',
  think: 'PoseR_Think',
};

const MOUTH_PARAMS = [
  'Mouth_Default',
  'Mouth_A',
  'Mouth_I',
  'Mouth_U',
  'Mouth_E',
  'Mouth_O',
  'Mouth_Smug',
  'Mouth_Pout',
] as const;

type MouthParam = (typeof MOUTH_PARAMS)[number];

const VOWEL_CYCLE: MouthParam[] = [
  'Mouth_A',
  'Mouth_E',
  'Mouth_I',
  'Mouth_O',
  'Mouth_U',
  'Mouth_A',
  'Mouth_I',
  'Mouth_E',
];

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function easeInQuad(t: number): number {
  return t * t;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutBack(t: number, s = 1.75): number {
  const u = t - 1;
  return 1 + (s + 1) * u * u * u + s * u * u;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

interface ActiveTransition {
  from: FurinaStateSpec;
  to: FurinaStateSpec;
  startTime: number;
  duration: number;
  fromStart: number;
  toStart: number;
}

export class RyzaStageController {
  mode: TransitionMode = 'motion-masked';
  gazeEnabled = true;

  currentState: FurinaStateSpec = FURINA_STATES[0];
  private currentStart = 0;
  private transition: ActiveTransition | null = null;
  private winkStart: number | null = null;

  // Smoothed cursor look target in [-1, 1]
  private pointerTargetX = 0;
  private pointerTargetY = 0;
  private pointerX = 0;
  private pointerY = 0;

  // Live dialogue typewriter + real-time AIUEO lip-sync
  private speaking = false;
  private activeVowel: MouthParam | null = null;
  private speechPhase = 0;

  private readonly scratchParams: Float64Array;

  constructor(private readonly rig: Rig) {
    this.scratchParams = new Float64Array(rig.compiled.params.ids.length);
  }

  setPointerNormalized(nx: number, ny: number): void {
    this.pointerTargetX = Math.max(-1, Math.min(1, nx));
    this.pointerTargetY = Math.max(-1, Math.min(1, ny));
  }

  triggerWink(now: number): void {
    this.winkStart = now;
  }

  setSpeechState(speaking: boolean, charIndex: number, currentChar: string): void {
    this.speaking = speaking;
    if (!speaking) {
      this.activeVowel = null;
      return;
    }
    if (/[，。！？、…\s,.!?—~]/.test(currentChar)) {
      this.activeVowel = 'Mouth_Default';
      return;
    }
    // Deterministic vowel variety driven by character code + cadence
    const code = currentChar.charCodeAt(0) || charIndex;
    this.activeVowel = VOWEL_CYCLE[(code + charIndex) % VOWEL_CYCLE.length];
  }

  transitionTo(stateId: string, now: number): FurinaStateSpec {
    const next = STATE_BY_ID.get(stateId) ?? FURINA_STATES[0];
    if (next.id === this.currentState.id && !this.transition) {
      return next;
    }

    if (this.mode === 'hard-cut') {
      this.currentState = next;
      this.currentStart = now;
      this.transition = null;
      return next;
    }

    const from = this.currentState;
    const fromStart = this.currentStart;
    this.currentState = next;
    this.currentStart = now;
    this.transition = {
      from,
      to: next,
      startTime: now,
      duration: 0.36,
      fromStart,
      toStart: now,
    };
    return next;
  }

  buildFrame(now: number, dt: number): { animations: AnimationLayer[]; params: Record<string, number> } {
    // Exponential smoothing for pointer gaze
    const followRate = 1 - Math.exp(-dt * 9.5);
    const tx = this.gazeEnabled ? this.pointerTargetX : 0;
    const ty = this.gazeEnabled ? this.pointerTargetY : 0;
    this.pointerX += (tx - this.pointerX) * followRate;
    this.pointerY += (ty - this.pointerY) * followRate;

    // 1. Base animation layers (cross-fade if transitioning)
    const animations: AnimationLayer[] = [];
    let trProgress = 1;
    let activeTr: ActiveTransition | null = null;

    if (this.transition) {
      const p = (now - this.transition.startTime) / this.transition.duration;
      if (p >= 1) {
        this.transition = null;
      } else {
        trProgress = clamp01(p);
        activeTr = this.transition;
      }
    }

    if (activeTr) {
      const w = easeInOutCubic(trProgress);
      // Exact sequential cross-fade in Rev2D (p += w*(v-p)): base layer weight=1, incoming weight=w
      animations.push({ id: activeTr.from.anim, weight: 1, start: activeTr.fromStart });
      animations.push({ id: activeTr.to.anim, weight: w, start: activeTr.toStart });
    } else {
      animations.push({ id: this.currentState.anim, weight: 1, start: this.currentStart });
    }

    // Optional one-shot wink overlay
    if (this.winkStart !== null) {
      if (now - this.winkStart > 1.25) {
        this.winkStart = null;
      } else {
        animations.push({ id: 'wink', mode: 'add', start: this.winkStart, hold: false });
      }
    }

    // 2. Sample blended base parameters so gaze/whip/lipsync compose cleanly on top!
    const c = this.rig.compiled;
    const inputs = resolveInputs(c, { time: now, animations, physics: false });
    evaluateParams(c, inputs, now, this.scratchParams, null);

    const getBase = (id: string): number => {
      const idx = c.params.index.get(id);
      return idx === undefined ? 0 : this.scratchParams[idx];
    };

    const params: Record<string, number> = {};

    // 3. Motion-Masked Transition: sharpened 85ms arm cross-dissolve + whip + outBack overshoot!
    if (activeTr) {
      const p = trProgress;
      const { from, to } = activeTr;

      // Fast cross-dissolve strictly inside the peak-velocity window [0.24, 0.48]
      const swapAlpha = smoothstep(0.24, 0.48, p);

      // Left arm transition
      if (from.armL !== to.armL) {
        for (const k of ['idle', 'hip', 'chest'] as ArmLKind[]) {
          const pname = ARM_L_PARAM[k];
          if (k === from.armL) params[pname] = 1 - swapAlpha;
          else if (k === to.armL) params[pname] = swapAlpha;
          else params[pname] = 0;
        }

        if (from.armL === 'idle') {
          // Idle -> Hip/Chest: whip idle arm inward before handoff, incoming pose arm snaps in with outBack!
          const whipT = easeInQuad(clamp01(p / 0.48));
          params['ArmLSwing'] = getBase('ArmLSwing') + to.whipIdleL.swing * whipT;
          params['ElbowLBend'] = getBase('ElbowLBend') + to.whipIdleL.elbow * whipT;
          const arriveT = clamp01((p - 0.24) / 0.76);
          const settle = 1 - easeOutBack(arriveT, 1.85);
          params['PoseLSwing'] = getBase('PoseLSwing') + to.entryPoseL * settle;
        } else if (to.armL === 'idle') {
          // Hip/Chest -> Idle: pose arm drops out, idle arm catches momentum & settles with outBack!
          const exitT = easeInQuad(clamp01(p / 0.45));
          params['PoseLSwing'] = getBase('PoseLSwing') + from.entryPoseL * exitT;
          const catchT = clamp01((p - 0.26) / 0.74);
          const settle = 1 - easeOutBack(catchT, 1.5);
          params['ArmLSwing'] = getBase('ArmLSwing') + from.whipIdleL.swing * settle;
          params['ElbowLBend'] = getBase('ElbowLBend') + from.whipIdleL.elbow * settle;
        } else {
          // Hip <-> Chest direct pose swap: compact snap + outBack bounce!
          const arriveT = clamp01((p - 0.24) / 0.76);
          const settle = 1 - easeOutBack(arriveT, 2.0);
          params['PoseLSwing'] = getBase('PoseLSwing') + (to.entryPoseL * 0.65) * settle;
        }
      }

      // Right arm transition
      if (from.armR !== to.armR) {
        for (const k of ['idle', 'open', 'point', 'think'] as ArmRKind[]) {
          const pname = ARM_R_PARAM[k];
          if (k === from.armR) params[pname] = 1 - swapAlpha;
          else if (k === to.armR) params[pname] = swapAlpha;
          else params[pname] = 0;
        }

        if (from.armR === 'idle') {
          const whipT = easeInQuad(clamp01(p / 0.48));
          params['ArmRSwing'] = getBase('ArmRSwing') + to.whipIdleR.swing * whipT;
          params['ElbowRBend'] = getBase('ElbowRBend') + to.whipIdleR.elbow * whipT;
          const arriveT = clamp01((p - 0.24) / 0.76);
          const settle = 1 - easeOutBack(arriveT, 1.85);
          params['PoseRSwing'] = getBase('PoseRSwing') + to.entryPoseR * settle;
        } else if (to.armR === 'idle') {
          const exitT = easeInQuad(clamp01(p / 0.45));
          params['PoseRSwing'] = getBase('PoseRSwing') + from.entryPoseR * exitT;
          const catchT = clamp01((p - 0.26) / 0.74);
          const settle = 1 - easeOutBack(catchT, 1.5);
          params['ArmRSwing'] = getBase('ArmRSwing') + from.whipIdleR.swing * settle;
          params['ElbowRBend'] = getBase('ElbowRBend') + from.whipIdleR.elbow * settle;
        } else {
          // Open <-> Point <-> Think: lively gesture flick + outBack!
          const arriveT = clamp01((p - 0.22) / 0.78);
          const settle = 1 - easeOutBack(arriveT, 2.1);
          params['PoseRSwing'] = getBase('PoseRSwing') + (to.entryPoseR * 0.55) * settle;
        }
      }

      // Anticipation + kinetic body/head pulse (drives continuous 60Hz hair & swallowtail physics!)
      const bell = Math.sin(p * Math.PI);
      const anti = p < 0.3 ? -Math.sin((p / 0.3) * Math.PI) * 0.45 : bell;
      params['BodyAngleX'] = getBase('BodyAngleX') + to.impulse.bodyX * anti;
      params['AngleZ'] = getBase('AngleZ') + to.impulse.angleZ * anti;
      params['AngleY'] = getBase('AngleY') + to.impulse.angleY * bell;
      params['Breath'] = clamp01(getBase('Breath') + to.impulse.breath * bell);
    }

    // 4. Live Speech Lip-Sync + subtle talking nod cadence
    let talkNodY = 0;
    let talkNodZ = 0;
    if (this.speaking && this.activeVowel) {
      this.speechPhase += dt * 11.5;
      talkNodY = Math.sin(this.speechPhase) * 2.2;
      talkNodZ = Math.cos(this.speechPhase * 0.5) * 1.4;
      for (const mp of MOUTH_PARAMS) {
        params[mp] = mp === this.activeVowel ? 1 : 0;
      }
    }

    // 5. Real-time Pointer Gaze & Subtle Head Follow (eye-led, gently clamped so anim + gaze never over-turn!)
    const clampRange = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
    const softX = Math.tanh(this.pointerX * 1.15);
    const softY = Math.tanh(this.pointerY * 1.15);
    const gazeHeadX = softX * 9.0;
    const gazeHeadY = softY * 6.0;
    const gazeEyeX = softX * 0.72;
    const gazeEyeY = softY * 0.55;

    if (Math.abs(this.pointerX) > 1e-4 || Math.abs(this.pointerY) > 1e-4 || talkNodY !== 0) {
      params['AngleX'] = clampRange((params['AngleX'] ?? getBase('AngleX')) + gazeHeadX, -22, 22);
      params['AngleY'] = clampRange((params['AngleY'] ?? getBase('AngleY')) + gazeHeadY + talkNodY, -18, 18);
      params['AngleZ'] = clampRange((params['AngleZ'] ?? getBase('AngleZ')) + talkNodZ, -20, 20);
      params['EyeBallX'] = clampRange((params['EyeBallX'] ?? getBase('EyeBallX')) + gazeEyeX, -1, 1);
      params['EyeBallY'] = clampRange((params['EyeBallY'] ?? getBase('EyeBallY')) + gazeEyeY, -1, 1);
    }

    return { animations, params };
  }
}
