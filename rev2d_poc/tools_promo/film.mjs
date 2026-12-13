// Art direction and camera moves for the two release cuts. All strokes and
// lighting are drawn at delivery resolution; the model is rendered by Rev2D.
import { createCanvas, ImageData, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { dirname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const home=dirname(fileURLToPath(import.meta.url));
export const out=resolve(home,'../../promo_v14');
export const work=resolve(out,'work');
const fonts={name:'STZHONGS.TTF', small:'msyh.ttc', latin:'GARA.TTF', ital:'GARAIT.TTF', roman:'GARA.TTF'};
for(const [id,file] of Object.entries(fonts)){
  if(!GlobalFonts.registerFromPath(resolve(process.env.WINDIR||'C:/Windows','Fonts',file),'scene'+id))
    throw Error('Missing typeface '+file);
}
const pi=Math.PI, tau=2*pi;
const clamp=v=>Math.min(1,Math.max(0,v));
const ease=u=>(u=clamp(u),u*u*(3-2*u));
const rise=u=>1-(1-clamp(u))**3;
const frac=u=>u-Math.floor(u);
const mix=(a,b,r)=>a+(b-a)*r;
const ink='#fff9e4', gold='#f8d491', cool='#c5eaff';
const colors=(gr,...entries)=>{for (const [p,c] of entries)gr.addColorStop(p,c);return gr};
function text(g,str,y,face,size,c,spacing=0,sw=0) {
  g.save(); g.font=size+'px scene'+face;g.textAlign='center';g.textBaseline='alphabetic';
  g.fillStyle=c;
  const chars=spacing?[...str]:[str], widths=chars.map(q=>g.measureText(q).width);
  let x=-(widths.reduce((a,b)=>a+b,0)+(chars.length-1)*spacing)/2;
  chars.forEach((q,i)=>{
    if(sw){g.strokeStyle=c;g.lineJoin='round';g.lineWidth=sw;g.strokeText(q,x+widths[i]/2,y)}
    g.fillText(q,x+widths[i]/2,y);x+=spacing+widths[i];
  });
  g.restore();
}
function line(g,x0,y0,x1,y1,c,w=1.8) {
  g.beginPath();g.moveTo(x0,y0);g.lineTo(x1,y1);g.lineWidth=w;g.strokeStyle=c;g.stroke();
}
function petal(g,x,y,r,c,stretch=1.5) {
  g.save();g.translate(x,y);g.scale(r,r*stretch);g.beginPath();g.moveTo(1,0);
  for(let j=0;j<4;j++){g.quadraticCurveTo(.15,.15,0,1);g.rotate(pi/2)}
  g.closePath();g.fillStyle=c;g.fill();g.restore();
}
function ellipse(g,x,y,rx,ry,c) {
  g.fillStyle=c;g.beginPath();g.ellipse(x,y,rx,ry,0,0,tau);g.fill();
}
// A small coronet with two side arches and a cut sapphire.
function crest(g,cy,t){
  g.save();g.translate(0,cy);
  for(const s of [-1,1]){
    g.save();g.scale(s,1);g.strokeStyle=gold;g.lineWidth=2.6;
    g.beginPath();g.moveTo(0,17);g.quadraticCurveTo(17,17,29,21);g.quadraticCurveTo(30,7,42,-11);
    g.bezierCurveTo(14,10,19,-8,0,-24);g.stroke();
    g.beginPath();g.moveTo(1,24);g.quadraticCurveTo(16,24,27,28);g.stroke();
    ellipse(g,44,-14,3.2,3.2,ink);
    g.beginPath();g.moveTo(55,6);g.bezierCurveTo(80,-9,94,22,137,4);
    g.bezierCurveTo(147,0,154,-5,164,-4);g.lineWidth=1.4;g.stroke();
    line(g,133,6,243,6,gold,1.5);petal(g,255,6,5,ink);
    g.restore();
  }
  petal(g,0,-28,6+Math.sin(t*3),ink);
  petal(g,0,0,10,cool,1.32);
  g.restore();
}
function ornament(g,y,half,t) {
  g.save();g.translate(0,y);g.lineCap='round';
  for(const s of [-1,1]){
    g.save();g.scale(s,1);line(g,19,0,half,0,gold,1.65);
    line(g,half*.48,5,half*.87,5,'#f8d491ad',1);
    g.beginPath();g.moveTo(15,0);g.quadraticCurveTo(41,18,59,3);g.bezierCurveTo(80,-14,91,6,78,8);
    g.strokeStyle=gold;g.lineWidth=1.4;g.stroke();
    petal(g,half+9,0,4,gold);g.restore();
  }
  petal(g,0,0,9,ink);const x=mix(-half,half,frac(t/3.1));
  const rad=colors(g.createRadialGradient(x,0,0,x,0,28),[0,'#fff8d9c0'],[1,'#fddc9500']);
  ellipse(g,x,0,28,28,rad);petal(g,x,0,3.8,ink);g.restore();
}
function title(g,x,y,zoom,time,ending) {
  // The reveal is built out of the name, a moving rule and its own crest.
  const t=time;
  g.save();g.translate(x,y);g.scale(zoom,zoom);g.translate(0,(1-rise((t+.12)/.8))*28);
  g.globalAlpha*=ending?ease((t+.04)/.44):.72+.28*ease(t/.4);
  crest(g,-192,t);
  g.shadowColor='#071733c0';g.shadowBlur=12;g.shadowOffsetY=3;
  text(g,'FURINA',-98,'latin',51,gold,18+10*(1-rise(t/1.12)),.45);
  const pearl=colors(g.createLinearGradient(0,-65,0,95),[0,'#fff6dd'],[.4,'#ffffff'],[1,'#c3e3ff']);
  text(g,'芙宁娜',68,'name',164,pearl,22+8*(1-rise(t/.9)),1.4);
  g.shadowBlur=0;g.shadowOffsetY=0;
  g.save();g.scale(.5+.5*rise((t-.05)/.82),1);ornament(g,125,297,t);g.restore();
  g.globalAlpha*=ending?ease((t+.05)/.47):.85+.15*ease(t/.4);
  g.translate(0,191+12*(1-rise((t-.05)/.55)));
  g.shadowColor='#06102a';g.shadowBlur=9;
  g.save();g.translate(-145,1);text(g,'Live2D',17,'latin',62,ink,0,1.0);g.restore();
  petal(g,-20,-2,6,gold);
  g.translate(128,0);
  text(g,'免费配布',18,'name',56,gold,8,1.4);
  g.restore();
}
const expressions=[
  ['迎宾','Bienvenue'],['得意','Fierté'],['思考','Réflexion'],['惊讶','Surprise'],
  ['害羞','Timidité'],['生气','Colère'],['掩嘴笑','Rire'],['星星眼','Émerveillement']
];
function label(g,x,y,z,n,r) {
  g.save();g.translate(x,y+16*(1-rise(r/.32)));g.scale(z,z);
  g.globalAlpha*=ease(r/.21)*(1-ease((r-1.76)/.22));
  g.shadowColor='#00112f';g.shadowBlur=9;g.shadowOffsetY=2;
  const [cn,fr]=expressions[n];
  text(g,cn,0,'name',75,ink,10,1);
  g.shadowBlur=0;g.shadowOffsetY=0;
  g.save();g.scale(.48+.52*rise(r/.39),1);
  for(const s of [-1,1]){
    line(g,15*s,34,s*135,34,gold,1.5);
    petal(g,s*141,34,4.5,gold);
  }
  petal(g,0,34,7.8,gold);g.restore();
  g.shadowBlur=6;g.shadowColor='#00112f';
  text(g,fr,94,'ital',46,gold,0,.4);
  g.restore();
}
function frame(g,w,h,vert){
  // Thin corner inlays, with the same pointed ogee motif as the window.
  const d=vert?32:36;
  for(const sy of [-1,1])for(const sx of [-1,1]){
    g.save();g.translate(sx<0?w-d:d,sy<0?h-d:d);g.scale(sx,sy);
    const lc=colors(g.createLinearGradient(0,0,245,245),[0,'#f9db9eea'],[.45,'#e9bf796b'],[1,'#e9bf7900']);
    g.lineWidth=1.6;g.strokeStyle=lc;g.beginPath();g.moveTo(440,0);g.lineTo(64,0);
    g.bezierCurveTo(32,0,39,31,14,14);g.bezierCurveTo(31,39,0,32,0,64);g.lineTo(0,440);g.stroke();
    g.lineWidth=1;g.beginPath();g.moveTo(151,8);g.lineTo(85,8);
    g.bezierCurveTo(47,8,74,33,41,37);g.bezierCurveTo(12,39,23,64,10,72);
    g.quadraticCurveTo(8,80,8,110);g.stroke();petal(g,2,2,5,gold,1.1);
    petal(g,36,36,4,ink,1.25);g.restore();
  }
}

function bubbleSprite(){
  const b=createCanvas(300,300),g=b.getContext('2d');
  g.translate(150,150);
  const size=104;
  const radial=colors(g.createRadialGradient(0,0,20,0,0,size),[0,'#849dff00'],[.65,'#99dfff04'],[.86,'#9edfff13'],[1,'#b1dcff67']);
  ellipse(g,0,0,size,size,radial);
  const sheen=colors(g.createLinearGradient(-94,-70,90,103),[0,'#9fecff'],[.28,'#929bffa2'],[.56,'#88f5ff4c'],[.85,'#fff5c5cb'],[1,'#a6dbffe1']);
  g.beginPath();g.arc(0,0,size,0,tau);g.strokeStyle=sheen;g.lineWidth=2.4;g.stroke();
  g.lineCap='round';g.beginPath();g.arc(0,0,92,3.8,4.39);g.strokeStyle='#d6fdffcc';g.lineWidth=7;g.stroke();
  g.beginPath();g.arc(0,0,97,.67,1.58);g.strokeStyle='#b7dffcc4';g.lineWidth=3;g.stroke();
  ellipse(g,-83,-37,6,9,'#ffffffdb');ellipse(g,75,45,6,6,'#fffae8ba');
  return b;
}
function lightSprite(){
  const b=createCanvas(180,180),g=b.getContext('2d');
  const light=colors(g.createRadialGradient(90,90,0,90,90,90),[0,'#fffdfb'],[.10,'#ffecb797'],[.5,'#ffdc9570'],[1,'#ffca6600']);
  ellipse(g,90,90,90,90,light);
  return b;
}
function floating(g,w,h,t,orbs,light,actorX,vertical) {
  const seed=k=>frac(Math.sin(k*913.53+1.42)*15476.3);
  g.save();g.globalCompositeOperation='screen';
  for(let j=0;j<162;j++){
    const z=seed(192+j),p=seed(400+j)*tau;
    const x=w*seed(j+7)+Math.cos(t*(.22+z*.29)+p)*38;
    const y=(h+100)*frac(seed(2017-j)-t*(.014+.03*z))-50;
    const a=.18+.71*(.5+.5*Math.sin(t*(1+z)+p))**2;
    const near=Math.abs(x-actorX)<(vertical?350:305) && y<h*.72;
    g.globalAlpha=a*(near?.28:1);
    const r=1+z*z*2.2;
    if(j%5===0){g.globalAlpha*=.46;g.drawImage(light,x-9*r,y-9*r,18*r,18*r)}
    else if(j%7===0)petal(g,x,y,2*r,'#fff6db');
    else ellipse(g,x,y,r,r,'#ffe6b2');
  }
  for(let j=0;j<17;j++){
    const depth=seed(j+8);
    const y=frac(seed(900+j)-t*(.034+.039*depth))*(h+400)-200;
    const x=(j%2?w:0)+(j%2?-1:1)*(w*seed(j+11)*(vertical?.17:.29)+55*Math.cos(j+t*.5));
    const r=17+Math.pow(depth,2.7)*85;
    g.globalAlpha=.24+.34*depth;
    if(Math.abs(x-actorX)<285)g.globalAlpha*=.35;
    g.drawImage(orbs,x-r*1.5,y-r*1.5,3*r,3*r);
  }
  g.restore();
}

export function camera(t,portrait) {
  const j=Math.floor(t/2),u=t/2-j;
  const book=t<4||t>=20, end=t>=20;
  const phase=book?(t%4)/4:u;
  // Each entry specifies a two-second move (except the opening and end card).
  // x is the world-space axis at 378. y is the projected top of the rig.
  const landscape=[
    [1360,1320,49,31,1.71,1.93],[1360,1320,49,31,1.71,1.93],
    [968,955,49,44,.666,.697],[1020,954,34,26,1.48,1.61],
    [920,960,37,18,1.87,2.04],[903,928,30,39,1.65,1.51],
    [1024,991,23,22,1.94,2.13],[945,990,28,31,1.69,1.58],
    [921,973,27,20,1.85,2.01],[1035,963,10,2,2.06,2.24],
    [483,522,29,41,1.49,1.39],[483,522,29,41,1.49,1.39],
  ];
  const mobile=[
    [541,502,145,108,1.89,2.02],[541,502,145,108,1.89,2.02],
    [505,485,120,96,.988,1.038],[477,474,138,97,1.73,1.91],
    [562,579,123,89,2.0,2.22],[451,451,118,141,1.73,1.72],
    [486,516,129,97,2.05,2.09],[466,479,118,133,1.84,1.79],
    [516,538,107,83,2.13,2.27],[513,512,124,94,2.17,2.23],
    [423,448,135,129,1.714,1.74],[423,448,135,129,1.714,1.74]
  ];
  const [x0,x1,y0,y1,s0,s1]=(portrait?mobile:landscape)[j];
  const v=.28*phase+.72*ease(phase);
  return {x:mix(x0,x1,v),y:mix(y0,y1,v),s:mix(s0,s1,v),book,end,j,u};
}

function gradientRect(g,w,h,gr) {g.fillStyle=gr;g.fillRect(0,0,w,h)}
function scenery(w,h,portrait,bg,j,blur) {
  const c=createCanvas(w+160,h+160),g=c.getContext('2d');
  const full=j===2;
  const scale=Math.max((w+200)/bg.width,(h+200)/bg.height)*(full?1:(j%2?1.19:1.08));
  g.filter='blur('+blur+'px)';
  g.drawImage(bg,(w+160-bg.width*scale)/2,(h+160-bg.height*scale)*(full?.89:.3),bg.width*scale,bg.height*scale);
  g.filter='none';
  return c;
}

function plate(w,h,portrait,kind){
  const c=createCanvas(w,h),g=c.getContext('2d');
  const mid=kind==='stage';
  g.fillStyle=mid?'#08183b43':'#0619414f';g.fillRect(0,0,w,h);
  gradientRect(g,w,h,colors(g.createRadialGradient(w*.5,h*.42,h*.12,w*.5,h*.42,Math.max(w,h)*.62),
    [0,'#070f2500'],[.42,'#050d271c'],[.85,'#07132c91'],[1,'#040920ba']));
  if(!mid) {
    if(!portrait) {
      const axis=kind==='intro'?g.createLinearGradient(0,0,w,0):g.createLinearGradient(w,0,0,0);
      gradientRect(g,w,h,colors(axis,[0,'#03102aee'],[.28,'#071734e4'],[.44,'#0a2253bb'],[.67,'#11285300']));
    }
  }else {
    if(!portrait){
      gradientRect(g,w,h,colors(g.createRadialGradient(191,h-192,14,191,h-192,610),[0,'#051331ec'],[.36,'#071936ba'],[1,'#0c1e4d00']));
    }
  }
  return c;
}

export async function makeFilm(portrait) {
  const w=portrait?1080:1920,h=portrait?1920:1080;
  const c=createCanvas(w,h),g=c.getContext('2d');
  const bg=await loadImage(resolve(home,'../furina_model/stage/backdrop.jpg'));
  const sets=new Map(),layers=new Map();
  const orb=bubbleSprite(),glow=lightSprite();
  const border=createCanvas(w,h);frame(border.getContext('2d'),w,h,portrait);
  const actors=new Map();
  function draw(i) {
    const t=i/60;
    const {x,y,s,book,end,j,u}=camera(t,portrait),full=j===2;
    const set=full?2:(book?1:j%2?3:4),key=book?(end?'end':'intro'):'stage';
    if(!sets.has(set)) sets.set(set,scenery(w,h,portrait,bg,set,full?2.5:(book?11:8)));
    if(!layers.has(key))layers.set(key,plate(w,h,portrait,key));
    g.save();
    const r=(t%4)/4;
    const bx=book?Math.cos(r*pi)*30:Math.sin(t*.85)*26;
    const by=book?Math.sin(t*.77)*14:Math.sin(t*.58)*14;
    g.fillStyle='#0a1735';g.fillRect(0,0,w,h);
    g.drawImage(sets.get(set),-80+bx,-80+by);
    g.drawImage(layers.get(key),0,0);
    if(full) {
      g.save();g.translate(x,y+1310*s);g.scale(s,s*.15);
      ellipse(g,0,0,243,240,colors(g.createRadialGradient(0,0,1,0,0,240),[0,'#00081bb5'],[1,'#08133300']));
      for (const side of [-1,1]) ellipse(g,side*87,0,67,64,colors(g.createRadialGradient(side*87,0,1,side*87,0,67),[0,'#000311c5'],[1,'#010a2600']));
      g.restore();
    }
    // Native straight-alpha source cache, in rig coordinates. Keep continuous
    // subpixel moves even when panning slowly across fine highlights.
    const scale=full?1.5:2.25,aw=784*scale,ah=(full?1392:1088)*scale;
    if(!actors.has(aw)) actors.set(aw,createCanvas(aw,ah));
    const a=actors.get(aw);
    const arr=zstdDecompressSync(readFileSync(resolve(work,'actor',i+'.zst')));
    a.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(arr.buffer,arr.byteOffset,arr.length),aw,ah),0,0);
    g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
    g.drawImage(a,x-386*s,y-36*s,784*s,(full?1392:1088)*s);
    if(portrait) {
      // Keep the baseline clear of the glove and legs in the phone framing.
      const start=full?.70:book?.46:.59;
      const scrim=colors(g.createLinearGradient(0,h,0,h*start),
        [0,'#040e27fb'],[.28,'#06132bf2'],[.48,'#071932da'],[.71,'#0b214580'],[1,'#0c143000']);
      gradientRect(g,w,h,scrim);
    }
    floating(g,w,h,t,orb,glow,x,portrait);
    if(j===9 || (t>1.4&&t<2.21) || (t>22.3&&t<23.11)){
      // Short answering glints outside the silhouette, on the wink and the final reaction.
      const beat=j===9?t-18.17:t<4?t-1.4:t-22.3;
      g.save();g.globalCompositeOperation='screen';
      for(let m=0;m<(j===9?6:2);m++){
        const u=clamp((beat-m*.099)/.56);
        const k=Math.sin(pi*u)**1.7;
        const cx=x+(m%2===1 && j===9?1:-1)*s*(142+u*18+15*(m%3));
        const cy=y+s*(265-46*(m%3)-u*35);
        g.globalAlpha=k*.56;g.drawImage(glow,cx-47,cy-47,94,94);
        g.globalAlpha=k;petal(g,cx,cy,Math.max(.02,k*(m%3===0?17:11)),ink,1.6);
      }
      g.restore();
    }
    g.drawImage(border,0,0);
    if(book) {
      g.save();
      if(!end) g.globalAlpha*=1-ease((t-3.65)/.34);
      title(g,portrait?540:end?1438:511,portrait?1440:527,portrait?1.12:1.05,t%4,end);
      g.restore();
    }else{
      label(g,portrait?540:258,portrait?(full?1634:1552):846,portrait?1.23:1,j-2,u*2);
    }
    // A foamy sweep travels across the two changes of act.
    const delta=t<12?t-4:t-20;
    if(Math.abs(delta)<.47) {
      const dir=delta+.47, wave=mix(-.57,1.57,ease(dir/.94));
      g.save();g.globalCompositeOperation='screen';
      g.translate(w*wave,h/2);g.rotate(.34);
      const beam=colors(g.createLinearGradient(-w*.43,0,w*.31,0),[0,'#73c3ff00'],[.41,'#7bb9ff69'],[.58,'#c4f5ffda'],[.69,'#fff6d585'],[1,'#e3fbff00']);
      g.fillStyle=beam;g.fillRect(-w*.43,-2*h,w*.76,4*h);
      for(let k=0;k<30;k++){
        const xx=w*.38*Math.cos(k*713.1), yy=h*(((k*.618)%1)-.52)*1.65;
        const size=50+104*frac(k*.2366);g.globalAlpha=.7;
        g.drawImage(orb,xx-size,yy-size,2*size,2*size);
      }
      g.restore();
    }
    g.restore();
    return c;
  }
  return {draw,w,h};
}
