/* Independently compressed and encrypted winter-editor resources.
 * The catalogue points at one immutable package. Only its shell and requested
 * game modules are read; plaintext and keys are never put in the HTTP cache.
 */
window.EditorLazy = (() => {
  'use strict';
  const enc = x => new TextEncoder().encode(x);
  const dec = x => new TextDecoder().decode(x);
  const paid = 'SMLAZY01', free = 'SMLAZF01', marker = '<!--winter-lazy-v1-->';
  const CHUNK = 3 * 1024 * 1024, MAX = 100 * 1024 * 1024;
  const isPackage = b => [paid,free].includes(dec(b.slice(0,8)));
  async function zip(data, expand=false) {
    return new Response(new Blob([data]).stream().pipeThrough(expand ? new DecompressionStream('gzip') : new CompressionStream('gzip'))).arrayBuffer();
  }
  async function key(password,salt) {
    const raw = await crypto.subtle.importKey('raw',enc(password.trim().normalize('NFC')),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  function arrayAt(html,name) {
    const match = 'const '+name+'=';
    const start = html.indexOf(match)+match.length;
    if (start<match.length || html[start]!=='[') throw Error('Неверная структура ресурсов конструктора.');
    let quoted=false, escaped=false, depth=0, end=start;
    for (;end<html.length;end++) {
      const c=html[end];
      if (quoted) {
        if (escaped) escaped=false;
        else if (c==='\\') escaped=true;
        else if (c==='"') quoted=false;
      } else if (c==='"') quoted=true;
      else if(c==='[') depth++;
      else if(c===']' && --depth===0) {end++;break;}
    }
    return {start,end,value:JSON.parse(html.slice(start,end))};
  }
  async function pack(file,password) {
    if (!(await file.slice(0,256).text()).includes(marker)) return null;
    if (typeof CompressionStream!=='function') throw Error('Обновите браузер для загрузки модульного конструктора.');
    const html=await file.text(), a=arrayAt(html,'assets'), t=arrayAt(html,'templates');
    const music=/let defaultTrack='(data:audio\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+)'/.exec(html);
    if(!music || t.value.length!==7 || !a.value.every(x=>typeof x==='string') || !t.value.every(x=>typeof x==='string')) throw Error('Неверная структура конструктора.');
    const musicStart=music.index+"let defaultTrack='".length;
    const edits=[[a.start,a.end,'[]'],[t.start,t.end,'[]'],[musicStart,musicStart+music[1].length,'']].sort((a,b)=>b[0]-a[0]);
    let shell=html;
    for(const [start,end,value] of edits) shell=shell.slice(0,start)+value+shell.slice(end);
    const masks=new Map(), dependencies=t.value.map(x=>new Set(Array.from(x.matchAll(/__IMG(\d+)__/g),m=>Number(m[1]))));
    function group(mask) {
      if(!masks.has(mask)) masks.set(mask,{assets:[],templates:[]});
      return masks.get(mask);
    }
    t.value.forEach((value,i)=>group(1<<i).templates.push([i,value]));
    a.value.forEach((value,id)=>{
      let mask=0;dependencies.forEach((ids,i)=>{if(ids.has(id))mask|=1<<i});
      if(mask)group(mask).assets.push([id,value]);
    });
    if(dependencies.some(ids=>[...ids].some(id=>id>=a.value.length)))throw Error('Не хватает ресурсов игры.');
    // The salt stored in the header must be exactly the salt used for the key.
    // Generate it once for this package, and bind every encrypted segment to its index.
    const salt=crypto.getRandomValues(new Uint8Array(16));
    const actualKey=password?await key(password,salt):null;
    const packageId=crypto.getRandomValues(new Uint8Array(12));
    const magic=password?paid:free;
    const ranges=[], pieces=[], deps=Array.from({length:7},()=>[]);
    let offset=0;
    async function add(text) {
      const id=ranges.length, compressed=await zip(enc(text));
      let bytes;
      if(actualKey) {
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc(magic+':'+id)},actualKey,compressed);
        bytes=new Blob([iv,cipher]);
      } else bytes=new Blob([compressed]);
      ranges.push([offset,bytes.size]);pieces.push(bytes);offset+=bytes.size;
      return id;
    }
    await add('winter-lazy-verifier-v1');
    await add(shell);
    await add(music[1]);
    for(const [mask,resource] of masks) {
      const id=await add(JSON.stringify(resource));
      for(let i=0;i<7;i++)if(mask&(1<<i))deps[i].push(id);
    }
    const meta=enc(JSON.stringify({ranges,deps}));
    const length=new Uint8Array(4);new DataView(length.buffer).setUint32(0,meta.length);
    const name='editor-'+(password?'paid-':'free-')+crypto.randomUUID()+'.bin';
    return new File([magic,salt,packageId,length,meta,...pieces],name,{type:'application/octet-stream'});
  }
  function rangeReader(url,manifest,signal,cache) {
    const inflight=new Map();
    function part(i) {
      if(inflight.has(i))return inflight.get(i);
      const promise=(async()=>{
        const path=new URL(url.href);path.pathname+='.part-'+String(i).padStart(3,'0');
        const expected=Math.min(CHUNK,manifest.size-i*CHUNK);
        if(cache)try{
          const hit=await cache.match(path.href);
          if(hit){const b=new Uint8Array(await hit.arrayBuffer());if(b.length===expected)return b;await cache.delete(path.href)}
        }catch{}
        for(let attempt=0;;attempt++)try{
          const response=await fetch(path,{signal,redirect:'error'});
          if(!response.ok)throw Error('Missing package part');
          const b=new Uint8Array(await response.arrayBuffer());
          if(b.length!==expected)throw Error('Invalid part size');
          if(cache)try{await cache.put(path.href,new Response(b,{headers:{'Content-Type':'application/octet-stream'}}))}catch{}
          return b;
        }catch(e){if(signal.aborted||attempt>=2)throw e;await new Promise(r=>setTimeout(r,400*2**attempt))}
      })();
      inflight.set(i,promise);
      promise.then(()=>inflight.delete(i),()=>inflight.delete(i));
      return promise;
    }
    return async function read(start,length) {
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(length)||start<0||length<1||start+length>manifest.size)throw Error('Invalid package range');
      const first=Math.floor(start/CHUNK),last=Math.floor((start+length-1)/CHUNK),out=new Uint8Array(length);
      let cursor=first;
      async function worker(){
        while(cursor<=last){const i=cursor++,b=await part(i),lo=Math.max(start,i*CHUNK),hi=Math.min(start+length,i*CHUNK+b.length);out.set(b.subarray(lo-i*CHUNK,hi-i*CHUNK),lo-start)}
      }
      await Promise.all(Array.from({length:Math.min(5,last-first+1)},()=>worker()));
      return out;
    };
  }
  async function session(read,size) {
    const prefix=await read(0,40),magic=dec(prefix.slice(0,8));
    if(![paid,free].includes(magic))throw Error('Invalid modular package');
    const len=new DataView(prefix.buffer,prefix.byteOffset,prefix.byteLength).getUint32(36),base=40+len;
    if(len<2||len>65536||base>=size)throw Error('Invalid manifest');
    const meta=JSON.parse(dec(await read(40,len)));
    if(!Array.isArray(meta.ranges)||meta.ranges.length<4||meta.ranges.length>130||!Array.isArray(meta.deps)||meta.deps.length!==7)throw Error('Invalid manifest');
    let position=0;
    for(const r of meta.ranges){
      if(!Array.isArray(r)||r.length!==2||r[0]!==position||!Number.isSafeInteger(r[1])||r[1]<1||base+position+r[1]>size)throw Error('Invalid manifest range');
      position+=r[1];
    }
    if(base+position!==size||meta.deps.some(d=>!Array.isArray(d)||!d.length||d.some(id=>!Number.isInteger(id)||id<3||id>=meta.ranges.length)))throw Error('Invalid dependencies');
    const encrypted=magic===paid;
    async function segment(id,secret) {
      const [start,length]=meta.ranges[id];
      let bytes=await read(base+start,length);
      if(encrypted)bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:enc(magic+':'+id)},secret,bytes.slice(12));
      const data=await zip(bytes,true);
      if(data.byteLength>MAX)throw Error('Resource too large');
      return dec(data);
    }
    async function open(secret) {
      if(await segment(0,secret)!=='winter-lazy-verifier-v1')throw Error('Invalid password');
      const html=await segment(1,secret),loaded=new Map();
      const get=id=>{
        if(!loaded.has(id)){const p=segment(id,secret).then(x=>id===2?x:JSON.parse(x));loaded.set(id,p);p.catch(()=>loaded.delete(id))}
        return loaded.get(id);
      };
      async function game(index,music) {
        if(!Number.isInteger(index)||index<0||index>6)throw Error('Invalid game');
        const modules=await Promise.all(meta.deps[index].map(get));
        const template=modules.flatMap(m=>m.templates).find(x=>x[0]===index)?.[1];
        if(typeof template!=='string')throw Error('Missing template');
        return {template,assets:modules.flatMap(m=>m.assets),...(music?{music:await get(2)}:{})};
      }
      return {html,game};
    }
    return {encrypted,prefix,derive:password=>key(password,prefix.slice(8,24)),open};
  }
  function serve(frame,loadGame,signal) {
    if(!loadGame)return;
    const receive=async event=>{
      if(event.source!==frame.contentWindow||event.origin!=='null'||signal.aborted||event.data?.type!=='winter-lazy-game-v1')return;
      const {request,index,music}=event.data;
      if(typeof request!=='string'||request.length>128||!Number.isInteger(index)||index<0||index>6||typeof music!=='boolean')return;
      try{
        const data=await loadGame(index,music);
        if(!signal.aborted&&frame.isConnected)frame.contentWindow.postMessage({type:'winter-lazy-result-v1',request,data},'*');
      }catch{if(!signal.aborted&&frame.isConnected)frame.contentWindow.postMessage({type:'winter-lazy-result-v1',request,error:'Не удалось загрузить ресурсы игры.'},'*')}
    };
    window.addEventListener('message',receive);
    signal.addEventListener('abort',()=>window.removeEventListener('message',receive),{once:true});
  }
  return {pack,isPackage,rangeReader,session,serve};
})();