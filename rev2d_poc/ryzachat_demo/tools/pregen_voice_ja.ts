/**
 * Voice every Japanese line of the demo ahead of time with the local GPT-SoVITS
 * (cached in furina_model/voice/ja, plays without the server afterwards).
 *
 * Start GPT-SoVITS first (gsvi.bat, port 8000), then in ryzachat_demo:
 *   node ../Rev2D/node_modules/tsx/dist/cli.mjs tools/pregen_voice_ja.ts           voice the lines not voiced yet
 *   node ../Rev2D/node_modules/tsx/dist/cli.mjs tools/pregen_voice_ja.ts --check   pyopenjtalk's reading of every line
 *
 * --check first after editing a line: the TTS reads the text exactly like this (write a word in
 * kana where it is wrong).
 * Also writes voice/ja/manifest.json (line -> clip) for review.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FURINA_STATES } from '../src/performer.ts';
import { FALLBACK_JA, parseLine, REPLIES, TOUCH_LINES } from '../src/lines.ts';
// @ts-expect-error plain JS module
import { speech, voices } from '../server/speech.mjs';
// @ts-expect-error plain JS module
import { jaReadings } from '../server/ja.mjs';

const voiceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../furina_model/voice');
const jobs: { raw: string; mood: string; where: string }[] = [
  ...FURINA_STATES.flatMap((s) => s.sampleLinesJa.map((raw, i) => ({ raw, mood: s.id, where: `state ${s.id} #${i + 1}` }))),
  ...REPLIES.map((r) => ({ raw: r.ja, mood: r.voice ?? r.stateId, where: `reply ${r.stateId}` })),
  { raw: FALLBACK_JA, mood: 'smug', where: 'reply fallback' },
  ...Object.entries(TOUCH_LINES).flatMap(([k, t]) => t.ja.map((raw, i) => ({ raw, mood: t.mood, where: `touch ${k} #${i + 1}` }))),
];
const texts = jobs.map((j) => parseLine(j.raw).text);
if (process.argv.includes('--check')) {
  const readings: [string, string][][] = await jaReadings(texts);
  texts.forEach((t, i) => {
    const words = readings[i].filter(([s, p]) => /[ァ-ヺー]/.test(p) || s === p);
    console.log(`${jobs[i].where}\n  ${t}\n  ${words.map(([s, p]) => (s === p ? s : `${s}(${p})`)).join(' ')}`);
  });
  process.exit(0);
}

if (!voices.ja) throw new Error('Set FURINA_TTS_JA=1 and GSV_MODEL before synthesis');
fs.mkdirSync(path.join(voiceDir, 'ja'), { recursive: true });
const manifest: object[] = [];
let failed = 0;
for (let i = 0; i < jobs.length; i++) {
  const { mood, where } = jobs[i];
  const text = texts[i];
  const t0 = Date.now();
  try {
    const r = await speech(text, mood, voiceDir, { lang: 'ja' });
    manifest.push({ where, mood, text, audio: r.audio, duration: r.duration, take: r.voice?.take ?? 0, emotion: r.voice?.emotion });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`${where.padEnd(18)} ${r.duration.toFixed(1)}s  x${r.pace.stretch}  ${r.pace.rawRate} mora/s  (${secs}s)  ${text}`);
  } catch (e) {
    failed++;
    console.log(`FAILED ${where} ${text}: ${(e as Error).message}`);
  }
}
fs.writeFileSync(path.join(voiceDir, 'ja', 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`${jobs.length - failed}/${jobs.length} voiced -> ${path.join(voiceDir, 'ja')}`);
if (failed) process.exit(1);
