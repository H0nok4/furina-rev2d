/**
 * Voiced lines for the demo: Gemini TTS -> WAV (cached on disk) + a lip-sync timeline.
 *
 * Runs in Node only (dev-server middleware and tools/pregen_voice.mjs), so the API key never
 * reaches the page. The timeline is
 *   envelope   jaw opening per frame (FPS) from the audio loudness, 0..1
 *   syllables  one per spoken character: time, pinyin nucleus -> mouth shape, openness
 *   chars      time each character of the text should appear (typewriter in sync with the voice)
 * Without audio (TTS off or failing) the same timeline is synthesised from the text alone.
 *
 * lang 'ja': the Japanese voice comes from the local GPT-SoVITS server (gsv.mjs) instead, cached
 * under voiceDir/ja; syllables are then morae (ja.mjs), several per kanji.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pinyin } from 'pinyin-pro';
import { GSV, gsvRequest, gsvSynth, parseWav } from './gsv.mjs';
import { jaUnitsFallback, jaUnitsFor } from './ja.mjs';

/** Pre-generated lines use the more expressive Pro voice; lines made on the fly use Flash (faster). */
export const TTS_MODEL = 'gemini-2.5-pro-preview-tts';
export const TTS_MODEL_LIVE = 'gemini-2.5-flash-preview-tts';
export const VOICE = 'Leda';
export const FPS = 60;
const RATE = 24000;

/** Delivery direction per mood (the voice stays the same character). */
export const STYLE = {
  idle: 'relaxed, lightly teasing and confident',
  welcome: 'bright, warm and welcoming, like greeting a guest to her own theatre',
  smug: 'proud and smug, playful and theatrical',
  think: 'thoughtful, musing to herself',
  shy: 'flustered and embarrassed, rushing her words, trying to sound composed',
  surprised: 'startled and squeaky, breathless',
  laugh: 'laughing proudly and haughtily, delighted with herself',
  cry: 'on the verge of tears, sniffling, her voice trembling',
  annoyed: 'offended and pouting, indignant',
  sparkle: 'dreamy and delighted, gushing over dessert',
};

/** Short "Say ... :" form: longer instructions get read out loud. */
const PERSONA = 'a theatrical, proud and playful young girl';
const promptFor = (text, style) => `Say quickly and lively, in the voice of ${PERSONA}, ${style}: ${text}`;

/**
 * Pacing applied after TTS (the voice tends to drag): pauses longer than pauseMin are cut down to
 * pauseKeep, then the clip is time-stretched with the pitch kept (WSOLA) until the voiced part runs
 * at about targetVoiced spoken characters per second (never faster than maxStretch).
 */
const PACE = { version: 'pace2', targetVoiced: 6.0, maxStretch: 1.3, pauseMin: 0.3, pauseKeep: 0.2 };
/** Japanese (GPT-SoVITS): same idea, counted in morae per second of voiced audio. */
export const PACE_JA = { version: 'jpace1', targetVoiced: 8.0, maxStretch: 1.15, pauseMin: 0.28, pauseKeep: 0.18 };

// ---------------------------------------------------------------- key

// Only these booleans may be exposed to the browser, never the credentials.
export const voices = Object.freeze({
  zh: process.env.FURINA_TTS_ZH === '1' && Boolean(process.env.GEMINI_API_KEY?.trim()),
  ja: process.env.FURINA_TTS_JA === '1' && Boolean(GSV.model),
});

// ---------------------------------------------------------------- text -> syllables

const PAUSE = /[，。！？、…—,.!?；;：:\s“”"（）()~]/;

/** Mouth shape for a pinyin syllable: the nucleus vowel, with the Mandarin exceptions. */
function vowelOf(p) {
  const fin = p.final || '';
  if (/^(ian|üan|van|yan)$/.test(fin) || /^(yan)$/.test(p.pinyin)) return 'Mouth_E';
  if (/[üv]/.test(fin) || /^(yu|yue|yun|yuan)/.test(p.pinyin)) return 'Mouth_U';
  const body = p.finalBody || fin.replace(/^[iu]/, '')[0] || 'a';
  if (body === 'a') return 'Mouth_A';
  if (body === 'o') return 'Mouth_O';
  if (body === 'e' || body === 'ê') return 'Mouth_E';
  if (body === 'u') return 'Mouth_U';
  return 'Mouth_I';
}

const OPEN = { Mouth_A: 1.0, Mouth_O: 0.82, Mouth_E: 0.72, Mouth_I: 0.52, Mouth_U: 0.58 };

export function textUnits(text) {
  const chars = [...text];
  const py = pinyin(text, { type: 'all', toneType: 'none' });
  // pinyin-pro returns one entry per character
  return chars.map((ch, i) => {
    const p = py[i] || {};
    const spoken = p.isZh || /[A-Za-z0-9]/.test(ch);
    const vowel = p.isZh ? vowelOf(p) : /[aA]/.test(ch) ? 'Mouth_A' : /[oO]/.test(ch) ? 'Mouth_O' : 'Mouth_E';
    return { ch, spoken: spoken && !PAUSE.test(ch), vowel, pinyin: p.pinyin || '' };
  });
}

// ---------------------------------------------------------------- audio analysis

function pcmFromWav(buf) {
  return parseWav(buf).pcm;
}

function wavFromPcm(pcm, rate = RATE) {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** Loudness per frame -> jaw opening 0..1 (gated, normalised to the clip, fast attack / slower release). */
function envelopeOf(pcm, rate = RATE) {
  const hop = rate / FPS;
  const n = Math.ceil(pcm.length / hop);
  const rms = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    const a = Math.floor(f * hop);
    const b = Math.min(pcm.length, Math.floor((f + 1) * hop));
    for (let i = a; i < b; i++) s += (pcm[i] / 32768) ** 2;
    rms[f] = Math.sqrt(s / Math.max(1, b - a));
  }
  const sorted = [...rms].sort((x, y) => x - y);
  const peak = sorted[Math.floor(sorted.length * 0.97)] || 1e-6;
  const floor = Math.max(sorted[Math.floor(sorted.length * 0.15)] * 1.5, peak * 0.06);
  const env = new Array(n);
  let y = 0;
  for (let f = 0; f < n; f++) {
    const x = Math.max(0, Math.min(1, (rms[f] - floor) / (peak - floor)));
    const target = Math.pow(x, 0.7);
    y += (target - y) * (target > y ? 0.65 : 0.35);
    env[f] = Math.round(y * 1000) / 1000;
  }
  return env;
}

/** Syllables a unit is spoken as: one per Chinese character, the morae of a Japanese one. */
const sylsOf = (u) => (!u.spoken ? [] : u.morae ?? [{ vowel: u.vowel, open: OPEN[u.vowel] }]);

/**
 * Place each syllable on the voiced time line: syllable k sits at the (k + 0.5) / N point of the
 * total voiced time, so pauses in the audio line up with punctuation. A character shows when its
 * first syllable starts.
 */
function timeline(units, env) {
  const voiced = env.map((v) => v > 0.08);
  const voicedFrames = [];
  voiced.forEach((v, f) => v && voicedFrames.push(f));
  const N = Math.max(1, units.reduce((n, u) => n + sylsOf(u).length, 0));
  const syllables = [];
  let k = 0;
  const chars = [];
  let lastT = 0;
  for (const u of units) {
    const syls = sylsOf(u);
    if (syls.length && voicedFrames.length) {
      let first = -1;
      for (const s of syls) {
        const idx = Math.min(voicedFrames.length - 1, Math.floor(((k + 0.5) / N) * voicedFrames.length));
        const t = voicedFrames[idx] / FPS;
        syllables.push({ t, vowel: s.vowel, open: s.open });
        k++;
        lastT = t;
        if (first < 0) first = t;
      }
      chars.push(Math.max(0, first - 0.04));
    } else {
      chars.push(lastT + 0.02);
    }
  }
  return { syllables, chars };
}

/** Text-only timeline: about 6.5 syllables a second (Japanese: 8 morae), pauses at punctuation. */
export function syntheticTimeline(text, lang = 'zh') {
  const units = lang === 'ja' ? jaUnitsFallback(text) : textUnits(text);
  const step = lang === 'ja' ? 0.125 : 0.155;
  const syllables = [];
  const chars = [];
  let t = 0.05;
  for (const u of units) {
    const syls = sylsOf(u);
    if (syls.length) {
      chars.push(t);
      for (const s of syls) {
        syllables.push({ t, vowel: s.vowel, open: s.open });
        t += step;
      }
    } else if (u.spoken) {
      chars.push(t);
    } else {
      chars.push(t);
      t += /[。！？!?…—]/.test(u.ch) ? 0.36 : PAUSE.test(u.ch) ? 0.22 : 0.05;
    }
  }
  return { audio: null, duration: t + 0.1, fps: FPS, envelope: null, syllables, chars };
}

// ---------------------------------------------------------------- TTS

async function tts(text, style, model) {
  const prompt = promptFor(text, style);
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
    },
  };
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new Error('Gemini TTS returned HTTP ' + res.status);
      const json = await res.json();
      const part = json?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData || p.inline_data);
      const data = part?.inlineData?.data ?? part?.inline_data?.data;
      if (!data) throw new Error('Gemini TTS returned no audio');
      const raw = Buffer.from(data, 'base64');
      return new Int16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/** Trim leading / trailing silence so the voice starts with the text. */
function trim(pcm, sr = RATE) {
  const thr = 400;
  let a = 0;
  let b = pcm.length - 1;
  while (a < b && Math.abs(pcm[a]) < thr) a++;
  while (b > a && Math.abs(pcm[b]) < thr) b--;
  a = Math.max(0, a - Math.round(sr * 0.03));
  b = Math.min(pcm.length - 1, b + Math.round(sr * 0.12));
  return pcm.slice(a, b + 1);
}

// ---------------------------------------------------------------- pacing

function frameRms(pcm, hop) {
  const n = Math.floor(pcm.length / hop);
  const rms = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) s += (pcm[i] / 32768) ** 2;
    rms[f] = Math.sqrt(s / hop);
  }
  return rms;
}

function silenceTest(rms) {
  const sorted = [...rms].sort((a, b) => a - b);
  const peak = sorted[Math.floor(sorted.length * 0.97)] || 1e-6;
  const thr = Math.max(peak * 0.06, 0.004);
  return (f) => rms[f] < thr;
}

/** Cut the middle out of pauses longer than pauseMin, keeping pauseKeep of silence. */
function compressPauses(pcm, sr = RATE, P = PACE) {
  const hop = Math.round(sr / 100); // 10 ms
  const rms = frameRms(pcm, hop);
  const silent = silenceTest(rms);
  const half = Math.round((P.pauseKeep * sr) / 2);
  const pieces = [];
  let pos = 0;
  for (let f = 0; f < rms.length; ) {
    if (!silent(f)) {
      f++;
      continue;
    }
    let g = f;
    while (g < rms.length && silent(g)) g++;
    const a = f * hop;
    const b = g * hop;
    if ((b - a) / sr > P.pauseMin && g < rms.length) {
      pieces.push(pcm.subarray(pos, a + half));
      pos = b - half;
    }
    f = g;
  }
  pieces.push(pcm.subarray(pos));
  const out = new Int16Array(pieces.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of pieces) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Pitch-preserving time stretch (WSOLA). rate > 1 = faster. */
function wsola(pcm, rate, sr = RATE) {
  if (rate <= 1.005) return pcm;
  const N = Math.round(sr * 0.04) & ~1; // 40 ms frames
  const Hs = N / 2;
  const tol = Math.round(sr * 0.008); // +-8 ms search
  const Ha = Hs * rate;
  const x = Float32Array.from(pcm);
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const outLen = Math.ceil(x.length / rate) + 2 * N;
  const out = new Float32Array(outLen);
  const wsum = new Float32Array(outLen);
  let prev = 0;
  let last = 0;
  for (let k = 0; ; k++) {
    const outPos = k * Hs;
    const nominal = Math.round(k * Ha);
    if (nominal + tol + N >= x.length || outPos + N >= outLen) break;
    let best = nominal;
    const nat = prev + Hs; // where the previous frame naturally continues
    if (k > 0 && nat + N < x.length) {
      let bestC = -Infinity;
      for (let d = -tol; d <= tol; d += 2) {
        const s = nominal + d;
        if (s < 0) continue;
        let c = 0;
        for (let i = 0; i < N; i += 3) c += x[s + i] * x[nat + i];
        if (c > bestC) {
          bestC = c;
          best = s;
        }
      }
    }
    for (let i = 0; i < N; i++) {
      out[outPos + i] += x[best + i] * win[i];
      wsum[outPos + i] += win[i];
    }
    prev = best;
    last = outPos + N;
  }
  const y = new Int16Array(last);
  for (let i = 0; i < last; i++) y[i] = Math.max(-32768, Math.min(32767, Math.round(out[i] / Math.max(wsum[i], 1e-3))));
  return y;
}

/** Tighten pauses, then speed the voiced part up toward PACE.targetVoiced characters per second. */
function pace(pcm, text) {
  const tight = compressPauses(pcm);
  const rms = frameRms(tight, 240);
  const silent = silenceTest(rms);
  let voiced = 0;
  for (let f = 0; f < rms.length; f++) if (!silent(f)) voiced++;
  const spoken = textUnits(text).filter((u) => u.spoken).length;
  const rate = spoken / Math.max(0.2, (voiced * 240) / RATE);
  // short exclamations are quick already; stretching them hurts the consonants
  const cap = spoken < 10 ? 1.1 : PACE.maxStretch;
  const stretch = Math.min(cap, Math.max(1, PACE.targetVoiced / rate));
  return { pcm: wsola(tight, stretch), stretch, rawRate: rate };
}

/** Japanese: same as pace() in morae per second (units from ja.mjs). */
function paceJa(pcm, units, sr) {
  const tight = compressPauses(pcm, sr, PACE_JA);
  const hop = Math.round(sr / 100);
  const rms = frameRms(tight, hop);
  const silent = silenceTest(rms);
  let voiced = 0;
  for (let f = 0; f < rms.length; f++) if (!silent(f)) voiced++;
  const morae = units.reduce((n, u) => n + sylsOf(u).length, 0);
  const rate = morae / Math.max(0.2, (voiced * hop) / sr);
  const cap = morae < 14 ? 1.05 : PACE_JA.maxStretch;
  const stretch = Math.min(cap, Math.max(1, PACE_JA.targetVoiced / rate));
  return { pcm: wsola(tight, stretch, sr), stretch, rawRate: rate };
}

// ---------------------------------------------------------------- Japanese (GPT-SoVITS)

/** Retakes: voiceDir/ja/takes.json { "<text>": n } picks another seed for a line that came out wrong. */
function takeOf(dir, text) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'takes.json'), 'utf8'))[text] ?? 0;
  } catch {
    return 0;
  }
}

/** Key of a Japanese clip: everything that changes the audio (model, reference, params, seed, text). */
export function jaKey(text, mood, dir) {
  const req = gsvRequest(text, mood, takeOf(dir, text));
  return createHash('sha1').update(JSON.stringify(req)).digest('hex').slice(0, 16);
}

async function speechJa(text, mood, voiceDir) {
  const dir = path.join(voiceDir, 'ja');
  fs.mkdirSync(dir, { recursive: true });
  const key = jaKey(text, mood, dir);
  const name = `${key}-${PACE_JA.version}`;
  const metaPath = path.join(dir, `${name}.json`);
  if (fs.existsSync(metaPath)) return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const rawPath = path.join(dir, `${key}.raw.wav`);
  let clip;
  if (fs.existsSync(rawPath)) clip = parseWav(fs.readFileSync(rawPath));
  else {
    const got = await gsvSynth(text, mood, takeOf(dir, text));
    clip = { pcm: trim(got.pcm, got.rate), rate: got.rate };
    fs.writeFileSync(rawPath, wavFromPcm(clip.pcm, clip.rate));
  }
  const { units, reading } = await jaUnitsFor(text);
  const { pcm, stretch, rawRate } = paceJa(clip.pcm, units, clip.rate);
  fs.writeFileSync(path.join(dir, `${name}.wav`), wavFromPcm(pcm, clip.rate));
  const env = envelopeOf(pcm, clip.rate);
  const { syllables, chars } = timeline(units, env);
  const meta = {
    text, mood, lang: 'ja', audio: `ja/${name}.wav`, duration: pcm.length / clip.rate, fps: FPS, envelope: env, syllables, chars,
    pace: { stretch: Math.round(stretch * 100) / 100, rawRate: Math.round(rawRate * 100) / 100 },
    voice: { engine: 'GPT-SoVITS', model: `${GSV.version}/${GSV.model}`, emotion: gsvRequest(text, mood).emotion, take: takeOf(dir, text), reading },
  };
  // the reading fallback is only a stand-in: do not cache a timeline made with it
  if (reading === 'pyopenjtalk') fs.writeFileSync(metaPath, JSON.stringify(meta));
  return meta;
}

/**
 * Speech for a line: cached WAV + timeline JSON under voiceDir. Returns the timeline with
 * `audio` = file name of the WAV (relative to voiceDir). The raw TTS clip is cached too
 * (<key>.raw.wav) so a change of pacing re-processes without calling TTS again.
 * lang 'ja' voices the line with the local GPT-SoVITS instead (cached in voiceDir/ja).
 */
export async function speech(text, mood, voiceDir, { live = false, lang = 'zh' } = {}) {
  if (lang !== 'zh' && lang !== 'ja') throw new Error('Unsupported language');
  if (!voices[lang]) return syntheticTimeline(text, lang);
  if (lang === 'ja') return speechJa(text, mood, voiceDir);
  const style = Object.hasOwn(STYLE, mood) ? STYLE[mood] : STYLE.idle;
  const keyFor = (model) => createHash('sha1').update(`${model}|${VOICE}|${promptFor(text, style)}`).digest('hex').slice(0, 16);
  const done = (key) => {
    const metaPath = path.join(voiceDir, `${key}-${PACE.version}.json`);
    return fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : null;
  };
  const rawOf = (key) => {
    const p = path.join(voiceDir, `${key}.raw.wav`);
    return fs.existsSync(p) ? pcmFromWav(fs.readFileSync(p)) : null;
  };
  fs.mkdirSync(voiceDir, { recursive: true });
  // already paced? raw clip from either model?
  for (const m of [TTS_MODEL, TTS_MODEL_LIVE]) {
    const hit = done(keyFor(m));
    if (hit) return hit;
  }
  let key = null;
  let raw = null;
  for (const m of [TTS_MODEL, TTS_MODEL_LIVE]) {
    raw = rawOf(keyFor(m));
    if (raw) {
      key = keyFor(m);
      break;
    }
  }
  if (!raw) {
    const model = live ? TTS_MODEL_LIVE : TTS_MODEL;
    key = keyFor(model);
    raw = trim(await tts(text, style, model));
    fs.writeFileSync(path.join(voiceDir, `${key}.raw.wav`), wavFromPcm(raw));
  }
  const { pcm, stretch, rawRate } = pace(raw, text);
  const name = `${key}-${PACE.version}`;
  fs.writeFileSync(path.join(voiceDir, `${name}.wav`), wavFromPcm(pcm));
  const env = envelopeOf(pcm);
  const { syllables, chars } = timeline(textUnits(text), env);
  const meta = {
    text, mood, audio: `${name}.wav`, duration: pcm.length / RATE, fps: FPS, envelope: env, syllables, chars,
    pace: { stretch: Math.round(stretch * 100) / 100, rawRate: Math.round(rawRate * 100) / 100 },
  };
  fs.writeFileSync(path.join(voiceDir, `${name}.json`), JSON.stringify(meta));
  return meta;
}
