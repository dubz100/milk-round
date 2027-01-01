// Saves progress on the phone (IndexedDB). Every answer is written before the next card appears.
const NAME = 'ibclc-study', KEYS = ['days', 'settings', 'stars', 'flags', 'again', 'run', 'results', 'rest', 'plan', 'asked', 'sound', 'reads', 'weeks', 'count', 'lastBackup', 'started'];
let db = null;

const done = tx => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error || new Error('Could not save')); });

export async function open() {
  db = await new Promise((ok, no) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('kv'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  db.onversionchange = () => db.close();
}

export async function load(empty) {
  const tx = db.transaction(['items', 'kv']);
  const get = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const items = get(tx.objectStore('items').getAll());
  const kv = Promise.all(KEYS.map(k => get(tx.objectStore('kv').get(k))));
  for (const i of await items) empty.items[i.id] = i;
  (await kv).forEach((v, n) => { if (v !== undefined) empty[KEYS[n]] = KEYS[n] === 'settings' ? { ...empty.settings, ...v } : v; });
  return empty;
}

export async function save(state, ids = []) {
  if (!db) return;
  const tx = db.transaction(['items', 'kv'], 'readwrite');
  for (const id of ids) state.items[id] ? tx.objectStore('items').put(state.items[id]) : tx.objectStore('items').delete(id);
  for (const k of KEYS) tx.objectStore('kv').put(state[k], k);
  await done(tx);
}

export async function replaceAll(state) {
  const tx = db.transaction(['items', 'kv'], 'readwrite');
  tx.objectStore('items').clear();
  for (const i of Object.values(state.items)) tx.objectStore('items').put(i);
  for (const k of KEYS) tx.objectStore('kv').put(state[k], k);
  await done(tx);
}

export async function protect() {
  try { return navigator.storage?.persist ? (await navigator.storage.persisted()) || (await navigator.storage.persist()) : false; } catch { return false; }
}
