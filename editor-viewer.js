window.openSiteEditor = async (item, navigation = {}) => {
  const box = document.createElement('dialog');
  box.className = 'site-editor';
  box.setAttribute('aria-labelledby','site-editor-title');
  box.innerHTML = `
    <div class="site-editor-bar"><strong id="site-editor-title"></strong>
      <button type="button" class="site-editor-forget" hidden>Забыть сохранённый доступ</button><button type="button" aria-label="Закрыть редактор">Закрыть ×</button></div>
    <div class="site-editor-body">
      <form hidden>
        <label>Введите пароль доступа<input type="password" autocomplete="off" required></label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" class="site-editor-remember" style="width:auto;margin:0"> Запомнить на этом устройстве</label><small>Не отмечайте на общих компьютерах.</small><button type="submit">Открыть редактор</button>
      </form>
      <p role="status">Загружаем редактор…</p>
      <div class="site-editor-pay" hidden>
        <p>Нет пароля? Оплатите редактор, чтобы получить доступ.</p>
        <a target="_blank" rel="noopener noreferrer">Оплатить и получить пароль ↗</a>
      </div>
    </div>`;
  const status = box.querySelector('[role=status]');
  const form = box.querySelector('form');
  const input = form.querySelector('input[type=password]');
  const remember = form.querySelector('.site-editor-remember');
  const forget = box.querySelector('.site-editor-forget');
  const payment = box.querySelector('.site-editor-pay');
  const abort = new AbortController();
  box.querySelector('[aria-label="Закрыть редактор"]').onclick = () => box.close();
  box.onclose = () => {
    abort.abort();
    box.remove();
    if (typeof navigation.onClose === 'function') navigation.onClose();
  };
  document.body.append(box);
  box.querySelector('strong').textContent = item.title;
  box.showModal();
  if (typeof navigation.onOpen === 'function') navigation.onOpen(box);
  function display(html, loadGame) {
    if (!box.open) return;
    const frame = document.createElement('iframe');
    frame.title = item.title;
    frame.setAttribute('sandbox','allow-scripts allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox allow-forms');
    frame.allow = 'fullscreen';
    // The winter editor uses a nested srcdoc frame and direct parent/child
    // calls. Give that editor its own opaque data-document origin, shared
    // by its internal srcdoc, without granting access to the site origin.
    if (loadGame || /^Конструктор новогодних игр$/i.test(String(item.title).trim())) {
      frame.sandbox.add('allow-same-origin');
      const marker = 'winter-editor-bootstrap-v1';
      const bootstrap = '<!doctype html><meta charset="utf-8"><script>' +
        'addEventListener("message",function receive(e){' +
        'if(e.source!==parent||!e.data||e.data.type!=="'+marker+'-html"||typeof e.data.html!=="string")return;' +
        'removeEventListener("message",receive);document.open();document.write(e.data.html);document.close();});' +
        'parent.postMessage({type:"'+marker+'-ready"},"*");' +
        '<'+'/script>';
      let timer;
      const cleanup = () => {
        clearTimeout(timer);
        window.removeEventListener('message', receive);
        abort.signal.removeEventListener('abort', cleanup);
      };
      const receive = event => {
        if (event.source !== frame.contentWindow || event.origin !== 'null' ||
            event.data?.type !== marker+'-ready') return;
        cleanup();
        if (box.open && !abort.signal.aborted) {
          frame.contentWindow.postMessage({type:marker+'-html',html}, '*');
        }
      };
      window.addEventListener('message', receive);
      abort.signal.addEventListener('abort', cleanup, {once:true});
      timer = setTimeout(() => {
        cleanup();
        if (box.open) {
          const error = document.createElement('p');
          error.setAttribute('role','status');
          error.textContent = 'Не удалось запустить новогодний редактор. Закройте его и откройте снова.';
          frame.replaceWith(error);
        }
      }, 20000);
      frame.src = 'data:text/html;charset=utf-8,' + encodeURIComponent(bootstrap);
    } else {
      frame.srcdoc = html;
    }
    if(loadGame) EditorLazy.serve(frame,loadGame,abort.signal);
    input.value = '';
    box.classList.add('site-editor-running');
    box.querySelector('.site-editor-body').replaceWith(frame);
  }
  try {
    const url = new URL(item.editorFile, location.href);
    if (url.origin !== location.origin || !url.pathname.endsWith('.bin')) throw Error();
    // Package paths contain a fresh UUID on every upload. Cache only immutable
    // encrypted chunks, never decoded HTML or passwords.
    let packageCache = null;
    if (/\/editor-files\/editor-paid-[a-f0-9-]+\.bin$/i.test(url.pathname)) {
      try { packageCache = await caches.open('site-editor-encrypted-parts-v1'); } catch {}
    }
    const paidPath = /\/editor-files\/editor-paid-[a-f0-9-]+\.bin$/i.test(url.pathname);
    if (paidPath) {
      form.hidden = false;
      input.focus();
      status.textContent = 'Загружаем редактор… Можно уже ввести пароль.';
      if (typeof item.buyLink === 'string' && /^https:\/\//i.test(item.buyLink.trim())) {
        payment.querySelector('a').href = item.buyLink.trim();
        payment.hidden = false;
      }
    }
    let pendingSubmit = false;
    form.onsubmit = event => {
      event.preventDefault();
      pendingSubmit = true;
      status.textContent = 'Пароль принят для проверки после загрузки.';
    };
    const response = await fetch(url,{signal:abort.signal,redirect:'error'});
    if (!response.ok) throw Error();
    let bytes = await response.arrayBuffer();
    async function openLazy(read,size) {
      const session=await EditorLazy.session(read,size);
      if(!box.open)return;
      if(!session.encrypted){const opened=await session.open(null);return display(opened.html,opened.game)}
      const accessId=await EditorPackage.accessId(session.prefix,url.pathname);
      forget.onclick=async()=>{try{await EditorPackage.accessStore(accessId,'delete');box.close()}catch{alert('Не удалось удалить сохранённый доступ.')}};
      try{
        const saved=await EditorPackage.accessStore(accessId,'get');
        if(saved&&box.open){
          try{const opened=await session.open(saved);if(box.open){forget.hidden=false;display(opened.html,opened.game)}return}
          catch{await EditorPackage.accessStore(accessId,'delete')}
        }
      }catch{}
      if(!box.open)return;
      form.hidden=false;status.textContent='';input.focus();
      form.onsubmit=async event=>{
        event.preventDefault();const button=form.querySelector('button');if(button.disabled)return;
        button.disabled=true;status.textContent='Проверяем пароль…';
        try{
          const secret=await session.derive(input.value),opened=await session.open(secret);
          if(!box.open)return;
          if(remember.checked)try{await EditorPackage.accessStore(accessId,'put',secret);forget.hidden=false}catch{}
          display(opened.html,opened.game);
        }catch{status.textContent='Не удалось открыть редактор. Проверьте пароль и подключение.';input.select()}
        finally{button.disabled=false}
      };
      if(pendingSubmit&&input.value)form.requestSubmit();
    }

    if(EditorLazy.isPackage(bytes)){
      return await openLazy(async (start,length)=>new Uint8Array(bytes.slice(start,start+length)),bytes.byteLength);
    }
    // Large packages are stored as a small manifest plus binary chunks.
    if (new TextDecoder().decode(bytes.slice(0,8)) === 'SMCHNK01') {
      const manifest = JSON.parse(new TextDecoder().decode(bytes.slice(8)));
      if (!Number.isSafeInteger(manifest.size) || manifest.size < 1 ||
          manifest.size > 100 * 1024 * 1024 || !Number.isInteger(manifest.count) ||
          manifest.count !== Math.ceil(manifest.size / (3 * 1024 * 1024))) throw Error('Invalid package');
      const read=EditorLazy.rangeReader(url,manifest,abort.signal,packageCache);
      if(EditorLazy.isPackage(await read(0,8)))return await openLazy(read,manifest.size);
      const assembled = new Uint8Array(manifest.size);
      const chunkSize = 3 * 1024 * 1024;
      let nextPart = 0, loaded = 0;
      const group = new AbortController();
      const cancel = () => group.abort();
      abort.signal.addEventListener('abort',cancel,{once:true});
      if (abort.signal.aborted) cancel();
      async function worker() {
        while (!group.signal.aborted && nextPart < manifest.count) {
          const i = nextPart++;
          const offset = i * chunkSize;
          const part = new URL(url.href);
          part.pathname += '.part-' + String(i).padStart(3,'0');
          const expected = Math.min(chunkSize,manifest.size-offset);
          let chunk;
          for (let attempt=0; attempt<2; attempt++) {
            try {
              if (packageCache && attempt === 0) {
                try {
                  const cached = await packageCache.match(part.href);
                  if (cached) {
                    const local = new Uint8Array(await cached.arrayBuffer());
                    if (local.length === expected) chunk = local;
                    else await packageCache.delete(part.href);
                  }
                } catch {}
              }
              if (!chunk) {
                const res = await fetch(part,{signal:group.signal,redirect:'error'});
                if (!res.ok) throw Error('Missing package part');
                chunk = new Uint8Array(await res.arrayBuffer());
                if (chunk.length !== expected) throw Error('Invalid part size');
                if (packageCache) {
                  try {
                    await packageCache.put(part.href,new Response(chunk,{headers:{'Content-Type':'application/octet-stream'}}));
                  } catch {}
                }
              }
              break;
            } catch(error) {
              chunk = null;
              if (group.signal.aborted || attempt===1) throw error;
            }
          }
          assembled.set(chunk,offset);
          loaded += chunk.length;
          if (box.open) status.textContent = 'Загружаем редактор… ' + Math.round(loaded/manifest.size*100) + '%';
        }
      }
      try {
        await Promise.all(Array.from({length:Math.min(5,manifest.count)},()=>worker()));
      } catch(error) {
        group.abort();
        throw error;
      } finally { abort.signal.removeEventListener('abort',cancel); }
      if (!box.open || abort.signal.aborted) return;
      if (loaded !== manifest.size) throw Error('Incomplete package');
      bytes = assembled.buffer;
    }
    status.textContent = 'Подготавливаем редактор…';
    const html = await EditorPackage.unpack(bytes);
    if (!box.open) return;
    if (html !== null) return display(html);
    let accessId = null;
    forget.onclick = async () => {
      if (!accessId) return;
      try {
        await EditorPackage.accessStore(accessId,'delete');
        box.close();
      } catch { alert('Не удалось удалить сохранённый доступ. Попробуйте очистить данные сайта в браузере.'); }
    };
    try {
      accessId = await EditorPackage.accessId(bytes,url.pathname);
      const saved = await EditorPackage.accessStore(accessId,'get');
      if (saved && box.open) {
        try {
          const restored = await EditorPackage.unlockWithKey(bytes,saved);
          if (!box.open) return;
          forget.hidden = false;
          display(restored);
          return;
        } catch { await EditorPackage.accessStore(accessId,'delete'); }
      }
    } catch { /* Storage unavailable: manual password entry remains available. */ }
    if (!box.open) return;
    form.hidden = false;
    status.textContent = '';
    input.focus();
    if (typeof item.buyLink === 'string' && /^https:\/\//i.test(item.buyLink.trim())) {
      payment.querySelector('a').href = item.buyLink.trim();
      payment.hidden = false;
    } else status.textContent = 'Для покупки обратитесь к автору редактора.';
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('button');
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = 'Проверяем пароль…';
      try {
        const unlocked = await EditorPackage.unlock(bytes,input.value);
        if (!box.open) return;
        if (remember.checked && accessId) {
          try {
            await EditorPackage.accessStore(accessId,'put',unlocked.secret);
            forget.hidden = false;
          } catch { alert('Редактор открыт, но браузер не разрешил запомнить доступ.'); }
        }
        display(unlocked.html);
      }
      catch {
        status.textContent = 'Пароль не подошёл. Проверьте раскладку и попробуйте ещё раз.';
        input.select();
      } finally { button.disabled = false; }
    };
    if (pendingSubmit && input.value && box.open) form.requestSubmit();
  } catch {
    status.textContent = 'Не удалось загрузить редактор. Обновите страницу или попробуйте позже.';
  }
};
