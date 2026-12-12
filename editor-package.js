/* Standalone HTML packages. No passwords or keys in CMS data. */
window.EditorPackage = (() => {
  const encode = text => new TextEncoder().encode(text);
  const decode = bytes => new TextDecoder().decode(bytes);
  const free = 'SMFREE01', paid = 'SMPAID01';
  async function key(password, salt) {
    const raw = await crypto.subtle.importKey('raw', encode(password.trim().normalize('NFC')),
      'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2', hash:'SHA-256', iterations:600000, salt},
      raw, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
  }
  async function pack(file, password = '') {
    if (!/\.html?$/i.test(file.name) || !/<(?:html|!doctype html|script|body)\b/i.test(await file.slice(0,65536).text()))
      throw Error('Выберите самостоятельный HTML-файл редактора.');
    const parts = [password ? paid : free];
    if (password) {
      if (!password.trim()) throw Error('Введите пароль.');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt({name:'AES-GCM', iv}, await key(password,salt), await file.arrayBuffer());
      parts.push(salt, iv, cipher);
    } else parts.push(file);
    const name = 'editor-' + (password ? 'paid-' : 'free-') + crypto.randomUUID() + '.bin';
    return new File(parts, name, {type:'application/octet-stream'});
  }
  async function unpack(bytes, password = '') {
    const header = decode(bytes.slice(0,8));
    if (header === free) return decode(bytes.slice(8));
    if (header !== paid || bytes.byteLength < 53) throw Error('Неверный формат файла редактора.');
    if (!password) return null;
    const secret = await key(password, bytes.slice(8,24));
    return decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(24,36)},secret,bytes.slice(36)));
  }
  return {pack,unpack};
})();
