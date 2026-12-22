
(function () {
  function isLinkOnly(product) {
    return String(product?.catalogAccess || '').startsWith('link:');
  }
  function shareKey(product) {
    return /^(?:link|public):([a-f0-9-]{36})$/i.exec(String(product?.catalogAccess || ''))?.[1] || '';
  }
  function slugify(text) {
    const map = {'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'sch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya'};
    let slug = String(text || 'material').trim().toLowerCase().split('').map(ch => map[ch] !== undefined ? map[ch] : ch).join('');
    return slug.replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'material';
  }


  function trackProductEventOnPage(goal, product, extra) {
    if (typeof window.shkatulkaTrackProductEvent === 'function') {
      window.shkatulkaTrackProductEvent(goal, product, extra || {});
      return;
    }

    const id = String(window.SHKT_METRIKA_ID || '').trim();
    if (!/^\d+$/.test(id) || typeof window.ym !== 'function') return;

    window.ym(Number(id), 'reachGoal', goal, {
      product: {
        id: slugify(product && product.title ? product.title : 'material'),
        title: String(product && product.title ? product.title : ''),
        price: Number(product && product.price ? product.price : 0),
        grade: Array.isArray(product && product.grade ? product.grade : []) ? (product.grade || []).join(', ') : String(product && product.grade ? product.grade : ''),
        type: Number(product && product.price ? product.price : 0) > 0 ? 'paid' : 'free'
      },
      location: extra && extra.location ? extra.location : 'product_page'
    });
  }


  function productPageUrl(product) {
    const slug = slugify(product && product.title ? product.title : 'material');
    const index = product && product._shktOriginalIndex;
    return 'product.html?id=' + encodeURIComponent(slug)
      + (Number.isInteger(index) ? '&index=' + index : '');
  }

  function isPaidProduct(product) {
    return Number(product && product.price ? product.price : 0) > 0;
  }

  function hasFileForDownload(product) {
    return Boolean(String(product && product.downloadFile ? product.downloadFile : '').trim());
  }

  function gameSource(product) {
    if (isPaidProduct(product)) return null;
    const file = String(product.gameFile || '').trim();
    if (/^\/?game-files\/game-free-[a-f0-9-]+\.bin$/i.test(file)) return {file};
    try {
      const url = new URL(String(product.gameLink || '').trim());
      if (['http:','https:'].includes(url.protocol)) return {url:url.href};
    } catch {}
    return null;
  }

  function escapeHtml(text) {
    return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function linkify(text) {
    const safe = escapeHtml(text);
    return safe
      .replace(/\n/g, '<br>')
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }

  function gradeLabel(grade) {
    if (!grade) return '';
    const g = Array.isArray(grade) ? grade.join(', ') : String(grade);
    return g.replace(/oge/gi, 'ОГЭ').replace(/ege/gi, 'ЕГЭ');
  }

  function normalizeGallery(product) {
    if (Array.isArray(product.gallery) && product.gallery.length) {
      return product.gallery.map(item => item && item.media ? item.media : item).filter(Boolean);
    }
    return [product.image].filter(Boolean);
  }

  function normalizeList(value) {
    if (Array.isArray(value)) return value.map(x => String(x || '').trim().toLowerCase()).filter(Boolean);
    return String(value || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  }

  function commonCount(a, b) {
    const set = new Set(a);
    return b.filter(x => set.has(x)).length;
  }

  function textWords(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .split(/\s+/)
      .filter(w => w.length > 3);
  }

  function findRelatedProducts(product, products, limit) {
    const currentSlug = slugify(product.title || '');
    const currentTags = normalizeList(product.tags);
    const currentGrades = normalizeList(product.grade);
    const currentWords = textWords(product.title || '');

    const candidates = (products || [])
      .filter(item => item && !isLinkOnly(item) && slugify(item.title || '') !== currentSlug)
      .map((item, originalIndex) => {
        const itemTags = normalizeList(item.tags);
        const itemGrades = normalizeList(item.grade);
        const itemWords = textWords(item.title || '');
        const tagMatches = commonCount(currentTags, itemTags);
        const gradeMatches = commonCount(currentGrades, itemGrades);
        const wordMatches = commonCount(currentWords, itemWords);

        return {
          product: item,
          score: tagMatches * 4 + gradeMatches * 3 + wordMatches,
          originalIndex
        };
      });

    const scored = candidates
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || a.originalIndex - b.originalIndex)
      .map(item => item.product);

    const fallback = candidates
      .sort((a, b) => a.originalIndex - b.originalIndex)
      .map(item => item.product);

    const result = [];
    [...scored, ...fallback].forEach(item => {
      if (result.length >= (limit || 3)) return;
      if (!result.some(x => slugify(x.title || '') === slugify(item.title || ''))) result.push(item);
    });

    return result;
  }

  function seoText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function setSeoMeta(name, value, attribute = 'name') {
    let meta = document.querySelector('meta[' + attribute + '="' + name + '"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute(attribute, name);
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', value);
  }

  function markNoindex() {
    setSeoMeta('robots', 'noindex, nofollow, noarchive');
    document.querySelector('link[rel="canonical"]')?.remove();
  }

  function updateSeo(product, products) {
    const title = seoText(product.title) || 'Материал';
    const brand = 'Шкатулка математических интерактивов';
    document.title = title + ' — ' + brand;

    // The share-link page must never be indexed, even when its product is public.
    if (isLinkOnly(product) || location.pathname.endsWith('/link-material.html')) {
      markNoindex();
      return;
    }

    const customTitle = seoText(product.seoTitle);
    document.title = customTitle || document.title;
    const source = seoText(product.seoDescription) || seoText(product.description);
    const short = source.length > 165 ? source.slice(0, 162).replace(/\s+\S*$/, '') + '…' : source;
    const desc = short || 'Готовый материал для урока математики из каталога Шкатулки математических интерактивов.';
    setSeoMeta('description', desc);

    // Keep existing slug URLs canonical; disambiguate genuinely repeated titles.
    const slug = slugify(product.title);
    const repeated = (products || []).filter(p => slugify(p.title) === slug).length > 1;
    const url = new URL('product.html', location.href);
    url.searchParams.set('id', slug);
    if (repeated && Number.isInteger(product._shktOriginalIndex)) {
      url.searchParams.set('index', String(product._shktOriginalIndex));
    }
    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', url.href);
    setSeoMeta('og:title', document.title, 'property');
    setSeoMeta('og:description', desc, 'property');
    setSeoMeta('og:url', url.href, 'property');
    setSeoMeta('og:type', 'website', 'property');
    if (product.image) {
      try {
        const image = new URL(product.image, location.href);
        if (['http:', 'https:'].includes(image.protocol)) setSeoMeta('og:image', image.href, 'property');
      } catch {}
    }
  }

  function renderRelatedCard(product) {
    const isPaid = isPaidProduct(product);
    const hasDownload = hasFileForDownload(product);
    const priceText = isPaid ? product.price + ' ₽' : 'Бесплатно';
    const img = product.image
      ? `<img src="${product.image}" alt="${escapeHtml(product.title || 'Материал')}" loading="lazy">`
      : `<div class="card-img-placeholder">${product.emoji || '📐'}</div>`;

    return `
      <article class="product-card product-card-simple product-related-card">
        <a class="card-img card-img-link" href="${productPageUrl(product)}">
          ${img}
          <span class="card-grade-badge">${gradeLabel(product.grade)}</span>
        </a>
        <div class="card-body card-body-simple">
          <h3 class="card-title card-title-simple"><a class="card-title-link" href="${productPageUrl(product)}">${escapeHtml(product.title || '')}</a></h3>
          <div class="card-footer card-footer-simple">
            <span class="card-price">${priceText}</span>
            <div class="card-actions ${!isPaid ? 'card-actions-free' : ''} ${!isPaid && !hasDownload ? 'card-actions-free-single' : ''}">
              <a href="${productPageUrl(product)}" class="card-details-btn">Подробнее</a>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function ensureZoomModal() {
    let modal = document.getElementById('productImageZoomModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'productImageZoomModal';
    modal.className = 'product-image-zoom-modal';
    modal.innerHTML = `
      <button class="product-image-zoom-close" type="button" aria-label="Закрыть">×</button>
      <img class="product-image-zoom-img" alt="Увеличенное изображение материала">
    `;
    document.body.appendChild(modal);

    function close() {
      modal.classList.remove('open');
      document.body.classList.remove('product-image-zoom-open');
    }

    modal.addEventListener('click', function(e) {
      if (e.target === modal || e.target.classList.contains('product-image-zoom-close')) close();
    });

    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && modal.classList.contains('open')) close();
    });

    return modal;
  }

  function openZoom(src, alt) {
    if (!src) return;
    const modal = ensureZoomModal();
    const img = modal.querySelector('.product-image-zoom-img');
    img.src = src;
    img.alt = alt || 'Увеличенное изображение материала';
    modal.classList.add('open');
    document.body.classList.add('product-image-zoom-open');
  }

  function render(product, products) {
    const root = document.getElementById('productPageRoot');
    if (!root) return;

    updateSeo(product, products);
    trackProductEventOnPage('product_page_view', product, { location: 'product_page' });

    const gallery = normalizeGallery(product);
    const isPaid = isPaidProduct(product);
    const hasDownload = hasFileForDownload(product);
    const game = gameSource(product);
    const actionHref = isPaid ? (product.buyLink || '#') : (game?.url || (!game && hasDownload ? product.downloadFile : ''));
    const actionText = isPaid ? 'Купить' : (game ? 'Открыть игру' : (hasDownload ? 'Скачать' : ''));
    const inside = Array.isArray(product.inside) ? product.inside : [];
    const related = isLinkOnly(product) ? [] : findRelatedProducts(product, products || [], 3);

    root.innerHTML = `
      <article class="product-page-card">
        <div class="product-page-gallery">
          <div class="product-page-main-img-wrap">
            ${gallery[0] ? `<img id="productPageMainImg" class="product-page-main-img product-page-main-img--zoomable" src="${gallery[0]}" alt="${escapeHtml(product.title || 'Материал')}" title="Нажмите, чтобы увеличить">` : `<div class="product-page-placeholder">📐</div>`}
          </div>
          ${gallery.length > 1 ? `
            <div class="product-page-thumbs">
              ${gallery.map((src, i) => `<button type="button" class="product-page-thumb ${i === 0 ? 'active' : ''}" data-src="${src}"><img src="${src}" alt="Фото материала ${i + 1}"></button>`).join('')}
            </div>
          ` : ''}
          <section class="site-video-reviews product-page-videos" hidden aria-label="Видеообзоры товара">
            <h2 class="site-video-reviews__heading">Видеообзор</h2>
            <div class="site-video-reviews__list"></div>
          </section>
        </div>

        <div class="product-page-info">
          <p class="section-label">${gradeLabel(product.grade) || 'Материал'}</p>
          <h1 class="section-title product-page-title">${escapeHtml(product.title || '')}</h1>
          <div class="product-page-desc">${linkify(product.description || '')}</div>

          ${inside.length ? `
            <div class="product-page-inside">
              <h2>Что внутри</h2>
              <ul>${inside.map(item => `<li>${linkify(item)}</li>`).join('')}</ul>
            </div>
          ` : ''}

          <div class="product-page-bottom">
            <div class="product-page-price">${isPaid ? product.price + ' ₽' : 'Бесплатно'}</div>
            ${game?.file ? '<button id="play" type="button" class="btn btn-primary product-page-action">Открыть игру</button>' : actionHref ? `<a ${game ? 'id="play"' : ''} class="btn btn-primary product-page-action" href="${escapeHtml(actionHref)}" target="_blank" rel="noopener">${actionText}</a>` : ''}
            ${game && hasDownload ? `<a class="btn btn-outline product-page-download" href="${escapeHtml(product.downloadFile)}" target="_blank" rel="noopener">Скачать материал</a>` : ''}
          </div>
        </div>
      </article>

      ${related.length ? `
        <section class="product-related-section">
          <div class="section-header product-related-header">
            <p class="section-label">Можно посмотреть ещё</p>
            <h2 class="section-title">Похожие материалы</h2>
          </div>
          <div class="products-grid product-related-grid">
            ${related.map(renderRelatedCard).join('')}
          </div>
        </section>
      ` : ''}
    `;

    const videoSection = root.querySelector('.product-page-videos');
    const hasVideo = window.SiteVideoReviews && window.SiteVideoReviews.render(videoSection.querySelector('.site-video-reviews__list'), product);
    videoSection.hidden = !hasVideo;
    videoSection.querySelector('.site-video-reviews__heading').textContent =
      window.SiteVideoReviews && window.SiteVideoReviews.collect(product).length > 1 ? 'Видеообзоры' : 'Видеообзор';

    document.querySelectorAll('.product-page-thumb').forEach(btn => {
      btn.addEventListener('click', () => {
        const img = document.getElementById('productPageMainImg');
        if (img) img.src = btn.dataset.src;
        document.querySelectorAll('.product-page-thumb').forEach(x => x.classList.remove('active'));
        btn.classList.add('active');
      });
    });


    const productPageAction = root.querySelector('.product-page-action');
    if (productPageAction) {
      if (game?.file && location.hash!=='#play') {
        const warm=()=>window.SiteGameViewer?.preload(game.file);
        productPageAction.addEventListener('pointerenter',warm,{once:true});
        productPageAction.addEventListener('focus',warm,{once:true});
        // Only on a material page, and not across the whole catalogue.
        if (!navigator.connection?.saveData && !/^(slow-2g|2g|3g)$/.test(navigator.connection?.effectiveType||'')) {
          const schedule=()=>{if(document.visibilityState==='visible')warm();};
          if ('requestIdleCallback' in window) requestIdleCallback(schedule,{timeout:1800});
          else setTimeout(schedule,900);
        }
      }
      productPageAction.addEventListener('click', () => {
        trackProductEventOnPage(isPaid ? 'product_buy_click' : game ? 'product_game_open' : 'product_download_click', product, {
          location: 'product_page'
        });
        if (game?.file) window.SiteGameViewer.open(game.file, product.title);
      });
      if (game && location.hash === '#play') {
        if (game.file) productPageAction.click();
        else { productPageAction.scrollIntoView({block:'center'}); productPageAction.focus({preventScroll:true}); }
      }
    }
    root.querySelector('.product-page-download')?.addEventListener('click', () =>
      trackProductEventOnPage('product_download_click', product, {location:'product_page'}));

    const mainImg = document.getElementById('productPageMainImg');
    if (mainImg) {
      mainImg.addEventListener('click', () => openZoom(mainImg.src, mainImg.alt));
    }
  }

  function renderNotFound() {
    markNoindex();
    const root = document.getElementById('productPageRoot');
    if (!root) return;
    root.innerHTML = `
      <div class="product-page-notfound">
        <h1>Материал не найден</h1>
        <p>Возможно, ссылка устарела или материал был переименован.</p>
        <a class="btn btn-primary" href="catalog.html">Вернуться в каталог</a>
      </div>
    `;
  }

  async function init() {
    const params = new URLSearchParams(location.search);
    const id = params.get('id') || '';
    const indexParam = params.get('index');
    const key = params.get('key');
    const linkPage = location.pathname.endsWith('/link-material.html');

    try {
      const response = await fetch('products.json?t=' + Date.now());
      const data = await response.json();
      const rawProducts = data.items || (Array.isArray(data) ? data : []);
      const products = rawProducts.map((p, i) => Object.assign({}, p, { _shktOriginalIndex: i }));

      let product = null;
      if (linkPage) {
        if (key && /^[a-f0-9-]{36}$/i.test(key)) product = products.find(p => shareKey(p) === key);
        if (product) render(product, products);
        else renderNotFound();
        return;
      }
      if (indexParam !== null && /^\d+$/.test(indexParam)) {
        const candidate = products[Number(indexParam)];
        if (candidate && slugify(candidate.title) === id) product = candidate;
      }
      if (!product) product = products.find(p => slugify(p.title) === id);

      if (!product) {
        const n = Number(id);
        if (!Number.isNaN(n) && products[n]) product = products[n];
      }

      if (product) render(product, products);
      else renderNotFound();
    } catch (e) {
      renderNotFound();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
