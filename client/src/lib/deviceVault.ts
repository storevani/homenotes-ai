type Sealed = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };
export type Creation = { token: string; title: string; content: string };

async function request<T>(action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('hn-vault', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('vault');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('vault', 'readwrite');
      const result = action(tx.objectStore('vault'));
      tx.oncomplete = () => resolve(result.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function vault(scope: string) {
  if (!scope || !crypto.subtle) throw new Error('Cần HTTPS và khóa thiết bị để lưu ngoại tuyến.');
  let key: CryptoKey = await request(store => store.get(scope));
  if (!key) {
    const fresh = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
    try { await request(store => store.add(fresh, scope)); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'ConstraintError')) throw error; }
    key = await request(store => store.get(scope));
  }
  const encoder = new TextEncoder();
  const params = (id: string, iv: Sealed['iv']) => ({name:'AES-GCM', iv, additionalData:encoder.encode(scope + ':' + id)});
  async function seal(id: string, value: unknown): Promise<Sealed> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return {iv, ciphertext:await crypto.subtle.encrypt(params(id,iv), key, encoder.encode(JSON.stringify(value)))};
  }
  async function read<T>(id: string, data: Sealed): Promise<T> {
    const bytes = await crypto.subtle.decrypt(params(id,data.iv),key,data.ciphertext);
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  return {seal,read};
}

export async function enqueue(scope: string, title: string, content: string) {
  const token = crypto.randomUUID().replace(/-/g, '');
  const data = await (await vault(scope)).seal(token,{token,title,content});
  await request(store => store.add({token,data}, [scope,token]));
}
export async function pending(scope: string): Promise<Creation[]> {
  const rows = await request(store => store.getAll(IDBKeyRange.bound([scope,''],[scope,'z'])));
  if (!rows.length) return [];
  const device = await vault(scope);
  return Promise.all(rows.map(row => device.read<Creation>(row.token,row.data)));
}
export const acknowledgeCreation = (scope: string, token: string) => request(store => store.delete([scope,token]));

export async function cacheKey() {
  const scope = 'local-cache-v1';
  const device = await vault(scope);
  const id = 'wrapped-cache-key';
  let wrapped: Sealed = await request(store => store.get(id));
  if (!wrapped) {
    if (Object.keys(localStorage).some(name => /^hn-(offline-|scoped-|draft-)/.test(name) && localStorage.getItem(name)?.startsWith('hn1:'))) {
      throw new Error('Thiếu khóa giải mã dữ liệu cũ.');
    }
    const fresh = await device.seal(id, Array.from(crypto.getRandomValues(new Uint8Array(32))));
    try { await request(store => store.add(fresh, id)); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'ConstraintError')) throw error; }
    wrapped = await request(store => store.get(id));
  }
  return new Uint8Array(await device.read<number[]>(id, wrapped));
}
