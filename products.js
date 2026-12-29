// Product lookup for index.html. The rest of the app only uses Products.find(), findMany() and ears(), so the data source can be swapped here.
//
// Order: Firebase → the Google Sheet (Backend) → the copy saved on this device.
// The whole catalog is kept on the device in 16 packs. A lookup reads one small Firestore document (meta) and
// downloads only the packs that changed, so it is quick, always current, and also finds partial SKUs.
const Products = (() => {
  // One device can be switched back to the sheet by opening the app once with ?firebase=0 (on again: ?firebase=1)
  const FIREBASE_DEFAULT = true;
  const FLAG_KEY = 'p15_firebase_v1';
  const FIREBASE_WAIT_MS = 3000;
  const SHEET_WAIT_MS = 20000;
  const LIST_WAIT_MS = 10000; // a whole list may wait longer: the sheet takes seconds for each SKU
  const SHEET_PARALLEL = 4;
  const REQUEST_WAIT_MS = 15000;
  const SIGN_IN_GAP_MS = 10 * 60 * 1000;
  const MAX_PARTIAL = 8;

  const flag = new URLSearchParams(location.search).get('firebase');
  try { if (flag === '1' || flag === '0') localStorage.setItem(FLAG_KEY, flag); } catch (e) {}
  function enabled() {
    const v = String(Backend.loadJSON(FLAG_KEY, ''));
    return v === '1' || (v !== '0' && FIREBASE_DEFAULT);
  }

  // ---- Device storage (IndexedDB: the catalog is too big to share localStorage with 店面知識系統) ----
  let dbPromise = null;
  function db() {
    dbPromise = dbPromise || new Promise((resolve, reject) => {
      const req = indexedDB.open('p15_products', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function store(mode, run) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('kv', mode);
      const req = run(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }
  const load = key => store('readonly', s => s.get(key));
  // A full or blocked disk must not stop a lookup that already has its data
  const save = (key, value) => store('readwrite', s => s.put(value, key)).catch(() => {});

  // ---- State ----
  let session = null; // { owner, projectId, apiKey, idToken, refreshToken, expiresAt }
  let catalog = null; // { owner, syncedAt, packs: { p00: { hash, items } }, ears: { hash, items }, settings }
  let ready = null;
  let settingsChanged = () => {}; // set with onSettings()
  let signedInAt = 0;

  function loadSaved() {
    ready = ready || (async () => {
      try { [session, catalog] = await Promise.all([load('session'), load('catalog')]); } catch (e) {}
      if (catalog && catalog.owner === Backend.deviceToken()) settingsChanged(catalog.settings);
    })();
    return ready;
  }
  async function forget() {
    session = catalog = null;
    signedInAt = 0;
    settingsChanged(null);
    await Promise.all([save('session', null), save('catalog', null)]);
  }

  // ---- Firebase REST ----
  class HttpError extends Error {
    constructor(status) { super('Firebase 回應 ' + status); this.status = status; }
  }
  async function request(url, options) {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_WAIT_MS), ...options });
    if (!res.ok) throw new HttpError(res.status);
    return res.json();
  }

  async function signIn() {
    // Each sign-in creates a Firebase account, so do not repeat it on every lookup while something is misconfigured
    if (Date.now() - signedInAt < SIGN_IN_GAP_MS) throw new Error('Firebase 暫時無法登入');
    const owner = Backend.deviceToken();
    const login = await Backend.post({ action: 'firebase' });
    session = {
      owner, projectId: login.projectId, apiKey: login.apiKey,
      idToken: login.idToken, refreshToken: login.refreshToken, expiresAt: Date.now() + login.expiresIn * 1000
    };
    signedInAt = Date.now();
    await save('session', session);
  }

  async function renew() {
    const r = await request(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(session.apiKey)}`, {
      method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: session.refreshToken })
    });
    session = { ...session, idToken: r.id_token, refreshToken: r.refresh_token, expiresAt: Date.now() + r.expires_in * 1000 };
    await save('session', session);
  }

  function readDoc(id) {
    return request(`https://firestore.googleapis.com/v1/projects/${session.projectId}/databases/(default)/documents/label_catalog/${id}`,
      { headers: { Authorization: 'Bearer ' + session.idToken } }).then(d => d.fields);
  }

  async function update() {
    const meta = await readDoc('meta');
    const hashes = JSON.parse(meta.packs.stringValue);
    const have = (catalog && catalog.packs) || {};
    const packs = {};
    const read = async (id, hash, old) => {
      if (old && old.hash === hash) return old;
      const doc = await readDoc(id);
      // A sync landed between the two reads: the next lookup gets a consistent set
      if (doc.hash.stringValue !== hash) throw new Error('商品資料正在更新');
      return { hash, items: JSON.parse(doc.json.stringValue) };
    };
    const [ears] = await Promise.all([
      meta.ears ? read('ears', meta.ears.stringValue, catalog && catalog.ears) : null,
      ...Object.entries(hashes).map(async ([id, hash]) => { packs[id] = await read(id, hash, have[id]); })
    ]);
    const changed = !catalog || Object.keys(hashes).some(id => packs[id] !== have[id]) || catalog.syncedAt !== meta.syncedAt.timestampValue;
    catalog = { owner: session.owner, syncedAt: meta.syncedAt.timestampValue, packs, ears, settings: meta.settings ? JSON.parse(meta.settings.stringValue) : null };
    settingsChanged(catalog.settings);
    if (changed) await save('catalog', catalog);
  }

  let running = null;
  function refresh() {
    running = running || (async () => {
      await loadSaved();
      const owner = Backend.deviceToken();
      if ((session && session.owner !== owner) || (catalog && catalog.owner !== owner)) await forget();
      const fresh = !session;
      if (fresh) await signIn();
      try {
        if (session.expiresAt - Date.now() < 60000) await renew();
        await update();
      } catch (e) {
        // Refused: the session is dead or the device was disabled. Ask the backend once, which decides.
        if (fresh || ![400, 401, 403].includes(e.status)) throw e;
        await signIn();
        await update();
      }
    })().catch(async e => {
      if (e.code === 'device_invalid') await forget();
      throw e;
    }).finally(() => { running = null; });
    return running;
  }

  // ---- Lookup ----
  function within(promise, ms) {
    let timer;
    return Promise.race([
      promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('連線逾時')), ms); })
    ]).finally(() => clearTimeout(timer));
  }

  function search(q) {
    const needle = q.trim().toUpperCase();
    const all = Object.values(catalog.packs).flatMap(p => p.items);
    const exact = all.filter(it => it.sku === needle);
    const hits = exact.length ? exact
      : all.filter(it => it.sku.includes(needle)).sort((a, b) => (a.sku < b.sku ? -1 : 1)).slice(0, MAX_PARTIAL);
    // Copies: the app edits the item it shows
    return hits.map(it => ({ ...it }));
  }

  /** Returns { items, source: 'firebase' | 'sheet' | 'device', syncedAt }. Throws when no source can answer. */
  async function find(q) {
    if (enabled()) {
      try {
        await within(refresh(), FIREBASE_WAIT_MS);
        return { items: search(q), source: 'firebase', syncedAt: catalog.syncedAt };
      } catch (e) {
        if (e.code === 'device_invalid') throw e;
      }
    }
    try {
      const r = await within(Backend.get({ action: 'lookup', sku: q }), SHEET_WAIT_MS);
      return { items: r.items || [], source: 'sheet' };
    } catch (e) {
      // e.code: the backend answered and refused, so this is not a connection problem
      if (e.code || !enabled() || !catalog || catalog.owner !== Backend.deviceToken()) throw e;
      return { items: search(q), source: 'device', syncedAt: catalog.syncedAt };
    }
  }

  /**
   * Whole SKUs only, in upper case. Returns { found: Map sku -> [items], source, syncedAt } without the unknown ones.
   * Same sources as find(); throws when none can answer.
   */
  async function findMany(skus) {
    const saved = source => {
      const wanted = new Set(skus);
      const found = new Map();
      Object.values(catalog.packs).flatMap(p => p.items).forEach(it => {
        if (wanted.has(it.sku)) found.set(it.sku, [...(found.get(it.sku) || []), { ...it }]);
      });
      return { found, source, syncedAt: catalog.syncedAt };
    };
    if (enabled()) {
      try {
        await within(refresh(), LIST_WAIT_MS);
        return saved('firebase');
      } catch (e) {
        if (e.code === 'device_invalid') throw e;
      }
    }
    try {
      const found = new Map();
      const queue = [...skus];
      await Promise.all(Array.from({ length: SHEET_PARALLEL }, async () => {
        while (queue.length) {
          const sku = queue.shift();
          const r = await within(Backend.get({ action: 'lookup', sku }), SHEET_WAIT_MS);
          const hits = (r.items || []).filter(it => it.sku.trim().toUpperCase() === sku);
          if (hits.length) found.set(sku, hits);
        }
      }));
      return { found, source: 'sheet' };
    } catch (e) {
      if (e.code || !enabled() || !catalog || catalog.owner !== Backend.deviceToken()) throw e;
      return saved('device');
    }
  }

  /** The 常用耳邊 list, in sheet order. Same sources and result as find(). */
  async function ears() {
    const saved = source => ({ items: catalog.ears.items.map(it => ({ ...it })), source, syncedAt: catalog.syncedAt });
    if (enabled()) {
      try {
        await within(refresh(), LIST_WAIT_MS);
        return saved('firebase');
      } catch (e) {
        if (e.code === 'device_invalid') throw e;
      }
    }
    try {
      const r = await within(Backend.get({ action: 'ears' }), SHEET_WAIT_MS);
      return { items: r.items || [], source: 'sheet' };
    } catch (e) {
      if (e.code || !enabled() || !catalog || !catalog.ears || catalog.owner !== Backend.deviceToken()) throw e;
      return saved('device');
    }
  }

  /** fn gets the App設定 sheet { comma, flip, density, fontScale }, or null without one: the saved copy first, then after every refresh. */
  function onSettings(fn) {
    settingsChanged = fn;
  }

  // Sign in and download ahead of the first lookup
  function start() {
    if (enabled() && Backend.deviceToken()) refresh().catch(() => {});
  }

  return { enabled, find, findMany, ears, onSettings, start };
})();
