/**
 * Voice the reply lines that have no cached voice yet with the live (Flash) TTS model, e.g. after
 * the Pro model's daily quota ran out.
 *   node ../Rev2D/node_modules/tsx/dist/cli.mjs tools/voice_missing.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FURINA_STATES } from '../src/performer.ts';
import { parseLine, REPLIES } from '../src/lines.ts';
// @ts-expect-error plain JS module
import { speech, voices } from '../server/speech.mjs';

if (!voices.zh) throw new Error('Set FURINA_TTS_ZH=1 and GEMINI_API_KEY before synthesis');
const voiceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../furina_model/voice');
const jobs = [...REPLIES.map((r) => ({ raw: r.text, mood: r.voice ?? r.stateId })), ...FURINA_STATES.flatMap((st) => st.sampleLines.map((l) => ({ raw: l, mood: st.id })))];
for (const r of jobs) {
  const text = parseLine(r.raw).text;
  const t0 = Date.now();
  try {
    const out = await speech(text, r.mood, voiceDir, { live: true });
    console.log(`${r.mood.padEnd(9)} ${out.duration.toFixed(1)}s (${((Date.now() - t0) / 1000).toFixed(0)}s) ${out.error ? 'ERROR ' + String(out.error).slice(0, 80) : ''} ${text.slice(0, 24)}`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`FAILED ${r.mood} ${text.slice(0, 24)}: ${(e as Error).message.slice(0, 120)}`);
  }
}
