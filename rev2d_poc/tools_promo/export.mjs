/** Render both aspect ratios or select one with "wide" or "phone".
 * Use 4-second closed-GOP chunks to keep rerenders and memory bounded. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync,renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFilm, out, work } from './film.mjs';
const me=fileURLToPath(import.meta.url);
const delivery={wide:'Furina_16x9',phone:'Furina_9x16'};
function ffmpeg(args,pipe=false){
  const p=spawn('ffmpeg',['-nostdin','-loglevel','error','-y',...args],
    {cwd:work, windowsHide:true,stdio:[pipe?'pipe':'ignore','inherit','inherit']});
  const done=once(p,'close').then(([code])=>{if(code!==0)throw new Error('Encoder exited '+code)});
  return {p,done};
}
async function part(mode,j){
  const {draw,w,h}=await makeFilm(mode==='phone');
  const {p,done}=ffmpeg(['-f','rawvideo','-pix_fmt','rgba','-s',w+'x'+h,'-r','60','-i','pipe:0',
    '-an','-filter_threads','1','-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v','libx264','-threads','3','-preset','fast','-crf','15','-g','120','-colorspace','bt709',
    '-color_primaries','bt709','-color_trc','bt709','-video_track_timescale','60000',mode+j+'.mp4'],true);
  for(let i=j*240; i<(j+1)*240;i++){
    const canvas=draw(i);
    if(i===101) writeFileSync(resolve(out,delivery[mode]+'_cover.png'),canvas.toBuffer('image/png'));
    // Canvas backing storage is mutable: the pipe must finish this frame before the next draw.
    if(!p.stdin.write(canvas.data()))await once(p.stdin,'drain');
    if(i%120===119) console.log(mode,i+1);
  }
  p.stdin.end();
  await done;
}
async function mix(mode) {
  const files=Array.from({length:6},(_,j)=>"file '"+mode+j+".mp4'").join('\n');
  writeFileSync(resolve(work,mode+'.txt'),files+'\n');
  // Each chunk is an exact 240-frame interval. Read the contiguous
  // original score only once to avoid any AAC priming at internal cuts.
  await ffmpeg(['-f','concat','-safe','0','-i',mode+'.txt','-i','music.wav','-map','0:v:0','-map','1:a:0',
    '-c:v','copy','-c:a','aac','-b:a','256k','-ar','48000','-t','24','-movflags','+faststart',
    '-metadata','title=芙宁娜 · Live2D 免费配布','-metadata','comment=Furina | Fan-made model showcase',
    mode+'.mux.mp4']).done;
  renameSync(resolve(work,mode+'.mux.mp4'),resolve(out,delivery[mode]+'.mp4'));
}
async function main(){
  const [verb,kind,num]=process.argv.slice(2);
  if(verb==='part')return part(kind,+num);
  const modes=delivery[verb]?[verb]:['wide','phone'];
  if(verb==='cover'){
    for(const mode of modes){
      const film=await makeFilm(mode==='phone');
      writeFileSync(resolve(out,delivery[mode]+'_cover.png'),film.draw(101).toBuffer('image/png'));
    }
    return;
  }
  for(const mode of modes){
    const jobs=[0,1,2,3,4,5];
    if(verb!=='mix')await Promise.all(Array.from({length:+(process.env.JOBS||5)},async()=>{
      while(jobs.length){
        const j=jobs.shift();
        const proc=spawn(process.execPath,[me,'part',mode,String(j)],{stdio:'inherit',windowsHide:true});
        const [code]=await once(proc,'exit');
        if(code!==0) throw Error('Unable to render '+mode+' shot '+j);
      }
    }));
    await mix(mode);
    console.log('Wrote',delivery[mode]);
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
