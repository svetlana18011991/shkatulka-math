/* Shared generator: browser CMS and local Node CLI use the same output. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ShkatulkaCatalogSeo = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const base = 'https://shkatulka.sistema-math.ru';
  const brand = 'Шкатулка математических интерактивов';
  const sections = [
    {key:'all', path:'index.html', label:'Все материалы', title:'Материалы для уроков математики — 5–11 классы, ОГЭ и ЕГЭ', intro:'Готовые интерактивы, игры, тренажёры и методические разработки Светланы Быковой. Выберите класс или экзамен, найдите подходящий материал и откройте карточку.'},
    ...Array.from({length:7},(_,i)=>({key:String(i+5),path:(i+5)+'-klass.html',label:(i+5)+' класс',title:'Материалы по математике — '+(i+5)+' класс',intro:'Учебные материалы по математике для '+(i+5)+' класса: готовые разработки для уроков, повторения и индивидуальных занятий. Откройте карточку, чтобы посмотреть содержание и условия доступа.'})),
    {key:'oge',path:'oge.html',label:'ОГЭ',title:'Подготовка к ОГЭ по математике — задания и интерактивы',intro:'Материалы для подготовки к ОГЭ по математике: тренировочные задания, интерактивные упражнения и разработки для учителей и репетиторов.'},
    {key:'ege',path:'ege.html',label:'ЕГЭ',title:'Подготовка к ЕГЭ по математике — задания и интерактивы',intro:'Готовые материалы для подготовки к ЕГЭ по математике. Найдите подходящие разработки и перейдите к подробному описанию материала.'},
    {key:'free',path:'besplatno.html',label:'Бесплатные',title:'Бесплатные материалы по математике для уроков и подготовки к экзаменам',intro:'Бесплатные математические интерактивы, задания и методические материалы. Откройте нужную карточку для доступа к игре или скачиванию, если это предусмотрено автором.'}
  ];
  const staticUrls=['/','/catalog.html','/about.html','/education.html','/reviews.html','/contact.html','/praktikum.html','/article3.html','/kopilka.html','/pyatiminutki-oge.html','/pyatiminutki-ege.html','/varianty-oge.html','/varianty-ege.html','/masterskaya.html','/redaktory.html','/generatory.html','/articles.html'];
  const letters={'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'sch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya'};
  const slugify = value => String(value||'material').trim().toLowerCase().split('').map(ch=>letters[ch]!==undefined?letters[ch]:ch).join('').replace(/[^a-z0-9]+/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'')||'material';
  const esc = val => String(val??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const plain = value => String(value||'').replace(/\s+/g,' ').trim();
  function excerpt(value, limit=280) {
    const text=plain(value);
    return text.length<=limit?text:text.slice(0,limit-1).replace(/\s+\S*$/,'')+'…';
  }
  function publicEntries(products) {
    const counts=new Map();
    products.forEach(p=>{const slug=slugify(p?.title);counts.set(slug,(counts.get(slug)||0)+1)});
    return products.flatMap((p,index)=>{
      if(!p||String(p.catalogAccess||'').startsWith('link:')||!plain(p.title))return [];
      const slug=slugify(p.title), price=Number(p.price||0);
      return [{product:p,price,url:'/product.html?id='+encodeURIComponent(slug)+(counts.get(slug)>1?'&index='+index:'')}];
    });
  }
  const inSection=(entry,key)=>key==='all'||(key==='free'?entry.price===0:(Array.isArray(entry.product.grade)?entry.product.grade:[entry.product.grade]).map(String).includes(key));
  function imageSrc(image) {
    if(typeof image!=='string')return '';
    // Only existing site images; never make a new remote tracking request.
    const path=image.replace(/^\//,'');
    return /^images\/[^<>"]+$/i.test(path)&&!path.includes('..')?'/'+path:'';
  }
  function renderCard(entry) {
    const p=entry.product, img=imageSrc(p.image), title=plain(p.title);
    const desc=excerpt(p.description||p.seoDescription);
    const price=entry.price>0?entry.price.toLocaleString('ru-RU')+' ₽':'Бесплатно';
    return '<article class="material-card">'+(img?'<a class="material-image" href="'+esc(entry.url)+'" tabindex="-1" aria-hidden="true"><img src="'+esc(img)+'" alt="" loading="lazy" decoding="async" width="360" height="210"></a>':'')+'<div class="material-info"><h2><a href="'+esc(entry.url)+'">'+esc(title)+'</a></h2>'+(desc?'<p>'+esc(desc)+'</p>':'')+'<div class="material-actions"><strong>'+esc(price)+'</strong><a class="details" href="'+esc(entry.url)+'">Подробнее<span class="sr-only"> — '+esc(title)+'</span></a></div></div></article>';
  }
  function sectionPage(section, entries, available) {
    const canonical=base+'/materials/'+section.path;
    const nav=available.map(s=>'<a href="/materials/'+s.path+'"'+(section.key===s.key?' aria-current="page"':'')+'>'+esc(s.label)+'</a>').join('');
    return '<!doctype html>\n<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(section.title+' | '+brand)+'</title><meta name="description" content="'+esc(excerpt(section.intro,160))+'"><link rel="canonical" href="'+canonical+'">'+(!entries.length?'<meta name="robots" content="noindex, follow">':'')+'<meta property="og:type" content="website"><meta property="og:title" content="'+esc(section.title)+'"><meta property="og:description" content="'+esc(excerpt(section.intro,160))+'"><meta property="og:url" content="'+canonical+'"><link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/catalog-seo.css"></head>\n<body><header><div class="wrap top"><a class="brand" href="/">'+brand+'</a><nav aria-label="Основное меню"><a href="/catalog.html">Каталог</a><a href="/generatory.html">Генераторы</a><a href="/kopilka.html">Методическая копилка</a><a href="/about.html">Об авторе</a></nav></div></header><main class="wrap"><p class="crumb"><a href="/">Главная</a> / <a href="/catalog.html">Каталог</a> / '+esc(section.label)+'</p><h1>'+esc(section.title)+'</h1><p class="intro">'+esc(section.intro)+'</p><nav class="categories" aria-label="Материалы по классам">'+nav+'</nav><p class="count">Материалов: '+entries.length+'</p><div class="material-grid">'+(entries.length?entries.map(renderCard).join('\n'):'<p>В этом разделе пока нет материалов. <a href="/catalog.html">Посмотреть каталог</a>.</p>')+'</div><p class="back"><a href="/catalog.html">Открыть каталог с поиском и фильтрами</a></p></main><footer><div class="wrap"><a href="/about.html">Светлана Быкова — автор материалов</a> · <a href="/contact.html">Контакты</a> · '+brand+'</div></footer></body></html>\n';
  }
  function generateFiles(products) {
    if(!Array.isArray(products)||products.some(p=>!p||typeof p!=='object'))throw Error('Некорректная структура каталога');
    const entries=publicEntries(products);
    const bySection=sections.map(s=>({section:s,entries:entries.filter(e=>inSection(e,s.key))}));
    const available=bySection.filter(s=>s.entries.length).map(s=>s.section);
    const files={};
    for(const {section,entries} of bySection)files['materials/'+section.path]=sectionPage(section,entries,available);
    const urls=[...staticUrls,...available.map(s=>'/materials/'+s.path),...entries.map(e=>e.url)];
    files['sitemap.xml']='<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+[...new Set(urls)].map(url=>'  <url><loc>'+esc(base+url)+'</loc></url>').join('\n')+'\n</urlset>\n';
    return files;
  }
  return {generateFiles};
});
