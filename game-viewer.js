/* Play a public, standalone game without handing the visitor an HTML download. */
(() => {
  'use strict';
  const CHUNK = 3 * 1024 * 1024;
  const MAX = 91 * 1024 * 1024;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const valid = value => /^\/?game-files\/game-free-[a-f0-9-]+\.bin$/i.test(String(value || '').trim());
  // Package URLs are immutable UUIDs; never cache product data or paid editors.
  const cachePrefix = 'site-public-game-v2:';
  async function gameCache(path) {
    try {
      if (!window.caches) return null;
      const name = cachePrefix + path.replace(/^\//,'');
      const cache = await caches.open(name);
      // Cache maintenance must not delay a first visit.
      caches.keys().then(keys=>{
        const old=keys.filter(k=>k.startsWith(cachePrefix)&&k!==name);
        return Promise.all(old.slice(0,Math.max(0,old.length-3)).map(key=>caches.delete(key)));
      }).catch(()=>{});
      return cache;
    } catch { return null; }
  }
  async function getBytes(url, signal, cache, expected, onProgress) {
    if (signal.aborted) throw Error('Cancelled');
    if (cache) {
      try {
        const saved = await cache.match(url.href);
        if (saved) {
          const bytes = new Uint8Array(await saved.arrayBuffer());
          if (bytes.length && bytes.length <= MAX && (!expected || bytes.length===expected)) {
            onProgress?.(bytes.length,bytes.length,decoder.decode(bytes.subarray(0,8)));
            return bytes;
          }
          await cache.delete(url.href);
        }
      } catch {}
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort',cancel,{once:true});
    if (signal.aborted) cancel();
    let timer;
    function pulse(){clearTimeout(timer);timer=setTimeout(cancel,45000);}
    pulse();
    try {
      const response = await fetch(url,{signal:controller.signal,redirect:'error',priority:'high'});
      if (!response.ok) throw Error('HTTP '+response.status);
      let bytes;
      if (response.body) {
        // The GitHub Pages response may itself be HTTP-compressed. Only use
        // Content-Length for progress when it describes the delivered bytes.
        const length=Number(response.headers.get('content-length'));
        const encoding=response.headers.get('content-encoding');
        const total=expected || ((!encoding || encoding==='identity') && Number.isSafeInteger(length) && length>0 ? length : 0);
        if(total>MAX) throw Error('Invalid game file size');
        const chunks=[];
        const head=new Uint8Array(8);
        if(expected) bytes=new Uint8Array(expected);
        const reader = response.body.getReader();
        let offset = 0;
        try {
          while (true) {
            const {done,value} = await reader.read();
            if (done) break;
            pulse();
            if (offset+value.length>MAX || (expected && offset+value.length>expected)) throw Error('Invalid game part');
            if(offset<8)head.set(value.subarray(0,8-offset),offset);
            if(expected)bytes.set(value,offset);else chunks.push(value);
            offset+=value.length;
            onProgress?.(offset,total,offset>=8?decoder.decode(head):'');
          }
          if (expected && offset!==expected) throw Error('Incomplete game part');
          if(!expected){bytes=new Uint8Array(offset);let pos=0;for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.length;}}
        } finally { reader.releaseLock(); }
      } else {
        bytes = new Uint8Array(await response.arrayBuffer());
        onProgress?.(bytes.length,bytes.length,decoder.decode(bytes.subarray(0,8)));
      }
      if (!bytes.length || bytes.length>MAX || (expected && bytes.length!==expected)) throw Error('Invalid game file size');
      if (cache && !signal.aborted) {
        // Do not block opening on a disk write.
        cache.put(url.href,new Response(bytes,{headers:{'Content-Type':'application/octet-stream'}})).catch(()=>{});
      }
      return bytes;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
    }
  }
  async function uncompress(bytes,signal) {
    if (decoder.decode(bytes.subarray(0,8))!=='SMGZIP01') return bytes;
    if (typeof DecompressionStream!=='function') throw Error('Для этой игры обновите браузер до актуальной версии.');
    const reader = new Blob([bytes.subarray(8)]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const chunks=[];let total=0;
    try {
      while (true) {
        if (signal.aborted) throw Error('Cancelled');
        const {done,value}=await reader.read();
        if (done) break;
        total+=value.length;
        if (total>MAX) throw Error('Invalid decompressed size');
        chunks.push(value);
      }
      const result=new Uint8Array(total);let offset=0;
      for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}
      return result;
    } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
  }
  async function load(path, signal, progress) {
    if (!valid(path)) throw Error('Invalid game path');
    const url = new URL('/'+path.trim().replace(/^\//,''),location.origin);
    const cache = await gameCache(path);
    let bytes;
    for(let attempt=0;attempt<2;attempt++){
      try{
        bytes=await getBytes(url,signal,cache,undefined,(n,total,kind)=>{
          if(total && kind && kind!=='SMCHNK01')progress(Math.min(99,Math.floor(n/total*100)));
        });
        break;
      }catch(error){if(attempt || signal.aborted)throw error;}
    }
    if (decoder.decode(bytes.subarray(0,8)) === 'SMCHNK01') {
      const {size,count} = JSON.parse(decoder.decode(bytes.subarray(8)));
      if (!Number.isSafeInteger(size) || size < 9 || size > MAX ||
          count !== Math.ceil(size/CHUNK)) throw Error('Invalid manifest');
      const assembled = new Uint8Array(size);
      let next = 0, loaded = 0;
      const partial = new Array(count).fill(0);
      const group = new AbortController();
      const cancel = () => group.abort();
      signal.addEventListener('abort',cancel,{once:true});
      if (signal.aborted) cancel();
      async function worker() {
        while (!group.signal.aborted && next < count) {
          const i = next++;
          const part = new URL(url.href);
          part.pathname += '.part-' + String(i).padStart(3,'0');
          const expected = Math.min(CHUNK,size-i*CHUNK);
          let chunk;
          for (let attempt=0;attempt<2;attempt++) {
            try {
              chunk = await getBytes(part,group.signal,cache,expected,n=>{
                partial[i]=n;
                progress(Math.min(99,Math.floor(partial.reduce((a,b)=>a+b,0)/size*100)));
              });
              break;
            } catch(error) {
              partial[i]=0;
              if (attempt || group.signal.aborted) throw error;
            }
          }
          assembled.set(chunk,i*CHUNK);
          loaded += chunk.length;
        }
      }
      try { await Promise.all(Array.from({length:Math.min(count,5)},worker)); }
      catch(error) { group.abort(); throw error; }
      finally { signal.removeEventListener('abort',cancel); }
      if (loaded !== size) throw Error('Incomplete game');
      bytes = assembled;
    }
    const unpacked=await uncompress(bytes,signal);
    if (unpacked.length > MAX || decoder.decode(unpacked.subarray(0,8)) !== 'SMFREE01')
      throw Error('Invalid game file');
    progress(100);
    return decoder.decode(unpacked.subarray(8));
  }

  // One shared download per page: prefetch on intent, then continue it on Open.
  let pending=null;
  function acquire(path,progress) {
    if(pending?.path===path&&!pending.controller.signal.aborted){
      pending.progress=progress;
      if(pending.percent!==null)progress?.(pending.percent);
      return pending;
    }
    pending?.controller.abort();
    const job={path,controller:new AbortController(),progress,percent:null,promise:null};
    pending=job;
    job.promise=load(path,job.controller.signal,n=>{job.percent=n;job.progress?.(n);});
    job.promise.catch(()=>{if(pending===job)pending=null;});
    return job;
  }
  function preload(path) {
    if(!valid(path)||navigator.connection?.saveData||/^(slow-2g|2g)$/.test(navigator.connection?.effectiveType||''))return;
    acquire(path,null);
  }

  function open(path,title) {
    if (!valid(path)) return;
    if (document.querySelector('.site-game-dialog[open]')) return;
    if (!document.getElementById('site-game-style')) {
      const css = document.createElement('style');
      css.id = 'site-game-style';
      css.textContent = '.site-game-dialog{position:fixed;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#fff;color:#40232b;overflow:hidden;z-index:2147483647;isolation:isolate;pointer-events:auto}.site-game-dialog[open]{display:flex;flex-direction:column}.site-game-dialog:fullscreen{width:100%;height:100%;background:#fff}.site-game-bar{position:relative;z-index:2;pointer-events:auto;flex:none;display:flex;align-items:center;gap:8px;padding:8px 14px;background:#75263b;color:white;min-height:48px;box-sizing:border-box}.site-game-bar strong{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.site-game-bar button,.site-game-retry{border:1px solid #ffffff50;border-radius:10px;padding:9px 13px;background:#ffffff20;color:white;font:inherit;cursor:pointer;white-space:nowrap}.site-game-bar button:focus-visible,.site-game-retry:focus-visible{outline:2px solid #e4b54e;outline-offset:2px}.site-game-stage{position:relative;flex:1;min-height:0;display:flex}.site-game-frame{position:relative;z-index:0;flex:1;min-height:0;width:100%;border:0;display:block}.site-game-message{position:absolute;inset:0;z-index:1;background:#fff;display:grid;place-content:center;text-align:center;padding:24px;gap:16px}.site-game-retry{background:#75263b;justify-self:center}.site-game-dialog [hidden]{display:none!important}@media(max-width:550px){.site-game-bar{padding:6px;gap:5px;font-size:12px}.site-game-bar button{padding:8px}}';
      document.head.append(css);
    }
    const dialog = document.createElement('div');
    dialog.setAttribute('role','dialog');
    dialog.setAttribute('aria-modal','true');
    dialog.setAttribute('open','');
    dialog.tabIndex = -1;
    dialog.className = 'site-game-dialog';
    dialog.setAttribute('aria-label',String(title || 'Игра'));
    dialog.innerHTML = '<div class="site-game-bar"><strong></strong><button type="button" class="site-game-full">На весь экран</button><button type="button" class="site-game-close">Закрыть ×</button></div><div class="site-game-stage"><div class="site-game-message"><p role="status">Загружаем игру…</p><button class="site-game-retry" type="button" hidden>Повторить загрузку</button></div></div>';
    const heading = dialog.querySelector('strong');
    heading.textContent = title || 'Игра';
    const stage = dialog.querySelector('.site-game-stage');
    const message = dialog.querySelector('.site-game-message');
    const status = message.querySelector('[role=status]');
    const retry = dialog.querySelector('.site-game-retry');
    const full = dialog.querySelector('.site-game-full');
    const close = dialog.querySelector('.site-game-close');
    let controller, frame, frameUrl, job;
    function disposeFrame(){
      frame?.remove();frame=null;
      if(frameUrl){URL.revokeObjectURL(frameUrl);frameUrl=null;}
    }
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    const siblings = Array.from(document.body.children).filter(el=>!el.inert);
    document.body.append(dialog);
    for(const el of siblings) el.inert = true;
    document.body.style.overflow = 'hidden';
    let closed = false;
    const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement;
    const requestFull = dialog.requestFullscreen || dialog.webkitRequestFullscreen;
    const exitFull = document.exitFullscreen || document.webkitExitFullscreen;
    function syncFullscreen() {
      const active = fullscreenElement();
      full.textContent = active && (active===dialog || dialog.contains(active))
        ? 'Выйти из полного экрана' : 'На весь экран';
      full.setAttribute('aria-pressed',String(!!active && (active===dialog || dialog.contains(active))));
    }
    function closeGame() {
      if(closed)return;
      closed=true;
      dialog.removeAttribute('open');
      controller?.abort();
      if (job && pending===job && job.percent!==100) {job.controller.abort();pending=null;}
      if(job)job.progress=null;
      const active=fullscreenElement();
      if(active && (active===dialog || dialog.contains(active))) {
        try { Promise.resolve(exitFull?.call(document)).catch(()=>{}); } catch {}
      }
      disposeFrame();
      document.removeEventListener('keydown',onKey,true);
      document.removeEventListener('fullscreenchange',syncFullscreen);
      document.removeEventListener('webkitfullscreenchange',syncFullscreen);
      dialog.remove();
      for(const el of siblings)el.inert=false;
      document.body.style.overflow = previousOverflow;
      if(location.hash==='#play')history.replaceState(history.state,'',location.pathname+location.search);
      previousFocus?.focus?.({preventScroll:true});
    }
    function onKey(event) {
      if(event.key==='Escape' && !fullscreenElement()) {
        event.preventDefault();
        event.stopPropagation();
        closeGame();
      }
    }
    close.addEventListener('click',closeGame);
    full.addEventListener('click',async () => {
      try {
        if (fullscreenElement()) await exitFull.call(document);
        else if(requestFull) await requestFull.call(dialog);
        syncFullscreen();
      } catch {
        full.title='Браузер не разрешил полноэкранный режим. Попробуйте F11 на компьютере.';
        full.textContent='Полный экран (F11)';
      }
    });
    if(!requestFull || !exitFull)full.hidden=true;
    document.addEventListener('keydown',onKey,true);
    document.addEventListener('fullscreenchange',syncFullscreen);
    document.addEventListener('webkitfullscreenchange',syncFullscreen);
    syncFullscreen();
    close.focus({preventScroll:true});
    function showError(text) {
      if (!dialog.hasAttribute('open')) return;
      disposeFrame();
      message.hidden = false;
      status.textContent = text;
      retry.hidden = false;
    }
    function makeDocument(html,marker){
      // Acknowledge actual execution in the sandbox, not an empty bootstrap.
      // Keep the original doctype and do not expose the site origin.
      const script='<script>'+ 
        'document.addEventListener("contextmenu",function(e){e.preventDefault();});'+
        'document.addEventListener("keydown",function(e){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s")e.preventDefault();});'+
        'parent.postMessage({type:"'+marker+'"},"*");'+ '<'+'/script>';
      const prefix=/^(?:\uFEFF)?\s*<!doctype[^>]*>/i.exec(html);
      return prefix ? html.slice(0,prefix[0].length)+script+html.slice(prefix[0].length) : script+html;
    }
    function asDataURL(html){
      const bytes=encoder.encode(html),parts=[];
      // Chunks are multiples of three, so base64 concatenates correctly.
      for(let i=0;i<bytes.length;i+=49152)parts.push(btoa(String.fromCharCode(...bytes.subarray(i,i+49152))));
      return 'data:text/html;charset=utf-8;base64,'+parts.join('');
    }
    function launch(html,mode,signal,timeout){
      return new Promise((resolve,reject)=>{
        disposeFrame();
        if(signal.aborted){reject(Error('Cancelled'));return;}
        const marker='site-game-ready-'+Math.random().toString(36).slice(2);
        const source=makeDocument(html,marker);
        const current=document.createElement('iframe');
        frame=current;
        current.className='site-game-frame';
        current.title=title||'Игра';
        current.allow='fullscreen';
        current.loading='eager';
        // data: has its own opaque origin, preserving internal same-origin
        // access for games with nested srcdoc frames. A Blob / srcdoc must
        // NEVER receive allow-same-origin because it inherits the host URL.
        current.setAttribute('sandbox','allow-scripts allow-modals allow-forms'+(mode==='data'?' allow-same-origin':''));
        let timer,finished=false;
        function cleanup(){
          clearTimeout(timer);
          window.removeEventListener('message',receive);
          signal.removeEventListener('abort',cancel);
          current.removeEventListener('error',fail);
        }
        function fail(){if(finished)return;finished=true;cleanup();if(frame===current)disposeFrame();reject(Error('Game start failed'));}
        function cancel(){if(finished)return;finished=true;cleanup();if(frame===current)disposeFrame();reject(Error('Cancelled'));}
        function receive(event){
          if(event.source!==current.contentWindow || event.origin!=='null' || event.data?.type!==marker)return;
          if(finished)return;
          finished=true;cleanup();resolve();
        }
        window.addEventListener('message',receive);
        signal.addEventListener('abort',cancel,{once:true});
        current.addEventListener('error',fail,{once:true});
        try{
          if(mode==='data')current.src=asDataURL(source);
          else if(mode==='blob'){
            frameUrl=URL.createObjectURL(new Blob([source],{type:'text/html;charset=utf-8'}));
            current.src=frameUrl;
          } else current.srcdoc=source;
          // Do not hide the frame: it needs to be scheduled and execute in
          // private windows too. An overlay covers it until it acknowledges.
          stage.append(current);
          timer=setTimeout(fail,timeout);
        }catch(error){fail();}
      });
    }
    async function start() {
      controller?.abort();
      disposeFrame();
      controller = new AbortController();
      const signal = controller.signal;
      retry.hidden = true;
      message.hidden = false;
      status.textContent = 'Загружаем игру…';
      try {
        job = acquire(path,n=>{if(!signal.aborted)status.textContent='Загружаем игру… '+n+'%';});
        const html = await job.promise;
        if (!dialog.hasAttribute('open') || signal.aborted) return;
        status.textContent = 'Запускаем игру…';
        // Most standalone games can use a small Blob URL. Preserve the
        // data-document compatibility of the previous viewer for nested HTML.
        const modes=/\bsrcdoc\b/i.test(html)?['data','blob','srcdoc']:['blob','srcdoc','data'];
        for(let i=0;i<modes.length;i++){
          try{
            if(i)status.textContent='Повторяем запуск игры…';
            await launch(html,modes[i],signal,i?20000:8000);
            if(!signal.aborted && dialog.hasAttribute('open'))message.hidden=true;
            return;
          }catch(error){if(signal.aborted)return;if(i===modes.length-1)throw Error('Game start failed');}
        }
      } catch(error) {
        if (!signal.aborted) {
          if(error.message==='Game start failed')showError('Не удалось запустить игру. Попробуйте ещё раз.');
          else {if(pending===job)pending=null;showError(error.message.startsWith('Для этой игры')?error.message:'Не удалось загрузить игру. Проверьте подключение и повторите попытку.');}
        }
      }
    }
    retry.onclick = start;
    start();
  }
  window.SiteGameViewer = {open,preload};
})();
