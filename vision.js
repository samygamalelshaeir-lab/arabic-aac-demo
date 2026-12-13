const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const models = 'https://storage.googleapis.com/mediapipe-models';
let runtime, hand, face;
export async function tracker(mode) {
  const { lib, files } = await (runtime ??= import(`${base}/vision_bundle.mjs`).then(async lib => ({lib,files:await lib.FilesetResolver.forVisionTasks(`${base}/wasm`)})).catch(e=>{runtime=null;throw e;}));
  if(mode==='hand'){
    return await (hand ??= lib.HandLandmarker.createFromOptions(files,{
      baseOptions:{modelAssetPath:`${models}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`},
      runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.7,minTrackingConfidence:.6,
    }).catch(e=>{hand=null;throw e;}));
  }
  return await (face ??= lib.FaceLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetPath:`${models}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`},
    runningMode:'VIDEO',numFaces:2,minFaceDetectionConfidence:.65,minTrackingConfidence:.6,
  }).catch(e=>{face=null;throw e;}));
}
const clamp = v => Math.min(1,Math.max(0,v));
const mirror = p=>p.map(({x,y})=>({x:1-x,y}));
export function handPoint(result,w,h){
  if(result.landmarks?.length!==1)return null;
  const p=mirror(result.landmarks[0]);
  const dist=(a,b)=>Math.hypot((p[a].x-p[b].x)*w,(p[a].y-p[b].y)*h);
  const size=dist(0,9);if(!size)return null;
  const [index,middle,ring,pinky]=[[6,8],[10,12],[14,16],[18,20]].map(([pip,tip])=>dist(0,tip)>dist(0,pip)*1.08);
  let c;
  if(index&&middle&&ring&&pinky)c=p[9];
  else if(index&&!middle&&!ring&&!pinky&&dist(4,8)/size>=.35&&dist(5,8)/size>=.45)c=p[8];
  else return null;
  if(c.x<0||c.x>1||c.y<0||c.y>1)return null;
  return [clamp((c.x-.15)/.7),clamp((c.y-.15)/.7)];
}
export function headPoint(result, state){
  if(result.faceLandmarks?.length!==1)return null;
  const {x,y}=result.faceLandmarks[0][1];
  if(!(x>0&&x<1&&y>0&&y<1))return null;
  state.center??=[1-x,y];
  return [clamp(.5+(1-x-state.center[0])/.23),clamp(.5+(y-state.center[1])/.21)];
}
export function irisPoint(result,w,h){
  if(result.faceLandmarks?.length!==1||result.faceLandmarks[0].length<478)return null;
  const p=mirror(result.faceLandmarks[0]), values=[];
  for(const ids of [[33,133,159,145,468],[362,263,386,374,473]]){
    let [a,b,u,l,c]=ids.map(i=>p[i]);
    if(b.x<a.x)[a,b]=[b,a];
    const dx=(b.x-a.x)*w,dy=(b.y-a.y)*h,n=Math.hypot(dx,dy);
    if(n<w*.018)return null;
    const ux=dx/n,uy=dy/n;
    const uv=(x,y)=>[(x*w*ux+y*h*uy)/n,(-x*w*uy+y*h*ux)/n];
    if(Math.abs(uv(l.x-u.x,l.y-u.y)[1])<.12)return null;
    const [x,y]=uv(c.x-a.x,c.y-a.y);
    if(!(x>-.08&&x<1.08&&y>-.4&&y<.4))return null;
    values.push([x,y,c.x,c.y]);
  }
  return values[0].map((x,i)=>(x+values[1][i])/2);
}
export const targets = [[.13,.09],[.87,.09],[.87,.89],[.13,.89]];
const median = a=>{const v=[...a].sort((x,y)=>x-y);const i=Math.floor(v.length/2);return v.length%2?v[i]:(v[i]+v[i-1])/2;};
export class Calibration{
  constructor(){this.reset();}
  reset(){this.points=[];this.samples=[];this.since=null;this.axes=null;this.mean=null;this.failed=false;}
  feed(raw,t){
    if(this.axes)return;
    if(!raw){this.samples=[];this.since=t;return;}
    this.since??=t;
    if(t-this.since<900)return;
    this.samples.push(raw.slice(0,2));
    if(this.samples.length<12||t-this.since<1500)return;
    this.points.push([0,1].map(i=>median(this.samples.map(p=>p[i]))));this.samples=[];this.since=t;
    if(this.points.length!==4)return;
    const [a,b,c,d]=this.points;
    const x=[0,1].map(i=>(b[i]+c[i]-a[i]-d[i])/2),y=[0,1].map(i=>(d[i]+c[i]-a[i]-b[i])/2);
    const det=x[0]*y[1]-x[1]*y[0];
    if(Math.hypot(...x)<.018||Math.hypot(...y)<.012||Math.abs(det)<.00025){this.reset();this.failed=true;this.since=t+700;return;}
    this.mean=[0,1].map(i=>this.points.reduce((sum,p)=>sum+p[i],0)/4);this.axes=[x,y,det];this.failed=false;
  }
  map(raw){
    if(!this.axes||!raw)return null;
    const [x,y,det]=this.axes,dx=raw[0]-this.mean[0],dy=raw[1]-this.mean[1];
    return [clamp(.5+(dx*y[1]-dy*y[0])/det*.74),clamp(.49+(x[0]*dy-x[1]*dx)/det*.8)];
  }
}
