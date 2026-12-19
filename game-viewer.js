/* Play a public, standalone game without handing the visitor an HTML download. */
(() => {
  'use strict';
  const CHUNK = 3 * 1024 * 1024;
  const MAX = 91 * 1024 * 1024;
  const decoder = new TextDecoder();
  const valid = value => /^\/?game-files\/game-free-[a-f0-9-]+\.bin$/i.test(String(value || '').trim());
  // Package URLs are immutable UUIDs; never cache product data or paid editors.
  const cachePrefix = 'site-public-game-v2:';
  async function gameCache(path) {
    try {
      if (!window.caches) return null;
      const name = cachePrefix + path.replace(/^\//,'');
      const cache = await caches.open(name);
      const old = (await caches.keys()).filter(k=>k.startsWith(cachePrefix)&&k!==name);
      // Bound the number of large games saved on this device.
      for (const key of old.slice(0,Math.max(0,old.length-3))) await caches.delete(key);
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
            onProgress?.(bytes.length);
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
      if (response.body && expected) {
        bytes = new Uint8Array(expected);
        const reader = response.body.getReader();
        let offset = 0;
        try {
          while (true) {
            const {done,value} = await reader.read();
            if (done) break;
            pulse();
            if (offset+value.length>expected) throw Error('Invalid game part');
            bytes.set(value,offset); offset+=value.length;
            onProgress?.(offset);
          }
          if (offset!==expected) throw Error('Incomplete game part');
        } finally { reader.releaseLock(); }
      } else {
        bytes = new Uint8Array(await response.arrayBuffer());
        onProgress?.(bytes.length);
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
    let bytes = await getBytes(url,signal,cache);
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
      css.textContent = '.site-game-dialog{position:fixed;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#fff;color:#40232b;overflow:hidden;z-index:2147483647;isolation:isolate;pointer-events:auto}.site-game-dialog[open]{display:flex;flex-direction:column}.site-game-dialog:fullscreen{width:100%;height:100%;background:#fff}.site-game-bar{position:relative;z-index:2;pointer-events:auto;flex:none;display:flex;align-items:center;gap:8px;padding:8px 14px;background:#75263b;color:white;min-height:48px;box-sizing:border-box}.site-game-bar strong{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.site-game-bar button,.site-game-retry{border:1px solid #ffffff50;border-radius:10px;padding:9px 13px;background:#ffffff20;color:white;font:inherit;cursor:pointer;white-space:nowrap}.site-game-bar button:focus-visible,.site-game-retry:focus-visible{outline:2px solid #e4b54e;outline-offset:2px}.site-game-frame{position:relative;z-index:0;flex:1;min-height:0;width:100%;border:0;display:block}.site-game-message{flex:1;display:grid;place-content:center;text-align:center;padding:24px;gap:16px}.site-game-retry{background:#75263b;justify-self:center}.site-game-dialog [hidden]{display:none!important}@media(max-width:550px){.site-game-bar{padding:6px;gap:5px;font-size:12px}.site-game-bar button{padding:8px}}';
      document.head.append(css);
    }
    const dialog = document.createElement('div');
    dialog.setAttribute('role','dialog');
    dialog.setAttribute('aria-modal','true');
    dialog.setAttribute('open','');
    dialog.tabIndex = -1;
    dialog.className = 'site-game-dialog';
    dialog.setAttribute('aria-label',String(title || 'Игра'));
    dialog.innerHTML = '<div class="site-game-bar"><strong></strong><button type="button" class="site-game-full">На весь экран</button><button type="button" class="site-game-close">Закрыть ×</button></div><div class="site-game-message"><p role="status">Загружаем игру…</p><button class="site-game-retry" type="button" hidden>Повторить загрузку</button></div>';
    const heading = dialog.querySelector('strong');
    heading.textContent = title || 'Игра';
    const message = dialog.querySelector('.site-game-message');
    const status = message.querySelector('[role=status]');
    const retry = dialog.querySelector('.site-game-retry');
    const full = dialog.querySelector('.site-game-full');
    const close = dialog.querySelector('.site-game-close');
    let controller, frame, job;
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
      frame?.remove();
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
      frame?.remove();
      frame = null;
      message.hidden = false;
      status.textContent = text;
      retry.hidden = false;
    }
    async function start() {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      retry.hidden = true;
      status.textContent = 'Загружаем игру…';
      try {
        job = acquire(path,n=>{if(!signal.aborted)status.textContent='Загружаем игру… '+n+'%';});
        const html = await job.promise;
        if (!dialog.hasAttribute('open') || signal.aborted) return;
        status.textContent = 'Запускаем игру…';
        frame = document.createElement('iframe');
        frame.className = 'site-game-frame';
        frame.title = title || 'Игра';
        // Data-document origin is opaque and separate from the hosting site.
        // Nested srcdoc frames can still communicate with their game parent.
        frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-modals allow-forms');
        frame.allow = 'fullscreen';
        frame.hidden = true;
        const marker = 'site-game-bootstrap-v1';
        const source = '<!doctype html><meta charset="utf-8"><script>'+
          'addEventListener("message",function receive(e){if(e.source!==parent||!e.data||e.data.type!=="'+marker+'-html"||typeof e.data.html!=="string")return;removeEventListener("message",receive);document.open();document.write(e.data.html);document.close();document.addEventListener("contextmenu",function(e){e.preventDefault();});document.addEventListener("keydown",function(e){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s")e.preventDefault();});});'+
          'parent.postMessage({type:"'+marker+'-ready"},"*");'+'<'+'/script>';
        let timer;
        const cleanup = () => {clearTimeout(timer);window.removeEventListener('message',receive);signal.removeEventListener('abort',cleanup);};
        const receive = event => {
          if (event.source !== frame?.contentWindow || event.origin !== 'null' || event.data?.type !== marker+'-ready') return;
          cleanup();
          if (!dialog.hasAttribute('open') || signal.aborted) return;
          frame.contentWindow.postMessage({type:marker+'-html',html},'*');
          message.hidden = true;
          frame.hidden = false;
        };
        window.addEventListener('message',receive);
        signal.addEventListener('abort',cleanup,{once:true});
        timer = setTimeout(()=>{cleanup();showError('Не удалось запустить игру. Попробуйте ещё раз.');},20000);
        frame.src = 'data:text/html;charset=utf-8,'+encodeURIComponent(source);
        dialog.append(frame);
      } catch(error) {
        if (!signal.aborted) {if (pending===job)pending=null;showError(error.message.startsWith('Для этой игры')?error.message:'Не удалось загрузить игру. Проверьте подключение и повторите попытку.');}
      }
    }
    retry.onclick = start;
    start();
  }
  window.SiteGameViewer = {open,preload};
})();