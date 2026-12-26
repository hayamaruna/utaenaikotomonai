const $=id=>document.getElementById(id), R=44100, defs=[['g','声の太さ',-100,100],['T','明るさ',-100,100],['B','息遣い',0,100],['C','子音',-100,100],['K','張り',0,100],['A','立ち上がり',0,100],['F','語尾',0,100],['t','音程補正',-1200,1200]];
let clips=[], clipSelected=-1; let limit=64, topPitch=108, rows=97;let notes=[], selected=-1, history=[], bank=new Map(), files=new Map(), decoded=new Map(), ctx, playing, generation=0, busy=false, cache=new Map(), bankId=0, demo=false;const zeros=()=>defs.map(()=>0), status=s=>$('status').textContent=s; let worker; try{worker=new Worker('worker.js')}catch(e){status('合成エンジン起動失敗: '+e.message)}; worker??={postMessage(){throw Error('合成エンジンを起動できません')}};let seq=0,pending=new Map();worker.onmessage=({data:d})=>{let p=pending.get(d.id);if(p){pending.delete(d.id);d.error?p.reject(Error(d.error)):p.resolve(d.out)}};worker.onerror=e=>{for(const p of pending.values())p.reject(Error(e.message));pending.clear()};
function render(d){return new Promise((resolve,reject)=>{let id=++seq;pending.set(id,{resolve,reject});worker.postMessage({...d,id})})}
function audio(){return ctx??=new (window.AudioContext||window.webkitAudioContext)()}
let redoNotes=[],pendingEdit=null;
function syncHistory(){
 $('undo').disabled=!history.length;
 $('redo').disabled=!redoNotes.length;
}
function finishEdit(){
 if(pendingEdit===null)return;
 const before=pendingEdit;pendingEdit=null;
 if(before!==JSON.stringify(notes)){
  history.push(before);
  if(history.length>40)history.shift();
  redoNotes=[];
 }
 syncHistory();
}
function snapshot(){
 finishEdit();
 pendingEdit=JSON.stringify(notes);
}
function stepHistory(redo){
 if(gesture||pitchStroke||drawing||box||panOrigin)return;
 finishEdit();
 const from=redo?redoNotes:history,to=redo?history:redoNotes;
 if(!from.length)return;
 if(playing||busy)stop();
 to.push(JSON.stringify(notes));
 notes=JSON.parse(from.pop());
 select(-1);update();syncHistory();
 status(redo?'やり直しました':'元に戻しました');
}
$('undo').onclick=()=>stepHistory(false);
$('redo').onclick=()=>stepHistory(true);
syncHistory();
function projectData(){return {version:17,title:$('songName').value,notes,bpm:+$('bpm').value,mode:$('mode').value,step,head,bankLabel:$('bank').textContent}}
function persist(){if(!pitchStroke&&!drawing)finishEdit();try{localStorage.setItem('uta-project',JSON.stringify(projectData()))}catch{}}
function update(){draw();drawCurve();drawAudio();persist()}
const canvas=$('grid'), c=canvas.getContext('2d'), L=44; let W=24,H=24,step=1,head=0,clock=null, multi=new Set(), clipboard=[],prefixMap=new Map();
let tool="select"; let pitchVisible=false,pitchPen=false,pitchStroke=null;
function draw(){requestHead();syncJoin();c.clearRect(0,0,canvas.width,canvas.height);for(let r=0;r<rows;r++){let p=topPitch-r,black=[1,3,6,8,10].includes(p%12);c.fillStyle=black?'#f0f0f0':'#fff';c.fillRect(0,r*H,canvas.width,H);c.fillStyle=black?'#747474':'#e1e1e1';c.fillRect(0,r*H,L,H-1);c.fillStyle=black?'white':'#3f3f3f';c.font='11px system-ui';c.fillText(['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][p%12]+(Math.floor(p/12)-1),5,r*H+15);c.strokeStyle='#e4e4e4';c.beginPath();c.moveTo(L,r*H);c.lineTo(canvas.width,r*H);c.stroke()}for(let i=0;i<limit;i+=Math.min(4,step)){c.strokeStyle=i%16===0?'#a5a5a5':i%4===0?'#cacaca':'#e8e8e8';c.beginPath();c.moveTo(L+i*W,0);c.lineTo(L+i*W,canvas.height);c.stroke()}notes.forEach((n,i)=>{if(gesture?.i===i)return;let x=L+n.start*W,y=(topPitch-n.pitch)*H;c.fillStyle=(i===selected||multi.has(i))?'#575757':'#bebebe';c.fillRect(x+1,y+2,n.len*W-2,H-4);c.fillStyle=(i===selected||multi.has(i))?'white':'#323232';c.save();c.beginPath();c.rect(x,y,n.len*W,H);c.clip();c.font='13px system-ui';c.fillText(n.lyric,x+5,y+16);c.restore();c.fillStyle=(i===selected||multi.has(i))?'#fff':'#555';c.fillRect(x+n.len*W-5,y+5,2,H-10)});if(preview){c.save();c.globalAlpha=.45;c.fillStyle=overlaps(preview.start,preview.len,gesture.i)?'#999':'#222';c.fillRect(L+preview.start*W+1,(topPitch-preview.pitch)*H+2,preview.len*W-2,H-4);c.restore()}if(pitchVisible){c.strokeStyle="#707070";c.lineWidth=2;for(const n of notes){let a=n.curves?.[0]||flatPitch;c.beginPath();a.forEach((v,i)=>{let x=L+(n.start+n.len*i/64)*W,y=(topPitch-n.pitch+.5-v*6)*H;i?c.lineTo(x,y):c.moveTo(x,y)});c.stroke()}c.lineWidth=1}}
function select(i){multi.clear();if($('selectionCount'))$('selectionCount').textContent='';selected=i;let n=notes[i];if(n){$('lyric').value=n.lyric;$('pitch').value=n.pitch;$('len').value=n.len;defs.forEach((d,j)=>{$('f'+j).value=n.flags[j];$('v'+j).textContent=n.flags[j]})}draw();drawCurve()}
const flatPitch=new Float32Array(65);
let gesture=null,preview=null,lastTap=null;
// Capture before the individual editing tools so a second finger cancels the draft.
const fingers=new Map();
let panOrigin=null,box=null,priorSelection=null;
function spread(){
 const [a,b]=fingers.values();
 return Math.max(12,Math.hypot(a.x-b.x,a.y-b.y));
}
function beginPan(){
 const r=$('roll'),m=midpoint(),bounds=r.getBoundingClientRect();
 return {...m,left:r.scrollLeft,top:r.scrollTop,distance:spread(),w:W,h:H,
  tick:(r.scrollLeft+m.x-bounds.left-L)/W,row:(r.scrollTop+m.y-bounds.top)/H};
}
function panFrame(){
 const p=panOrigin;
 if(!p||fingers.size<2)return;
 const m=midpoint(),r=$('roll'),delta=Math.abs(spread()-p.distance);
 if(delta>Math.max(12,p.distance*.08))p.pinching=true;
 if(p.pinching){
  const ratio=spread()/p.distance;
  const w=Math.min(64,Math.floor(16000/limit),Math.max(4,Math.round(p.w*ratio)));
  const h=Math.min(40,Math.max(14,Math.round(p.h*ratio)));
  if(w!==W||h!==H){
   W=w;H=h;$('zoomX').value=W;$('zoomY').value=H;
   canvas.width=L+limit*W;canvas.height=rows*H;draw();drawCurve();drawAudio();
  }
 }
 r.scrollLeft=p.left+p.x-m.x+(W-p.w)*p.tick;
 r.scrollTop=p.top+p.y-m.y+(H-p.h)*p.row;
}
function midpoint(){
 const [a,b]=fingers.values();
 return {x:(a.x+b.x)/2,y:(a.y+b.y)/2};
}
function restoreSelection(s){
 select(s.selected);multi=new Set(s.multi);$('selectionCount').textContent=s.label;draw();
}
function cancelDraft(){
 gesture=preview=box=null;
 if(pitchStroke){
  if(pendingEdit!==null)notes=JSON.parse(pendingEdit);pendingEdit=null;pitchStroke=null;suppressClick=false;

 }
 restoreSelection(priorSelection);
}
function highlight(e){
 const p=pitchPoint(e),a=box.point;
 const x=L+Math.min(a.t,p.t)*W,y=(topPitch+.5-Math.max(a.p,p.p))*H;
 const w=Math.abs(a.t-p.t)*W,h=Math.abs(a.p-p.p)*H;
 if(!box.drag&&Math.hypot(w,h)<5)return;
 box.drag=true;selected=-1;multi=new Set(box.append?box.base:[]);
 notes.forEach((n,i)=>{
  const nx=L+n.start*W,ny=(topPitch-n.pitch)*H;
  if(nx<x+w&&nx+n.len*W>x&&ny+2<y+h&&ny+H-2>y)multi.add(i);
 });
 $('selectionCount').textContent=multi.size+' 音符選択';
 draw();c.save();c.fillStyle='rgba(35,35,35,.13)';c.strokeStyle='#111';c.setLineDash([5,3]);
 c.fillRect(x,y,w,h);c.strokeRect(x,y,w,h);c.restore();
}
function blockEdit(e){e.preventDefault();e.stopImmediatePropagation()}
canvas.addEventListener('pointerdown',e=>{
 if(e.button!==0)return;
 if(textEntry(document.activeElement))document.activeElement.blur();
 canvas.setPointerCapture(e.pointerId);
 if(e.pointerType==='touch'){
  fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(fingers.size>1||panOrigin){
   blockEdit(e);
   if(!panOrigin)cancelDraft();
   if(fingers.size>=2)panOrigin=beginPan();
   return;
  }
 }
 priorSelection={selected,multi:[...multi],label:$('selectionCount').textContent};
 if(pitchPen)return;
 const p=notePoint(e),hit=notes.findIndex(n=>n.pitch===p.pitch&&p.t>=n.start&&p.t<n.start+n.len);
 if(tool==='multi'||(tool==='select'&&(hit<0||e.shiftKey))||tool==='erase'){
  blockEdit(e);
  box={id:e.pointerId,point:pitchPoint(e),hit,append:tool==='multi'||e.shiftKey,base:priorSelection.multi,erase:tool==='erase'};
 }
},true);
canvas.addEventListener('pointermove',e=>{
 if(fingers.has(e.pointerId)){
  fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(panOrigin){
   blockEdit(e);
   if(fingers.size>=2){
    const p=panOrigin;
    if(!p.queued){p.queued=true;requestAnimationFrame(()=>{p.queued=false;if(panOrigin===p)panFrame()})}
   }
   return;
  }
 }
 if(box?.id===e.pointerId){blockEdit(e);if(!box.erase)highlight(e)}
},true);
for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>{
 if(panOrigin?.queued&&fingers.has(e.pointerId))panFrame();
 if(fingers.delete(e.pointerId)&&panOrigin){
  blockEdit(e);
  if(!fingers.size)panOrigin=null;
  else if(fingers.size>=2)panOrigin=beginPan();
  return;
 }
 if(box?.id!==e.pointerId)return;
 blockEdit(e);
 if(event==='pointerup'&&!box.erase)highlight(e);
 const b=box;box=null;
 if(event!=='pointerup'){restoreSelection(priorSelection);return}
 if(b.erase){if(b.hit>=0){select(b.hit);$('del').click()}return}
 if(!b.drag){
  if(!b.append)select(-1);
  else if(b.hit>=0){selected=-1;if(multi.has(b.hit))multi.delete(b.hit);else multi.add(b.hit)}
 }
 $('selectionCount').textContent=multi.size?multi.size+' 音符選択':'';
 draw();drawCurve();
},true);

function notePoint(e){let p=pitchPoint(e);return {t:p.t,pitch:Math.max(topPitch-rows+1,Math.min(topPitch,Math.round(p.p)))}}
canvas.addEventListener('pointerdown',e=>{if(pitchPen||e.button!==0||gesture||tool==='multi')return;let p=notePoint(e);if(p.t<0||p.t>=limit)return;let i=notes.findIndex(n=>n.pitch===p.pitch&&p.t>=n.start&&p.t<n.start+n.len);if(i<0&&tool!=='add'){select(-1);return}e.preventDefault();canvas.setPointerCapture(e.pointerId);if(i>=0){select(i);let n=notes[i];gesture={id:e.pointerId,i,p,original:{...n},kind:n.start+n.len-p.t<Math.min(e.pointerType==='touch'?15/W:.3,n.len*.35)?'resize':'move'};preview={...n}}else{let start=Math.floor(p.t/step)*step;gesture={id:e.pointerId,i:-1,p,kind:'add',start};preview={start,pitch:p.pitch,len:step,lyric:$('lyric').value||'あ',flags:zeros()}}draw()});
canvas.addEventListener('pointermove',e=>{if(gesture?.id!==e.pointerId)return;let g=gesture,p=notePoint(e);if(g.kind==='add'){let end=Math.max(0,Math.min(limit-step,Math.floor(p.t/step)*step));preview.start=Math.min(g.start,end);preview.len=Math.abs(end-g.start)+step}else if(g.kind==='move'){preview.start=Math.max(0,Math.min(limit-g.original.len,g.original.start+Math.round((p.t-g.p.t)/step)*step));preview.pitch=Math.max(topPitch-rows+1,Math.min(topPitch,g.original.pitch+p.pitch-g.p.pitch))}else preview.len=Math.max(Math.min(step,limit-preview.start),Math.min(limit-preview.start,Math.round((g.original.len+p.t-g.p.t)/step)*step));draw()});
for(const k of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(k,e=>{if(gesture?.id!==e.pointerId)return;let g=gesture,n=preview;
 if(k==='pointerup'&&g.i>=0&&g.original.start===n.start&&g.original.pitch===n.pitch&&g.original.len===n.len&&document.body.classList.contains('handheld')){
  if(lastTap?.i===g.i&&e.timeStamp-lastTap.time<360){
   $('toneSheet').hidden=true;$('toneBtn').setAttribute('aria-pressed','false');showInspector();
   $('lyric').focus({preventScroll:true});$('lyric').select();lastTap=null;
  }else lastTap={i:g.i,time:e.timeStamp};
 }else lastTap=null;
 gesture=null;preview=null;if(k==='pointerup'&&!overlaps(n.start,n.len,g.i)){if(g.i<0||n.start!==g.original.start||n.len!==g.original.len||n.pitch!==g.original.pitch){snapshot();if(g.i<0){notes.push(n);select(notes.length-1)}else{notes[g.i]=n;select(g.i)}}}else if(k==='pointerup')status('音符が重なるため変更できません');update()});
let suppressClick=false;
function pitchMode(){$('toolHelp').textContent=pitchPen?'なぞってピッチを描く':({select:'空白をドラッグで範囲選択',add:'タップで追加・ドラッグで長さ',erase:'音符をタップして削除',multi:'タップで選択・解除'})[tool];for(const k of ['select','add','erase','multi']){$('tool-'+k).classList.toggle('primary',!pitchPen&&tool===k);$('tool-'+k).setAttribute('aria-pressed',String(!pitchPen&&tool===k))} $('pitchView').setAttribute('aria-pressed',String(pitchVisible));$('pitchPen').setAttribute('aria-pressed',String(pitchPen));$('pitchView').classList.toggle('primary',pitchVisible);$('pitchPen').classList.toggle('primary',pitchPen);$('roll').classList.toggle('pen',true);$('pitchHint').textContent=pitchPen?'音符の上を直接なぞって調声（音高に直接描画）。':({select:'空白ドラッグで範囲選択・音符で移動・右端で長さ変更',add:'追加：タップで最短グリッド、ドラッグで長さ指定。音符本体で移動、右端で長さ変更',erase:'削除：音符をタップ',multi:'タップで選択・解除、ドラッグで範囲を追加'})[tool];draw() }
for(const k of ['select','add','erase','multi'])$('tool-'+k).onclick=()=>{tool=k;pitchPen=false;pitchMode()};
$('pitchView').onclick=()=>{pitchVisible=!pitchVisible;if(!pitchVisible)pitchPen=false;pitchMode()};$('pitchPen').onclick=()=>{pitchPen=!pitchPen;if(pitchPen)pitchVisible=true;pitchMode()};
function pitchPoint(e){let r=canvas.getBoundingClientRect();return {t:((e.clientX-r.left)*canvas.width/r.width-L)/W,p:topPitch+.5-(e.clientY-r.top)*canvas.height/r.height/H}}
let editFrame=false;
function requestEditFrame(){
 if(editFrame)return;
 editFrame=true;
 requestAnimationFrame(()=>{editFrame=false;draw();drawCurve()});
}
function paintPitch(a,b){let lo=Math.min(a.t,b.t),hi=Math.max(a.t,b.t);for(const n of notes){if(n.start>hi||n.start+n.len<lo)continue;let from=Math.max(0,Math.ceil((lo-n.start)/n.len*64)),to=Math.min(64,Math.floor((hi-n.start)/n.len*64));if(from>to){from=to=Math.max(0,Math.min(64,Math.round((b.t-n.start)/n.len*64)))}n.curves=cleanCurves(n.curves);for(let i=from;i<=to;i++){let t=n.start+n.len*i/64,k=a.t===b.t?1:Math.max(0,Math.min(1,(t-a.t)/(b.t-a.t)));n.curves[0][i]=$('curveErase').checked?0:(a.p+(b.p-a.p)*k-n.pitch)/6}}requestEditFrame()}
canvas.addEventListener('pointerdown',e=>{if(!pitchPen||pitchStroke||e.button!==0)return;let p=pitchPoint(e);if(p.t<0)return;e.preventDefault();snapshot();pitchStroke={id:e.pointerId,last:p};suppressClick=true;canvas.setPointerCapture(e.pointerId);paintPitch(p,p)});
canvas.addEventListener('pointermove',e=>{if(pitchStroke?.id!==e.pointerId)return;let p=pitchPoint(e);paintPitch(pitchStroke.last,p);pitchStroke.last=p});
for(const k of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(k,e=>{if(pitchStroke?.id!==e.pointerId)return;pitchStroke=null;persist();setTimeout(()=>suppressClick=false,0)});

function overlaps(start,len,except=-1){return notes.some((n,i)=>i!==except&&start<n.start+n.len-1e-7&&n.start<start+len-1e-7)}
function mono(ns){let end=-Infinity;for(const n of [...ns].sort((a,b)=>a.start-b.start)){if(n.start<end-1e-7)throw Error('重なった音符があります。単旋律のデータを使用してください');end=n.start+n.len}return ns}
function edit(fn){if(!notes[selected])return;let old=structuredClone(notes[selected]);snapshot();fn(notes[selected]);if(overlaps(notes[selected].start,notes[selected].len,selected)){notes[selected]=old;pendingEdit=null;select(selected);status('音符が重なるため変更できません');return}update()}
$('lyric').onchange=()=>edit(n=>n.lyric=$('lyric').value);$('pitch').onchange=()=>edit(n=>n.pitch=Math.max(topPitch-rows+1,Math.min(topPitch,+$('pitch').value||60)));$('len').onchange=()=>edit(n=>n.len=Math.max(.01,Math.min(limit-n.start,+$('len').value||1)));$('del').onclick=()=>{if(selected<0)return;snapshot();notes.splice(selected,1);select(-1);update()};$('bpm').onchange=persist;$('mode').onchange=persist;
defs.forEach(([k,name,min,max],i)=>{let l=document.createElement('label');l.innerHTML=`${name} (${k}) <span id="v${i}">0</span><input id="f${i}" type="range" min="${min}" max="${max}" value="0">`;$('flags').append(l);$('f'+i).oninput=e=>{$('v'+i).textContent=e.target.value};$('f'+i).onchange=e=>edit(n=>n.flags[i]=+e.target.value)});$('reset').onclick=()=>{edit(n=>n.flags=zeros());select(selected)};
function decodeName(a,utf){try{return new TextDecoder(utf?'utf-8':'utf-8',{fatal:true}).decode(a)}catch{return new TextDecoder('shift_jis').decode(a)}}
async function unzip(file){
 const tail=new Uint8Array(await file.slice(Math.max(0,file.size-65557)).arrayBuffer()),v=new DataView(tail.buffer);let e=tail.length-22;while(e>=0&&v.getUint32(e,true)!==0x06054b50)e--;if(e<0)throw Error('ZIP目録がありません');let count=v.getUint16(e+10,true),size=v.getUint32(e+12,true),off=v.getUint32(e+16,true);if(count===65535||off===4294967295||size===4294967295)throw Error('ZIP64は未対応');if(size>64*1024*1024||off+size>file.size)throw Error('ZIP目録が大きすぎるか不正です');let b=new Uint8Array(await file.slice(off,off+size).arrayBuffer()),d=new DataView(b.buffer),out=new Map(),p=0;for(let i=0;i<count;i++){if(d.getUint32(p,true)!==0x02014b50)throw Error('ZIP目録エラー');let flags=d.getUint16(p+8,true),method=d.getUint16(p+10,true),size=d.getUint32(p+20,true),raw=d.getUint32(p+24,true),nl=d.getUint16(p+28,true),xl=d.getUint16(p+30,true),cl=d.getUint16(p+32,true),off=d.getUint32(p+42,true),name=decodeName(b.subarray(p+46,p+46+nl),flags&2048).replaceAll(String.fromCharCode(92),'/').normalize('NFC');p+=46+nl+xl+cl;if(/\.(wav|ini|map|txt|png|jpg|jpeg|gif|bmp|webp)$/i.test(name))out.set(name,{file,flags,method,size,raw,off});}return out}
async function extract(z){if(z.flags&1)throw Error('暗号化ZIPは非対応');if(z.raw>60*1024*1024||z.size>64*1024*1024)throw Error('個別ファイルが大きすぎます');let h=new DataView(await z.file.slice(z.off,z.off+30).arrayBuffer());if(h.getUint32(0,true)!==0x04034b50)throw Error('ZIPヘッダー不正');let at=z.off+30+h.getUint16(26,true)+h.getUint16(28,true);let part=new Uint8Array(await z.file.slice(at,at+z.size).arrayBuffer());if(z.method===8){let inf=new pako.Inflate({raw:true,chunkSize:65536}),chunks=[],n=0;inf.onData=c=>{n+=c.length;if(n>z.raw)throw Error('ZIPサイズ不一致');chunks.push(c)};inf.push(part,true);if(inf.err)throw Error('ZIP展開失敗');part=new Uint8Array(await new Blob(chunks).arrayBuffer())}else if(z.method!==0)throw Error('非対応圧縮方式');if(part.length!==z.raw)throw Error('ZIPサイズ不一致');return part}
let iconURL;async function bankIcon(fs){let el=$('bankIcon');el.hidden=true;if(iconURL)URL.revokeObjectURL(iconURL);iconURL=null;try{let char=[...fs.keys()].find(k=>/(^|\/)character\.txt$/i.test(k)),path;if(char){let txt=decodeName(await extract(fs.get(char))),name=txt.match(/^image\s*=\s*(.+)$/mi)?.[1]?.trim().replaceAll(String.fromCharCode(92),'/');if(name)path=[...fs.keys()].find(k=>k.toLowerCase()===(char.slice(0,char.lastIndexOf('/')+1)+name).normalize('NFC').toLowerCase())}path??=[...fs.keys()].find(k=>/(^|\/)(icon|character)\.(png|jpg|jpeg|gif|bmp|webp)$/i.test(k));if(!path||! /\.(png|jpg|jpeg|gif|bmp|webp)$/i.test(path))return;let ext=path.split('.').pop().toLowerCase();iconURL=URL.createObjectURL(new Blob([await extract(fs.get(path))],{type:'image/'+(ext==='jpg'?'jpeg':ext)}));el.src=iconURL;el.hidden=false}catch{}}
$('zip').addEventListener('click',()=>{$('zip').value=''});$('zip').onchange=async()=>{let f=$('zip').files[0];if(!f)return;try{status('音源を読み込み中… '+f.name);await new Promise(r=>setTimeout(r,30));let fs=await unzip(f),bk=new Map(),lookup=new Map([...fs.keys()].map(k=>[k.toLowerCase(),k]));for(let [path,b] of fs){if(!/(^|\/)oto\.ini$/i.test(path))continue;let dir=path.slice(0,path.lastIndexOf('/')+1);for(let line of decodeName(await extract(b)).split(/\r?\n/)){let eq=line.indexOf('=');if(eq<0)continue;let wav=dir+line.slice(0,eq).trim().normalize('NFC'),[alias,...vals]=line.slice(eq+1).split(',');let actual=lookup.get(wav.replaceAll('\\','/').toLowerCase());if(!actual||vals.length<5)continue;let nums=vals.map(Number);if(nums.some(x=>!Number.isFinite(x)))continue;let key=(alias||wav.split('/').pop().replace(/\.wav$/i,'')).trim();if(!bk.has(key))bk.set(key,{wav:actual,nums})}}if(!bk.size)throw Error('oto.iniとWAVの組み合わせが見つかりません');prefixMap=new Map();for(const [path,z] of fs){if(!/(^|\/)prefix\.map$/i.test(path))continue;for(const line of decodeName(await extract(z)).split(/\r?\n/)){const [name,pre="",suf=""]=line.split("\t");const m=name.match(/^([A-G])(#?)(-?\d+)$/);if(m)prefixMap.set((+m[3]+1)*12+({C:0,D:2,E:4,F:5,G:7,A:9,B:11})[m[1]]+(m[2]?1:0),[pre,suf]);}break;}files=fs;bank=bk;demo=false;bankId++;cache.clear();decoded.clear();bankLabel=f.name+' / '+bank.size+' 音';$('source').value='voice';$('bank').textContent=bankLabel;status('音源読み込み完了');await bankIcon(fs)}catch(e){status('音源読み込み失敗: '+String(e))}};
let bankLabel='音源未選択';
$('source').onchange=()=>{if(busy){$('source').value=demo?'demo':'voice';return}stop();demo=$('source').value==='demo';bankId++;cache.clear();$('bank').textContent=demo?'テスト音（合成母音風）':bankLabel;$('bankIcon').hidden=demo||!iconURL;status(demo?'テスト音を選択しました。':'UTAU合成音声を選択しました。'+(bank.size?'':' 音源ZIPを選択してください。'))};
async function sample(n){if(demo){let a=new Float32Array(R/2);for(let i=0;i<a.length;i++){let t=i/R;a[i]=(.24*Math.sin(2*Math.PI*220*t)+.12*Math.sin(2*Math.PI*440*t)+.08*Math.sin(2*Math.PI*660*t))*Math.min(1,i/500,(a.length-i)/500)}return {samples:a,fixed:30,pre:0,over:0}}let o=bank.get(n.lyric);if(!o)throw Error('音源に「'+n.lyric+'」がありません');let a=decoded.get(o.wav);if(!a){let b=await audio().decodeAudioData((await extract(files.get(o.wav))).buffer),len=Math.round(b.duration*R);a=new Float32Array(len);for(let ch=0;ch<b.numberOfChannels;ch++){let src=b.getChannelData(ch);for(let i=0;i<len;i++){let t=i*b.sampleRate/R,j=Math.min(src.length-1,Math.floor(t));a[i]+=(src[j]+(src[Math.min(j+1,src.length-1)]-src[j])*(t-j))/b.numberOfChannels}}if(decoded.size>=4)decoded.delete(decoded.keys().next().value);decoded.set(o.wav,a)}let [offset,fixed,cut,pre,over]=o.nums,start=Math.max(0,Math.round(offset*44.1)),end=Math.min(a.length,Math.round(cut<0?start-cut*44.1:a.length-cut*44.1));if(end-start<2||end-start>R*20)throw Error('原音設定範囲が不正、または20秒超');return {samples:a.slice(start,end),fixed,pre,over}}
async function mix(token,voiceOnly=false,feed=null){const mixClips=voiceOnly?[]:clips.map(c=>({...c}));if(notes.length&&!demo&&!bank.size)throw Error('音源を選択してください');if(!notes.length&&!mixClips.length)throw Error('音符または伴奏を入力してください');let unit=R*60/Math.max(40,Math.min(300,+$('bpm').value||120))/4,ns=phonemes(structuredClone(mono(notes)).map(n=>{if($('ab').checked){n.flags=zeros();n.curves=null}return n})),out=new Float32Array(Math.ceil(Math.max(0,...ns.map(n=>n.start+n.len),...mixClips.map(c=>c.start+c.buffer.duration*R/unit))*unit)+1);const links=ns.filter(n=>n.vcv).length;
const missing=ns.filter(n=>n.fallback);
$('links').textContent=demo||!ns.length||(!['auto','vcv'].includes($('mode').value)&&!ns.some(n=>n.joinStyle==='link'))?'':
 '前回の合成　連続音接続 '+links+'か所'+(missing.length?' ／ '+missing.length+'か所は連続音が見つからず代用（'+missing.slice(0,3).map(n=>n.fallback+' → '+n.lyric).join('、')+'）':'');
const skipped=ns.filter(n=>n.silent);
skipInfo=skipped.length?' ／ 無音 '+skipped.length+'音符（'+skipped.slice(0,5).map(n=>n.lyric).join('、')+(skipped.length>5?'…':'')+'）':'';
if(skipInfo)$('links').textContent+=skipInfo;
const range=feed?.init(out.length,unit)||{from:0,to:out.length};
let mixed=range.from;
function flush(boundary){
 const until=Math.min(boundary,range.to);
 if(until<=mixed)return;
 // The next phoneme cannot change samples before the current note's beat.
 for(const clip of mixClips){
  const b=clip.buffer,base=Math.round(clip.start*unit);
  const low=Math.max(0,mixed-base),high=Math.min(until-base,Math.ceil(b.duration*R));
  if(high<=low)continue;
  for(let ch=0;ch<b.numberOfChannels;ch++){
   const src=b.getChannelData(ch);
   for(let j=low;j<high;j++)out[base+j]+=(src[Math.floor(j*b.sampleRate/R)]||0)*clip.gain/b.numberOfChannels;
  }
 }
 mixed=until;
 feed?.push(out,until);
}
let first=0;
while(first<ns.length&&Math.round((ns[first].start+ns[first].len)*unit)<=range.from)first++;
first=Math.max(0,first-1);
let lastEnd=first?Math.round((ns[first-1].start+ns[first-1].len)*unit):0;
for(let i=first;i<ns.length;i++){
 if(token!==generation)throw Error('中止');
 const n=ns[i],prev=ns[i-1],beat=Math.round(n.start*unit),end=Math.round((n.start+n.len)*unit);
 if(n.silent){lastEnd=end;if(feed)flush(end);if(mixed>=range.to)break;continue}
 const joined=prev&&!prev.silent&&beat===lastEnd,ms=R/1000;
 const room=joined&&n.joinStyle==='cut'?0:joined?Math.floor(prev.len*unit*.65):Math.max(0,beat-lastEnd);
 const key=JSON.stringify([bankId,n.lyric,n.pitch,n.flags,n.curves,n.lead,unit,n.repeatV,n.vcv,n.trimLead,n.joinStyle,room,end-beat,!!joined,
  joined&&n.vcv?[prev.pitch,prev.len,prev.curves?.[0]]:null]);
 let item=cache.get(key);
 if(item){cache.delete(key);cache.set(key,item)}
 if(!item){
  const s=await sample(n),full=Math.max(0,Math.min(s.samples.length-1,Math.round(s.pre*ms)));
  // The first vowel in "a あ" already belongs to the previous note.
  // Render the lead for the engine, but keep only a short approach to the second vowel.
  const pre=Math.min(full,room,n.repeatV&&joined?Math.round(12*ms):Infinity,n.lead==null?Infinity:Math.round(n.lead*unit));
  // Keep the recorded consonant at the project start. Crop excess lead only on connected notes.
  const lead=(joined&&n.joinStyle!=='cut')||n.trimLead?full:pre, length=Math.max(2,end-beat+lead);
  const curves=packed(n,lead,length);
  if(joined&&n.vcv&&lead){
   const prior=cleanCurves(prev.curves)[0];
   for(let k=0;k<65;k++){
    const dt=lead-k*length/64;
    if(dt<=0)break;
    const j=Math.max(0,Math.round(64*(1-dt/(unit*prev.len))));
    curves[k]=(prev.pitch-n.pitch)*100+prior[j]*600;
   }
  }
  const y=await render({samples:s.samples,fixed:Math.max(s.fixed,full/ms),pitch:n.pitch,length,flags:n.flags,curves});
  if(token!==generation)throw Error('中止');
  item={y,pre,skip:lead-pre,over:Math.round(s.over*ms)};
  let size=y.byteLength;
  for(const value of cache.values())size+=value.y.byteLength;
  while(cache.size&&(cache.size>=96||size>12*1024*1024)){
   const oldest=cache.keys().next().value;size-=cache.get(oldest).y.byteLength;cache.delete(oldest);
  }
  if(y.byteLength<=12*1024*1024)cache.set(key,item);
 }
 const {y,pre,skip,over}=item,start=beat-pre;
 const span=joined?Math.max(0,Math.min(pre,over>0&&n.vcv?Math.max(over-skip,Math.min(over,Math.round(10*ms))):over-skip)):0;
 let width=Math.min(span,Math.round((n.vcv?8:4)*ms));
 let cut=0,best=Infinity;
 // Compare waveform error at fixed timestamps. Never move the consonant or vowel anchor.
 for(let a=0;width&&a+width<=span;a+=12){
  let err=0,power=1e-9;
  for(let b=a;b<a+width;b+=3){
   const x=out[start+b],z=y[skip+b];
   err+=(x-z)**2;power+=x*x+z*z;
  }
  if(err/power<best){best=err/power;cut=a}
 }
 // A long blend of opposite phases produces an audible dip. In that
 // case switch near a low-energy point within the chosen window.
 if(width>48&&best>.85){
  const short=32;
  let low=Infinity,at=cut;
  for(let a=cut;a+short<=cut+width;a+=2){
   let cost=0;
   for(let j=a;j<a+short;j+=4){
    const x=out[start+j],z=y[skip+j];
    cost+=x*x+z*z+(x-z)**2;
   }
   if(cost<low){low=cost;at=a}
  }
  cut=at;width=short;
 }
 // Match nearby voiced levels only at the seam. Keep the rest of the dynamics.
 let gain=1;
 const relax=Math.min(Math.round(ms*24),pre-cut);
 if(n.vcv&&width>32&&relax>0){
  let oldPower=0,newPower=0;
  for(let j=cut;j<cut+width;j++){
   oldPower+=out[start+j]**2;newPower+=y[skip+j]**2;
  }
  if(Math.min(oldPower,newPower)>width*.0001)
   gain=Math.max(.8,Math.min(1.25,Math.sqrt(oldPower/newPower)));
 }
 const edge=Math.min(n.repeatV?Math.round(5*ms):66,Math.floor((end-start)/3));
 if(joined&&!width){
  const gap=Math.min(n.joinStyle==='cut'?Math.min(Math.round(24*ms),Math.floor(prev.len*unit*.18)):Math.max(0,-over),Math.max(0,Math.floor(prev.len*unit)-pre));
  const stop=start-gap;
  out.fill(0,stop,start);
  const fade=Math.min(n.repeatV?Math.round(9*ms):edge,Math.floor((stop-Math.round(prev.start*unit))/3));
  for(let j=1;j<=fade;j++)out[stop-j]*=Math.sin(Math.PI*.5*(j-1)/fade);
 }
 for(let j=cut;j<end-start;j++){
  const w=width?(j>=cut+width?1:.5-.5*Math.cos(Math.PI*(j-cut+1)/width)):j>=edge?1:Math.sin(Math.PI*.5*j/edge);
  const match=j-cut<relax?1+(gain-1)*(1-(j-cut)/relax):1;
  out[start+j]=(1-w)*out[start+j]+w*y[skip+j]*match;
 }
 lastEnd=end;
 if(feed)flush(beat);
 if(mixed>=range.to)break;
 if(i===first||i===ns.length-1||i%5===0)status((feed&&playing?'再生中・':'')+'合成 '+(i+1)+'/'+ns.length+skipInfo);
}
flush(out.length);return out}
let paused=false,preparing=false,resumeQueued=false;
let idleAudioTimer;
function playLabel(){
 clearTimeout(idleAudioTimer);
 if(!playing&&!preparing&&ctx?.suspend){
  idleAudioTimer=setTimeout(()=>{
   if(!playing&&!busy&&ctx.state==='running')ctx.suspend().catch(()=>{});
  },1500);
 }
 requestHead(); $('play').textContent=playing?'Ⅱ 一時停止':preparing?'Ⅱ 合成中':paused?'▶ 再開':'▶ 再生' }
function togglePlay(){
 if(playing||preparing){stop();paused=true;playLabel();status('一時停止');persist();return}
 if(!busy)return run(false);
 if(paused){resumeQueued=!resumeQueued;status(resumeQueued?'再開待ち':'一時停止')}
}
function stop(){resumeQueued=false;paused=false;preparing=false;if(clock){head=currentHead();clock=null}generation++;if(playing){try{playing.stop()}catch{}playing=null}playLabel();status('停止')}$('stop').onclick=stop;
function download(blob,name){let a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)}
function encodeWav(y){let b=new ArrayBuffer(44+y.length*2),v=new DataView(b);for(let [p,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])for(let i=0;i<s.length;i++)v.setUint8(p+i,s.charCodeAt(i));for(let [p,n] of [[4,b.byteLength-8],[16,16],[24,R],[28,R*2],[40,y.length*2]])v.setUint32(p,n,true);for(let [p,n] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(p,n,true);for(let i=0;i<y.length;i++)v.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,y[i]))*32767),true);return new Blob([b],{type:'audio/wav'})}
let wavURL, wavFile;
function publishWav(blob){if(wavURL)URL.revokeObjectURL(wavURL);wavURL=URL.createObjectURL(blob);wavFile=new File([blob],'uta.wav',{type:'audio/wav'});const link=$('wavLink'),preview=$('wavPreview');link.href=wavURL;link.hidden=false;preview.src=wavURL;preview.hidden=false;$('exportStatus').textContent='書き出し完了。下のリンクから保存できます。';$('wavShare').hidden=!(navigator.canShare?.({files:[wavFile]}));}
$('wavShare').onclick=async()=>{try{await navigator.share({files:[wavFile]})}catch(e){if(e.name!=='AbortError')$('exportStatus').textContent=String(e)}};
function previewQueue(token,resume,audition=false){
 const a=audio(),sources=new Set(),timeline=[];
 let start,end,cursor,nextTime=0,rate,loop,lastSource;
 const handle={
  stop(){
   const now=a.currentTime;
   if(gain){gain.gain.setValueAtTime(1,now);gain.gain.linearRampToValueAtTime(0,now+.006)}
   for(const node of sources){node.onended=null;node.stop(now+.007)}
   sources.clear();
  },
  position(){
   const now=a.currentTime;
   while(timeline.length>1&&timeline[1].time<=now)timeline.shift();
   const segment=timeline[0];
   if(!segment)return head;
   const elapsed=Math.max(0,now-segment.time)*R;
   const samples=segment.loop?elapsed%segment.size:Math.min(segment.size,elapsed);
   return (segment.from+samples)*rate/R;
  }
 };
 const hz=a.sampleRate||R;
 const gain=a.createGain?.();
 if(gain)gain.connect(a.destination);
 const buffered=$('stableAudio').checked;
 // Use one sample clock across all segments, including on 48 kHz devices.
 function schedule(out,from,to,repeat=false){
  if(to<=from||token!==generation)return;
  const begin=Math.ceil(from*hz/R),finish=Math.ceil(to*hz/R),length=finish-begin;
  if(length<1)return;
  const buffer=a.createBuffer(1,length,hz);
  const data=buffer.getChannelData?buffer.getChannelData(0):new Float32Array(length);
  if(hz===R)data.set(out.subarray(from,to));
  else for(let j=0;j<length;j++){
   const sample=(begin+j)*R/hz,index=Math.floor(sample);
   const left=out[index]||0;
   data[j]=left+((out[Math.min(end-1,index+1)]??left)-left)*(sample-index);
  }
  const fade=Math.min(Math.floor(hz*.004),Math.floor(length/3));
  const restart=nextTime&&nextTime<=a.currentTime+.004;
  if(restart||repeat||(!nextTime&&from>0)){
   for(let j=0;j<fade;j++)data[j]*=j/fade;
  }
  if(to===end&&(loop||repeat||audition)){
   for(let j=0;j<fade;j++)data[length-j-1]*=j/fade;
  }
  if(!buffer.getChannelData)buffer.copyToChannel(data,0);
  const node=a.createBufferSource();
  node.buffer=buffer;node.loop=repeat;node.connect(gain||a.destination);
  const time=!nextTime||restart?Math.ceil((a.currentTime+(nextTime ? .04 : .075))*hz)/hz:nextTime;
  node.onended=()=>{
   sources.delete(node);
   if(token===generation&&node===lastSource){
    head=audition?start*rate/R:end*rate/R;playing=clock=null;playLabel();status('再生終了'+skipInfo);
   }
  };
  sources.add(node);node.start(time);
  timeline.push({time,from,size:to-from,loop:repeat});nextTime=time+length/hz;
  if(playing!==handle){playing=handle;clock={position:handle.position};playLabel()}
  return node;
 }
 return {
  init(total,unit){
   rate=R/unit;loop=!audition&&$('loop').getAttribute('aria-pressed')==='true';
   const bounds=(loop||audition)?loopBounds(total/unit):[0,total/unit];
   start=Math.round(bounds[0]*unit);end=Math.min(total,Math.round(bounds[1]*unit));
   cursor=Math.round(head*unit);
   if(audition||loop&&(!resume||cursor<start||cursor>=end))cursor=start;
   if(!loop&&!audition&&cursor>=end-.01*R)cursor=0;
   if(cursor<0||cursor>=end)cursor=start;
   return {from:loop?start:cursor,to:end};
  },
  push(out,until){
   const to=until>=end?end:until-2;
   if(to<end&&(buffered||to-cursor<R*(nextTime ? .45:1.2)))return;
   if(to>cursor){
    const node=schedule(out,cursor,to);
    if(to===end&&!loop)lastSource=node;
    cursor=to;
   }
   if(to===end&&loop){schedule(out,start,end,true);loop=false}
  }
 };
}
let skipInfo='';
async function run(exporting,audition=false){
 if(busy)return;
 const resume=paused&&!exporting;
 paused=false;preparing=!exporting;busy=true;$('listenHere').disabled=true;
 $('source').disabled=$('zip').disabled=$('wav').disabled=$('loop').disabled=true;
 $('play').disabled=exporting;
 const token=++generation;
 try{
  if(playing){playing.stop();playing=null}
  clock=null;playLabel();
  if(!exporting){
   await audio().resume();
   if(token!==generation)return;
   if(audio().state!=='running')throw Error('音声再生が許可されていません。再生をもう一度押してください');
  }else{
   $('exportPanel').hidden=false;
   $('wavLink').hidden=$('wavPreview').hidden=$('wavShare').hidden=true;
   $('exportStatus').textContent='WAVを生成中…';
  }
  const y=await mix(token,exporting&&$('exportMode').value==='voice',exporting?null:previewQueue(token,resume,audition));
  if(token!==generation)return;
  if(exporting){publishWav(encodeWav(y));status('WAV出力完了'+skipInfo)}
  else status('再生中'+skipInfo);
 }catch(e){
  if(token!==generation)return;
  if(playing)playing.stop();
  playing=clock=null;status(String(e));
  if(exporting)$('exportStatus').textContent='出力失敗: '+String(e);
 }finally{
  busy=false;preparing=false;playLabel();showInspector();
  $('source').disabled=$('zip').disabled=$('play').disabled=$('wav').disabled=$('loop').disabled=false;
  if(token!==generation&&exporting)$('exportStatus').textContent='中止しました';
  if(resumeQueued&&paused){resumeQueued=false;run(false)}
 }
}
$('play').onclick=togglePlay;$('wav').onclick=()=>run(true);$('save').onclick=()=>download(new Blob([JSON.stringify(projectData())],{type:'application/json'}),($('songName').value.trim()||'uta-project')+'.json');$('open').onclick=()=>$('project').click();function restore(p){if(!Array.isArray(p.notes)||p.notes.length>2000)throw Error('プロジェクト形式エラー');mono(p.notes);resizeRoll(p.notes);notes=p.notes.map(n=>{if(!Number.isFinite(n.start)||n.start<0||n.start>=limit||!Number.isInteger(n.pitch)||n.pitch<12||n.pitch>108||!Number.isFinite(n.len)||n.len<=0||n.start+n.len>limit||typeof n.lyric!=='string'||!Array.isArray(n.flags)||n.flags.length!==8||n.flags.some((v,i)=>!Number.isFinite(v)||v<defs[i][2]||v>defs[i][3]))throw Error('音符データ不正');if(!['link','cut'].includes(n.joinStyle))delete n.joinStyle;n.curves=cleanCurves(n.curves);return n});$('bpm').value=Math.max(40,Math.min(300,+p.bpm||120));if(p.mode)$('mode').value=p.mode;if([.5,1,2,4].includes(+p.step)){step=+p.step;$('snap').value=step}head=Number(p.head)||0;$('songName').value=String(p.title||'').slice(0,60);history=[];redoNotes=[];pendingEdit=null;syncHistory();select(-1);update()};$('project').onchange=async()=>{try{restore(JSON.parse(await $('project').files[0].text()));status('プロジェクトを開きました。音源は別途選択してください。')}catch(e){status(String(e))}};function cleanCurves(v){return Array.from({length:11},(_,k)=>Array.from({length:65},(_,i)=>{const x=Number(v?.[k]?.[i]);return !Number.isFinite(x)?0:k===0?x:Math.max(-1,Math.min(1,x))}))}
function packed(n,pre,length){let v=cleanCurves(n.curves),a=new Float32Array(715);for(let k=0;k<11;k++)for(let i=0;i<65;i++){let t=Math.max(0,(i/64*length-pre)/Math.max(1,length-pre))*64,j=Math.min(64,Math.floor(t));a[k*65+i]=(v[k][j]+(v[k][Math.min(64,j+1)]-v[k][j])*(t-j))*(k===0?600:100)}return a}
function pitchScale(){
 const n=Number($('pitchSpan').value);
 return +$('curveType').value===0&&Number.isFinite(n)&&n>0?n/6:1;
}
$('pitchSpan').onchange=()=>{if(!(+$('pitchSpan').value>0))$('pitchSpan').value=12;drawCurve()};
$('fitPitch').onclick=()=>{
 let span=6;
 for(const n of notes)for(const v of cleanCurves(n.curves)[0])span=Math.max(span,Math.abs(v)*6);
 $('pitchSpan').value=Math.ceil(span);drawCurve();
};
function drawCurve(){
 if(document.body.classList.contains("handheld")&&$("toneSheet").hidden)return;
 const scale=pitchScale();$('pitchRange').hidden=+$('curveType').value!==0;
 let el=$('curve'),g=el.getContext('2d'),w=canvas.width,h=el.height;if(el.width!==w)el.width=w;g.clearRect(0,0,w,h);g.strokeStyle='#ddd';for(let i=0;i<limit;i+=4){g.beginPath();g.moveTo(L+i*W,0);g.lineTo(L+i*W,h);g.stroke()}g.beginPath();g.moveTo(L,h/2);g.lineTo(w,h/2);g.stroke();let k=+$('curveType').value;for(const n of notes){g.fillStyle='#f2f2f2';g.fillRect(L+n.start*W,0,n.len*W,h);g.strokeStyle='#575757';g.lineWidth=2;g.beginPath();(n.curves?.[k]||flatPitch).forEach((v,i)=>{let x=L+(n.start+n.len*i/64)*W,y=(1-v/scale)*h/2;i?g.lineTo(x,y):g.moveTo(x,y)});g.stroke()}}
let drawing=false,last=null;function stroke(e){let el=$('curve'),r=el.getBoundingClientRect(),t=((e.clientX-r.left)*el.width/r.width-L)/W,v=pitchScale()*Math.max(-1,Math.min(1,1-2*(e.clientY-r.top)/r.height)),a=last||{t,v};for(const n of notes){if(n.start>Math.max(a.t,t)||n.start+n.len<Math.min(a.t,t))continue;n.curves=cleanCurves(n.curves);let arr=n.curves[+$('curveType').value],lo=Math.max(0,Math.round((Math.min(a.t,t)-n.start)/n.len*64)),hi=Math.min(64,Math.round((Math.max(a.t,t)-n.start)/n.len*64));for(let i=lo;i<=hi;i++){let f=t===a.t?1:Math.max(0,Math.min(1,(n.start+n.len*i/64-a.t)/(t-a.t)));arr[i]=$('curveErase').checked?0:a.v+(v-a.v)*f}}last={t,v};requestEditFrame()}
$('curve').onpointerdown=e=>{if(textEntry(document.activeElement))document.activeElement.blur();snapshot();drawing=true;last=null;e.currentTarget.setPointerCapture(e.pointerId);stroke(e)};$('curve').onpointermove=e=>{if(drawing)stroke(e)};for(let k of ['pointerup','pointercancel','lostpointercapture'])$('curve').addEventListener(k,()=>{if(drawing){drawing=false;last=null;persist()}});$('curveType').onchange=drawCurve;$('curveReset').onclick=()=>{snapshot();for(const n of notes){n.curves=cleanCurves(n.curves);n.curves[+$('curveType').value].fill(0)}update()};
function resizeRoll(ns){limit=Math.max(64,Math.ceil(Math.max(0,...ns.map(n=>n.start+n.len))/16)*16);if(limit>4096)throw Error('曲が長すぎます（256小節まで）');topPitch=108;rows=97;W=Math.min(W,Math.floor(16000/limit));canvas.width=L+limit*W;canvas.height=rows*H;$('pitch').min=topPitch-rows+1;$('pitch').max=topPitch}
function parseUST(text){let blocks=text.replace(/^\uFEFF/,'').split(/(?=^\[#)/m),ns=[],pos=0,bpm=120;for(let b of blocks){let head=b.match(/^\[#([^\]]+)\]/)?.[1],d=Object.fromEntries(b.split(/\r?\n/).filter(l=>l.includes('=')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1)]));if(head==='SETTING'){bpm=+d.Tempo||120;continue}if(!/^\d+$/.test(head||''))continue;let len=+d.Length/120,pitch=+d.NoteNum;if(!(len>0)||!Number.isInteger(pitch)||pitch<12||pitch>108)throw Error('UST音符が不正');if(d.Lyric!=='R'){let flags=zeros();for(let m of (d.Flags||'').matchAll(/([gTBCKAFt])(-?\d+)/g)){let k=defs.findIndex(x=>x[0]===m[1]);flags[k]=Math.max(defs[k][2],Math.min(defs[k][3],+m[2]))}let n={start:pos,len,pitch,lyric:d.Lyric||'あ',flags};if(d.PBW&&d.PBS){let [x,y]=d.PBS.split(';').map(Number), widths=d.PBW.split(',').map(Number),ys=(d.PBY||'').split(',').map(Number),pts=[[x||0,(y||0)/60]];for(let j=0;j<widths.length;j++){x=(x||0)+widths[j];pts.push([x,(ys[j]||0)/60])}n.curves=cleanCurves(null);for(let j=0;j<=64;j++){let t=j/64*len*15000/bpm,k=pts.findIndex(p=>p[0]>=t);let v=k===0?pts[0][1]:k<0?pts.at(-1)[1]:pts[k-1][1]+(pts[k][1]-pts[k-1][1])*(t-pts[k-1][0])/Math.max(.001,pts[k][0]-pts[k-1][0]);n.curves[0][j]=Number.isFinite(v)?v:0}}ns.push(n)}pos+=len}return {notes:ns,bpm}}
$('ust').onclick=()=>$('ustfile').click();$('ustfile').onchange=async()=>{try{let f=$('ustfile').files[0];if(!f)return;let b=new Uint8Array(await f.arrayBuffer());let p=parseUST(decodeName(b));restore(p);status('UST読込完了（テンポは先頭のみ、Mode2は直線近似）')}catch(e){status(String(e))}finally{$('ustfile').value=''}};
const vowels=['あかがさざただなはばぱまゃやらわぁ','いきぎしじちぢにひびぴみりぃ','うくぐすずつづぬふぶぷむゅゆるぅ','えけげせぜてでねへべぺめれぇ','おこごそぞとどのほぼぽもょよろをぉ'];function vowel(s){let k=s.normalize('NFKC').replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96)).slice(-1);let i=vowels.findIndex(v=>v.includes(k));return i<0?(k==='ん'?'n':'-'):'aiueo'[i]}
function consonants(s){s=s.replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96));let groups=[['かきくけこ','k'],['がぎぐげご','g'],['さすせそ','s'],['し','sh'],['ざずぜぞ','z'],['じぢ','j'],['たてと','t'],['ち','ch'],['つ','ts'],['だでど','d'],['なにぬねの','n'],['はひへほ','h'],['ふ','f'],['ばびぶべぼ','b'],['ぱぴぷぺぽ','p'],['まみむめも','m'],['やゆよ','y'],['らりるれろ','r'],['わを','w']];let c=groups.find(g=>g[0].includes(s[0]))?.[1];return c?[...(s.length>1&&/[ゃゅょ]/.test(s[1])?[c+'y']:[]),c]:[]}
function mapped(a,p){let m=prefixMap.get(p);return m&&bank.has(m[0]+a+m[1])?m[0]+a+m[1]:bank.has(a)?a:null}
// Recognize both kana and directly entered VCV aliases.
function repeatedVowel(left,right){
 const plain=s=>s.normalize('NFKC').trim().replace(/^[-aiueon]\s+/i,'');
 return /^[あいうえおアイウエオ]$/.test(plain(left))&&/^[あいうえおアイウエオ]$/.test(plain(right))&&vowel(left)===vowel(right);
}
function findVCV(v,raw,pitch){
 const key=v+' '+raw;
 return mapped(key,pitch)||mapped(v+'　'+raw,pitch)||mapped(v+raw,pitch);
}
function phonemes(ns){
 ns.sort((a,b)=>a.start-b.start);
 if(demo)return ns;
 let mode=$('mode').value,out=[];
 for(let i=0;i<ns.length;i++){
  const n=ns[i],prev=ns[i-1],next=ns[i+1];
  const adjacent=prev&&!out.at(-1)?.silent&&Math.abs(prev.start+prev.len-n.start)<1e-6;
  const v=adjacent?vowel(prev.lyric):'-',cut=n.joinStyle==='cut',link=n.joinStyle==='link';
  const raw=n.joinStyle&&n.joinStyle!=='auto'?n.lyric.replace(/^[-aiueon]\s+/i,''):n.lyric;
  const prefer=link||mode==='auto'||mode==='vcv';
  const connected=!cut&&prefer&&v!=='-'&&findVCV(v,raw,n.pitch);
  const initial=findVCV('-',raw,n.pitch),single=mapped(raw,n.pitch);
  const fallbackVCV=cut&&!initial&&!single&&findVCV(v,raw,n.pitch);
  const alias=connected||((cut||prefer&&v==='-')?initial||single:single||initial)||fallbackVCV||n.lyric;
  const part={...n,lyric:alias,trimLead:!!fallbackVCV,repeatV:!link&&!cut&&v!=='-'&&repeatedVowel(prev.lyric,raw),
   vcv:!cut&&v!=='-'&&!!(connected||/^[aiueon]\s+/i.test(raw))};
  if(!bank.has(alias)){out.push({...n,silent:true});continue}
  if(v!=='-'&&prefer&&!cut&&!part.vcv&&n.lead==null)part.fallback=v+' '+raw;
  const vc=next&&next.joinStyle!=='cut'&&next.joinStyle!=='link'&&Math.abs(n.start+n.len-next.start)<1e-6&&vowel(raw)!=='-'&&consonants(next.lyric).map(c=>mapped(vowel(raw)+' '+c,n.pitch)).find(Boolean);
  const nextVCV=next&&findVCV(vowel(raw),next.lyric,next.pitch);
  if(vc&&(mode==='cvvc'||mode==='auto'&&!nextVCV)){
 const cvAlias=mapped(next.lyric,next.pitch)||mapped('- '+next.lyric,next.pitch);
 const settings=bank.get(cvAlias)?.nums, scale=unitsPerSecond()/1000;
 const lead=Math.min(32,Math.max(0,(settings?.[3]||0)-Math.max(0,settings?.[4]||0)))*scale;
 const tail=Math.min(n.len*.35,lead+Math.max(16,Math.min(55,(bank.get(vc).nums[3]||60)*.45))*scale);
 if(cvAlias&&tail-lead>=12*scale){
  const split=1-tail/n.len, curves=cleanCurves(n.curves);
  const slice=(a,b)=>curves.map(row=>row.map((_,i)=>{
   const x=Math.min(64,64*a+(b-a)*i),j=Math.floor(x);
   return row[j]+(row[Math.min(64,j+1)]-row[j])*(x-j);
  }));
  out.push({...part,len:n.len-tail,curves:slice(0,split)},
    {...n,joinStyle:null,lead:null,lyric:vc,start:n.start+n.len-tail,len:tail,curves:slice(split,1)});
  next.lead=lead;
  continue;
 }
}
out.push(part)
}return out}
const ac=$('audioGrid'), ag=ac.getContext('2d');
function unitsPerSecond(){return Math.max(40,Math.min(300,+$('bpm').value||120))/15}
function drawAudio(){requestHead();document.body.classList.toggle('noClips',!clips.length);if(ac.width!==canvas.width)ac.width=canvas.width;ag.clearRect(0,0,ac.width,100);ag.fillStyle='#f5f5f5';ag.fillRect(0,0,ac.width,100);for(let i=0;i<limit;i+=4){let x=L+i*W;ag.strokeStyle='#d1d1d1';ag.beginPath();ag.moveTo(x,0);ag.lineTo(x,100);ag.stroke();ag.fillStyle='#5e5e5e';ag.fillText(i/4+1,x+3,12)}clips.forEach((b,i)=>{let x=L+b.start*W,w=b.buffer.duration*unitsPerSecond()*W;ag.fillStyle=i===clipSelected?'#575757':'#c2c2c2';ag.fillRect(x,20,w,76);ag.save();ag.beginPath();ag.rect(x,20,w,76);ag.clip();ag.fillStyle=i===clipSelected?'white':'#323232';ag.fillText(b.name,x+4,34);let src=b.buffer.getChannelData(0);ag.strokeStyle=ag.fillStyle;ag.beginPath();for(let j=0;j<Math.min(w,ac.width-x);j+=2){let k=Math.floor(j/w*src.length),v=0;for(let z=0;z<32&&k+z<src.length;z++)v=Math.max(v,Math.abs(src[k+z]));ag.moveTo(x+j,65-v*25);ag.lineTo(x+j,65+v*25)}ag.stroke();ag.restore()})}
function grow(end){if(end>4096)throw Error('256小節まで対応');if(end>limit){limit=Math.ceil(end/16)*16;W=Math.min(W,Math.floor(16000/limit));canvas.width=L+limit*W;draw();drawCurve()}drawAudio()}
function chooseClip(i){clipSelected=i;let b=clips[i];$('clipname').textContent=b?.name||'未選択';$('clipstart').value=b?b.start/4:0;$('clipgain').value=b?b.gain*100:70;drawAudio()}
$('audiofile').onchange=async e=>{for(const f of e.target.files){try{status('伴奏を読み込み中: '+f.name);if(f.size>100*1024*1024)throw Error('100MBまで');let b=await audio().decodeAudioData(await f.arrayBuffer());let start=clips.length?Math.ceil(Math.max(...clips.map(c=>c.start+c.buffer.duration*unitsPerSecond()))):0;grow(start+b.duration*unitsPerSecond());clips.push({name:f.name,buffer:b,start,gain:.7});chooseClip(clips.length-1);status('伴奏読み込み完了')}catch(err){status('伴奏読み込み失敗: '+err.message)}}e.target.value=''};
function moveClip(start){let b=clips[clipSelected];if(!b)return;start=Math.max(0,start);try{grow(start+b.buffer.duration*unitsPerSecond());b.start=start;chooseClip(clipSelected)}catch(e){status(e.message)}}
$('clipstart').onchange=()=>moveClip((+$('clipstart').value||0)*4);$('clipgain').oninput=()=>{if(clips[clipSelected])clips[clipSelected].gain=+$('clipgain').value/100};$('clipdel').onclick=()=>{if(clipSelected>=0)clips.splice(clipSelected,1);chooseClip(-1)};$('extend').onclick=()=>{try{grow(limit+16)}catch(e){status(e.message)}};
let drag=null;ac.onpointerdown=e=>{let x=(e.clientX-ac.getBoundingClientRect().left)/W-L/W;let i=clips.findLastIndex(b=>x>=b.start&&x<b.start+b.buffer.duration*unitsPerSecond());chooseClip(i);if(i>=0){drag={offset:x-clips[i].start};ac.setPointerCapture(e.pointerId)}};ac.onpointermove=e=>{if(drag)moveClip(Math.round((e.clientX-ac.getBoundingClientRect().left-L)/W-drag.offset))};for(const k of ['pointerup','pointercancel','lostpointercapture'])ac.addEventListener(k,()=>drag=null);
for(const id of ['roll','audioRoll','curveRoll'])$(id).addEventListener('scroll',()=>{for(const other of ['roll','audioRoll','curveRoll'])if(other!==id&&$(other).scrollLeft!==$(id).scrollLeft)$(other).scrollLeft=$(id).scrollLeft});$('bpm').addEventListener('change',()=>{try{grow(Math.max(0,...clips.map(b=>b.start+b.buffer.duration*unitsPerSecond())))}catch(e){status(e.message)}});


function loopBounds(max){
 const ns=targets();
 if(!ns.length)return [0,max];
 const a=Math.max(0,ns[0].start),b=Math.min(max,Math.max(...ns.map(n=>n.start+n.len)));
 return b>a?[a,b]:[0,max];
}
$('loop').onclick=()=>{
 const on=$('loop').getAttribute('aria-pressed')!=='true';
 $('loop').setAttribute('aria-pressed',String(on));
 $('loop').textContent=on?(targets().length?'範囲 ↻':'全体 ↻'):'ループ';
 if(playing&&clock){stop();paused=true;run(false)}
};
function currentHead(){return clock?clock.position():head}
function seek(t){if(playing||busy||paused)stop();head=Math.max(0,Math.min(limit,t));requestHead();persist()}
function scrub(e){seek((e.clientX-$('ruler').getBoundingClientRect().left-L)/W)}
$('ruler').onpointerdown=e=>{e.target.setPointerCapture(e.pointerId);scrub(e)};
$('ruler').onpointermove=e=>{if(e.target.hasPointerCapture(e.pointerId))scrub(e)};
$('rewind').onclick=()=>seek(0);
let framePending=false,rulerKey='',timerId=0;
function requestHead(){
 if(framePending||document.hidden)return;
 framePending=true;requestAnimationFrame(frame);
}
function frame(){
 framePending=false;
 if(document.hidden)return;
 const t=currentHead(),roll=$('roll'),width=roll.clientWidth;
 let x=L+t*W-roll.scrollLeft;
 if(clock&&!fingers.size&&(x<0||x>width-8)){
  roll.scrollLeft=Math.max(0,L+t*W-60);x=L+t*W-roll.scrollLeft;
 }
 for(const id of ['headLine','headAudio']){
  const bar=$(id);bar.style.left=Math.round(x)+'px';bar.hidden=x<0||x>width;
 }
 $('rulerCursor').style.left=Math.round(L+t*W)+'px';
 const pos=(t/unitsPerSecond()).toFixed(2)+' 秒';
 if($('position').textContent!==pos)$('position').textContent=pos;
 const key=[canvas.width,W,limit].join('/');
 if(key!==rulerKey){
  rulerKey=key;
  const r=$('ruler');r.width=canvas.width;
  const g=r.getContext('2d');g.fillStyle='#333';
  for(let i=0;i<limit;i+=16)g.fillText(String(i/16+1),L+i*W+3,16);
 }
 clearTimeout(timerId);
 if(clock)timerId=setTimeout(requestHead,42);
}
requestHead();
window.addEventListener('visibilitychange',requestHead);
window.addEventListener('resize',requestHead);
$('roll').addEventListener('scroll',()=>{$('rulerRoll').scrollLeft=$('roll').scrollLeft;requestHead()});
$('snap').onchange=()=>{step=+$('snap').value;update()};
function zoom(){let r=$('roll'),t=(r.scrollLeft+r.clientWidth/2-L)/W,p=(r.scrollTop+r.clientHeight/2)/H;W=Math.min(+$('zoomX').value,Math.floor(16000/limit));H=+$('zoomY').value;canvas.width=L+limit*W;canvas.height=rows*H;update();r.scrollLeft=L+t*W-r.clientWidth/2;r.scrollTop=p*H-r.clientHeight/2}
$('zoomX').oninput=$('zoomY').oninput=zoom;
function targets(){return (multi.size?[...multi]:selected>=0?[selected]:[]).map(i=>notes[i]).filter(Boolean).sort((a,b)=>a.start-b.start)}
$('all').onclick=()=>{selected=-1;multi=new Set(notes.map((_,i)=>i));draw();$('selectionCount').textContent=multi.size+' 音符選択'};
$('copy').onclick=()=>{clipboard=structuredClone(targets());status(clipboard.length+' 音符コピー')};
$('paste').onclick=()=>{if(!clipboard.length)return;let base=clipboard[0].start,at=Math.floor(head/step)*step,ns=clipboard.map(n=>({...structuredClone(n),start:n.start-base+at}));try{mono([...notes,...ns]);grow(Math.max(...ns.map(n=>n.start+n.len)));snapshot();notes.push(...ns);select(-1);update()}catch(e){status(e.message)}};
$('bulk').onclick=()=>{let ns=targets();if(!ns.length)ns=[...notes].sort((a,b)=>a.start-b.start);let text=$('bulkText').value.trim(),tokens=text.split(/\s+/);if(tokens.length===1)tokens=text.match(/.[ゃゅょぁぃぅぇぉャュョァィゥェォ]?/gu)||[];if(tokens.length!==ns.length){status('歌詞数 '+tokens.length+' / 音符数 '+ns.length+'：一致させてください');return}snapshot();ns.forEach((n,i)=>n.lyric=tokens[i]);update();status('歌詞を入力しました')};
const oldDelete=$('del').onclick;$('del').onclick=()=>{if(!multi.size)return oldDelete();snapshot();notes=notes.filter((_,i)=>!multi.has(i));select(-1);update()};

try{let p=localStorage.getItem('uta-project');if(p)restore(JSON.parse(p))}catch{}draw();drawCurve();drawAudio();resizeRoll(notes);draw();drawCurve();drawAudio();$('roll').scrollTop=(108-67)*H;pitchMode();

let nuance=[];
function chosen(){return targets().length?targets():notes}
function curveAction(fn){snapshot();for(const n of chosen()){n.curves=cleanCurves(n.curves);fn(n,n.curves[+$('curveType').value])}update()}
$('smooth').onclick=()=>curveAction((n,a)=>{let b=a.slice();for(let i=1;i<64;i++)a[i]=(b[i-1]+2*b[i]+b[i+1])/4});
$('nuCopy').onclick=()=>{nuance=structuredClone(targets().map(n=>({flags:n.flags,curves:n.curves})));status(nuance.length+' 音符の調声をコピー')};
$('nuPaste').onclick=()=>{if(!nuance.length||!targets().length)return status('コピー元と貼付先の音符を選択してください');snapshot();targets().forEach((n,i)=>Object.assign(n,structuredClone(nuance[i%nuance.length])));update()};
$('vibrato').onclick=()=>{ $('curveType').value=0;curveAction((n,a)=>{for(let i=0;i<65;i++){let t=i/64*n.len/unitsPerSecond();if(i>=32)a[i]=a[i]+.08*Math.sin(t*2*Math.PI*5.5)*(i-32)/32}})};
$('porta').onclick=()=>{$('curveType').value=0;curveAction((n,a)=>{let prev=notes.find(p=>Math.abs(p.start+p.len-n.start)<1e-6);if(prev)for(let i=0;i<17;i++)a[i]=(prev.pitch-n.pitch)/6*(1-i/16)})};
$('curveErase').onchange=()=>{};

function fitEditor(){
 if(!document.body.classList.contains('expanded'))return;
 document.body.style.setProperty('--above',($('roll').getBoundingClientRect().top+window.scrollY+2)+'px');
}
function expandEditor(active){
 const r=$('roll'),mid=r.scrollTop+r.clientHeight/2;
 document.body.classList.toggle('expanded',active);
 $('wideRoll').textContent=active?'元の表示に戻す':'音符欄を拡大';
 $('wideRoll').setAttribute('aria-pressed',String(active));
 fitEditor();
 r.scrollTop=mid-r.clientHeight/2;
 $('audioRoll').scrollLeft=r.scrollLeft;
 window.scrollTo(0,active?0:Math.max(0,$('tool-select').parentElement.offsetTop-60));
}
$('wideRoll').onclick=()=>expandEditor(!document.body.classList.contains('expanded'));
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('expanded'))expandEditor(false)});
window.addEventListener('resize',fitEditor);
if(window.ResizeObserver){
 const toolbarObserver=new ResizeObserver(fitEditor);
 for(const id of ['play','tool-select','snap'])toolbarObserver.observe($(id).parentElement);
}

const compactScreen=matchMedia('(max-width:900px), (pointer:coarse) and (max-height:600px)');
const piano=$('roll').parentElement, inspector=$('joinStyle').closest('section'),tone=$('flags').closest('section');
const moves=new Map();
function dock(node,dest,before=null){
 const mark=document.createComment('original position');
 node.before(mark);moves.set(node,mark);dest.insertBefore(node,before);
}
function showInspector(){
 $('listenHere').disabled=busy||(!multi.size&&!notes[selected]);
 if(!document.body.classList.contains('handheld'))return;
 const box=$('inspector'),many=multi.size>0;
 box.hidden=!$('toneSheet').hidden||(!many&&!notes[selected]);
 box.classList.toggle('multi',many);
}
function panel(id){
 const el=$(id);el.showModal();el.scrollTop=0;
 $('audioRoll').scrollLeft=$('roll').scrollLeft;
}
function refreshMobile(){
 const s=$('status').textContent||'';
 $('toolHelp').hidden=!!playing||busy||s.includes('失敗')||s.includes('無音')||s.includes('Error');
 $('message').textContent=s==='停止'||s==='再生終了'?$('bank').textContent:s;
 const icon=$('bankIcon');
 $('portrait').hidden=icon.hidden;
 if(!icon.hidden&&$('portrait').src!==icon.src)$('portrait').src=icon.src;
 $('singerBtn').title=$('bank').textContent;
}
function placeTools(){
 const mobile=compactScreen.matches;
 if(mobile===document.body.classList.contains('handheld'))return;
 if(mobile&&document.body.classList.contains('expanded'))expandEditor(false);
 document.body.classList.toggle('handheld',mobile);
 $('studio').hidden=!mobile;
 if(mobile){
  $('tool-add').textContent='追加';$('tool-multi').textContent='複数';$('pitchView').textContent='線表示';$('pitchView').setAttribute('aria-label','ピッチ表示');
  $('pitchPen').textContent='ピッチ筆';
  dock(document.querySelector('header'),$('filesPanel'));
  dock($('play').closest('section'),$('filesPanel'));
  dock($('exportPanel'),$('filesPanel'));
  for(const id of ['tools','rulerRoll'])dock($(id),$('mobileEditor'));
  dock(piano,$('mobileEditor'));
  dock($('snap').closest('section'),$('gridPanel'));
  dock($('audiofile').closest('section'),$('gridPanel'));
  dock($('audioRoll').parentElement,$('gridPanel'));
  dock($('position'),$('mobileState'));
  dock(inspector,$('inspector'));dock(tone,$('toneSheet'));
  dock($('redo'),$('deck'),$('loop'));dock($('undo'),$('deck'),$('redo'));
  for(const id of ['stop','play'])dock($(id),$('deck'),$('loop'));
  $('undo').textContent='戻す';$('redo').textContent='やり直す';
  $('len').parentElement.lastChild.textContent='';
  $('len').title='16分音符単位';
  refreshMobile();showInspector();
 }else{
  for(const d of document.querySelectorAll('#studio dialog[open]'))d.close();
  for(const [node,mark] of [...moves].reverse())mark.replaceWith(node);
  moves.clear();$('tool-add').textContent='音符追加';$('tool-multi').textContent='複数選択';$('pitchView').textContent='ピッチ表示';$('pitchPen').textContent='ピッチを描く';$('undo').textContent='元に戻す';
  $('len').parentElement.lastChild.textContent='（16分音符単位）';
 }
 $('rulerRoll').scrollLeft=$('roll').scrollLeft;
 drawCurve();requestHead();fitEditor();
}
$('menuBtn').onclick=$('singerBtn').onclick=()=>panel('filesPanel');
$('gridBtn').onclick=()=>panel('gridPanel');
for(const d of document.querySelectorAll('#studio dialog')){
 d.querySelector('button').onclick=()=>d.close();
 d.onclick=e=>{if(e.target===d&&e.clientY<d.getBoundingClientRect().top)d.close()};
}
$('toneBtn').onclick=()=>{
 const t=$('toneSheet');t.hidden=!t.hidden;
 $('toneBtn').setAttribute('aria-pressed',String(!t.hidden));
 showInspector();drawCurve();if(!t.hidden)$('curveRoll').scrollLeft=$('roll').scrollLeft;
};
$('quickSave').onclick=()=>$('save').click();
$('songName').onchange=persist;
$('lyric').onkeydown=e=>{
 if(e.key!=='Enter'||e.isComposing||!notes[selected])return;
 e.preventDefault();
 if(e.target.value!==notes[selected].lyric)$('lyric').onchange();
 const now=notes[selected].start,next=notes.filter(n=>n.start>now).sort((a,b)=>a.start-b.start)[0];
 if(!next){e.target.blur();return}
 select(notes.indexOf(next));e.target.select();
 $('roll').scrollLeft=Math.max(0,L+next.start*W-80);
 $('roll').scrollTop=(topPitch-next.pitch)*H-$('roll').clientHeight/2;
};
$('songName').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)e.target.blur()};
const watchState=new MutationObserver(refreshMobile);
for(const id of ['status','bankIcon','bank'])watchState.observe($(id),{childList:true,attributes:true,subtree:true,characterData:true});
compactScreen.addEventListener('change',placeTools);
placeTools();
function adjustScreen(){
 if(!window.visualViewport)return;
 const v=visualViewport;
 if(v.scale!==1)return;
 $('studio').style.setProperty('--vh',v.height+'px');
 $('studio').style.top=v.offsetTop+'px';
}
window.visualViewport?.addEventListener('resize',adjustScreen);
window.visualViewport?.addEventListener('scroll',adjustScreen);
adjustScreen();
function syncJoin(){showInspector();
 if(!playing&&$('loop').getAttribute('aria-pressed')==='true')$('loop').textContent=targets().length?'範囲 ↻':'全体 ↻';
 const list=multi.size?[...multi].map(i=>notes[i]).filter(Boolean):notes[selected]?[notes[selected]]:[];
 const field=$('joinStyle'),value=list[0]?.joinStyle||'auto';
 field.disabled=!list.length;
 field.value=!list.length?'none':list.some(n=>(n.joinStyle||'auto')!==value)?'mixed':value;
 $('joinCount').textContent=list.length?list.length+'音符を選択中':'';
}
$('joinStyle').onchange=e=>{
 const list=targets();
 if(!list.length)return;
 snapshot();
 for(const n of list)n.joinStyle=e.target.value;
 update();
};

function textEntry(el){
 return el?.isContentEditable||el?.tagName==='TEXTAREA'||el?.tagName==='SELECT'||
  (el?.tagName==='INPUT'&&!['checkbox','radio','range','button','file'].includes(el.type));
}
function editorKey(e){
 if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.altKey||textEntry(e.target))return;
 const key=e.key.toLowerCase(),mod=e.metaKey||e.ctrlKey;
 if(mod&&(key==='z'||key==='y')){
  e.preventDefault();stepHistory(key==='y'||e.shiftKey);return;
 }
 if(!mod&&!e.shiftKey&&(key===' '||e.code==='Space')){
  if(document.querySelector('dialog[open]')||['AUDIO','VIDEO'].includes(e.target?.tagName))return;
  e.preventDefault();
  if(!e.repeat)togglePlay();
 }
}
window.addEventListener('keydown',editorKey);
window.addEventListener('beforeinput',e=>{
 if(e.defaultPrevented||!e.cancelable||textEntry(e.target)||!['historyUndo','historyRedo'].includes(e.inputType))return;
 e.preventDefault();stepHistory(e.inputType==='historyRedo');
});

$('listenHere').onclick=()=>{
 if(busy||!targets().length)return;
 if(playing||paused)stop();
 run(false,true);
};
$('homeHead').onclick=()=>{seek(0);$('roll').scrollLeft=0};
try{$('stableAudio').checked=localStorage.getItem('uta-stable')==='1'}catch{}
$('stableAudio').onchange=()=>{try{localStorage.setItem('uta-stable',$('stableAudio').checked?'1':'0')}catch{}};
