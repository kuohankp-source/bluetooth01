// 常用耳邊清單 tab: tick the ear pads that came in, set copies and print them in one go, without a lookup.
// The list is the 常用耳邊 sheet, synced to Firebase together with the products (Products.ears()).
// Printing: batch.js.
const EarList = (() => {
  const JOB_KEY = 'p15_ear_job_v1';
  const MAX_COPIES = 99;
  const FIELDS = ['page', 'brand', 'model', 'sku', 'size', 'price'];

  const { node, button } = Batch;
  const $ = id => document.getElementById(id);
  let app;
  let items = [];
  let syncedAt = '';
  let message = '';
  let loading = false;
  let batch;
  const picks = new Map(); // key -> copies, for the ticked items

  // ---- List ----

  function prepare(rows) {
    const seen = new Set();
    return rows.map(r => {
      const it = Object.fromEntries(FIELDS.map(f => [f, String(r[f] == null ? '' : r[f]).trim()]));
      it.price = Stickers.normalizePrice(it.price);
      it.key = [it.sku, it.brand, it.model, it.size].join('|');
      return it;
    }).filter(it => !seen.has(it.key) && seen.add(it.key));
  }

  const problem = it => (!it.model ? '試算表沒有填適用帽款' : !Number(it.price) ? '試算表沒有填價格' : '');

  async function load() {
    if (loading || batch.isRunning()) return;
    if (!Backend.deviceToken()) {
      message = '請先在「商品上架」輸入裝置碼';
      render();
      return;
    }
    loading = true;
    message = items.length ? '' : '讀取中…';
    render();
    try {
      const found = await Products.ears();
      items = prepare(found.items);
      syncedAt = found.syncedAt || '';
      message = !items.length ? '「常用耳邊」工作表還沒有資料'
        : found.source === 'device' ? '目前連不上網路，這是上次的清單，列印前請先核對價格' : '';
      const now = new Map(items.filter(it => !problem(it)).map(it => [it.key, it]));
      [...picks.keys()].forEach(k => { if (!now.has(k)) picks.delete(k); });
      // An unfinished batch can be days old: print today's price and page, and leave out removed items
      batch.revise(it => {
        const cur = now.get(it.key);
        return cur && FIELDS.every(f => cur[f] === it[f]) ? it : cur || null;
      });
    } catch (e) {
      if (e.code === 'unknown_action') message = '後端程式還沒更新，請店長重新部署';
      else if (e.code) message = `讀取失敗：${e.message}`;
      else message = items.length ? '目前連不上網路，這是上次的清單，列印前請先核對價格' : '連不上網路，請稍後再試';
    } finally {
      loading = false;
      render();
    }
  }

  // ---- Rendering ----

  function copies(it) {
    const box = node('div', 'shrink-0 flex items-center bg-white border border-slate-300 rounded-xl');
    const input = node('input', 'w-10 h-9 p-0 border-b-2 border-slate-400 bg-transparent text-center text-lg font-extrabold outline-none focus:border-blue-600');
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.value = String(picks.get(it.key));
    input.setAttribute('aria-label', '列印張數');
    const set = n => {
      picks.set(it.key, Math.min(MAX_COPIES, Math.max(1, n || 1)));
      input.value = String(picks.get(it.key));
      renderBar();
    };
    // While typing the field may be empty; it counts as 1 and shows it when the clerk leaves the field
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 2);
      picks.set(it.key, Math.max(1, Number(input.value)));
      renderBar();
    });
    input.addEventListener('focus', () => input.select());
    input.addEventListener('blur', () => set(Number(input.value)));
    const step = (sign, name, by) => {
      const b = button('w-11 h-11 text-xl font-bold text-slate-900', sign, () => set(picks.get(it.key) + by));
      b.setAttribute('aria-label', name);
      return b;
    };
    box.append(step('−', '減少張數', -1), input, step('+', '增加張數', 1));
    return box;
  }

  function itemRow(it) {
    const on = picks.has(it.key);
    const wrong = problem(it);
    const row = node('div', `flex items-center gap-2 px-3.5 border-t border-slate-200 ${on ? 'bg-blue-50' : ''}`);
    const label = node('label', 'flex-1 min-w-0 min-h-[58px] py-1.5 flex items-center gap-3');
    const box = node('input', 'w-7 h-7 accent-blue-600 shrink-0');
    box.type = 'checkbox';
    box.checked = on;
    box.disabled = !!wrong;
    box.addEventListener('change', () => {
      if (box.checked) picks.set(it.key, 1);
      else picks.delete(it.key);
      render();
    });
    const text = node('span', 'min-w-0');
    text.append(
      node('span', 'block text-[17px] leading-snug font-bold break-words', [it.size, it.price && Stickers.formatPrice(it.price)].filter(Boolean).join('　')),
      node('span', 'block text-[13px] text-slate-600 break-words', [it.sku && `編碼\u00a0${it.sku}`, it.page && `頁碼\u00a0${it.page}`].filter(Boolean).join('・'))
    );
    if (wrong) text.append(node('span', 'block text-[13px] font-bold text-amber-800', wrong));
    label.append(box, text);
    row.append(label);
    if (on) row.append(copies(it));
    return row;
  }

  const queue = () => items.filter(it => picks.has(it.key)).flatMap(it => Array(picks.get(it.key)).fill(it));

  function renderBar() {
    const total = queue().length;
    $('earPrintBtn').disabled = !total;
    $('earPrintBtn').textContent = total ? `列印 ${picks.size} 種，共 ${total} 張` : '還沒有勾選';
  }

  function render() {
    $('earCount').textContent = `共 ${items.length} 項${syncedAt ? `・${app.formatSyncTime(syncedAt)} 同步` : ''}`;
    $('earClearBtn').classList.toggle('hidden', !picks.size);
    $('earMessage').textContent = message;
    $('earMessage').classList.toggle('hidden', !message);
    $('earBar').classList.toggle('hidden', !items.length);
    const rows = [];
    items.forEach((it, i) => {
      const before = items[i - 1];
      if (!before || before.brand !== it.brand || before.model !== it.model) {
        const h = node('h3', 'px-3.5 py-1.5 bg-slate-200 text-[15px] font-bold flex gap-2');
        h.append(node('span', 'shrink-0 text-slate-600', it.brand), node('span', 'min-w-0 break-words', Stickers.earModels(it.model).join('　')));
        rows.push(h);
      }
      rows.push(itemRow(it));
    });
    $('earRows').replaceChildren(...rows);
    renderBar();
  }

  // ---- Start ----

  // hooks: like Batch's app, plus stickerOptions() and formatSyncTime()
  function init(hooks) {
    app = hooks;
    batch = Batch.create({
      key: JOB_KEY,
      app,
      draw: (canvas, it) => Stickers.drawEar(canvas, it, app.stickerOptions()),
      title: it => [it.brand, Stickers.earModels(it.model).join(' '), it.size].filter(Boolean).join(' '),
      group: it => `${it.key}|${it.price}`,
      // log.html splits the name at ｜ to draw the sticker again
      record: list => ({
        kind: 'ear', price: Number(list[0].price), sku: list[0].sku, name: `${list[0].brand}｜${list[0].model}`,
        color: list[0].size, page: list[0].page, mark: '', tag: list.length, qr: 0
      }),
      doneHint: '同一種會連在一起出來',
      onPrinted: () => {},
      onEnd: done => { done.forEach(it => picks.delete(it.key)); render(); },
      // What was not printed stays ticked with the copies still missing
      onLater: rest => rest.forEach(it => {
        if (items.some(i => i.key === it.key)) picks.set(it.key, (picks.get(it.key) || 0) + 1);
      }),
      onIdle: () => {},
      onClose: render
    });
    $('earPrintBtn').addEventListener('click', () => batch.start(queue()));
    $('earClearBtn').addEventListener('click', () => { picks.clear(); render(); });
    render();
  }

  /** The tab was opened: refresh, and offer to finish a batch that was cut off (app closed, battery empty). */
  function open() {
    batch.offerResume();
    load();
  }

  return { init, open };
})();
