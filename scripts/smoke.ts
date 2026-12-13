/** npm test — no API keys, browser, GPU, Python or voice server required. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModelFile } from '../rev2d_poc/Rev2D/src/node/load.ts';
import { buildRenderList } from '../rev2d_poc/Rev2D/src/core/index.ts';
import { renderImage } from '../rev2d_poc/Rev2D/src/render/index.ts';
import { FURINA_STATES, Performer, EXPRESSIONS } from '../rev2d_poc/ryzachat_demo/src/performer.ts';
import { REPLIES, parseLine } from '../rev2d_poc/ryzachat_demo/src/lines.ts';

const poc = fileURLToPath(new URL('../rev2d_poc/', import.meta.url));
const models = ['v14/furina_dialogue_pro.r2d.json', 'furina_dialogue_pro.r2d.json', 'furina_dialogue_pro.v1.r2d.json'];

async function main() {
  const assets = new Set<string>(['stage/backdrop.jpg']);
  for (const file of models) {
    const {rig, textures, diagnostics} = await loadModelFile(path.join(poc, 'furina_model', file));
    assert(rig, JSON.stringify(diagnostics));
    assets.add(file);
    for (const t of rig.model.textures ?? []) {
      assert(textures[t.id], t.path);
      assets.add(path.posix.join(path.posix.dirname(file), t.path));
    }
    console.log(file, rig.model.parts.length, 'parts,', Object.keys(textures).length, 'textures');
    if (!file.startsWith('v14/')) continue;
    const engine = new Performer(rig);
    const player = rig.player();
    const states = new Set(FURINA_STATES.map(s => s.id));
    assert.equal(states.size, FURINA_STATES.length, 'Duplicate state id');
    for (const entry of REPLIES) {
      assert(states.has(entry.stateId), entry.stateId);
      for (const raw of [entry.text, entry.ja]) {
        for (const e of parseLine(raw).emotes) assert(Object.hasOwn(EXPRESSIONS,e.name),e.name);
      }
    }
    for (const [index, state] of FURINA_STATES.entries()) {
      assert(state.sampleLines.length && state.sampleLines.length === state.sampleLinesJa.length, state.id);
      engine.transitionTo(state.id, index);
      for (let f=0; f<60; f++) {
        const time=index+f/60;
        const pose=player.update({time,...engine.buildFrame(time,1/60),physics:true});
        assert(Object.values(pose.params).every(Number.isFinite),state.id);
        assert(pose.drawOrder.includes('hat_main') &&
               pose.drawOrder.indexOf('ahoge')>pose.drawOrder.indexOf('hat_main'), 'Check the hat/ahoge order');
        if (f!==45) continue;
        const image=renderImage(buildRenderList(rig,pose),textures,{
          viewBox:[230,120,300,270],scale:1,supersample:1,background:[0,0,0,0]
        });
        let coverage=0;
        for (let i=3;i<image.data.length;i+=4) if(image.data[i]>128) coverage++;
        assert(coverage>12000,'Empty head render for '+state.id);
      }
    }
    console.log('Rendered',states.size,'states and verified dialogue tags.');
  }

  // Exercise the same middleware and asset paths as the browser, on a free port.
  process.env.FURINA_TTS_ZH='0';
  process.env.FURINA_TTS_JA='0';
  const { createServer } = await import('../rev2d_poc/Rev2D/node_modules/vite/dist/node/index.js');
  const server=await createServer({
    configFile:path.join(poc,'ryzachat_demo/vite.config.mjs'),
    logLevel:'error',server:{port:0,hmr:false,strictPort:false}
  });
  try {
    await server.listen();
    const address=server.httpServer!.address();
    assert(address && typeof address==='object');
    const base='http://127.0.0.1:'+address.port;
    for (const route of ['/', '/src/main.ts']) {
      const res=await fetch(base+route);
      assert(res.ok,route);
      await res.text();
    }
    for (const file of assets) {
      const res=await fetch(base+'/model/'+file,{method:'HEAD'});
      assert(res.ok && !res.headers.get('content-type')?.includes('text/html'),file);
    }
    for (const [lang,text] of [['zh','你好！'],['ja','ようこそ！']]) {
      const response=await fetch(base+'/api/speech',{method:'POST',
        headers:{'Content-Type':'application/json','Origin':base},body:JSON.stringify({lang,text,voice:true})});
      assert(response.ok);
      const timing=await response.json();
      assert(timing.audio===null && timing.syllables.length>0 && timing.chars.length===[...text].length);
    }
    console.log(assets.size,'stage assets and both text lip-sync paths OK.');
  } finally {
    await server.close();
  }
}
main().catch(e=>{console.error(e); process.exitCode=1});
