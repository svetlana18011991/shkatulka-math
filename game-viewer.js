/* Play a public, standalone game without handing the visitor an HTML download. */
(() => {
  'use strict';
  const CHUNK = 3 * 1024 * 1024;
  const MAX = 91 * 1024 * 1024;
  const decoder = new TextDecoder();
  const valid = value => /^\/?game-files\/game-free-[a-f0-9-]+\.bin$/i.test(String(value || '').trim());
  async function getBytes(url, signal) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort',cancel,{once:true});
    if (signal.aborted) cancel();
    const timer = setTimeout(cancel,45000);
    try {
      const response = await fetch(url,{signal:controller.signal,redirect:'error'});
      if (!response.ok) throw Error('HTTP '+response.status);
      return new Uint8Array(await response.arrayBuffer());
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
    }
  }
  async function load(path, signal, progress) {
    if (!valid(path)) throw Error('Invalid game path');
    const url = new URL('/'+path.trim().replace(/^\//,''),location.origin);
    let bytes = await getBytes(url,signal);
    if (decoder.decode(bytes.subarray(0,8)) === 'SMCHNK01') {
      const {size,count} = JSON.parse(decoder.decode(bytes.subarray(8)));
      if (!Number.isSafeInteger(size) || size < 9 || size > MAX ||
          count !== Math.ceil(size/CHUNK)) throw Error('Invalid manifest');
      const assembled = new Uint8Array(size);
      let next = 0, loaded = 0;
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
              chunk = await getBytes(part,group.signal);
              if (chunk.length !== expected) throw Error('Invalid game part');
              break;
            } catch(error) {
              if (attempt || group.signal.aborted) throw error;
            }
          }
          assembled.set(chunk,i*CHUNK);
          loaded += chunk.length;
          progress(Math.round(loaded/size*100));
        }
      }
      try { await Promise.all(Array.from({length:Math.min(count,5)},worker)); }
      catch(error) { group.abort(); throw error; }
      finally { signal.removeEventListener('abort',cancel); }
      if (loaded !== size) throw Error('Incomplete game');
      bytes = assembled;
    }
    if (bytes.length > MAX || decoder.decode(bytes.subarray(0,8)) !== 'SMFREE01')
      throw Error('Invalid game file');
    return decoder.decode(bytes.subarray(8));
  }

  function open(path,title) {
    if (!valid(path)) return;
    if (document.querySelector('.site-game-dialog[open]')) return;
    if (!document.getElementById('site-game-style')) {
      const css = document.createElement('style');
      css.id = 'site-game-style';
      css.textContent = '.site-game-dialog{position:fixed;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#fff;color:#40232b;overflow:hidden}.site-game-dialog[open]{display:flex;flex-direction:column}.site-game-dialog::backdrop{background:#24151dbe}.site-game-bar{flex:none;display:flex;align-items:center;gap:8px;padding:8px 14px;background:#75263b;color:white;min-height:48px;box-sizing:border-box}.site-game-bar strong{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.site-game-bar button,.site-game-retry{border:1px solid #ffffff50;border-radius:10px;padding:9px 13px;background:#ffffff20;color:white;font:inherit;cursor:pointer;white-space:nowrap}.site-game-bar button:focus-visible,.site-game-retry:focus-visible{outline:2px solid #e4b54e;outline-offset:2px}.site-game-frame{flex:1;min-height:0;width:100%;border:0;display:block}.site-game-message{flex:1;display:grid;place-content:center;text-align:center;padding:24px;gap:16px}.site-game-retry{background:#75263b;justify-self:center}.site-game-dialog [hidden]{display:none!important}@media(max-width:550px){.site-game-bar{padding:6px;gap:5px;font-size:12px}.site-game-bar button{padding:8px}}';
      document.head.append(css);
    }
    const dialog = document.createElement('dialog');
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
    let controller, frame;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.append(dialog);
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    close.onclick = () => dialog.close();
    full.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await dialog.requestFullscreen();
      } catch { /* The full-window dialog remains available. */ }
    };
    if (!dialog.requestFullscreen) full.hidden = true;
    dialog.addEventListener('close',() => {
      controller?.abort();
      if (document.fullscreenElement === dialog) document.exitFullscreen().catch(()=>{});
      dialog.remove();
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    },{once:true});
    function showError(text) {
      if (!dialog.open) return;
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
        const html = await load(path,signal,n=>{status.textContent='Загружаем игру… '+n+'%';});
        if (!dialog.open || signal.aborted) return;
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
          if (!dialog.open || signal.aborted) return;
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
        if (!signal.aborted) showError('Не удалось загрузить игру. Проверьте подключение и повторите попытку.');
      }
    }
    retry.onclick = start;
    start();
  }
  window.SiteGameViewer = {open};
})();