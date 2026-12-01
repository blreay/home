#!/usr/bin/env node
// CDP driver for headless Chrome. Node 20+ (built-in global WebSocket).
// All mouse coordinates are CSS pixels (from getBoundingClientRect) -- no screen offset.
// Usage:
//   node cdp.js navigate <url>
//   node cdp.js eval <js...>              # Runtime.evaluate, awaitPromise, returnByValue
//   node cdp.js url | title | targets
//   node cdp.js mouse <move|down|up|click> <x> <y> [left|right]
//   node cdp.js drag <x0> <y0> <x1> <y1> [steps]
//   node cdp.js shot <path>
// Env: CDP_PORT (default 9666)
const PORT = process.env.CDP_PORT || '9666';
const [cmd, ...args] = process.argv.slice(2);
const http = require('http');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function getTargets(){return new Promise((res,rej)=>{http.get(`http://localhost:${PORT}/json`,r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{try{res(JSON.parse(d))}catch(e){rej(e)}})}).on('error',rej);});}
function wsCall(wsUrl, method, params, timeout=40000){
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(wsUrl); const id=(Date.now()%1e9)+1;
    const timer=setTimeout(()=>{try{ws.close()}catch(e){};reject(new Error('timeout '+method));},timeout);
    ws.addEventListener('open',()=>ws.send(JSON.stringify({id,method,params})));
    ws.addEventListener('message',ev=>{const m=JSON.parse(ev.data); if(m.id===id){clearTimeout(timer);try{ws.close()}catch(e){}; m.error?reject(new Error(method+': '+JSON.stringify(m.error))):resolve(m.result);}});
    ws.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('ws error '+method));});
  });
}
(async()=>{
  const targets=await getTargets();
  let page=targets.find(t=>t.type==='page'&&t.url&&!t.url.startsWith('chrome:'));
  if(!page) page=targets.find(t=>t.type==='page');
  if(!page){console.error('no page target');process.exit(1);}
  const wsUrl=page.webSocketDebuggerUrl;
  const mouse=(type,x,y,button='left')=>wsCall(wsUrl,'Input.dispatchMouseEvent',{type,x,y,button,clickCount:1,pointerType:'mouse'});
  if(cmd==='navigate'){ await wsCall(wsUrl,'Page.enable',{}); const r=await wsCall(wsUrl,'Page.navigate',{url:args[0]}); console.log('nav frame='+(r&&r.frameId)); }
  else if(cmd==='eval'){ const r=await wsCall(wsUrl,'Runtime.evaluate',{expression:args.join(' '),returnByValue:true,awaitPromise:true}); if(r.exceptionDetails)console.error('EXC',JSON.stringify(r.exceptionDetails.exception)); const v=r.result&&'value' in r.result?r.result.value:r.result; console.log(typeof v==='object'?JSON.stringify(v):String(v)); }
  else if(cmd==='url'){ const r=await wsCall(wsUrl,'Runtime.evaluate',{expression:'location.href',returnByValue:true}); console.log(r.result.value); }
  else if(cmd==='title'){ const r=await wsCall(wsUrl,'Runtime.evaluate',{expression:'document.title',returnByValue:true}); console.log(r.result.value); }
  else if(cmd==='targets'){ console.log(JSON.stringify(targets.filter(t=>t.type==='page').map(t=>({id:t.id,url:t.url,title:t.title})),null,2)); }
  else if(cmd==='shot'){ const r=await wsCall(wsUrl,'Page.captureScreenshot',{format:'png'}); fs.writeFileSync(args[0],Buffer.from(r.data,'base64')); console.log('saved '+args[0]); }
 else if(cmd==='vp'){ const w=+args[0]||1920,h=+args[1]||1080; await wsCall(wsUrl,'Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false}); console.log('viewport '+w+'x'+h); }
  else if(cmd==='mouse'){ const sub=args[0],x=+args[1],y=+args[2],btn=args[3]||'left';
    if(sub==='move') await mouse('mouseMoved',x,y,btn);
    else if(sub==='down') await mouse('mousePressed',x,y,btn);
    else if(sub==='up') await mouse('mouseReleased',x,y,btn);
    else if(sub==='click'){ await mouse('mouseMoved',x,y,btn); await sleep(60); await mouse('mousePressed',x,y,btn); await sleep(90); await mouse('mouseReleased',x,y,btn); }
    else throw new Error('bad mouse sub '+sub);
    console.log('mouse '+sub+' @'+x+','+y);
  }
  else if(cmd==='drag'){ const x0=+args[0],y0=+args[1],x1=+args[2],y1=+args[3],steps=Math.max(1,+args[4]||10);
    await mouse('mouseMoved',x0,y0); await sleep(80); await mouse('mousePressed',x0,y0);
    for(let i=1;i<=steps;i++){ await mouse('mouseMoved',Math.round(x0+(x1-x0)*i/steps),Math.round(y0+(y1-y0)*i/steps)); await sleep(20); }
    await sleep(120); await mouse('mouseReleased',x1,y1);
    console.log('drag '+x0+','+y0+' -> '+x1+','+y1);
  }
  else { console.error('unknown cmd',cmd); process.exit(2); }
})().catch(e=>{console.error('ERR',e.message);process.exit(1);});
