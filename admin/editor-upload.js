(() => {
  const {createElement:h, useState, useRef} = CMS.React;
  function EditorUpload({value,onChange,addFile}) {
    const [paid,setPaid] = useState(String(value).includes('editor-paid-'));
    const [busy,setBusy] = useState(false);
    const [message,setMessage] = useState('');
    const [link,setLink] = useState('');
    const [show,setShow] = useState(false);
    const password = useRef(null), input = useRef(null);
    async function attach() {
      const file = input.current.files[0];
      if (!file) return setMessage('Сначала выберите HTML-файл.');
      const secret = paid ? password.current.value.trim() : '';
      if (paid && !secret) return setMessage('Укажите пароль доступа.');
      setBusy(true);
      try {
        const bundle = await EditorPackage.pack(file, secret);
        const path = await addFile(bundle);
        onChange(path);
        setLink('');
        input.current.value = '';
        if (password.current) password.current.value = '';
        setMessage('Файл прикреплён. Теперь сохраните карточку вверху страницы.');
      } catch (error) { setMessage('Файл не прикреплён. ' + error.message); }
      finally { setBusy(false); }
    }
    const button = (text, action) => h('button',{type:'button',disabled:busy,onClick:action,
      style:{padding:'9px 14px',borderRadius:'8px',border:'1px solid #977585',cursor:'pointer'}},text);
    return h('div',{style:{display:'grid',gap:'10px',padding:'14px',border:'1px solid #99889966',borderRadius:'12px'}},
      value && h('strong',null, String(value).startsWith('blob:') ? 'Файл в черновике' :
        'Прикреплён редактор ' + (String(value).includes('editor-paid-')?'по паролю':'с бесплатным доступом')),
      h('label',null,'Доступ для нового файла ',
        h('select',{disabled:busy,value:paid?'paid':'free',onChange:e=>{setPaid(e.target.value==='paid');setMessage('');}},
          h('option',{value:'free'},'Бесплатно'),h('option',{value:'paid'},'По паролю'))),
      paid && h('label',null,'Пароль доступа ',h('input',{ref:password,type:show?'text':'password',
        autoComplete:'new-password',disabled:busy,style:{padding:'8px',border:'1px solid #999',borderRadius:'6px'}}),
        button(show?'Скрыть':'Показать',()=>setShow(!show))),
      h('small',null,paid?'Укажите цену. Ссылку на покупку можно добавить после сохранения карточки. Используйте длинный уникальный пароль. Сохраните его для выдачи после оплаты. Восстановить пароль из файла нельзя.':'Укажите стоимость 0 ₽. Файл будет общедоступным.'),
      h('input',{key:'file',type:'file',ref:input,accept:'.html,.htm',disabled:busy,onChange:()=>setMessage('')}),
      button(busy?'Подготовка…':paid?'Зашифровать и прикрепить':'Прикрепить HTML',attach),
      h('div',{role:'status'},message),
      value && button('Получить ссылку на редактор', async () => {
        try {
          const response = await fetch('../editors.json', {cache:'no-store'});
          if (!response.ok) throw Error('Не удалось прочитать опубликованные карточки.');
          const data = await response.json();
          const items = Array.isArray(data) ? data : data.items;
          const routes = new Set();
          const letters = {а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya'};
          const known = {'переливашки':'pereliv','учебные гонки':'race','учебная гонка':'race','игровой автомат':'automat','редактор грамот и дипломов':'diploma','своя игра':'quiz','собери снеговика':'snowman','снеговик':'snowman'};
          const slugify = v => String(v||'').normalize('NFC').toLowerCase().trim().replace(/[а-яё]/g,c=>letters[c]).replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
          let found = '';
          for (const item of items) {
            if (!item || typeof item.title !== 'string' || !item.title.trim()) continue;
            const name = item.title.trim().toLowerCase();
            const base = slugify(item.slug) || known[name] || (/уютный декабрь/.test(name)?'advent':/новогодн.*конструктор|конструктор.*новогодн/.test(name)?'winter':'') || slugify(item.title) || 'editor';
            let slug=base,n=2;
            while(routes.has(slug)) slug=base+'-'+n++;
            routes.add(slug);
            if(item.editorFile===value) found=slug;
          }
          if(!found) throw Error('Сначала сохраните карточку. Если сайт ещё не обновился, повторите после публикации.');
          const url = new URL('../redaktory.html#'+found+'/open',location.href).href;
          setLink(url);
        } catch(error) { setMessage(error.message); }
      }),
      link && h('label',null,'Ссылка на редактор для выдачи после оплаты',h('input',{readOnly:true,value:link,onFocus:e=>e.target.select(),style:{width:'100%',padding:'8px'}}),
        button('Копировать ссылку',async()=>{try{await navigator.clipboard.writeText(link);setMessage('Ссылка скопирована.');}catch{setMessage('Выделите ссылку и скопируйте вручную.');}})),
      value && button('Убрать файл из карточки',()=>{onChange('');setLink('');setMessage('');}));
  }
  CMS.registerFieldType('editor-html', EditorUpload);
  function GameUpload({value,onChange,addFile}) {
    const input = useRef(null);
    const [busy,setBusy] = useState(false);
    const [message,setMessage] = useState('');
    const button = (text, action) => h('button',{type:'button',disabled:busy,onClick:action,
      style:{padding:'9px 14px',borderRadius:'8px',border:'1px solid #977585',cursor:'pointer'}},text);
    async function attach() {
      const file = input.current.files[0];
      if (!file) return setMessage('Сначала выберите автономный HTML-файл игры.');
      if (file.size > 90*1024*1024) return setMessage('Файл больше 90 МБ. Уменьшите размер игры.');
      setBusy(true);
      try {
        const bundle = await EditorPackage.pack(file);
        let parts=[bundle], packedSize=bundle.size;
        if(typeof CompressionStream==='function'){
          try {
            const gz=await new Response(bundle.stream().pipeThrough(new CompressionStream('gzip'))).blob();
            if(gz.size+8<bundle.size){parts=['SMGZIP01',gz];packedSize=gz.size+8;}
          } catch { /* Older browsers can still upload the original format. */ }
        }
        const packaged = new File(parts,bundle.name.replace('editor-free-','game-free-'),{type:'application/octet-stream'});
        const path = await addFile(packaged);
        onChange(path);
        input.current.value = '';
        setMessage('Игра прикреплена. Размер для загрузки: '+(packedSize/1024/1024).toFixed(1)+' МБ. Сохраните карточку вверху страницы.');
      } catch(error) { setMessage('Не удалось прикрепить игру: '+error.message); }
      finally { setBusy(false); }
    }
    return h('div',{style:{display:'grid',gap:'10px',padding:'14px',border:'1px solid #99889966',borderRadius:'12px'}},
      value && h('strong',null,'HTML-игра прикреплена'),
      h('small',null,'Загрузите готовую автономную игру, не исходный редактор. Видимость карточки выбирается в поле «Доступ к материалу». Исходник игры не предлагается для скачивания. Максимум 90 МБ.'),
      h('input',{type:'file',ref:input,accept:'.html,.htm',disabled:busy,onChange:()=>setMessage('')}),
      button(busy?'Подготовка…':'Прикрепить HTML-игру',attach),
      value && button('Убрать игру из карточки',()=>{onChange('');setMessage('');}),
      h('div',{role:'status'},message));
  }
  CMS.registerFieldType('game-html', GameUpload);

  function CatalogVisibility({value,onChange}) {
    const raw = typeof value === 'string' ? value : 'public';
    const isLink = raw.startsWith('link:');
    const previousKey = /^(?:link|public):([a-f0-9-]{36})$/i.exec(raw)?.[1] || '';
    const [message,setMessage] = useState('');
    const url = previousKey ? new URL('../link-material.html?key='+encodeURIComponent(previousKey),location.href).href : '';
    function toggle(mode) {
      if(mode==='link') {
        const key=previousKey || crypto.randomUUID();
        onChange('link:'+key);
      } else onChange(previousKey?'public:'+previousKey:'public');
      setMessage('');
    }
    const buttonStyle={padding:'9px 14px',borderRadius:'8px',border:'1px solid #977585',cursor:'pointer'};
    return h('div',{style:{display:'grid',gap:'10px',padding:'14px',border:'1px solid #99889966',borderRadius:'12px'}},
      h('label',null,'Видимость в каталоге ',
        h('select',{value:isLink?'link':'public',onChange:e=>toggle(e.target.value)},
          h('option',{value:'public'},'Публичный — в каталоге'),
          h('option',{value:'link'},'Только по ссылке — скрыть из каталога'))),
      h('small',null,isLink?'Материал не показывается в каталоге, на главной и в рекомендациях. Доступ без пароля; ссылку могут пересылать. Если подписчики должны открыть игру без оплаты, укажите цену 0.':'Материал виден в каталоге и поиске сайта.'),
      isLink && url && h('label',null,'Ссылка для подписчиков (заработает после сохранения и публикации)',
        h('input',{readOnly:true,value:url,onFocus:e=>e.target.select(),style:{width:'100%',padding:'8px'}})),
      isLink && url && h('button',{type:'button',style:buttonStyle,onClick:async()=>{try{await navigator.clipboard.writeText(url);setMessage('Ссылка скопирована. Сохраните карточку перед выдачей.');}catch{setMessage('Выделите ссылку и скопируйте вручную.');}}},'Копировать ссылку'),
      h('div',{role:'status'},message));
  }
  CMS.registerFieldType('catalog-visibility', CatalogVisibility);
  CMS.init();
})();
