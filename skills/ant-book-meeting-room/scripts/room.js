#!/usr/bin/env node
// Higher-level room helpers for the meeting-room booking flow, over the same CDP port.
// Read/plan by default; `drag` performs scroll + re-measure + pre-check + drag in one shot.
// Node 20+ (built-in global WebSocket). Env: CDP_PORT (default 9666).
// Usage:
//   node room.js info   <room> [startHH:MM endHH:MM]    # booked ranges, free?, drag coords
//   node room.js coords <room> startHH:MM endHH:MM       # just {startX,startY,endX,endY,free}
//   node room.js list                                        # rendered rooms + booked ranges
//   node room.js drag   <room> startHH:MM endHH:MM [steps]  # scroll+measure+precheck+drag
const PORT = process.env.CDP_PORT || '9666';
const [cmd, ...args] = process.argv.slice(2);
const http = require('http');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function getTargets(){return new Promise((res,rej)=>{http.get(`http://localhost:${PORT}/json`,r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{try{res(JSON.parse(d))}catch(e){rej(e)}})}).on('error',rej);});}
function wsCall(wsUrl,method,params,timeout=40000){return new Promise((resolve,reject)=>{const ws=new WebSocket(wsUrl);const id=(Date.now()%1e9)+1;const timer=setTimeout(()=>{try{ws.close()}catch(e){};reject(new Error('timeout '+method));},timeout);ws.addEventListener('open',()=>ws.send(JSON.stringify({id,method,params})));ws.addEventListener('message',ev=>{const m=JSON.parse(ev.data);if(m.id===id){clearTimeout(timer);try{ws.close()}catch(e){};m.error?reject(new Error(method+': '+JSON.stringify(m.error))):resolve(m.result);}});ws.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('ws error '+method));});});}

// In-page JS (String.raw keeps \s etc. literal; ${} still interpolates q/start/end).
function roomJS(q,start,end){
  return String.raw`(async()=>{
    const q=${JSON.stringify(q)}, start=${JSON.stringify(start||null)}, end=${JSON.stringify(end||null)};
    const isCode=/^\d+$/.test(q);
    const els=[...document.querySelectorAll('span,div')].filter(el=>{const t=(el.textContent||'').trim();if(!t.startsWith(q)||t.length>14||el.children.length>1)return false;if(isCode&&q.length<t.length&&/\d/.test(t[q.length]))return false;return true;});
    els.sort((a,b)=>(a.children.length-b.children.length)||(a.textContent.trim().length-b.textContent.trim().length));
    const nameEl=els[0]; if(!nameEl) return {ok:false,error:'room not found: '+q};
    nameEl.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,450));
    let c=nameEl; for(let i=0;i<8&&c;i++){c=c.parentElement; if(c&&c.querySelector('span[data-time-cell]'))break;}
    const cells=c?[...c.querySelectorAll('span[data-time-cell]')]:[];
    if(cells.length<28) return {ok:false,error:'timeline not found (got '+cells.length+' cells, need 28)',room:nameEl.textContent.trim()};
    const f=cells[0].getBoundingClientRect(), l=cells[cells.length-1].getBoundingClientRect();
    const trackX=f.left, trackW=l.right-f.left, cellW=trackW/cells.length, cellCenterY=Math.round(f.top+f.height/2);
    const toH=h=>{h=Math.round(h*100)/100;const hh=Math.floor(h),mm=Math.round((h-hh)*60);return String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0');};
    const snap15=h=>Math.round(h*4)/4, cl822=h=>Math.min(22,Math.max(8,h));
    const booked=[...c.querySelectorAll('div.absolute')].map(b=>{const s=b.getAttribute('style')||'';const ml=/left:\s*(-?[0-9.]+)px/.exec(s),mr=/right:\s*(-?[0-9.]+)px/.exec(s);if(!ml||!mr)return null;const left=parseFloat(ml[1]),right=parseFloat(mr[1]);if(trackW-left-right>=trackW*0.97)return {range:'not-open'};const startH=cl822(8+left/trackW*14),endH=cl822(22-right/trackW*14);return {range:toH(snap15(startH))+'-'+toH(snap15(endH)),startH,endH};}).filter(Boolean);
    const open=!booked.some(b=>b.range==='not-open');
    let slot=null;
    if(start&&end){const hm=t=>{const p=t.split(':').map(Number);return p[0]+p[1]/60;};const s=hm(start),e=hm(end);
      const overlap=booked.filter(b=>b.range!=='not-open').some(b=>b.startH<e&&b.endH>s);
      const at=(x,y)=>{const el=document.elementFromPoint(x,y);if(!el)return 'null';return ((el.matches&&el.matches('span[data-time-cell]'))||(el.closest&&el.closest('span[data-time-cell]')))?'cell':'other:'+el.tagName;};
      const startX=trackX+(s-8)/14*trackW+cellW/2, endX=trackX+((e-0.5)-8)/14*trackW+cellW/2;
      slot={start,end,open,free:open&&!overlap,overlap,startX:Math.round(startX),endX:Math.round(endX),y:cellCenterY,startTarget:at(Math.round(startX),cellCenterY),endTarget:at(Math.round(endX),cellCenterY)};
    }
    return {ok:true,room:nameEl.textContent.trim(),scrollY:Math.round(window.scrollY),trackX:Math.round(trackX),trackW:Math.round(trackW),cellW:Math.round(cellW),cellCenterY,open,booked,slot};
  })()`;
}

// In-page JS for `list`: currently-rendered room rows only (infinite-scroll, no auto-scroll).
function listJS(){
  return String.raw`(function(){
    const toH=h=>{h=Math.round(h*100)/100;const hh=Math.floor(h),mm=Math.round((h-hh)*60);return String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0');};
    const seen=new Set(); const out=[];
    [...document.querySelectorAll('span[data-time-cell]')].forEach(cell=>{
      let c=cell; for(let i=0;i<10&&c;i++){ if(c.querySelectorAll('span[data-time-cell]').length>=28) break; c=c.parentElement; }
      if(!c||seen.has(c))return; seen.add(c);
      const cells=[...c.querySelectorAll('span[data-time-cell]')]; const f=cells[0].getBoundingClientRect(),l=cells[cells.length-1].getBoundingClientRect();
      const trackW=l.right-f.left;
      const snap15=h=>Math.round(h*4)/4, cl822=h=>Math.min(22,Math.max(8,h));
      const booked=[...c.querySelectorAll('div.absolute')].map(b=>{const s=b.getAttribute('style')||'';const ml=/left:\s*(-?[0-9.]+)px/.exec(s),mr=/right:\s*(-?[0-9.]+)px/.exec(s);if(!ml||!mr)return null;const left=parseFloat(ml[1]),right=parseFloat(mr[1]);if(trackW-left-right>=trackW*0.97)return 'not-open';return toH(snap15(cl822(8+left/trackW*14)))+'-'+toH(snap15(cl822(22-right/trackW*14)));}).filter(Boolean);
      const names=[...document.querySelectorAll('span')].filter(el=>el.children.length===0&&(function(t){t=(el.textContent||'').trim();return /^[0-9]{4}\s/.test(t)&&t.length<=14;})());
      let label='?'; let best=1e9; names.forEach(el=>{const d=Math.abs(el.getBoundingClientRect().top-(f.top-32)); if(d<best){best=d;label=el.textContent.trim();}});
      out.push({room:label,rowTop:Math.round(f.top),booked});
    });
    return {ok:true,count:out.length,rooms:out};
  })()`;
}

(async()=>{
  const targets=await getTargets();
  let page=targets.find(t=>t.type==='page'&&t.url&&!t.url.startsWith('chrome:'));
  if(!page)page=targets.find(t=>t.type==='page');
  if(!page){console.error('no page target');process.exit(1);}
  const wsUrl=page.webSocketDebuggerUrl;
  const evalJS=async expr=>{const r=await wsCall(wsUrl,'Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)console.error('EXC',JSON.stringify(r.exceptionDetails.exception));return r.result&&'value' in r.result?r.result.value:r.result;};
  const mouse=(type,x,y)=>wsCall(wsUrl,'Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1,pointerType:'mouse'});

  if(cmd==='info'||cmd==='coords'){
    const q=args[0]; if(!q){console.error('usage: room.js info <room> [start end]');process.exit(2);}
    const start=args[1],end=args[2];
    const r=await evalJS(roomJS(q,start,end));
    if(cmd==='coords'&&r&&r.slot)console.log(JSON.stringify({startX:r.slot.startX,startY:r.slot.y,endX:r.slot.endX,endY:r.slot.y,free:r.slot.free,open:r.slot.open,overlap:r.slot.overlap}));
    else console.log(JSON.stringify(r,null,2));
  }
  else if(cmd==='list'){
    console.log(JSON.stringify(await evalJS(listJS()),null,2));
  }
  else if(cmd==='drag'){
    const q=args[0],start=args[1],end=args[2],steps=Math.max(1,+args[3]||10);
    if(!q||!start||!end){console.error('usage: room.js drag <room> start end [steps]');process.exit(2);}
    const r=await evalJS(roomJS(q,start,end));
    if(!r||!r.ok||!r.slot){console.error(JSON.stringify(r));process.exit(1);}
    const {startX,endX,y}=r.slot;
    const tgt=r.slot.startTarget+'/'+r.slot.endTarget; if(r.slot.startTarget==='null'||r.slot.endTarget==='null')console.error('WARN row scrolled out of view (targets '+tgt+') — drag will miss'); else if(r.slot.startTarget!=='cell'||r.slot.endTarget!=='cell')console.error('INFO drag endpoint sits on an overlay (targets '+tgt+') — slot may be partially booked, free='+r.slot.free);
    await mouse('mouseMoved',startX,y); await sleep(80); await mouse('mousePressed',startX,y);
    for(let i=1;i<=steps;i++){await mouse('mouseMoved',Math.round(startX+(endX-startX)*i/steps),y);await sleep(20);}
    await sleep(120); await mouse('mouseReleased',endX,y);
    await sleep(800);
    const pop=await evalJS(String.raw`(function(){const p=[...document.querySelectorAll('.ant-popover')].filter(x=>x.getBoundingClientRect().width>0);return p.map(x=>(x.innerText||'').replace(/\n/g,' | ').slice(0,80));})()`);
    console.log(JSON.stringify({dragged:startX+','+y+' -> '+endX+','+y,room:r.room,slot:r.slot.start+'-'+r.slot.end,free:r.slot.free,popover:pop}));
  }
  else {console.error('unknown cmd: '+cmd);console.error('commands: info | coords | list | drag');process.exit(2);}
})().catch(e=>{console.error('ERR',e.message);process.exit(1);});
