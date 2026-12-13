/**
 * Voice every fixed line of the demo ahead of time (Gemini 2.5 Pro TTS, cached in furina_model/voice).
 *   node ../Rev2D/node_modules/tsx/dist/cli.mjs tools/pregen_voice.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FURINA_STATES } from '../src/performer.ts';
import { parseLine, REPLIES, TOUCH_LINES } from '../src/lines.ts';
// @ts-expect-error plain JS module
import { speech, voices } from '../server/speech.mjs';

if (!voices.zh) throw new Error('Set FURINA_TTS_ZH=1 and GEMINI_API_KEY before synthesis');
const voiceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../furina_model/voice');
const jobs: [string, string][] = [
  ...FURINA_STATES.flatMap((s) => s.sampleLines.map((l): [string, string] => [l, s.id])),
  ...REPLIES.map((r): [string, string] => [r.text, r.voice ?? r.stateId]),
  ...Object.values(TOUCH_LINES).flatMap((t) => t.lines.map((l): [string, string] => [l, t.mood])),
];
for (const [raw, mood] of jobs) {
  const text = parseLine(raw).text;
  const t0 = Date.now();
  try {
    const r = await speech(text, mood, voiceDir);
    console.log(`${mood.padEnd(9)} ${r.duration.toFixed(1)}s  (${((Date.now() - t0) / 1000).toFixed(0)}s)  ${text}`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`FAILED ${mood} ${text}: ${(e as Error).message}`);
  }
}
