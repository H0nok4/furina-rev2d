/** Synchronized Rev2D comparison, 60 Hz simulation, 30 fps H.264. Requires ffmpeg on PATH. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { buildRenderList } from '../Rev2D/src/core/index.ts';
import { loadModelFile } from '../Rev2D/src/node/load.ts';
import { blitImage, createImage, drawText, encodePNG, fillRect, renderImage } from '../Rev2D/src/render/index.ts';
import { Performer } from '../ryzachat_demo/src/performer.ts';

const out = '_split/v14_metrics';
async function load(dir: string) {
  const { rig, textures } = await loadModelFile(dir + '/furina_dialogue_pro.r2d.json');
  if (!rig) throw Error('Bad rig in ' + dir);
  return { rig, textures, player: rig.player() };
}

async function main() {
  const rigs = await Promise.all([load('furina_model'), load('furina_model/v14')]);
  const engine = new Performer(rigs[1].rig);
  const w = 800, h = 864;
  await mkdir(out, {recursive:true});
  const encoder = spawn('ffmpeg', ['-nostdin','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba',
    '-s', 2*w+'x'+h, '-r','30','-i','pipe:0','-an','-c:v','libx264','-threads','4','-preset','fast',
    '-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',out+'/v13-v14.mp4'],
    {stdio:['pipe','inherit','inherit'], windowsHide:true});
  const done = once(encoder,'exit');
  for (let i=0; i<720; i++) {
    const time = i/60;
    if (i===360) engine.transitionTo('smug',time);
    if (i===480) engine.transitionTo('surprised',time);
    if (i===600) engine.transitionTo('idle',time);
    const input = engine.buildFrame(time,1/60);
    // First perform a slow, deliberate turn. Fade back into the live controller.
    if (time<6) {
      const f = Math.min(1,(6-time)*2);
      const theta = time * Math.PI / 3;
      for (const [key, angle] of Object.entries({AngleX:-30*Math.sin(theta),AngleY:27*Math.sin(theta)})) {
        input.params[key] = f*angle + (1-f)*(input.params[key]??0);
      }
    }
    const poses = rigs.map(({player}) => player.update({time,...input,physics:true}));
    if (i%2) continue;
    const frame = createImage(w*2,h,'#10192d');
    for (const [j,{rig,textures}] of rigs.entries()) {
      const list = buildRenderList(rig,poses[j],{background:'#10192d'});
      const shot = renderImage(list,textures,{viewBox:[182,0,w/2,h/2],scale:2,supersample:1});
      blitImage(frame,shot,j*w,0);
      const ink = j ? '#86efe4' : '#c1cce0';
      fillRect(frame,j*w+38,40,4,29,ink);
      drawText(frame,j*w+57,41,j?'v14':'v13',ink,{scale:4});
    }
    fillRect(frame,w-1,28,2,h-56,'#344161');
    fillRect(frame,0,h-4,2*w*(i+2)/720,4,'#78cde5');
    if (i===90 || i===270 || i===378)
      await writeFile(out+'/pair-'+i+'.png',encodePNG(frame));
    if (!encoder.stdin.write(frame.data)) await once(encoder.stdin,'drain');
  }
  encoder.stdin.end();
  const [code] = await done;
  if (code) throw Error('ffmpeg failed ' + code);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
