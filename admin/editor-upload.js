(() => {
  const {createElement:h, useState, useRef} = CMS.React;
  function EditorUpload({value,onChange,addFile}) {
    const [paid,setPaid] = useState(String(value).includes('editor-paid-'));
    const [busy,setBusy] = useState(false);
    const [message,setMessage] = useState('');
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
      h('small',null,paid?'Укажите цену и ссылку на покупку в карточке. Используйте длинный уникальный пароль. Сохраните его для выдачи после оплаты. Восстановить пароль из файла нельзя.':'Укажите стоимость 0 ₽. Файл будет общедоступным.'),
      h('input',{key:'file',type:'file',ref:input,accept:'.html,.htm',disabled:busy,onChange:()=>setMessage('')}),
      button(busy?'Подготовка…':paid?'Зашифровать и прикрепить':'Прикрепить HTML',attach),
      h('div',{role:'status'},message),
      value && button('Убрать файл из карточки',()=>{onChange('');setMessage('');}));
  }
  CMS.registerFieldType('editor-html', EditorUpload);
  CMS.init();
})();
