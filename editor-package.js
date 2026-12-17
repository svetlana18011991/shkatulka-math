/* Standalone HTML packages. No passwords or keys in CMS data. */
window.EditorPackage = (() => {
  const encode = text => new TextEncoder().encode(text);
  const decode = bytes => new TextDecoder().decode(bytes);
  const free = 'SMFREE01', paid = 'SMPAID01', freeZip = 'SMFREE02', paidZip = 'SMPAID02';
  const isPaid = header => header === paid || header === paidZip;
  async function transform(bytes, mode) {
    const stream = new Blob([bytes]).stream().pipeThrough(mode === 'gzip' ? new CompressionStream('gzip') : new DecompressionStream('gzip'));
    return new Response(stream).arrayBuffer();
  }
  async function payload(bytes, header) {
    return decode(header === paidZip || header === freeZip ? await transform(bytes,'gunzip') : bytes);
  }
  async function key(password, salt) {
    const raw = await crypto.subtle.importKey('raw', encode(password.trim().normalize('NFC')),
      'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2', hash:'SHA-256', iterations:600000, salt},
      raw, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
  }
  async function pack(file, password = '') {
    if (!/\.html?$/i.test(file.name) || !/<(?:html|!doctype html|script|body)\b/i.test(await file.slice(0,65536).text()))
      throw Error('Выберите самостоятельный HTML-файл редактора.');
    let raw = await file.arrayBuffer(), compressed = false;
    if (typeof CompressionStream === 'function') {
      try {
        const zipped = await transform(raw,'gzip');
        if (zipped.byteLength < raw.byteLength) { raw = zipped; compressed = true; }
      } catch {}
    }
    const parts = [password ? (compressed ? paidZip : paid) : (compressed ? freeZip : free)];
    if (password) {
      if (!password.trim()) throw Error('Введите пароль.');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt({name:'AES-GCM', iv}, await key(password,salt), raw);
      parts.push(salt, iv, cipher);
    } else parts.push(raw);
    const name = 'editor-' + (password ? 'paid-' : 'free-') + crypto.randomUUID() + '.bin';
    return new File(parts, name, {type:'application/octet-stream'});
  }
  async function unpack(bytes, password = '') {
    const header = decode(bytes.slice(0,8));
    if (header === free || header === freeZip) return payload(bytes.slice(8),header);
    if (!isPaid(header) || bytes.byteLength < 53) throw Error('Неверный формат файла редактора.');
    if (!password) return null;
    const secret = await key(password, bytes.slice(8,24));
    return payload(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(24,36)},secret,bytes.slice(36)),decode(bytes.slice(0,8)));
  }
  // Store a non-extractable, package-specific decryption key, never the password.
  function accessDB() {
    return new Promise((resolve,reject) => {
      const req = indexedDB.open('site-editor-access-v1',1);
      req.onupgradeneeded = () => req.result.createObjectStore('keys');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(Error('Storage blocked'));
    });
  }
  async function accessStore(id, action, value) {
    const db = await accessDB();
    try {
      return await new Promise((resolve,reject) => {
        const tx = db.transaction('keys',action==='get'?'readonly':'readwrite');
        const store = tx.objectStore('keys');
        const req = action==='get'?store.get(id):action==='put'?store.put(value,id):store.delete(id);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  async function accessId(bytes,id) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.slice(0,36)));
    return id + ':' + Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
  }
  async function unlock(bytes,password) {
    if (!isPaid(decode(bytes.slice(0,8))) || !password.trim()) throw Error('Invalid password');
    const secret = await key(password,bytes.slice(8,24));
    const html = await unlockWithKey(bytes,secret);
    return {html,secret};
  }
  async function unlockWithKey(bytes,secret) {
    return payload(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(24,36)},secret,bytes.slice(36)),decode(bytes.slice(0,8)));
  }
  return {pack,unpack,unlock,unlockWithKey,accessId,accessStore};
})();
