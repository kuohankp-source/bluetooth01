// 改價 tab: tick the repriced items that are on this store's display shelf and print all their new
// price stickers in one go, after a preview. The list comes from the 改價清單 sheet (PriceList.gs); what each store did
// goes back to the same sheet. Results the sheet has not confirmed are kept on this device. Printing: batch.js.
const Reprice = (() => {
  const JOB_KEY = 'p15_reprice_job_v1';
  const MARKS_KEY = 'p15_reprice_marks_v1';
  const REFRESH_MS = 5 * 60 * 1000;
  const RETRY_MS = 60000;
  const MAX_COPIES = 20;
  const WEEKDAYS = '日一二三四五六';

  const { node, button, stepper, save, openSheet, heading, PRIMARY, SECONDARY } = Batch;
  const $ = id => document.getElementById(id);
  let app;
  let items = [];
  let store = '';
  let loaded = false;
  let loading = false;
  let sending = false;
  let batch;
  const picks = new Map(); // key -> copies, for the ticked items

  // key -> { state, printed, at }: results the sheet has not confirmed yet
  let marks = Backend.loadJSON(MARKS_KEY, {});

  // ---- List and results ----

  // The sheet's answer with this device's unsent results on top
  function view() {
    return items.map(it => (it.live && marks[it.key] ? { ...it, state: marks[it.key].state, printed: marks[it.key].printed } : it));
  }
  const isTodo = it => it.live && (it.state === 'todo' || picks.has(it.key));

  async function load() {
    if (loading || batch.isRunning() || !Backend.deviceToken()) return;
    loading = true;
    try {
      await flush();
      const res = await Backend.get({ action: 'prices' });
      items = res.items;
      store = res.store;
      loaded = true;
      const live = new Set(items.filter(it => it.live).map(it => it.key));
      [...picks.keys()].forEach(k => { if (!live.has(k)) picks.delete(k); });
      // An unfinished batch can be days old: leave out items whose price has changed again or that were removed
      batch.revise(it => (live.has(it.key) ? it : null));
    } catch (e) {
      // Offline, or the backend is not updated yet: keep what is on screen
    } finally {
      loading = false;
      render();
    }
  }

  function mark(key, state, printed) {
    marks[key] = { state, printed, at: Date.now() };
    save(MARKS_KEY, marks);
  }

  async function flush() {
    const batch = Object.entries(marks);
    if (sending || !batch.length || !Backend.deviceToken()) return;
    sending = true;
    try {
      const now = Date.now();
      await Backend.post({ action: 'pricemark', marks: batch.map(([key, m]) => ({ key, state: m.state, printed: m.printed, ago: now - m.at })) });
      batch.forEach(([key, m]) => {
        const it = items.find(i => i.key === key);
        if (it) Object.assign(it, { state: m.state, printed: m.printed });
        if (marks[key] === m) delete marks[key];
      });
      save(MARKS_KEY, marks);
    } catch (e) {
      // Kept on this device; tried again later
    } finally {
      sending = false;
      render();
    }
  }

  // ---- Rendering ----

  const money = v => Stickers.formatPrice(v);
  const fullName = it => [it.name, it.color].filter(Boolean).join(' ');

  function dateTitle(ymd) {
    const [y, m, d] = ymd.split('-').map(Number);
    return `${m}/${d}（${WEEKDAYS[new Date(y, m - 1, d).getDay()]}）改價`;
  }

  function itemText(it) {
    const box = node('span', 'flex-1 min-w-0');
    box.append(
      node('span', 'block text-base font-bold break-words', fullName(it) || it.sku),
      node('span', 'block text-xs text-slate-600 break-words', [it.model, Stickers.isRainwear(it) && it.size, it.sku, it.page].filter(Boolean).join('・'))
    );
    return box;
  }

  function itemPrices(it) {
    const box = node('span', 'shrink-0 text-right');
    if (it.old) box.append(node('span', 'block text-sm text-slate-600 line-through', money(it.old)));
    box.append(node('span', 'block text-xl leading-6 font-extrabold', money(it.price)));
    return box;
  }

  function todoRow(it) {
    const copies = picks.get(it.key);
    const row = node('div', `border-t border-slate-200 ${copies ? 'bg-blue-50' : ''}`);
    const label = node('label', 'flex items-center gap-3 px-4 py-2.5');
    const box = node('input', 'w-7 h-7 accent-blue-600 shrink-0');
    box.type = 'checkbox';
    box.checked = !!copies;
    box.disabled = !store;
    box.addEventListener('change', () => {
      if (box.checked) picks.set(it.key, 1);
      else picks.delete(it.key);
      render();
    });
    label.append(box, itemText(it), itemPrices(it));
    row.append(label);
    if (copies) {
      const line = node('div', 'flex items-center justify-between pl-14 pr-4 pb-2.5');
      line.append(node('span', 'text-sm font-bold', '印幾張'), stepper(String(copies), copies, MAX_COPIES, '張', n => {
        picks.set(it.key, n);
        render();
      }));
      row.append(line);
    }
    return row;
  }

  function doneRow(it) {
    const printed = it.state === 'printed';
    const row = node('div', 'border-t border-slate-200 flex items-center gap-3 px-4 py-2');
    const text = node('div', 'flex-1 min-w-0');
    text.append(
      node('div', 'text-sm font-bold text-slate-700 break-words', `${fullName(it) || it.sku} ${money(it.price)}`),
      node('div', `text-sm font-bold ${printed ? 'text-emerald-700' : 'text-slate-600'}`, printed ? `已印 ${it.printed} 張` : '架上沒有')
    );
    row.append(text, button('shrink-0 h-11 px-3.5 rounded-xl bg-white border border-slate-300 text-sm font-bold', printed ? '再印' : '改回', () => {
      if (printed) {
        picks.set(it.key, 1);
      } else {
        mark(it.key, 'todo', 0);
        flush();
      }
      render();
    }));
    return row;
  }

  function card(title, hint) {
    const c = node('section', 'bg-white rounded-2xl shadow-sm border border-slate-200/80 overflow-hidden');
    const head = node('div', 'px-4 py-3');
    head.append(node('h2', 'text-lg font-bold leading-tight', title), node('div', 'text-sm text-slate-600', hint));
    c.append(head);
    return c;
  }

  function render() {
    const all = view();
    const todo = all.filter(isTodo);
    const done = all.filter(it => it.live && !isTodo(it));
    const coming = all.filter(it => !it.live);
    const total = todo.reduce((n, it) => n + (picks.get(it.key) || 0), 0);

    app.setTab(all.length > 0 || batch.hasJob(), todo.length);

    const cards = [];
    const dates = list => [...new Set(list.map(it => it.date))].sort();
    dates(todo).forEach(d => {
      const c = card(dateTitle(d), store ? '勾選展示架上有的，印新標價' : '這台裝置沒有設定店別，請告訴店長');
      todo.filter(it => it.date === d).forEach(it => c.append(todoRow(it)));
      cards.push(c);
    });
    if (loaded && done.length && !todo.length) cards.push(card('這批處理完了', Object.keys(marks).length ? '' : '店長已經看得到結果'));
    if (Object.keys(marks).length && done.length) cards.push(node('div', 'bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2.5 text-xs font-semibold text-amber-900', '結果還沒傳給店長，連上網路後會自動補傳'));
    if (done.length) {
      const c = card('已處理', `${done.length} 頂`);
      done.forEach(it => c.append(doneRow(it)));
      cards.push(c);
    }
    dates(coming).forEach(d => {
      const c = card(dateTitle(d), '還沒生效，現在請賣原價。當天才能列印');
      coming.filter(it => it.date === d).forEach(it => {
        const row = node('div', 'border-t border-slate-200 flex items-center gap-3 px-4 py-2.5');
        row.append(itemText(it), itemPrices(it));
        c.append(row);
      });
      cards.push(c);
    });
    $('repriceCards').replaceChildren(...cards);

    $('repriceBar').classList.toggle('hidden', !todo.length || !store);
    $('repricePrintBtn').classList.toggle('hidden', !total);
    $('repricePrintBtn').textContent = `列印 ${total} 張標價貼紙`;
    $('repriceRestBtn').classList.toggle('hidden', !!total);
    $('repriceRestBtn').textContent = done.length ? `其餘 ${todo.length} 頂架上沒有` : `這 ${todo.length} 頂架上都沒有`;
  }

  function askRest() {
    const todo = view().filter(isTodo);
    openSheet(
      heading(`這 ${todo.length} 頂都不在展示架上嗎？`, '按錯了可以再改回來'),
      button(PRIMARY, '對，架上都沒有', () => {
        todo.forEach(it => mark(it.key, 'none', 0));
        batch.close();
        flush();
      }),
      button(SECONDARY, '再看一次', batch.close)
    );
  }

  // ---- Printing ----

  const title = it => `${fullName(it) || it.sku}${Stickers.isRainwear(it) && it.size ? ` ${it.size}` : ''}`;
  const picked = () => view().filter(it => picks.has(it.key));
  const pickedText = list => JSON.stringify(list.map(it => [it.key, picks.get(it.key)]));

  // One sticker picture per item, however many copies: nothing is printed until the clerk confirms
  function preview() {
    if (batch.hasJob()) {
      batch.offerResume();
      return;
    }
    const list = picked();
    if (!list.length) return;
    const total = list.reduce((n, it) => n + picks.get(it.key), 0);
    const rows = node('div', 'border border-slate-200 rounded-xl overflow-y-auto');
    list.forEach((it, i) => {
      const row = node('div', `flex flex-col gap-2 px-3 py-3 ${i ? 'border-t border-slate-200' : ''}`);
      const head = node('div', 'flex items-baseline justify-between gap-2');
      head.append(node('span', 'min-w-0 text-base font-bold break-words', title(it)), node('span', 'shrink-0 text-xs text-slate-600', it.sku));
      const picture = batch.sticker(it);
      picture.classList.add('flex-1', 'min-w-0', 'max-w-60');
      const count = node('div', 'shrink-0 ml-auto text-right whitespace-nowrap');
      count.append(node('div', 'text-xl font-extrabold', `${picks.get(it.key)} 張`));
      if (it.old) count.append(node('div', 'text-xs text-slate-600', `原價 ${money(it.old)}`));
      const body = node('div', 'flex items-center gap-3');
      body.append(picture, count);
      row.append(head, body);
      rows.append(row);
    });
    const shown = pickedText(list);
    const feed = node('button', 'shrink-0 px-4 rounded-xl bg-white border border-slate-300 text-sm font-bold whitespace-nowrap disabled:opacity-50 active:scale-[0.99] transition', '走紙');
    feed.type = 'button';
    feed.dataset.feed = ''; // handled in index.html, like every 走紙 button
    const print = button(PRIMARY, app.isConnected() ? `開始列印 ${total} 張` : `連線標籤機，開始列印 ${total} 張`, () => confirm(shown));
    print.classList.add('flex-1', 'min-w-0');
    const actions = node('div', 'flex gap-2');
    actions.append(feed, print);
    openSheet(
      heading(`要印 ${total} 張，請先核對`, '還沒開始印'),
      rows,
      actions,
      button(SECONDARY, '回去修改', batch.close)
    );
  }

  let connecting = false;
  async function confirm(shown) {
    if (connecting) return;
    if (!app.isConnected()) {
      connecting = true;
      try {
        await app.connect();
      } finally {
        connecting = false;
      }
      if (!app.isConnected()) return;
    }
    // The list is refreshed in the background: never print something other than what was just checked
    const list = picked();
    if (pickedText(list) !== shown) {
      app.toast('改價清單剛更新，請再核對一次', 4000);
      if (list.length) preview();
      else batch.close();
      return;
    }
    batch.start(list.flatMap(it => Array(picks.get(it.key)).fill(it)));
  }

  // One more sticker of this item is out: tell the store manager
  function countPrinted(it) {
    const now = view().find(i => i.key === it.key);
    mark(it.key, 'printed', (now && now.state === 'printed' ? now.printed : 0) + 1);
  }

  // What was not printed stays ticked with the copies still missing
  function keepRest(rest) {
    const live = new Set(items.filter(it => it.live).map(it => it.key));
    rest.forEach(it => { if (live.has(it.key)) picks.set(it.key, (picks.get(it.key) || 0) + 1); });
  }

  // ---- Start ----

  /**
   * hooks: setTab(visible, count), isConnected(), connect(), print(canvas) -> { sent, problem },
   * stickerOptions(), toast(text, ms)
   */
  function init(hooks) {
    app = hooks;
    if (!marks || typeof marks !== 'object') marks = {};
    batch = Batch.create({
      key: JOB_KEY,
      app,
      draw: (canvas, it) => Stickers.drawShelf(canvas, it, app.stickerOptions()),
      title: it => `${title(it)} ${money(it.price)}`,
      group: it => it.key,
      record: list => ({
        kind: 'reprice', price: Number(list[0].price), sku: list[0].sku, name: list[0].name, color: list[0].color,
        page: list[0].page, mark: list[0].mark, tag: list.length, qr: 0
      }),
      doneHint: '換貼時，請把舊標價撕掉',
      onPrinted: countPrinted,
      onEnd: queue => { queue.forEach(it => picks.delete(it.key)); render(); },
      onLater: keepRest,
      onIdle: flush,
      onClose: render
    });
    $('repricePrintBtn').addEventListener('click', preview);
    $('repriceRestBtn').addEventListener('click', askRest);
    render();
    load();
    window.addEventListener('online', load);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
    setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    setInterval(flush, RETRY_MS);
  }

  /** The tab was opened: refresh, and offer to finish a batch that was cut off (app closed, battery empty). */
  function open() {
    batch.offerResume();
    load();
  }

  return { init, open, load };
})();
