/**
 * Local GPT-SoVITS (the gsvi.py inference server, started by gsvi.bat) for the Japanese voice.
 *
 * The server must be running for lines that are not voiced yet; voiced lines are cached under
 * furina_model/voice/ja and play without it. Override with environment variables:
 *   GSV_URL   server address           (default http://127.0.0.1:8000, gsvi.bat uses port 8000)
 *   GSV_ROOT  optional Windows GPT-SoVITS installation for pyopenjtalk
 *   GSV_PYTHON optional interpreter with pyopenjtalk, overrides GSV_ROOT/runtime/python.exe
 *   FURINA_TTS_JA=1 and GSV_MODEL are required to opt in
 */

export const GSV = {
  url: (process.env.GSV_URL || 'http://127.0.0.1:8000').replace(/\/$/, ''),
  root: process.env.GSV_ROOT?.trim(),
  version: process.env.GSV_VERSION?.trim() || 'v2ProPlus',
  model: process.env.GSV_MODEL?.trim(),
  // Select a reference defined by the operator's own voice model.
  emotion: process.env.GSV_EMOTION?.trim() || '默认',
  /** Sent with every request (field names of gsvi.py /infer_single). */
  params: {
    top_k: 10,
    top_p: 1.0,
    temperature: 1.0,
    repetition_penalty: 1.35,
    // the lines are short: keep a line in one piece so the intonation runs through it
    text_split_method: '凑四句一切',
    fragment_interval: 0.2,
    speed_facter: 1.0,
    sample_steps: 16,
    if_sr: false,
  },
};

/** Body of the /infer_single request for a line (also the cache identity of the clip). */
export function gsvRequest(text, mood, take = 0) {
  return {
    version: GSV.version,
    model_name: GSV.model,
    prompt_text_lang: '日语',
    emotion: GSV.emotion,
    text,
    text_lang: '日语',
    ...GSV.params,
    // fixed per line so a line re-generates the same; another take = another seed
    seed: seedOf(text, take),
    media_type: 'wav',
  };
}

function seedOf(text, take) {
  let h = 2166136261;
  for (const c of `${text}#${take}`) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  return h % 1000000007;
}

/** 16-bit PCM WAV (any rate, mono or first channel) -> samples + rate. */
export function parseWav(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let rate = 0;
  let channels = 1;
  let bits = 16;
  for (let p = 12; p + 8 <= buf.length; ) {
    const id = buf.toString('ascii', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(p + 10);
      rate = buf.readUInt32LE(p + 12);
      bits = buf.readUInt16LE(p + 22);
    } else if (id === 'data') {
      if (bits !== 16) throw new Error(`WAV: ${bits}-bit audio not supported`);
      const end = Math.min(buf.length, p + 8 + size);
      const all = new Int16Array(buf.buffer.slice(buf.byteOffset + p + 8, buf.byteOffset + end - ((end - p - 8) % 2)));
      if (channels === 1) return { pcm: all, rate };
      const mono = new Int16Array(Math.floor(all.length / channels));
      for (let i = 0; i < mono.length; i++) mono[i] = all[i * channels];
      return { pcm: mono, rate };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error('WAV: no data chunk');
}

/** Synthesise a line: { pcm, rate } (v2ProPlus answers at 32 kHz, v4 at 48 kHz). */
export async function gsvSynth(text, mood, take = 0) {
  if (process.env.FURINA_TTS_JA !== '1' || !GSV.model) throw new Error('Japanese voice is disabled');
  const body = gsvRequest(text, mood, take);
  let res;
  try {
    res = await fetch(`${GSV.url}/infer_single`, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new Error('GPT-SoVITS unavailable. Check the local service and GSV_URL.');
  }
  if (!res.ok) throw new Error('GPT-SoVITS returned HTTP ' + res.status);
  const json = await res.json();
  if (!json.audio_url) throw new Error('GPT-SoVITS returned no audio URL');
  // the server reports its own bind address (often 0.0.0.0): fetch the path from GSV.url instead
  const file = new URL(json.audio_url, GSV.url).pathname;
  const wav = await fetch(`${GSV.url}${file}`, { signal: AbortSignal.timeout(60_000), redirect: 'error' });
  if (!wav.ok) throw new Error(`GPT-SoVITS: ${file} -> HTTP ${wav.status}`);
  return parseWav(Buffer.from(await wav.arrayBuffer()));
}
