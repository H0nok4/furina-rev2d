/** Offline camera negatives. Simulate continuously, including the lead-in,
 * and cache the actual deformed V14 rig with an alpha channel at 60 Hz. */
import { buildRenderList } from '../Rev2D/src/core/index.ts';
import { loadModelFile } from '../Rev2D/src/node/load.ts';
import { renderImage } from '../Rev2D/src/render/index.ts';
import { Performer } from '../ryzachat_demo/src/performer.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants, zstdCompressSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { resolve,dirname } from 'node:path';

const self = fileURLToPath(import.meta.url);
const poc = resolve(dirname(self),'..');
const dir = resolve(poc,'../promo_v14/work/actor');
mkdirSync(dir,{recursive:true});
const fps=60, count=24*fps;
const smooth = (u:number) => u<=0 ? 0 : u>=1 ? 1 : u*u*(3-2*u);
const look = [
  [-2,-.53,.11],[0,-.53,.11],[.85,-.02,.01],[1.8,.08,.03],[2.45,-.65,.2],
  [3.35,.42,-.1],[4,0,0],[4.9,.32,.15],[5.55,-.34,.08],[6.25,-.34,-.03],
  [7.35,.42,.22],[8.28,-.8,.47],[9.54,-.08,.13],[10.1,.2,.36],[10.9,-.22,-.12],
  [11.45,.15,.14],[12.2,-.75,-.38],[13.28,.46,.44],[14.15,.71,.14],
  [15.05,-.41,-.09],[16,.3,.2],[17.72,-.33,.02],[18.1,-.51,.3],[19.45,.35,.12],
  [20.1,-.48,.04],[21.35,-.1,.04],[21.95,.02,-.02],[23.25,-.07,.04],[24.1,-.08,.04]
];
function gaze(t:number){
  const j=look.findIndex(k=>k[0]>t), a=look[j-1],b=look[j];
  const u=smooth((t-a[0])/(b[0]-a[0]));
  return [a[1]*(1-u)+b[1]*u,a[2]*(1-u)+b[2]*u] as const;
}
const timeline: [number,string][] = [
  [3.95,'welcome'],[5.95,'smug'],[7.95,'think'],[9.95,'surprised'],[11.95,'shy'],
  [13.95,'annoyed'],[15.95,'smug'],[17.95,'shy'],[19.95,'welcome']
];
async function shoot(first:number,last:number,test:boolean) {
  const {rig,textures}=await loadModelFile(resolve(poc,'furina_model/v14/furina_dialogue_pro.r2d.json'));
  if(!rig) throw new Error('Missing V14 rig');
  const actor=new Performer(rig), player=rig.player();
  let t=0;
  // Smile accents only. No dialogue or speech synthesis in this cut.
  actor.setMouthDrive(()=>{
    const peak=(c:number,d:number)=>Math.max(0,1-((t-c)/d)**2);
    if(t>16.25 && t<17.9) return {open:.24+.49*(.5+.5*Math.cos((t-16.55)*Math.PI*5)),vowel:'Mouth_A'};
    const open=.68*Math.max(peak(1.63,.3),peak(4.94,.45),peak(18.72,.32),peak(20.73,.33),peak(22.6,.32));
    return open>0 ? {open,vowel:'Mouth_A'} : null;
  });
  const trace=[];
  for (let i=-90;i<last;i++) {
    t=i/fps;
    const now=(i+90)/fps;
    for(const [at,id] of timeline) if(i===Math.round(at*fps)) actor.transitionTo(id,now);
    if(i===85 || i===1338) actor.triggerWink(now);
    if(i===957) actor.emote('laugh',now,2);
    if(i===1077) actor.emote('sparkle',now,2);
    actor.setPointerNormalized(...gaze(t));
    const input=actor.buildFrame(now,1/fps);
    const p=input.params;
    // A planted hand for the opening, then let the other arm present the stage.
    if(t<4.32) {
      p.PoseL_Idle=0; p.PoseL_HipMid=0; p.PoseL_Hip=1;
      p.PoseLSwing=.9*Math.sin(t*3); p.PoseLBend=1.4*Math.cos(t*3);
    }
    if (t<.3) p.EyeLOpen=p.EyeROpen=1;
    // Follow the changing eye line with a slower turn; all locks still run
    // through the physical solver, independently of the camera.
    const beat=(at:number,span:number)=>Math.abs(t-at)<span ? Math.cos((t-at)*Math.PI/(2*span))**2 : 0;
    p.AngleX+=-7*beat(-.08,1.1)-11*beat(2.75,.67)+8*beat(3.65,.6)
      +9*beat(6.84,.85)-9*beat(8.55,.69)+6*beat(9.62,.53)-6*beat(12.55,.73)
      -9*beat(14.53,.69)+8*beat(15.51,.61)-7*beat(18.48,.62)+7*beat(19.4,.68)-9*beat(21.2,1.21);
    p.AngleY+=-4*beat(1.6,.48)+4*beat(6.57,.49)+6*beat(10.26,.45)-4*beat(12.41,.48);
    p.AngleZ+=-3.4*beat(2.68,.81)+3*beat(8.85,.95)-3*beat(12.79,.66)+4*beat(18.51,.8);
    if(t>=21.44) {
      p.Eye_Smile=0; p.Eye_Normal=1;
      for(const key of ['EyeLOpen','EyeROpen']) p[key]*=1-.99*Math.exp(-(((t-21.45)/.068)**2));
    }
    if(t>21.28 && t<21.44) for(const key of ['EyeLOpen','EyeROpen']) p[key]*=1-.99*Math.exp(-(((t-21.45)/.068)**2));
    if(t>16.28 && t<17.91) {
      const a=Math.sin(Math.PI*(t-16.28)/1.63)**2;
      p.AngleY+=3*a*Math.sin(5*Math.PI*t);
      p.PoseRBend+=2.8*a*Math.cos(5*Math.PI*t);
    }
    if(t>6.32 && t<7.86) p.PoseRBend+=4.3*Math.sin((t-6.32)*Math.PI*3.9)*Math.sin((t-6.32)/1.54*Math.PI);
    if (t>18 && t<20) {
      const u=smooth((t-18)/.4)*(1-smooth((t-19.66)/.34));
      p.AngleX+=u*9; p.AngleY+=u*10; p.EyeBallX*=1-.85*u; p.EyeBallY*=1-.85*u;
    }
    const pose=player.update({time:now,...input,physics:true});
    if(i<first || (test && i%30!==0 && i!==1439)) continue;
    const full=i>=240 && i<360;
    const s=full?1.5:2.25;
    const height=full?1392:1088;
    const list=buildRenderList(rig,pose);
    const raw=renderImage(list,textures,{viewBox:[-8,-36,784,height],scale:s,supersample:1,background:[0,0,0,0]});
    const data=zstdCompressSync(raw.data,{params:{[constants.ZSTD_c_compressionLevel]:1}});
    writeFileSync(resolve(dir,i+'.zst'),data);
    trace.push({i,eyes:[p.EyeLOpen,p.EyeROpen],x:p.AngleX,y:p.AngleY,arm:Object.keys(p).filter(k=>/^Pose[LR]_/.test(k)&&p[k]>.9)});
    if(i%120===0) console.log('Actor',i);
  }
  writeFileSync(resolve(dir,'take-'+first+'.json'),JSON.stringify(trace));
}
async function run() {
  if(process.argv[2]==='chunk') return shoot(+process.argv[3], +process.argv[4],process.argv[5]==='test');
  const n=+(process.env.JOBS||6);
  await Promise.all(Array.from({length:n},async (_,j)=>{
    const child=spawn(process.execPath,[resolve(poc,'Rev2D/node_modules/tsx/dist/cli.mjs'),self,'chunk',
      String(Math.floor(j*count/n)),String(Math.floor((j+1)*count/n)),process.argv[2]||'all'],
      {windowsHide:true,stdio:'inherit'});
    const [code]=await once(child,'exit');
    if(code!==0) throw new Error('Actor worker '+j+' failed. '+code);
  }));
}
run().catch(e=>{console.error(e);process.exitCode=1});
