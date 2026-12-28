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
  const gamePath = /^\/?game-files\/game-free-[a-f0-9-]+\.bin$/i;
  const chunkablePath = /^\/?(?:editor-files\/editor-(?:paid|free)|game-files\/game-free)-[a-f0-9-]+\.bin$/i;
  const transientStatuses = new Set([408, 429, 499, 500, 502, 503, 504]);

  // Display confirmed upload stages rather than an estimated percentage.
  function uploadProgress(enabled) {
    const doc = window.document;
    if (!enabled || !doc?.body) return { update() {}, close() {} };
    const node = doc.createElement('div');
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'polite');
    Object.assign(node.style, {
      position:'fixed', bottom:'20px', right:'20px', zIndex:'2147483647',
      maxWidth:'min(440px, calc(100vw - 40px))', padding:'14px 18px',
      background:'#24334a', color:'#fff', borderRadius:'12px',
      boxShadow:'0 4px 20px #0004', font:'14px/1.5 system-ui, sans-serif',
      pointerEvents:'none', overflowWrap:'anywhere',
    });
    doc.body.appendChild(node);
    return { update(message) { node.textContent = message; }, close() { node.remove(); } };
  }

  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      const abort = () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', abort, {once:true});
    });
  }
  const aliasPattern = /\b(file_\d+)\s*:\s*file\s*\(\s*path\s*:\s*("(?:[^"\\]|\\.)*")\s*\)\s*\{\s*oid\s*\}/g;
  const knownMutation = 'mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oidcommittedDate}}}';

  function getCommitRequest(resource, options) {
    if (String(resource) !== graphql || String(options?.method || 'GET').toUpperCase() !== 'POST' ||
        typeof options.body !== 'string') return null;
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
      // Compressed games can fall below the old 8 MiB request threshold.
      // Route every game through the safe blob pipeline, regardless of size.
      const hasGame = additions.some(file => gamePath.test(file.path));
      if (!hasGame && options.body.length < minimumPayload) return null;
      const paths = new Set(additions.map(file => file.path));
      if (aliases.some(file => !paths.has(file.path)) || typeof input.message?.headline !== 'string') return null;
      return { input, aliases, additions, deletions, hasGame };
    } catch (_) { return null; }
  }

  async function saveWithSeparateBlobs(request, options, progress) {
    const { input, aliases, additions, deletions } = request;
    const prefix = api + '/repos/' + repository;
    const headers = new Headers(options.headers);
    headers.set('Accept', 'application/vnd.github+json');
    headers.set('Content-Type', 'application/json');
    headers.set('X-GitHub-Api-Version', '2022-11-28');

    async function send(url, method, body, operation) {
      // Only retry reads and content-addressed blobs, never branch publication.
      const retryable = method === 'GET' || url === prefix + '/git/blobs';
      const attempts = retryable ? 3 : 1;
      const payload = body === undefined ? undefined : JSON.stringify(body);
      for (let attempt = 0; attempt < attempts; attempt++) {
        progress.update(operation + (attempt ? ' — повторная попытка ' + (attempt + 1) + ' из ' + attempts : '…'));
        let response, failure, wait = 1000 * (2 ** attempt);
        try {
          response = await nativeFetch(url, {
            ...options, method, headers:url === graphql ? options.headers : headers,
            body:payload,
          });
        } catch (error) {
          if (error.name === 'AbortError' || options.signal?.aborted) throw error;
          failure = new Error(operation + ': соединение с GitHub прервано.');
          failure.uncertain = true;
        }
        if (response) {
          let data;
          try { data = await response.json(); }
          catch (_) { /* A gateway can return an empty or non-JSON response. */ }
          if (response.ok && data && !data.errors?.length) return data;
          const detail = data?.errors?.map(error => error.message).join('; ') || data?.message || ('HTTP ' + response.status);
          failure = new Error(operation + ': ' + detail);
          failure.uncertain = transientStatuses.has(response.status);
          const retryAfter = response.headers.get('Retry-After');
          if (retryAfter) {
            const seconds = Number(retryAfter);
            const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
            if (Number.isFinite(ms)) wait = Math.max(wait, ms);
          }
        }
        if (!failure.uncertain || attempt + 1 >= attempts || wait > 15000) throw failure;
        progress.update(operation + ' — связь прервана, повторяем…');
        await delay(wait, options.signal);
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

    const blobs = new Map();
    for (const file of additions) {
      let contents = file.contents;
      const chunkBytes = 3 * 1024 * 1024;
      const chunkChars = chunkBytes / 3 * 4;
      if (chunkablePath.test(file.path) && contents.length > chunkChars) {
        const size = Math.floor(contents.length / 4) * 3 - (contents.endsWith('==') ? 2 : contents.endsWith('=') ? 1 : 0);
        const count = Math.ceil(size / chunkBytes);
        for (let i=0; i<count; i++) {
          const partPath = file.path + '.part-' + String(i).padStart(3,'0');
          const part = await send(prefix + '/git/blobs', 'POST', {
            encoding:'base64', content:contents.slice(i*chunkChars,(i+1)*chunkChars),
          }, (gamePath.test(file.path) ? 'Загрузка игры' : 'Загрузка редактора') + ', часть ' + (i+1) + ' из ' + count);
          if (!part.sha) throw Error('GitHub не подтвердил загрузку части файла.');
          blobs.set(partPath,part.sha);
        }
        contents = btoa('SMCHNK01' + JSON.stringify({size,count}));
      }
      const blob = await send(prefix + '/git/blobs', 'POST', {
        encoding:'base64', content:contents,
      }, 'Загрузка файла «' + file.path + '»');
      if (!blob.sha) throw new Error('GitHub не подтвердил загрузку файла «' + file.path + '».');
      blobs.set(file.path, blob.sha);
    }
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
    let result;
    try {
      result = await send(graphql, 'POST', {
      query:'mutation($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }',
      variables:{ input:{ repositoryId:repo.node_id, refUpdates:[{
        name:'refs/heads/main', beforeOid:input.expectedHeadOid, afterOid:created.sha, force:false,
      }] } },
      }, 'Публикация изменений');
    } catch (error) {
      // A lost response does not imply a failed commit. Verify the branch
      // before reporting failure; never resend a publication automatically.
      if (!error.uncertain || options.signal?.aborted) throw error;
      const verified = await send(prefix + '/git/ref/heads/main', 'GET', undefined, 'Проверка результата сохранения');
      if (verified.object?.sha !== created.sha) throw new Error('Не удалось подтвердить публикацию. Проверьте текущую версию каталога перед повторным сохранением.');
      result = { data:{ updateRefs:{} } };
    }
    if (!result.data?.updateRefs) throw new Error('GitHub не подтвердил публикацию изменений.');
    const commit = { oid:created.sha, committedDate:created.committer.date };
    aliases.forEach(({ alias, path }) => { commit[alias] = { oid:blobs.get(path) }; });
    return { data:{ createCommitOnBranch:{ commit } } };
  }

  window.fetch = async function (resource, options) {
    const request = getCommitRequest(resource, options);
    if (!request) return nativeFetch(resource, options);
    const progress = uploadProgress(request.hasGame);
    let response;
    try { response = await saveWithSeparateBlobs(request, options, progress); }
    catch (error) {
      if (error.name === 'AbortError') throw error;
      response = { errors:[{ message:error.message || 'Не удалось сохранить файлы на GitHub.' }] };
    }
    finally { progress.close(); }
    return new Response(JSON.stringify(response), { status:200, headers:{ 'Content-Type':'application/json' } });
  };
})();
