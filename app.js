import {urgent,categories,letters} from './phrases.js';
import {tracker,handPoint,headPoint,irisPoint,Calibration,targets} from './vision.js';
const $=s=>document.querySelector(s);
const grid=$('#grid'), strip=$('#strip'), video=$('#preview'), status=$('#mode-status');
const announce=$('#announce'), hint=$('#hint'), actions=$('#actions'), confirm=$('#confirm'), cancel=$('#cancel');
const center=$('#center'), calLayer=$('#calibration'), calDot=$('#cal-dot'), calMsg=$('#cal-instruction');
const pointer=$('#pointer'), inner=$('#center-dot'), line=$('#gaze-line'), origin=$('#origin');
const cal=new Calibration(), head={center:null};
const selectMs=550,confirmMs=850,cancelMs=320,deadlineMs=12000;
let mode='mouse',page='home',backFromKeys='menu',typed='',pending=null,hover=null,hoverSince=0,progress=0,expires=0,rearm=false;
let speaking=false,output='',audioError='';
let cells=new Map(),mouse=null,stream=null,model=null,version=0,lastFrame=-1,lastInfer=-1,camPoint=null,iris=null,smoothed=null,opening=false;
let buttons = new Map();
const write={key:'write',label:'اكتب',action:'write'}, back={key:'back',label:'رجوع',action:'back'};
function cellList(){
  if(page==='home')return [...urgent.map(([key,label])=>({key,label,action:'wav'})),{key:'more',label:'حاجة تانية',action:'open',value:'menu'}];
  if(page==='menu')return Object.entries(categories).map(([key,[label]])=>({key,label,action:'open',value:key})).concat(write,back);
  if(page==='keyboard')return letters.map(value=>({key:`key-${value}`,label:value,action:'append',value})).concat(
    {key:'space',label:'مسافة',action:'append',value:' '},{key:'delete',label:'حذف',action:'delete'},{key:'say-typed',label:'نطق النص',action:'typed'},back);
  return categories[page][1].map((label,i)=>({key:`${page}-${i}`,label,action:'synth'})).concat(write,back);
}
function enabled(c){
  if(c.action==='typed')return !!typed.trim();
  if(c.action==='delete')return !!typed;
  if(c.action==='append')return typed.length<120&&(c.value!==' '||!!typed&&!typed.endsWith(' '));
  return true;
}
function progressBar(button){const bar=document.createElement('span');bar.className='progress';bar.hidden=true;bar.setAttribute('aria-hidden','true');bar.append(document.createElement('span'));button.append(bar);return bar;}
const confirmLabel=document.createTextNode('');confirm.append(confirmLabel);
const yesBar=progressBar(confirm),noBar=progressBar(cancel);
function renderPage(){
  const items=cellList(), cols={home:6,menu:4,keyboard:8}[page]??5;
  grid.style.setProperty('--cols',cols); grid.style.setProperty('--rows',Math.ceil(items.length/cols));grid.dataset.page=page;
  $('#page-title').textContent=({home:'اختر عبارة',menu:'حاجة تانية',keyboard:'اكتب عبارتك'})[page]??categories[page][0];
  grid.replaceChildren();cells=new Map();buttons=new Map();
  for(const c of items){
    const b=document.createElement('button');b.type='button';b.className='card';b.dataset.key=c.key;b.disabled=!enabled(c);b.textContent=c.label;
    if(!['wav','synth','append'].includes(c.action))b.classList.add('nav-cell');
    if(c.label.length>=9||(page==='keyboard'&&c.label.length>=6))b.classList.add('long');
    const bar=progressBar(b);grid.append(b);cells.set(c.key,c);buttons.set(c.key,{b,bar});
  }
}
function bar(el,value){el.hidden=value<=0;if(value>0)el.style.setProperty('--progress',value);}
function show(el,value){el.toggleAttribute('hidden',!value);}
const put=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
function renderState(){
  for(const [k,{b,bar:element}] of buttons){b.classList.toggle('selected',pending===k);b.classList.toggle('hovered',hover===k);bar(element,hover===k?progress:0);}
  const selected=cells.get(pending);
  strip.classList.toggle('selected',!!selected);strip.classList.toggle('confirming',!!selected&&hover==='confirm');strip.classList.toggle('error',!!audioError);
  actions.hidden=!selected;hint.hidden=!!selected;confirmLabel.nodeValue=selected&&['wav','synth','typed'].includes(selected.action)?'انطق الآن':'تأكيد';
  cancel.classList.toggle('hovered',hover==='cancel');bar(yesBar,hover==='confirm'?progress:0);bar(noBar,hover==='cancel'?progress:0);
  const selectedText=selected?.action==='typed'?typed.trim():selected?.label;
  put(announce,selected?`الاختيار: ${selectedText}`:speaking?`جارٍ النطق: ${output}`:audioError||
    (output?`تم تشغيل: ${output}`:page==='keyboard'?(typed.trim()||'النص فارغ'):'لن يُنطَق شيء قبل التأكيد'));
  put(hint,audioError?output:rearm?'حرّك المؤشر إلى الفراغ للمتابعة':page==='keyboard'?'اختر حرفًا أو انطق النص عندما تنتهي':speaking?'':'مرّر المؤشر فوق أحد الاختيارات');
}
function reset(arm=false){pending=null;hover=null;progress=0;rearm=arm;}
async function speak(c){
  output=c.action==='typed'?typed.trim():c.label;audioError='';speaking=true;
  try{
    if(c.action==='wav'){
      const path=`audio/${c.key}.wav`;
      if(ctx?.state==='running'){
        if(!clipBuffers.has(c.key)){
          const reply=await fetch(path);if(!reply.ok)throw new Error('missing audio');
          clipBuffers.set(c.key,await ctx.decodeAudioData(await reply.arrayBuffer()));
        }
        const src=ctx.createBufferSource();src.buffer=clipBuffers.get(c.key);src.connect(ctx.destination);
        await new Promise(res=>{src.onended=res;src.start();});
      }else{
        const audio=new Audio(path);audio.preload='auto';
        await new Promise((res,rej)=>{audio.addEventListener('ended',res,{once:true});audio.addEventListener('error',rej,{once:true});audio.play().catch(rej);});
      }
    }else{
      const synth=window.speechSynthesis;
      const voices=synth?.getVoices().filter(v=>/^ar(?:[-_]|$)/i.test(v.lang))??[];
      if(!voices.length){audioError='لا يوجد صوت عربي متاح في المتصفح';return;}
      const voice=voices.find(v=>v.localService&&/^ar[-_]EG$/i.test(v.lang))??voices.find(v=>v.localService)??voices.find(v=>/^ar[-_]EG$/i.test(v.lang))??voices[0];
      const speech=new SpeechSynthesisUtterance(output);speech.voice=voice;speech.lang=voice.lang;
      await new Promise((res,rej)=>{const timer=setTimeout(()=>{synth.cancel();rej(new Error('voice timeout'));},25000);speech.onend=()=>{clearTimeout(timer);res();};speech.onerror=e=>{clearTimeout(timer);rej(e);};synth.speak(speech);});
    }
  }catch(e){
    audioError=e.name==='NotAllowedError'?'انقر داخل الصفحة لتفعيل الصوت، ثم حاول مرة أخرى':'تعذّر تشغيل الصوت • تحقّق من السماعات';
  }finally{speaking=false;renderState();}
}
function commit(c){
  output='';audioError='';
  switch(c.action){
    case 'open':page=c.value;break;
    case 'write':backFromKeys=page;page='keyboard';break;
    case 'back':page=({menu:'home',keyboard:backFromKeys})[page]??'menu';break;
    case 'append':typed+=c.value;break;
    case 'delete':typed=typed.slice(0,-1);break;
    default:void speak(c);return;
  }
  renderPage();
}
function rectHit(rect,p){return p&&p[0]>=rect.left&&p[0]<=rect.right&&p[1]>=rect.top&&p[1]<=rect.bottom;}
function hit(p,includeAll){
  if(!p)return null;
  if(pending||includeAll){
    if(rectHit(confirm.getBoundingClientRect(),p))return 'confirm';
    if(rectHit(cancel.getBoundingClientRect(),p))return 'cancel';
    if(includeAll){const r=strip.getBoundingClientRect(),w=Math.min(r.width*.24,233);if(p[1]>r.bottom-69&&p[1]<r.bottom-8&&(p[0]<r.left+14+w||p[0]>r.right-14-w))return 'blocked';}
    if(pending&&!includeAll)return null;
  }
  for(const [k,{b}] of buttons) if(rectHit(b.getBoundingClientRect(),p)&&(!b.disabled||includeAll))return k;
  return null;
}
function dwell(t,p){
  if(document.visibilityState!=='visible'||!document.hasFocus()){reset();return;}
  if(speaking||opening||(mode==='gaze'&&!cal.axes))return;
  if(pending&&t>=expires)reset(true);
  const target=hit(p,rearm);
  if(rearm){if(!target)rearm=false;return;}
  const valid=pending?(['confirm','cancel'].includes(target)?target:null):(cells.has(target)?target:null);
  if(valid!==hover){hover=valid;hoverSince=t;}
  const delay=valid==='confirm'?confirmMs:valid==='cancel'?cancelMs:selectMs;
  progress=valid?Math.min(1,(t-hoverSince)/delay):0;
  if(progress<1)return;
  if(pending){const c=cells.get(pending);reset(true);if(valid==='confirm'&&c&&enabled(c))commit(c);}
  else{pending=valid;expires=t+deadlineMs;hover=null;progress=0;}
}
const statuses={mouse:'التحكّم بالفأرة • الكاميرا متوقفة',opening:'جارٍ فتح الكاميرا وتحميل التتبّع',lost:'لم يُرصد الهدف بوضوح',tracking:'التتبّع يعمل',unavailable:'الكاميرا غير متاحة • التحكّم بالفأرة',insecure:'الكاميرا تحتاج إلى اتصال آمن • التحكّم بالفأرة',denied:'لم يُمنح إذن الكاميرا • التحكّم بالفأرة',modelError:'تعذّر تحميل التتبّع • التحكّم بالفأرة'};
function setStatus(key){put(status,statuses[key]??key);}
function stop(s){s?.getTracks().forEach(t=>t.stop());}
function modes(){for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',String(b.dataset.mode===mode));center.hidden=!['head','gaze'].includes(mode);center.textContent=mode==='gaze'?'معايرة':'ضبط المركز';}
function clearCamera(){stop(stream);stream=null;video.srcObject=null;video.hidden=true;model=null;camPoint=null;smoothed=null;iris=null;lastInfer=lastFrame=-1;cal.reset();head.center=null;}
function fallback(key){clearCamera();mode='mouse';opening=false;reset(true);modes();setStatus(key);}
async function switchMode(next){
  const attempt=++version;clearCamera();reset(true);mode=next;opening=next!=='mouse';modes();
  if(!opening){setStatus('mouse');return;}
  if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){fallback('insecure');return;}
  setStatus('opening');
  try{
    const s=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},facingMode:'user'},audio:false});
    if(attempt!==version){stop(s);return;}
    stream=s;s.getVideoTracks().forEach(t=>t.addEventListener('ended',()=>{if(attempt===version){++version;fallback('unavailable');}},{once:true}));
    video.srcObject=s;await video.play();if(attempt!==version)return;
    try{const current=await tracker(mode);if(attempt!==version)return;model=current;}
    catch(e){if(attempt===version){console.warn('MediaPipe load:',e);fallback('modelError');}return;}
    opening=false;video.hidden=mode!=='gaze';setStatus('lost');
  }catch(e){if(attempt===version){console.warn('Camera:',e.name);fallback(e.name==='NotAllowedError'?'denied':'unavailable');}}
}
function smooth(p){if(!p){smoothed=null;return null;}if(smoothed){const a=Math.hypot(p[0]-smoothed[0],p[1]-smoothed[1])>.12?.65:.38;p=p.map((v,i)=>smoothed[i]+a*(v-smoothed[i]));}return smoothed=p;}
function camera(t){
  if(!model||video.readyState<2){camPoint=null;iris=null;return;}
  if(t-lastInfer<31||video.currentTime===lastFrame){if(t-lastInfer>250){camPoint=null;iris=null;smoothed=null;setStatus('lost');}return;}
  lastFrame=video.currentTime;lastInfer=t;
  try{
    const result=model.detectForVideo(video,t);
    let p;
    if(mode==='hand')p=handPoint(result,video.videoWidth,video.videoHeight);
    else if(mode==='head')p=headPoint(result,head);
    else{iris=irisPoint(result,video.videoWidth,video.videoHeight);cal.feed(iris,t);p=cal.map(iris);}
    camPoint=smooth(p);setStatus(mode==='gaze'&&!cal.axes?'معايرة العين • انظر إلى النقطة':p?'tracking':'lost');
  }catch(e){console.warn('MediaPipe inference:',e);fallback('modelError');}
}
function mapped([x,y]){const r=grid.getBoundingClientRect(),end=strip.getBoundingClientRect().bottom-12,mid=(r.top+r.bottom)/2;
  return [r.left+4+x*(r.width-8),y<.5?r.top+y*2*(mid-r.top):mid+(y-.5)*2*(end-mid)];}
function place(el,p){show(el,!!p);if(p){el.setAttribute('cx',p[0]);el.setAttribute('cy',p[1]);}}
function feedback(p){
  if(mode==='mouse')p=null;place(pointer,p);place(inner,p);
  const q=mode==='gaze'&&p&&iris?video.getBoundingClientRect():null;
  if(q){const o=[q.left+q.width*iris[2],q.top+q.height*iris[3]];place(origin,o);show(line,true);for(const [k,v] of Object.entries({x1:o[0],y1:o[1],x2:p[0],y2:p[1]}))line.setAttribute(k,v);}
  else{place(origin,null);show(line,false);}
  const calibrating=mode==='gaze'&&!cal.axes&&!opening;
  show(calLayer,calibrating);
  if(calibrating){const i=cal.points.length,[x,y]=mapped(targets[i]);calDot.style.left=`${x}px`;calDot.style.top=`${y}px`;put(calDot,'١٢٣٤'[i]);put(calMsg,cal.failed?'لم تنجح المعايرة. حاول مرة أخرى.':'انظر إلى النقطة وثبّت رأسك حتى تنتقل تلقائيًا');}
}
let ctx=null;
const clipBuffers=new Map();
function armAudio(){
  const C=window.AudioContext??window.webkitAudioContext;if(!C)return;
  try{ctx??=new C();if(ctx.state!=='running')ctx.resume().catch(()=>{});}catch{}
  window.speechSynthesis?.getVoices();
}
for(const b of document.querySelectorAll('[data-mode]'))b.addEventListener('click',()=>{armAudio();void switchMode(b.dataset.mode);});
center.addEventListener('click',()=>{reset(true);if(mode==='head')head.center=null;if(mode==='gaze')cal.reset();});
window.addEventListener('pointerdown',armAudio,{passive:true});
window.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'||e.pointerType==='pen')mouse=[e.clientX,e.clientY];},{passive:true});
window.addEventListener('pointerout',e=>{if(!e.relatedTarget)mouse=null;});
window.addEventListener('keydown',e=>{
  armAudio();if(e.key==='Escape'){reset(true);renderState();}
});
window.addEventListener('blur',()=>{mouse=null;reset();});
window.addEventListener('pagehide',()=>{++version;clearCamera();});
window.addEventListener('resize',()=>{if(mode==='gaze'){cal.reset();reset(true);}});
function frame(t){
  if(mode!=='mouse'&&!opening&&document.visibilityState==='visible'&&document.hasFocus())camera(t);
  const p=mode==='mouse'?mouse:camPoint?mapped(camPoint):null;
  dwell(t,p);renderState();feedback(p);requestAnimationFrame(frame);
}
renderPage();modes();requestAnimationFrame(frame);
