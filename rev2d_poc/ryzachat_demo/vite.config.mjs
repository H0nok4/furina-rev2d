import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { speech, syntheticTimeline, voices } from './server/speech.mjs';

const demoRoot = path.dirname(fileURLToPath(import.meta.url));
const pocRoot = path.resolve(demoRoot, '..');
const modelDir = path.join(pocRoot, 'furina_model');
const rev2dRoot = path.join(pocRoot, 'Rev2D');
const voiceDir = path.join(modelDir, 'voice');
const maxRequestBytes = 8192;

// Serve only display assets. Voice metadata, raw audio, models' source art and
// the rest of the project never need to be reachable by the browser.
function serveAsset(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  let url;
  try {
    url = decodeURIComponent(req.url.split('?')[0]);
  } catch {
    return res.writeHead(400).end();
  }
  const asset = /^\/(?:v14\/)?(?:[\w.-]+\.r2d\.json|(?:textures|stage)\/[\w.-]+\.(?:png|jpe?g))$/i;
  const voice = /^\/voice\/(ja\/)?[a-f0-9]{16}-[a-z0-9]+\.wav$/.exec(url);
  if (!asset.test(url) && !(voice && voices[voice[1] ? 'ja' : 'zh'])) return res.writeHead(404).end();
  try {
    const root = fs.realpathSync(modelDir);
    const target = fs.realpathSync(path.resolve(root, '.' + url));
    const rel = path.relative(root, target);
    if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.statSync(target).isFile()) return res.writeHead(404).end();
    const mime = { '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.wav': 'audio/wav',
      '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
    res.setHeader('Content-Type', mime[path.extname(url).toLowerCase()]);
    res.setHeader('Cache-Control', voice ? 'no-store' : 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(target).on('error', () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
}

async function serveSpeech(req, res) {
  const send = (status, value) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  };
  if (req.method !== 'POST') return send(405, { error: 'POST required' });
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return send(415, { error: 'JSON required' });
  }
  const origin = req.headers.origin;
  const localOrigin = 'http://' + req.headers.host;
  if (origin && origin !== localOrigin) return send(403, { error: 'Use the local demo' });
  let body;
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxRequestBytes) return send(413, { error: 'Request too large' });
      chunks.push(chunk);
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return send(400, { error: 'Invalid JSON' });
  }
  if (typeof body?.text !== 'string' || !body.text.trim() || [...body.text].length > 300) {
    return send(400, { error: 'Expected 1 to 300 characters' });
  }
  const text = body.text;
  const lang = body.lang === 'ja' ? 'ja' : 'zh';
  const mood = typeof body.mood === 'string' && /^[a-z]{1,32}$/.test(body.mood) ? body.mood : 'idle';
  // A browser click, explicit server-side opt-in and a same-origin local POST
  // are required for live synthesis. No voice configuration means text only.
  if (body.voice === true && voices[lang]) {
    if (origin !== localOrigin || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host)) {
      return send(403, { error: 'Use the local demo' });
    }
    try {
      const clip = await speech(text, mood, voiceDir, { live: true, lang });
      return send(200, { ...clip, audio: '/model/voice/' + clip.audio });
    } catch {
      return send(200, { ...syntheticTimeline(text, lang), error: 'Voice unavailable, using text timing' });
    }
  }
  send(200, syntheticTimeline(text, lang));
}

export default {
  root: demoRoot,
  define: { __FURINA_TTS__: JSON.stringify(voices) },
  plugins: [{
    name: 'serve-furina-model',
    configureServer(server) {
      server.middlewares.use('/model', serveAsset);
      server.middlewares.use('/api/speech', (req, res) => {
        serveSpeech(req, res).catch(() => {
          if (res.headersSent) return res.destroy();
          res.writeHead(500).end();
        });
      });
    },
  }],
  resolve: {
    alias: { zod: path.join(rev2dRoot, 'node_modules', 'zod') },
  },
  server: {
    host: '127.0.0.1',
    port: 4778,
    strictPort: true,
    cors: false,
    fs: { allow: [demoRoot, rev2dRoot] },
  },
};
