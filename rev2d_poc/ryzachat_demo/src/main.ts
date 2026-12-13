import { Rig, buildRenderList, validateModel, type AnimationLayer, type Model } from '../../Rev2D/src/core/index.ts';
import { GlRenderer, type TextureSource } from '../../Rev2D/editor/src/gl/renderer.ts';
import type { CanvasColors } from '../../Rev2D/editor/src/overlay/theme.ts';
import { fitRect, screenToWorld, type Camera } from '../../Rev2D/editor/src/view/camera.ts';
import { FURINA_STATES, Performer, type FurinaStateSpec } from './performer.ts';
import { RyzaStageController } from './transitionEngine.ts';
import { parseLine, pickReplyForMessage, TOUCH_LINES, type Lang } from './lines.ts';

type EngineId = 'new' | 'old';
declare const __FURINA_TTS__: Record<Lang, boolean>;

interface StageEngine {
  gazeEnabled: boolean;
  transitionTo(stateId: string, now: number): unknown;
  buildFrame(now: number, dt: number): { animations: AnimationLayer[]; params: Record<string, number> };
  setSpeechState(speaking: boolean, charIndex: number, currentChar: string): void;
  setPointerNormalized(nx: number, ny: number): void;
  triggerWink(now: number): void;
}

const STAGE_COLORS: CanvasColors = {
  workspace: [16 / 255, 25 / 255, 45 / 255, 1],
  checkA: [22 / 255, 33 / 255, 58 / 255, 1],
  checkB: [18 / 255, 27 / 255, 49 / 255, 1],
  // cleared to transparent: the painted backdrop (#backdrop) shows through the canvas
  darkBackdrop: [0, 0, 0, 0],
  lightBackdrop: [232 / 255, 238 / 255, 248 / 255, 1],
};

type FramingMode = 'bust' | 'full';

async function loadTextures(models: Model[], directory = ''): Promise<Map<string, TextureSource>> {
  const map = new Map<string, TextureSource>();
  const entries = new Map<string, string>();
  for (const m of models) for (const tex of m.textures ?? []) entries.set(tex.id, tex.path);
  await Promise.all(
    [...entries].map(async ([id, file]) => {
      const resp = await fetch(`/model/${directory}${file}`);
      if (!resp.ok) throw new Error(`Failed to load texture ${file}`);
      const blob = await resp.blob();
      const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' });
      map.set(id, { bitmap });
    }),
  );
  return map;
}

async function loadModel(file: string): Promise<Model> {
  const raw = await (await fetch(`/model/${file}`)).json();
  const checked = validateModel(raw);
  if (!checked.model) {
    throw new Error(`${file}: ` + checked.diagnostics.map((d) => d.message).join('; '));
  }
  return checked.model;
}

/** Lip-sync timeline from /api/speech (server/speech.mjs). */
interface SpeechTimeline {
  audio: string | null;
  duration: number;
  fps: number;
  envelope: number[] | null;
  syllables: { t: number; vowel: string; open: number }[];
  chars: number[];
  error?: string;
}

async function main() {
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const stateRail = document.getElementById('state-rail') as HTMLElement;
  const statePill = document.getElementById('state-pill') as HTMLElement;
  const dialogueText = document.getElementById('dialogue-text') as HTMLElement;
  const modeToggle = document.getElementById('mode-toggle') as HTMLElement;
  const btnGaze = document.getElementById('btn-gaze') as HTMLButtonElement;
  const btnFraming = document.getElementById('btn-framing') as HTMLButtonElement;
  const btnWink = document.getElementById('btn-wink') as HTMLButtonElement;
  const btnVoice = document.getElementById('btn-voice') as HTMLButtonElement;
  const chatForm = document.getElementById('chat-form') as HTMLFormElement;
  const chatInput = document.getElementById('chat-input') as HTMLInputElement;
  const langToggle = document.getElementById('lang-toggle') as HTMLElement;
  const speakerEl = document.getElementById('speaker') as HTMLElement;
  const dialogueSub = document.getElementById('dialogue-sub') as HTMLElement;

  const [newModel, previousModel, oldModel] = await Promise.all([
    loadModel('v14/furina_dialogue_pro.r2d.json'),
    loadModel('furina_dialogue_pro.r2d.json'),
    loadModel('furina_dialogue_pro.v1.r2d.json'),
  ]);
  // Different crops can have the same id. Keep the original two models'
  // shared atlas separate from the rebuilt texture set.
  const [rebuilt, legacy] = await Promise.all([
    loadTextures([newModel], 'v14/'), loadTextures([previousModel, oldModel]),
  ]);

  const newRig = new Rig(newModel);
  const previousRig = new Rig(previousModel);
  const previousPlayer = previousRig.player();
  const oldRig = new Rig(oldModel);
  const stages: Record<EngineId, { rig: Rig; player: ReturnType<Rig['player']>; engine: StageEngine }> = {
    new: { rig: newRig, player: newRig.player(), engine: new Performer(newRig) },
    old: { rig: oldRig, player: oldRig.player(), engine: new RyzaStageController(oldRig) },
  };
  let active: EngineId | 'previous' = 'new';
  const textureSet = () => active === 'new' ? rebuilt : legacy;
  let textureVersion = 0;
  const engines = () => Object.values(stages).map((s) => s.engine);

  // Create the context with alpha first: GlRenderer then reuses it (it asks for an opaque one).
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false, preserveDrawingBuffer: false });
  if (gl) {
    // the renderer clears the workspace opaque; keep every clear transparent instead
    const clear = gl.clearColor.bind(gl);
    gl.clearColor = (r: number, g: number, b: number) => clear(r * 0, g * 0, b * 0, 0);
  }
  const backdrop = document.getElementById('backdrop') as HTMLElement;

  const renderer = new GlRenderer(canvas, () => {
    renderer.setTextures(textureSet(), ++textureVersion);
  });
  renderer.setTextures(textureSet(), ++textureVersion);

  let framing: FramingMode = 'bust';
  let clock = 0;
  let lastTs = performance.now();

  // ---- Speech: one timeline drives the voice, the typewriter, the body accents and the mouth
  const performer = stages.new.engine as Performer;
  const lineCursor = new Map<string, number>();
  // Remember the text language, never opt a visitor into synthesis.
  let voiceOn = false;
  let lang: Lang = 'zh';
  try {
    if (localStorage.getItem('furina.lang') === 'ja') lang = 'ja';
  } catch {
    /* storage blocked: default */
  }
  let audioCtx: AudioContext | null = null;
  let lineToken = 0;
  let line: {
    tl: SpeechTimeline;
    chars: string[];
    start: number;
    src: AudioBufferSourceNode | null;
    shown: number;
    /** expression cues still to come (character index -> expression) */
    emotes: { at: number; name: string }[];
  } | null = null;

  /** Audio may only start from a user gesture: unlock the context on the first press. */
  const unlockAudio = () => {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
  };

  /**
   * Voice + timeline for a line. A line that is not voiced yet waits at most maxWaitMs for TTS
   * (the server keeps going and caches it for next time), then plays text-timed instead.
   */
  async function fetchSpeech(text: string, mood: string, maxWaitMs = 2500): Promise<SpeechTimeline> {
    const ask = (voice: boolean, ms: number) =>
      fetch('/api/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, mood, voice, lang }),
        signal: AbortSignal.timeout(ms),
      }).then((r) => {
        if (!r.ok) throw new Error('Speech endpoint unavailable');
        return r.json() as Promise<SpeechTimeline>;
      });
    if (voiceOn) {
      try {
        const late = new Promise<null>((r) => setTimeout(() => r(null), maxWaitMs));
        const tl = await Promise.race([ask(true, 60000), late]);
        if (tl) {
          if (tl.error) console.warn('speech fell back to text timing:', tl.error);
          return tl;
        }
      } catch (e) {
        console.warn('speech request failed, text timing instead', e);
      }
    }
    try {
      return await ask(false, 5000);
    } catch {
      // Keep the demo responsive even if the local speech middleware stops.
      const chars = [...text].map((_, i) => i * 0.14);
      return { audio: null, duration: chars.length * 0.14 + 0.15, fps: 60, envelope: null, chars,
        syllables: chars.map(t => ({ t, vowel: 'Mouth_A', open: 0.65 })) };
    }
  }

  function lineTime(): number {
    if (!line) return 0;
    return line.src && audioCtx ? audioCtx.currentTime - line.start : performance.now() / 1000 - line.start;
  }

  function mouthAt(): { open: number; vowel: string } | null {
    if (!line) return null;
    const t = lineTime();
    const { tl } = line;
    // the shape leads the sound slightly, as the lips do
    let syl = tl.syllables[0];
    for (const s of tl.syllables) if (s.t <= t + 0.04) syl = s;
    if (!syl) return null;
    let open = 0;
    if (tl.envelope && line.src) {
      const f = Math.floor(t * tl.fps);
      const e = f >= 0 && f < tl.envelope.length ? tl.envelope[f] : 0;
      open = Math.min(1, e * (0.6 + 0.45 * syl.open));
    } else {
      for (const s of tl.syllables) {
        const u = (t - s.t) / 0.17;
        if (u > 0 && u < 1) open = Math.max(open, s.open * Math.sin(Math.PI * u) ** 0.8);
      }
    }
    return { open, vowel: syl.vowel };
  }

  function stopSpeech() {
    lineToken++;
    if (line?.src) {
      try {
        line.src.stop();
      } catch {
        /* already stopped */
      }
    }
    line = null;
    performer.setMouthDrive(null);
    for (const e of engines()) e.setSpeechState(false, 0, '');
  }

  /** Translation shown under a Japanese line (the Chinese original, tags removed). */
  function showSub(sub: string | undefined) {
    const t = lang === 'ja' && sub ? parseLine(sub).text : '';
    dialogueSub.textContent = t;
    dialogueSub.hidden = !t;
  }

  async function playLine(text: string, tl: SpeechTimeline, token: number, emotes: { at: number; name: string }[] = [], sub?: string) {
    let src: AudioBufferSourceNode | null = null;
    let start = performance.now() / 1000 + 0.05;
    if (tl.audio && voiceOn) {
      try {
        unlockAudio();
        const buf = await (await fetch(tl.audio)).arrayBuffer();
        const decoded = await audioCtx!.decodeAudioData(buf);
        if (token !== lineToken) return;
        if (!voiceOn) throw new Error('Playback disabled');
        src = audioCtx!.createBufferSource();
        src.buffer = decoded;
        src.connect(audioCtx!.destination);
        start = audioCtx!.currentTime + 0.05;
        src.start(start);
      } catch (e) {
        console.warn('voice playback failed, text timing instead', e);
        src = null;
      }
    }
    if (token !== lineToken) return;
    dialogueText.textContent = '';
    showSub(sub);
    line = { tl: src ? tl : { ...tl, envelope: null }, chars: [...text], start, src, shown: 0, emotes: [...emotes] };
    performer.setMouthDrive(mouthAt);
    fireEmotes();
  }

  async function speakLine(raw: string, mood: string, sub?: string) {
    stopSpeech();
    const token = lineToken;
    const { text, emotes } = parseLine(raw);
    const tl = await fetchSpeech(text, mood);
    if (token === lineToken) await playLine(text, tl, token, emotes, sub);
  }

  /** The face changes where the line says so, as the typewriter reaches the cue. */
  function fireEmotes() {
    if (!line) return;
    while (line.emotes.length && line.emotes[0].at <= line.shown) {
      const cue = line.emotes.shift()!;
      // a cue holds until the next one; the last one until the line is over (and a beat after)
      performer.emote(cue.name, clock, line.emotes.length ? 8 : Math.max(2, line.tl.duration - lineTime() + 1.2));
    }
  }

  /** Per frame: reveal the text in step with the voice and end the line. */
  function updateLine() {
    if (!line) return;
    const t = lineTime();
    while (line.shown < line.chars.length && (line.tl.chars[line.shown] ?? Infinity) <= t) {
      line.shown++;
      fireEmotes();
      dialogueText.textContent = line.chars.slice(0, line.shown).join('');
      const ch = line.chars[line.shown - 1];
      for (const e of engines()) e.setSpeechState(true, line.shown, ch);
    }
    if (t > line.tl.duration + 0.15) {
      dialogueText.textContent = line.chars.join('');
      line = null;
      performer.setMouthDrive(null);
      for (const e of engines()) e.setSpeechState(false, 0, '');
    }
  }

  function updateActiveButtons(activeId: string) {
    for (const btn of stateRail.querySelectorAll<HTMLButtonElement>('.state-btn')) {
      btn.classList.toggle('active', btn.dataset.state === activeId);
    }
  }

  let currentSpec = FURINA_STATES[0];

  function selectState(spec: FurinaStateSpec, withLine = true) {
    for (const e of engines()) e.transitionTo(spec.id, clock);
    currentSpec = spec;
    statePill.textContent = spec.label;
    updateActiveButtons(spec.id);
    if (withLine) {
      const idx = lineCursor.get(spec.id) ?? 0;
      const lines = lang === 'ja' ? spec.sampleLinesJa : spec.sampleLines;
      const line = lines[idx % lines.length];
      lineCursor.set(spec.id, idx + 1);
      void speakLine(line, spec.id, spec.sampleLines[idx % spec.sampleLines.length]);
    }
  }

  function updateVoiceButton() {
    btnVoice.disabled = !__FURINA_TTS__[lang];
    btnVoice.classList.toggle('active', voiceOn);
    btnVoice.setAttribute('aria-pressed', String(voiceOn));
    btnVoice.textContent = btnVoice.disabled ? '文本口型' : voiceOn ? '语音开' : '语音关';
    const provider = lang === 'zh' ? 'Gemini TTS' : 'GPT-SoVITS';
    btnVoice.title = btnVoice.disabled
      ? '未配置' + provider + '，仍可切换台词和口型。启用方法见 README。'
      : voiceOn ? '关闭配音' : '开启后将台词发送到 ' + provider + (lang === 'zh' ? '，可能产生费用' : '');
  }

  /** Speaker name, button state and the resting line in the current language. */
  function applyLang() {
    voiceOn = false;
    updateVoiceButton();
    for (const b of langToggle.querySelectorAll<HTMLButtonElement>('button[data-lang]')) b.classList.toggle('active', b.dataset.lang === lang);
    speakerEl.textContent = lang === 'ja' ? 'フリーナ' : '芙宁娜';
    document.documentElement.lang = lang === 'ja' ? 'ja' : 'zh-CN';
    chatInput.placeholder =
      lang === 'ja'
        ? 'フリーナに話しかけてみよう…（中文也可以：你好 / 夸夸你 / 吃蛋糕 / 吓你一跳）'
        : '和芙宁娜说点什么…（如：你好 / 夸夸你 / 吃蛋糕 / 吓你一跳）';
  }
  applyLang();
  if (lang === 'ja') {
    dialogueText.textContent = parseLine(FURINA_STATES[0].sampleLinesJa[0]).text;
    showSub(FURINA_STATES[0].sampleLines[0]);
  }

  langToggle.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-lang]') as HTMLButtonElement | null;
    if (!btn || btn.dataset.lang === lang) return;
    lang = btn.dataset.lang as Lang;
    try {
      localStorage.setItem('furina.lang', lang);
    } catch {
      /* storage blocked: this visit only */
    }
    applyLang();
    // say the current mood's line again in the new language
    selectState(currentSpec, true);
  });

  // Build right-side state rail
  for (const spec of FURINA_STATES) {
    const btn = document.createElement('button');
    btn.className = 'state-btn' + (spec.id === 'idle' ? ' active' : '');
    btn.dataset.state = spec.id;
    btn.textContent = spec.label;
    btn.addEventListener('click', () => selectState(spec, true));
    stateRail.appendChild(btn);
  }

  // New / old engine toggle (A/B against the original clip-based controller)
  modeToggle.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-mode]') as HTMLButtonElement | null;
    if (!btn) return;
    const before = textureSet();
    active = btn.dataset.mode as EngineId | 'previous';
    if (textureSet() !== before) renderer.setTextures(textureSet(), ++textureVersion);
    for (const b of modeToggle.querySelectorAll('button')) {
      b.classList.toggle('active', b === btn);
    }
  });

  // Gaze toggle
  let gazeOn = true;
  btnGaze.addEventListener('click', () => {
    gazeOn = !gazeOn;
    for (const e of engines()) e.gazeEnabled = gazeOn;
    btnGaze.classList.toggle('active', gazeOn);
  });

  // Bust / Full-body camera toggle
  btnFraming.addEventListener('click', () => {
    framing = framing === 'bust' ? 'full' : 'bust';
    btnFraming.textContent = framing === 'bust' ? '全身' : '半身';
    btnFraming.classList.toggle('active', framing === 'full');
  });

  // Wink button
  btnWink.addEventListener('click', () => {
    for (const e of engines()) e.triggerWink(clock);
  });

  // Pointer tracking for real-time eye & head follow
  window.addEventListener('pointermove', (e) => {
    const nx = (e.clientX / window.innerWidth) * 2 - 1;
    const ny = -((e.clientY / window.innerHeight) * 2 - 1);
    for (const en of engines()) en.setPointerNormalized(nx, ny);
  });
  document.documentElement.addEventListener('pointerleave', () => {
    for (const en of engines()) en.setPointerNormalized(0, 0);
  });

  // Touch: pat the head, poke the face or the body (hit-tested in model space)
  function touchKind(mx: number, my: number): 'head' | 'face' | 'body' | null {
    if (mx > 305 && mx < 455 && my > 230 && my < 345) return 'face';
    if (mx > 240 && mx < 520 && my > 20 && my < 300) return 'head';
    if (mx > 200 && mx < 560 && my > 345 && my < 760) return 'body';
    return null;
  }
  let patting = false;
  let lastPat = 0;
  function touchAt(sx: number, sy: number, fromStroke: boolean) {
    if (!cam || active === 'old') return;
    const [mx, my] = screenToWorld(cam, { width: window.innerWidth, height: window.innerHeight }, sx, sy);
    const kind = touchKind(mx, my);
    if (!kind) return;
    if (fromStroke && (kind !== 'head' || clock - lastPat < 0.45)) return;
    lastPat = clock;
    const level = performer.touch(kind, clock, mx < 378 ? -1 : 1, fromStroke);
    if (fromStroke) return;
    patting = kind === 'head';
    // the line follows the escalation: first touch, second, then the third and beyond
    const set = TOUCH_LINES[kind];
    const n = Math.min(level, set.lines.length) - 1;
    void speakLine(lang === 'ja' ? set.ja[n] : set.lines[n], set.mood, set.lines[n]);
  }
  canvas.addEventListener('pointerdown', (e) => touchAt(e.clientX, e.clientY, false));
  canvas.addEventListener('pointermove', (e) => {
    if (patting && e.buttons) touchAt(e.clientX, e.clientY, true);
  });
  window.addEventListener('pointerup', () => (patting = false));

  // Voice toggle
  btnVoice.addEventListener('click', () => {
    if (btnVoice.disabled) return;
    voiceOn = !voiceOn;
    updateVoiceButton();
    if (voiceOn) unlockAudio();
    if (!voiceOn && line?.src) {
      const elapsed = lineTime();
      line.src.stop();
      line.src = null;
      line.start = performance.now() / 1000 - elapsed;
    }
  });

  // Simulated RyzaChat turn: think while the reply is voiced, then change mood and speak
  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    stopSpeech();
    const token = lineToken;

    const thinkSpec = FURINA_STATES.find((s) => s.id === 'think')!;
    selectState(thinkSpec, false);
    dialogueText.textContent = '……';
    showSub(undefined);

    const reply = pickReplyForMessage(text);
    const spoken = parseLine(lang === 'ja' ? reply.ja : reply.text);
    // she keeps thinking while a new reply is voiced (up to 14 s)
    const [tl] = await Promise.all([fetchSpeech(spoken.text, reply.voice, 14000), new Promise((r) => setTimeout(r, 1050))]);
    if (token !== lineToken) return;
    const targetSpec = FURINA_STATES.find((s) => s.id === reply.stateId) ?? FURINA_STATES[1];
    selectState(targetSpec, false);
    await playLine(spoken.text, tl, token, spoken.emotes, reply.text);
  });

  // Smooth camera interpolation between Bust (RyzaChat framing) and Full-body
  let cam: Camera | null = null;
  function targetCamera(w: number, h: number): Camera {
    if (framing === 'bust') {
      // Half-body RyzaChat portrait framing (head + torso + arms, sitting cleanly above dialogue box)
      return fitRect([75, 18, 620, 820], { width: w, height: h }, 12);
    }
    return fitRect([70, 10, 620, 1320], { width: w, height: h }, 24);
  }

  const hidden = new Set<string>();
  let lastHeadX = 0;
  let bgScale = 1.1;

  function frame(ts: number) {
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    clock += dt;

    const vp = { width: window.innerWidth, height: window.innerHeight };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const goal = targetCamera(vp.width, vp.height);
    if (!cam) {
      cam = goal;
    } else {
      const k = 1 - Math.exp(-dt * 10);
      cam = {
        cx: cam.cx + (goal.cx - cam.cx) * k,
        cy: cam.cy + (goal.cy - cam.cy) * k,
        zoom: cam.zoom + (goal.zoom - cam.zoom) * k,
      };
    }

    updateLine();

    // Backdrop parallax: follows the camera at a fraction and leans against the head turn.
    {
      bgScale += ((framing === 'bust' ? 1.1 : 1.02) - bgScale) * (1 - Math.exp(-dt * 6));
      const tx = -(cam.cx - 378) * 0.04 - lastHeadX * 0.5;
      const ty = -(cam.cy - 420) * 0.03;
      backdrop.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${bgScale.toFixed(4)})`;
    }

    // Both engines keep running so a switch shows each one mid-performance.
    let list: ReturnType<typeof buildRenderList> | null = null;
    for (const [id, s] of Object.entries(stages) as [EngineId, (typeof stages)[EngineId]][]) {
      const { animations, params } = s.engine.buildFrame(clock, dt);
      const frame = { time: clock, animations, params, physics: true };
      const pose = s.player.update(frame);
      if (id === 'new') {
        // Drive both hair versions from exactly the same performance, keeping
        // the two simulations warm while the user switches back and forth.
        const previousPose = previousPlayer.update(frame);
        if (active === 'previous') {
          lastHeadX = previousPose.params.AngleX ?? 0;
          list = buildRenderList(previousRig, previousPose, { background: '#10192d' });
        }
      }
      if (id === active) lastHeadX = pose.params.AngleX ?? 0;
      if (id === active) list = buildRenderList(s.rig, pose, { background: '#10192d' });
    }

    renderer.render({
      list: list!,
      camera: cam,
      viewport: vp,
      dpr,
      background: 'dark',
      hidden,
      colors: STAGE_COLORS,
    });

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

main().catch((err) => {
  console.error(err);
  const el = document.getElementById('dialogue-text');
  if (el) el.textContent = `加载失败：${err instanceof Error ? err.message : String(err)}`;
});
