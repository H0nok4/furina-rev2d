/**
 * Japanese text -> lip-sync units: every displayed character with the morae it is spoken as.
 *
 * Readings come from pyopenjtalk in GPT-SoVITS's own Python (ja_reading.py), the front end the
 * TTS reads the text with, so the mouth shapes follow what is actually said (審判 -> シンパン,
 * 僕は -> ボクワ, あげよう -> アゲヨー). Without it, kana are read as written and each kanji
 * counts as two morae.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GSV } from './gsv.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Same pause set as the Chinese side plus Japanese brackets. */
export const JA_PAUSE = /[，。！？、…—,.!?；;：:\s“”"（）()~「」『』・]/;

const OPEN = { Mouth_A: 1.0, Mouth_O: 0.82, Mouth_E: 0.72, Mouth_I: 0.52, Mouth_U: 0.58 };
const ROW = {
  Mouth_A: 'アカサタナハマヤラワガザダバパァャヮヵ',
  Mouth_I: 'イキシチニヒミリギジヂビピィヰ',
  Mouth_U: 'ウクスツヌフムユルグズヅブプヴゥュ',
  Mouth_E: 'エケセテネヘメレゲゼデベペェヱヶ',
  Mouth_O: 'オコソトノホモヨロヲゴゾドボポォョ',
};
const VOWEL = new Map();
for (const [v, row] of Object.entries(ROW)) for (const c of row) VOWEL.set(c, v);
const SMALL = new Set([...'ァィゥェォャュョヮ']);

const toKata = (s) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
const isKana = (c) => /[ぁ-ゖァ-ヺー]/.test(c);

/** Katakana reading -> morae ({ kana, kind }), small kana joined to the one before. */
function splitMorae(kata) {
  const out = [];
  for (const c of kata) {
    if (SMALL.has(c) && out.length && out[out.length - 1].kind !== 'Q') {
      out[out.length - 1].kana += c;
      continue;
    }
    out.push({ kana: c, kind: c === 'ン' ? 'N' : c === 'ッ' ? 'Q' : c === 'ー' ? 'R' : 'V' });
  }
  return out;
}

/** Morae -> mouth shapes. ん is a nearly closed mouth, っ a closed one, ー holds the vowel before. */
function shapes(morae, prev = { vowel: 'Mouth_A', open: 0.6 }) {
  return morae.map((m) => {
    let s;
    if (m.kind === 'V') {
      const last = [...m.kana].reverse().find((c) => VOWEL.has(c));
      const vowel = VOWEL.get(last) ?? prev.vowel;
      s = { vowel, open: OPEN[vowel] };
    } else if (m.kind === 'N') s = { vowel: prev.vowel, open: 0.22 };
    else if (m.kind === 'Q') s = { vowel: prev.vowel, open: 0.05 };
    else s = { vowel: prev.vowel, open: prev.open * 0.9 };
    prev = s;
    return s;
  });
}

/**
 * Spread a word's morae over its characters: kana at either end take their own mora, the kanji
 * in between share the rest evenly.
 */
function assign(units, morae) {
  const groups = []; // [unit index, is kana]
  units.forEach((u, i) => {
    if (SMALL.has(toKata(u.ch)) && groups.length) return; // spoken with the kana before it
    groups.push([i, isKana(u.ch)]);
  });
  const per = groups.map(() => 0);
  let a = 0;
  let b = groups.length - 1;
  let left = morae.length;
  if (groups.every(([, k]) => k) && groups.length === morae.length) per.fill(1);
  else {
    while (a <= b && groups[a][1] && left > 0) (per[a++] = 1), left--;
    while (b >= a && groups[b][1] && left > 0) (per[b--] = 1), left--;
    const mid = b - a + 1;
    for (let j = 0; j < mid; j++) per[a + j] = Math.floor(((j + 1) * left) / mid) - Math.floor((j * left) / mid);
    // more morae than kana (うぅ -> ウウ): the last character holds the rest
    if (mid <= 0 && left > 0) per[groups.length - 1] += left;
  }
  let m = 0;
  groups.forEach(([i], g) => {
    units[i].morae = morae.slice(m, m + per[g]);
    m += per[g];
  });
}

const norm = (c) => toKata(c.normalize('NFKC'));

/** Units of a line from its pyopenjtalk words ([surface, katakana reading][]). */
export function jaUnits(text, words) {
  if (!words) return jaUnitsFallback(text);
  const chars = [...text];
  const units = chars.map((ch) => ({ ch, spoken: !JA_PAUSE.test(ch), morae: [] }));
  let pos = 0;
  let prev;
  for (const [surface, pron] of words) {
    const s = [...surface];
    let at = -1;
    // pyopenjtalk may drop or rewrite a symbol: look a few characters ahead
    for (let k = pos; k <= Math.min(chars.length - s.length, pos + 4); k++) {
      if (s.every((c, i) => norm(chars[k + i]) === norm(c))) {
        at = k;
        break;
      }
    }
    if (at < 0) continue;
    pos = at + s.length;
    if (!/[ァ-ヺー]/.test(pron)) continue; // punctuation
    const morae = shapes(splitMorae(pron), prev);
    prev = morae[morae.length - 1] ?? prev;
    assign(units.slice(at, pos), morae);
  }
  return units;
}

/** Without readings: kana as written, a kanji counts as two morae. */
export function jaUnitsFallback(text) {
  const units = [];
  let prev;
  for (const ch of text) {
    const u = { ch, spoken: !JA_PAUSE.test(ch), morae: [] };
    const k = toKata(ch);
    if (!u.spoken) {
      /* pause */
    } else if (SMALL.has(k) && units.length) {
      // joins the mora before: shape of the small vowel
      const last = units[units.length - 1].morae.at(-1);
      if (last && VOWEL.has(k)) last.vowel = VOWEL.get(k);
    } else if (isKana(ch)) {
      u.morae = shapes(splitMorae(k), prev);
    } else if (/[\p{Script=Han}]/u.test(ch)) {
      u.morae = [
        { vowel: 'Mouth_A', open: OPEN.Mouth_A },
        { vowel: 'Mouth_I', open: OPEN.Mouth_I },
      ];
    } else if (/[A-Za-z0-9]/.test(ch)) {
      u.morae = [{ vowel: 'Mouth_E', open: OPEN.Mouth_E }];
    }
    prev = u.morae.at(-1) ?? prev;
    units.push(u);
  }
  return units;
}

// ---------------------------------------------------------------- readings (pyopenjtalk)

const readingCache = new Map();

/** pyopenjtalk words for several lines at once (one Python start, ~2 s). */
export async function jaReadings(texts) {
  const todo = [...new Set(texts.filter((t) => !readingCache.has(t)))];
  if (todo.length) {
    const python = process.env.GSV_PYTHON || (GSV.root && path.join(GSV.root, 'runtime', 'python.exe'));
    if (!python) throw new Error('Set GSV_PYTHON or GSV_ROOT for pyopenjtalk');
    const out = await new Promise((resolve, reject) => {
      const p = spawn(python, [path.join(here, 'ja_reading.py')], { cwd: GSV.root || undefined, windowsHide: true, timeout: 15_000 });
      p.stdin.on('error', reject);
      const chunks = [];
      let err = '';
      p.stdout.on('data', (c) => chunks.push(c));
      p.stderr.on('data', (c) => (err += c));
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks).toString('utf8')) : reject(new Error(`ja_reading.py exit ${code}: ${err.slice(-300)}`))));
      p.stdin.end(JSON.stringify(todo), 'utf8');
    });
    JSON.parse(out).forEach((w, i) => readingCache.set(todo[i], w));
  }
  return texts.map((t) => readingCache.get(t));
}

/** Units for a line; falls back to the kana-only reading when pyopenjtalk is not available. */
export async function jaUnitsFor(text) {
  if (!GSV.root && !process.env.GSV_PYTHON) return { units: jaUnitsFallback(text), reading: 'fallback' };
  try {
    const [words] = await jaReadings([text]);
    return { units: jaUnits(text, words), reading: 'pyopenjtalk' };
  } catch (e) {
    console.warn('[ja] no pyopenjtalk reading, kana fallback:', e?.message || e);
    return { units: jaUnitsFallback(text), reading: 'fallback' };
  }
}
