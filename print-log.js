// Print log: every print is stored on this device first, then uploaded to the 列印紀錄 sheet.
// Records leave the device only after the backend confirms them, so nothing is lost offline.
const PrintLog = (() => {
  const QUEUE_KEY = 'p15_print_log_queue_v1';
  const BATCH = 50;
  const RETRY_MS = 60000;
  let sending = false;
  let onChange = () => {};

  const load = () => {
    const q = Backend.loadJSON(QUEUE_KEY, []);
    return Array.isArray(q) ? q : [];
  };
  function save(queue) {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); } catch (e) { return false; }
    return true;
  }

  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  /** Returns false when the record could not be stored on this device. */
  function add(record) {
    const stored = save([...load(), { id: newId(), at: Date.now(), ...record }]);
    onChange();
    flush();
    return stored;
  }

  async function flush() {
    if (sending || !Backend.deviceToken()) return;
    sending = true;
    try {
      for (let batch = load().slice(0, BATCH); batch.length; batch = load().slice(0, BATCH)) {
        const now = Date.now();
        const records = batch.map(({ at, ...r }) => ({ ...r, ago: now - at }));
        const saved = new Set((await Backend.post({ action: 'log', records })).saved);
        if (!batch.some(r => saved.has(r.id))) break;
        save(load().filter(r => !saved.has(r.id)));
        onChange();
      }
    } catch (e) {
      // Offline, or the backend is not updated yet: keep the records and try again later
    } finally {
      sending = false;
    }
  }

  function start(listener) {
    onChange = listener;
    onChange();
    flush();
    window.addEventListener('online', flush);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) flush(); });
    setInterval(() => { if (load().length) flush(); }, RETRY_MS);
  }

  return { add, start, pending: () => load().length };
})();
