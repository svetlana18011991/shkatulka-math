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
  function display(html) {
    if (!box.open) return;
    const frame = document.createElement('iframe');
    frame.title = item.title;
    frame.setAttribute('sandbox','allow-scripts allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox allow-forms');
    frame.allow = 'fullscreen';
    frame.srcdoc = html;
    input.value = '';
    box.classList.add('site-editor-running');
    box.querySelector('.site-editor-body').replaceWith(frame);
  }
  try {
    const url = new URL(item.editorFile, location.href);
    if (url.origin !== location.origin || !url.pathname.endsWith('.bin')) throw Error();
    const response = await fetch(url,{signal:abort.signal,redirect:'error'});
    if (!response.ok) throw Error();
    let bytes = await response.arrayBuffer();
    // Large packages are stored as a small manifest plus binary chunks.
    if (new TextDecoder().decode(bytes.slice(0,8)) === 'SMCHNK01') {
      const manifest = JSON.parse(new TextDecoder().decode(bytes.slice(8)));
      if (!Number.isSafeInteger(manifest.size) || manifest.size < 1 ||
          manifest.size > 100 * 1024 * 1024 || !Number.isInteger(manifest.count) ||
          manifest.count !== Math.ceil(manifest.size / (3 * 1024 * 1024))) throw Error('Invalid package');
      const assembled = new Uint8Array(manifest.size);
      let offset = 0;
      for (let i=0; i<manifest.count; i++) {
        const part = new URL(url.href);
        part.pathname += '.part-' + String(i).padStart(3,'0');
        const res = await fetch(part,{signal:abort.signal,redirect:'error'});
        if (!res.ok) throw Error('Missing package part');
        const chunk = new Uint8Array(await res.arrayBuffer());
        if (chunk.length !== Math.min(3 * 1024 * 1024, manifest.size-offset)) throw Error('Invalid part size');
        assembled.set(chunk,offset);
        offset += chunk.length;
        if (!box.open) return;
        status.textContent = 'Загружаем редактор… ' + Math.round(offset/manifest.size*100) + '%';
      }
      bytes = assembled.buffer;
    }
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
  } catch {
    status.textContent = 'Не удалось загрузить редактор. Обновите страницу или попробуйте позже.';
  }
};
