// 改價 tab: tick the repriced items that are on this store's display shelf and print all their new
// price stickers in one go. The list comes from the 改價清單 sheet (PriceList.gs); what each store did
// goes back to the same sheet. Results and an unfinished batch are kept on this device until done.
const Reprice = (() => {
  const JOB_KEY = 'p15_reprice_job_v1';
  const MARKS_KEY = 'p15_reprice_marks_v1';
  const REFRESH_MS = 5 * 60 * 1000;
  const RETRY_MS = 60000;
  const MAX_COPIES = 20;
  const WEEKDAYS = '日一二三四五六';

  const $ = id => document.getElementById(id);
  let app;
  let items = [];
  let store = '';
  let loaded = false;
  let loading = false;
  let sending = false;
  let running = false;
  const picks = new Map(); // key -> copies, for the ticked items

  // { queue: [item, …] one entry per sticker, pos: index of the sticker to print next,
  //   tried: index of the last one sent to the printer, problem }. tried === pos: that sticker may be out already
  let job = Backend.loadJSON(JOB_KEY, null);
  // key -> { state, printed, at }: results the sheet has not confirmed yet
  let marks = Backend.loadJSON(MARKS_KEY, {});

  function save(key, value) {
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch (e) {}
  }

  function node(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(className, text, onClick) {
    const b = node('button', className, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  // ---- List and results ----

  // The sheet's answer with this device's unsent results on top
  function view() {
    return items.map(it => (it.live && marks[it.key] ? { ...it, state: marks[it.key].state, printed: marks[it.key].printed } : it));
  }
  const isTodo = it => it.live && (it.state === 'todo' || picks.has(it.key));

  async function load() {
    if (loading || running || !Backend.deviceToken()) return;
    loading = true;
    try {
      await flush();
      const res = await Backend.get({ action: 'prices' });
      items = res.items;
      store = res.store;
      loaded = true;
      const live = new Set(items.filter(it => it.live).map(it => it.key));
      [...picks.keys()].forEach(k => { if (!live.has(k)) picks.delete(k); });
      dropOutdated(live);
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
      node('span', 'block text-xs text-slate-600 break-words', [it.model, it.sku, it.page].filter(Boolean).join('・'))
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
      const step = (text, name, n) => {
        const b = button('w-11 h-11 text-xl font-bold text-slate-900', text, () => {
          picks.set(it.key, Math.min(MAX_COPIES, Math.max(1, n)));
          render();
        });
        b.setAttribute('aria-label', name);
        return b;
      };
      const line = node('div', 'flex items-center justify-between pl-14 pr-4 pb-2.5');
      const stepper = node('div', 'flex items-center bg-white border border-slate-300 rounded-xl');
      stepper.append(step('−', '減少張數', copies - 1), node('span', 'w-8 text-center text-base font-extrabold', String(copies)), step('+', '增加張數', copies + 1));
      line.append(node('span', 'text-sm font-bold', '印幾張'), stepper);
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

    app.setTab(all.length > 0 || !!job, todo.length);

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

  // ---- Sheet over the page ----

  const PRIMARY = 'w-full py-3.5 rounded-xl bg-slate-900 text-white font-bold text-base active:scale-[0.99] transition';
  const SECONDARY = 'w-full py-3 rounded-xl bg-white border border-slate-300 font-bold text-base active:scale-[0.99] transition';

  function openSheet(...parts) {
    $('repriceSheetBody').replaceChildren(...parts.filter(Boolean));
    $('repriceSheet').classList.remove('hidden');
  }
  function closeSheet() {
    $('repriceSheet').classList.add('hidden');
    render();
  }

  function heading(title, sub, icon, color) {
    const h = node('div', 'flex items-center gap-3');
    if (icon) {
      const i = node('span', 'w-11 h-11 rounded-full text-white text-2xl font-bold flex items-center justify-center shrink-0', icon);
      i.style.background = color;
      h.append(i);
    }
    const text = node('div');
    const t = node('h2', 'text-xl font-bold leading-tight', title);
    t.id = 'repriceSheetTitle';
    text.append(t);
    if (sub) text.append(node('div', 'text-sm text-slate-600', sub));
    h.append(text);
    return h;
  }

  function sticker(it) {
    const box = node('span', 'block border border-slate-300 rounded-lg overflow-hidden');
    const c = node('canvas', 'w-full h-auto block');
    c.width = 240;
    c.height = 96;
    Stickers.drawShelf(c, it, app.stickerOptions());
    box.append(c);
    return box;
  }

  function askRest() {
    const todo = view().filter(isTodo);
    openSheet(
      heading(`這 ${todo.length} 頂都不在展示架上嗎？`, '按錯了可以再改回來'),
      button(PRIMARY, '對，架上都沒有', () => {
        todo.forEach(it => mark(it.key, 'none', 0));
        closeSheet();
        flush();
      }),
      button(SECONDARY, '再看一次', closeSheet)
    );
  }

  // ---- Printing ----

  const saveJob = () => save(JOB_KEY, job);

  function start() {
    if (running || job) return;
    if (!app.isConnected()) {
      app.toast('請先點右上角「連線 P15」配對印表機');
      return;
    }
    const queue = view().filter(it => picks.has(it.key)).flatMap(it => Array(picks.get(it.key)).fill(it));
    if (!queue.length) return;
    job = { queue, pos: 0, tried: -1, problem: '' };
    run();
  }

  // One sticker is out: count it for the store and remember where to go on from
  function settle() {
    const it = job.queue[job.pos];
    const now = view().find(i => i.key === it.key);
    const before = now && now.state === 'printed' ? now.printed : 0;
    mark(it.key, 'printed', before + 1);
    job.pos++;
    saveJob();
  }

  function showProgress() {
    const bar = node('div', 'h-2.5 rounded-full bg-slate-200 overflow-hidden');
    const fill = node('div', 'h-full bg-blue-600');
    fill.style.width = `${(job.pos / job.queue.length) * 100}%`;
    bar.append(fill);
    const preview = node('div', 'w-60 self-center');
    preview.append(sticker(job.queue[job.pos]));
    openSheet(heading(`列印中，第 ${job.pos + 1} 張，共 ${job.queue.length} 張`), bar, preview);
  }

  // Prints from job.pos to the end
  async function run() {
    running = true;
    job.problem = '';
    const log = { it: null, n: 0, reprint: false };
    const writeLog = note => {
      if (!log.n) return;
      const it = log.it;
      const stored = PrintLog.add({
        kind: 'reprice', price: Number(it.price), sku: it.sku, name: it.name, color: it.color, page: it.page, mark: it.mark,
        tag: log.n, qr: 0, reprint: log.reprint, note
      });
      if (!stored) app.toast('紀錄沒有存到，請告訴店長', 4000);
      log.n = 0;
    };
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 96;

    while (job.pos < job.queue.length) {
      const it = job.queue[job.pos];
      const again = job.tried === job.pos;
      job.tried = job.pos;
      saveJob();
      showProgress();
      Stickers.drawShelf(canvas, it, app.stickerOptions());
      const result = await app.print(canvas);
      if (result.sent) {
        if (log.n && (log.it.key !== it.key || log.reprint !== again)) writeLog('');
        log.it = it;
        log.n++;
        log.reprint = again;
      }
      if (result.problem) {
        job.problem = result.problem;
        writeLog(result.problem);
        saveJob();
        running = false;
        showStop();
        flush();
        return;
      }
      settle();
    }
    writeLog('');
    running = false;
    finish();
  }

  function showStop() {
    const at = job.pos + 1;
    const unsure = job.tried === job.pos;
    const list = node('div', 'border border-slate-200 rounded-xl max-h-64 overflow-y-auto shrink-0');
    job.queue.forEach((it, i) => {
      const [text, color] = i < job.pos ? ['印好了', 'text-emerald-700'] : i === job.pos && unsure ? ['不確定', 'text-amber-800'] : ['還沒印', 'text-slate-600'];
      const row = node('div', `flex items-center gap-2.5 px-3 py-2 text-sm font-bold ${i ? 'border-t border-slate-200' : ''} ${i === job.pos && unsure ? 'bg-amber-50' : ''}`);
      row.append(node('span', 'w-5 text-slate-600', String(i + 1)), node('span', 'flex-1 min-w-0 break-words', `${fullName(it) || it.sku} ${money(it.price)}`), node('span', `shrink-0 ${color}`, text));
      list.append(row);
    });
    openSheet(
      heading(unsure ? `停在第 ${at} 張，共 ${job.queue.length} 張` : `還有 ${job.queue.length - job.pos} 張沒印`,
        `${job.problem && unsure ? `${job.problem}。` : ''}前面印好的不用重印`, '!', '#b45309'),
      list,
      button(PRIMARY, app.isConnected() ? `${unsure ? '處理好了，' : ''}從第 ${at} 張接著印` : `連線標籤機，從第 ${at} 張接著印`, resume),
      unsure && button(SECONDARY, `第 ${at} 張其實有印好，跳過它`, skip),
      button('w-full py-3 font-bold text-sm text-slate-700', '先停在這裡，晚點再印', later)
    );
    const row = list.children[job.pos];
    list.scrollTop = row.offsetTop - list.offsetTop - 60;
  }

  async function resume() {
    if (running) return;
    if (!app.isConnected()) {
      await app.connect();
      if (!app.isConnected()) return;
    }
    if (!running && job) run();
  }

  function skip() {
    if (running || !job) return;
    settle();
    if (job.pos < job.queue.length) showStop();
    else finish();
  }

  // An unfinished batch can be days old: leave out items whose price has changed again or that were removed
  function dropOutdated(live) {
    if (!job || running) return;
    const left = job.queue.slice(job.pos).filter(it => live.has(it.key));
    if (left.length === job.queue.length - job.pos) return;
    const showing = !$('repriceSheet').classList.contains('hidden');
    job.queue = [...job.queue.slice(0, job.pos), ...left];
    if (left.length) saveJob();
    else endJob();
    if (showing) {
      if (job) showStop();
      else closeSheet();
    }
  }

  // Back to the list; what was not printed stays ticked with the copies still missing
  function later() {
    if (running || !job) return;
    const left = job.queue.slice(job.pos);
    endJob();
    const live = new Set(items.filter(it => it.live).map(it => it.key));
    left.forEach(it => { if (live.has(it.key)) picks.set(it.key, (picks.get(it.key) || 0) + 1); });
    closeSheet();
    flush();
  }

  function endJob() {
    job.queue.forEach(it => picks.delete(it.key));
    job = null;
    saveJob();
  }

  function finish() {
    const queue = job.queue;
    endJob();
    const grid = node('div', 'grid grid-cols-2 gap-2 max-h-80 overflow-y-auto shrink-0');
    queue.forEach(it => grid.append(sticker(it)));
    openSheet(
      heading(`${queue.length} 張已送到標籤機`, '換貼時，請把舊標價撕掉', '✓', '#047857'),
      node('div', 'text-sm text-slate-600', '貼紙出來的順序'),
      grid,
      button(PRIMARY, '回到清單', closeSheet)
    );
    render();
    flush();
  }

  // ---- Start ----

  /**
   * hooks: setTab(visible, count), isConnected(), connect(), print(canvas) -> { sent, problem },
   * stickerOptions(), toast(text, ms)
   */
  function init(hooks) {
    app = hooks;
    if (job && !(Array.isArray(job.queue) && job.pos < job.queue.length)) job = null;
    if (!marks || typeof marks !== 'object') marks = {};
    $('repricePrintBtn').addEventListener('click', start);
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
    if (job && !running) showStop();
    load();
  }

  return { init, open, load };
})();
