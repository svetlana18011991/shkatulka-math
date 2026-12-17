/* Large CMS uploads: store blobs separately, then advance the branch atomically.
 * Sveltia 0.266.0 sends a single large asset in one GraphQL request (issues #1012, #1084).
 * Keep the pinned CMS version and this request/response contract in sync when upgrading.
 */
(function () {
  'use strict';
  const nativeFetch = window.fetch.bind(window);
  const api = 'https://api.github.com';
  const graphql = api + '/graphql';
  const repository = 'svetlana18011991/shkatulka-math';
  const minimumPayload = 8 * 1024 * 1024;
  const maximumFileSize = 100 * 1024 * 1024;
  const aliasPattern = /\b(file_\d+)\s*:\s*file\s*\(\s*path\s*:\s*("(?:[^"\\]|\\.)*")\s*\)\s*\{\s*oid\s*\}/g;
  const knownMutation = 'mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oidcommittedDate}}}';

  function getCommitRequest(resource, options) {
    if (String(resource) !== graphql || String(options?.method || 'GET').toUpperCase() !== 'POST' ||
        typeof options.body !== 'string' || options.body.length < minimumPayload) return null;
    try {
      const payload = JSON.parse(options.body);
      const aliases = [];
      const query = payload.query.replace(aliasPattern, (_, alias, path) => {
        aliases.push({ alias, path:JSON.parse(path) });
        return '';
      }).replace(/\s+/g, '');
      const input = payload.variables?.input;
      if (query !== knownMutation || input?.branch?.repositoryNameWithOwner !== repository ||
          input.branch.branchName !== 'main' || !/^[a-f\d]{40}$/.test(input.expectedHeadOid)) return null;
      const additions = input.fileChanges?.additions;
      const deletions = input.fileChanges?.deletions || [];
      if (!Array.isArray(additions) || !additions.length || !Array.isArray(deletions) ||
          additions.some(file => typeof file.path !== 'string' || typeof file.contents !== 'string') ||
          deletions.some(file => typeof file.path !== 'string')) return null;
      const paths = new Set(additions.map(file => file.path));
      if (aliases.some(file => !paths.has(file.path)) || typeof input.message?.headline !== 'string') return null;
      return { input, aliases, additions, deletions };
    } catch (_) { return null; }
  }

  const uploadedParts = new Map();
  function progressPanel() {
    const el=document.createElement('div');
    el.setAttribute('role','status');
    el.style.cssText='position:fixed;bottom:20px;right:20px;z-index:2147483647;width:min(420px,90vw);padding:16px;background:#fff;color:#222;border:1px solid #999;border-radius:12px;box-shadow:0 6px 24px #0003;font:15px system-ui';
    const title=document.createElement('strong'), detail=document.createElement('div'), bar=document.createElement('progress');
    title.textContent='Сохранение на GitHub';bar.max=100;bar.value=0;bar.style.cssText='width:100%;margin:12px 0';
    const activity=document.createElement('small');activity.style.cssText='display:block;margin-top:8px;overflow-wrap:anywhere';el.append(title,bar,detail,activity);document.body.append(el);
    return {note(message){activity.textContent=message},set(done,total,message){bar.value=total?Math.min(100,done/total*100):0;detail.textContent=message},close(){el.remove()}};
  }
  async function saveWithSeparateBlobs(request, options, panel) {
    const { input, aliases, additions, deletions } = request;
    const prefix = api + '/repos/' + repository;
    const headers = new Headers(options.headers);
    headers.set('Accept', 'application/vnd.github+json');
    headers.set('Content-Type', 'application/json');
    headers.set('X-GitHub-Api-Version', '2022-11-28');

    async function send(url, method, body, operation) {
      let response, data;
      const retryable = url.endsWith('/git/blobs');
      for (let attempt=0;;attempt++) {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      options.signal?.addEventListener('abort',cancel,{once:true});
      if(options.signal?.aborted)cancel();
      const timeout = setTimeout(cancel,90000);
      panel.note(operation+' · попытка '+(attempt+1)+' из '+(retryable?4:1));
      try {
        response = await nativeFetch(url, {
          ...options, signal:controller.signal, method, headers:url === graphql ? options.headers : headers,
          body:body === undefined ? undefined : JSON.stringify(body),
        });
        data = await response.json();
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (retryable && attempt<3) {
          panel.note(operation+' · нет ответа, повторяем соединение');
          await new Promise(resolve=>setTimeout(resolve,1000*2**attempt)); continue;
        }
        throw new Error(operation + ': GitHub не ответил или соединение прервано. Проверьте подключение и повторите сохранение.');
      } finally {
        clearTimeout(timeout);
        options.signal?.removeEventListener('abort',cancel);
      }
      if (retryable && [429,500,502,503,504].includes(response.status) && attempt<3) {
        panel.note(operation+' · HTTP '+response.status+', повторяем');
        await new Promise(resolve=>setTimeout(resolve,1000*2**attempt)); continue;
      }
      if (!response.ok || data.errors?.length) {
        const detail = data.errors?.map(error => error.message).join('; ') || data.message || ('HTTP ' + response.status);
        throw new Error(operation + ': ' + detail);
      }
      return data;
      }
    }

    // Reject oversize files before creating any Git objects.
    additions.forEach(file => {
      const padding = file.contents.endsWith('==') ? 2 : file.contents.endsWith('=') ? 1 : 0;
      const size = Math.floor(file.contents.length / 4) * 3 - padding;
      if (size > maximumFileSize) throw new Error('Файл «' + file.path + '» больше 100 МБ. Используйте поле «Видеообзор — ссылка».');
    });

    const head = await send(prefix + '/git/ref/heads/main', 'GET', undefined, 'Проверка версии каталога');
    if (head.object?.sha !== input.expectedHeadOid) {
      throw new Error('Каталог уже изменился на GitHub. Сохранение остановлено, чтобы сохранить чужие правки. Повторите сохранение после проверки изменений.');
    }
    const repo = await send(prefix, 'GET', undefined, 'Проверка репозитория');
    const parent = await send(prefix + '/git/commits/' + input.expectedHeadOid, 'GET', undefined, 'Чтение текущей версии');
    if (!repo.node_id || !parent.tree?.sha) throw new Error('Не удалось определить текущую версию каталога на GitHub.');

    const byteSize = content => Math.floor(content.length/4)*3-(content.endsWith('==')?2:content.endsWith('=')?1:0);
    const total = additions.reduce((n,f)=>n+byteSize(f.contents),0);
    let completed=0, reused=0;
    function report(message){panel.set(completed,total,message+' · '+(completed/1048576).toFixed(1)+' / '+(total/1048576).toFixed(1)+' МБ · '+Math.floor(100*completed/Math.max(1,total))+'%'+(reused?' · повторно использовано '+(reused/1048576).toFixed(1)+' МБ':''))}
    report('Начинаем загрузку');
    const blobs = new Map();
    for (const file of additions) {
      let contents = file.contents;
      const chunkBytes = 3 * 1024 * 1024;
      const chunkChars = chunkBytes / 3 * 4;
      if (/^\/?editor-files\/editor-(?:paid|free)-[a-f0-9-]+\.bin$/i.test(file.path) && contents.length > chunkChars) {
        const size = Math.floor(contents.length / 4) * 3 - (contents.endsWith('==') ? 2 : contents.endsWith('=') ? 1 : 0);
        const count = Math.ceil(size / chunkBytes);
        let next=0, failure=null, finished=0;
        async function worker(){
        while(!failure && next<count){
          const i=next++;
          try {
          const partPath = file.path + '.part-' + String(i).padStart(3,'0');
          const content = contents.slice(i*chunkChars,(i+1)*chunkChars);
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content)));
          const cacheKey = Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
          const cached=uploadedParts.has(cacheKey);
          const part = cached ? {sha:uploadedParts.get(cacheKey)} : await send(prefix + '/git/blobs', 'POST', {
            encoding:'base64', content,
          }, 'Загрузка редактора, часть ' + (i+1) + ' из ' + count);
          if (part.sha) { uploadedParts.set(cacheKey,part.sha); if(uploadedParts.size>128) uploadedParts.delete(uploadedParts.keys().next().value); }
          if (!part.sha) throw Error('GitHub не подтвердил загрузку части редактора.');
          blobs.set(partPath,part.sha);
          completed+=byteSize(content);if(cached)reused+=byteSize(content);
          finished++;report('Части редактора: '+finished+' из '+count);
          } catch(error){failure ||= error;}
        }
        }
        await Promise.all(Array.from({length:Math.min(3,count)},worker));
        if(failure)throw failure;
        contents = btoa('SMCHNK01' + JSON.stringify({size,count}));
      }
      const blob = await send(prefix + '/git/blobs', 'POST', {
        encoding:'base64', content:contents,
      }, 'Загрузка файла «' + file.path + '»');
      if (!blob.sha) throw new Error('GitHub не подтвердил загрузку файла «' + file.path + '».');
      blobs.set(file.path, blob.sha);
      if(contents===file.contents)completed+=byteSize(contents);
      report('Файл подготовлен');
    }
    report('Все данные отправлены. Публикуем каталог…');
    const entries = new Map();
    deletions.forEach(file => entries.set(file.path, { path:file.path, mode:'100644', type:'blob', sha:null }));
    // A replacement can appear in both lists; its new contents take precedence.
    blobs.forEach((sha, path) => entries.set(path, { path, mode:'100644', type:'blob', sha }));
    const tree = await send(prefix + '/git/trees', 'POST', {
      base_tree:parent.tree.sha, tree:[...entries.values()],
    }, 'Подготовка изменений');
    if (!tree.sha) throw new Error('GitHub не подтвердил подготовку изменений.');
    const created = await send(prefix + '/git/commits', 'POST', {
      message:input.message.headline + (input.message.body ? '\n\n' + input.message.body : ''),
      tree:tree.sha, parents:[input.expectedHeadOid],
    }, 'Подготовка сохранения');
    if (!created.sha || !created.committer?.date) throw new Error('GitHub не подтвердил новую версию каталога.');

    // This small compare-and-swap request refuses ANY concurrent head change.
    // No catalogue or media path changes until every upload has succeeded.
    const result = await send(graphql, 'POST', {
      query:'mutation($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }',
      variables:{ input:{ repositoryId:repo.node_id, refUpdates:[{
        name:'refs/heads/main', beforeOid:input.expectedHeadOid, afterOid:created.sha, force:false,
      }] } },
    }, 'Публикация изменений');
    if (!result.data?.updateRefs) throw new Error('GitHub не подтвердил публикацию изменений.');
    const commit = { oid:created.sha, committedDate:created.committer.date };
    aliases.forEach(({ alias, path }) => { commit[alias] = { oid:blobs.get(path) }; });
    return { data:{ createCommitOnBranch:{ commit } } };
  }

  window.fetch = async function (resource, options) {
    const request = getCommitRequest(resource, options);
    if (!request) return nativeFetch(resource, options);
    let response;
    const panel=progressPanel();
    panel.set(0,1,'Подключаемся к GitHub…');
    try { response = await saveWithSeparateBlobs(request, options, panel); }
    catch (error) {
      if (error.name === 'AbortError') throw error;
      response = { errors:[{ message:error.message || 'Не удалось сохранить видео на GitHub.' }] };
    }
    finally { panel.close(); }
    return new Response(JSON.stringify(response), { status:200, headers:{ 'Content-Type':'application/json' } });
  };
})();
