// Pasted SKU list, opened from the 商品上架 tab: paste the SKUs an AI read from photos of the paper stock book,
// check them against the product data, then print the stickers of every ticked helmet in one go (batch.js).
// The list stays on this device until it is cleared.
const SkuList = (() => {
  const LIST_KEY = 'p15_sku_list_v1';
  const JOB_KEY = 'p15_sku_list_job_v1';
  const PRINTED_KEY = 'p15_sku_printed_v1';
  const PRINTED_DAYS = 60; // after this a helmet counts as new again (restocked), not as printed twice
  const CHECK_MS = 10 * 60 * 1000; // prices older than this are looked up again before printing
  const MAX_COPIES = 20;
  const MAX_ITEMS = 100;
  // The four shapes in use: E059, HS59, AB123, E059A
  const SKU = /^([A-Z]\d{3}[A-Z]?|[A-Z]{2}\d{2,3})$/;

  const { node, button, stepper, save, openSheet, heading, PRIMARY, SECONDARY } = Batch;
  const $ = id => document.getElementById(id);
  let app;
  let batch;
  let phase = 'closed'; // closed | paste | list
  let looking = false;

  // items: { sku, name, color, model, page, mark, price, hold, warn, on, done, tag, qr, n, gotTag, gotQr }
  //   tag, qr: which stickers to print; n: copies of each; gotTag, gotQr: stickers printed so far
  // bad: { code, guess } codes that are not in the product data. checkedAt: when the prices were looked up
  let list = Object.assign({ items: [], bad: [], checkedAt: 0 }, Backend.loadJSON(LIST_KEY, {}));
  // sku -> time of the last print on this device
  let printed = Backend.loadJSON(PRINTED_KEY, {});

  const isEmpty = () => !list.items.length && !list.bad.length;
  const saveList = () => save(LIST_KEY, isEmpty() ? null : list);

  // ---- Reading the pasted text ----

  const HAN = /[\u3400-\u9fff]+/g;

  // Returns { entries: [{ code, words }], repeated, unclear }. words: the name and colour written after a code
  function parse(text) {
    const entries = new Map();
    let repeated = 0;
    let unclear = 0;
    text.normalize('NFKC').toUpperCase().split(/\n/).forEach(line => {
      // The AI's own remark, not a helmet
      if (line.includes('看不清')) { unclear++; return; }
      const name = line.search(HAN);
      const tokens = [...line.matchAll(/[A-Z0-9]+/g)].map(m => ({ code: m[0], end: m.index + m[0].length, first: name < 0 || m.index < name }));
      // After the name, "N802" is part of it, not a second SKU
      let found = tokens.filter(t => SKU.test(t.code) && t.first);
      if (!found.length) found = tokens.filter(t => SKU.test(t.code)).slice(0, 1);
      // Looks like a misread SKU (B0S8, 0059): keep it, so it is shown as not found
      if (!found.length) found = tokens.filter(t => t.first && /^(?=.*\d)[A-Z0-9]{4,5}$/.test(t.code));
      const words = found.length === 1 ? (line.slice(found[0].end).match(HAN) || []).filter(w => !/^展示[架區]?$/.test(w)) : [];
      found.forEach(({ code }) => {
        if (entries.has(code)) repeated++;
        else entries.set(code, { code, words });
      });
    });
    return { entries: [...entries.values()], repeated, unclear };
  }

  // The SKU a misread code probably stands for: a letter, then digits
  function guessFor(code) {
    const digits = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8' };
    const letters = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 6: 'G', 8: 'B' };
    const guess = (letters[code[0]] || code[0]) + Array.from(code.slice(1), c => digits[c] || c).join('');
    return guess !== code && SKU.test(guess) ? guess : '';
  }

  // A word fits when at least half of its characters are in the name and colour: the paper book and the
  // product data are not written exactly alike
  function namesDiffer(words, it) {
    const known = `${it.name || ''}${it.color || ''}`;
    return words.some(w => Array.from(w).filter(c => known.includes(c)).length < w.length / 2);
  }

  // ---- Items ----

  const fullName = it => [it.name, it.color].filter(Boolean).join(' ') || it.sku;
  const total = it => (it.on ? (Number(it.tag) + Number(it.qr)) * it.n : 0);
  const canTag = it => !it.hold && Number(it.price) > 0;
  const canQr = it => !it.hold && Stickers.canQr(it.sku);

  // What the product data says about a SKU
  function facts(hits) {
    const it = hits[0];
    const price = Stickers.normalizePrice(it.price);
    let hold = it.hold || '';
    if (!hold && hits.length > 1) hold = `SKU 重複 ${hits.length} 筆`;
    if (!hold && !Number(price)) hold = '沒有價格';
    return {
      sku: it.sku.trim().toUpperCase(), name: it.name || '', color: it.color || '', model: it.model || '',
      page: it.page || '', mark: it.mark || '', type: it.type || '', brand: it.brand || '', size: it.size || '', price, hold
    };
  }

  function add(entries, found) {
    let already = 0;
    entries.forEach(({ code, words }) => {
      if (list.items.some(it => it.sku === code)) { already++; return; }
      const hits = found.get(code);
      if (!hits) {
        if (list.bad.some(b => b.code === code)) return;
        const guess = guessFor(code);
        const near = guess && found.get(guess);
        list.bad.push({ code, guess: near && !list.items.some(it => it.sku === guess) ? { code: guess, name: fullName(facts(near)) } : null });
        return;
      }
      const it = facts(hits);
      let warn = '';
      if (!it.hold && namesDiffer(words, it)) {
        warn = `貼上的是「${words.join(' ')}」，請核對`;
      } else if (printed[code]) {
        const d = new Date(printed[code]);
        warn = `這支手機 ${d.getMonth() + 1}/${d.getDate()} 印過`;
      }
      list.items.push({ ...it, warn, on: !it.hold && !warn, done: false, tag: canTag(it), qr: canQr(it), n: 1, gotTag: 0, gotQr: 0 });
    });
    return already;
  }

  async function lookUp(codes) {
    const wanted = new Set(codes.flatMap(c => [c, guessFor(c)]).filter(Boolean));
    const res = await Products.findMany([...wanted]);
    app.onFound(res);
    return res.found;
  }

  function failed(e) {
    app.toast('查詢失敗：' + (e.message || '請檢查網路'), 4000);
  }

  // One lookup at a time; everything that starts one is disabled meanwhile
  async function busy(work) {
    if (looking) return undefined;
    looking = true;
    render();
    try {
      return await work();
    } finally {
      looking = false;
      render();
    }
  }

  async function submit() {
    const { entries } = parse($('listText').value);
    if (!entries.length) return;
    if (list.items.length + entries.length > MAX_ITEMS) {
      app.toast(`清單最多 ${MAX_ITEMS} 頂，請分批貼上`, 4000);
      return;
    }
    await busy(async () => {
      try {
        const found = await lookUp(entries.map(e => e.code));
        const wasEmpty = isEmpty();
        const already = add(entries, found);
        // Older items keep the older time, so their prices are looked up again before printing
        if (wasEmpty) list.checkedAt = Date.now();
        saveList();
        $('listText').value = '';
        $('listText').blur();
        phase = 'list';
        window.scrollTo(0, 0);
        if (already) app.toast(`${already} 頂已經在清單裡`);
      } catch (e) {
        failed(e);
      }
    });
  }

  // Replaces a code that was not found with the corrected one
  async function correct(bad, text) {
    const { entries } = parse(text);
    if (entries.length !== 1) {
      app.toast('請輸入一個 SKU，例如 E059');
      return;
    }
    await busy(async () => {
      try {
        const found = await lookUp([entries[0].code]);
        if (!found.has(entries[0].code)) app.toast(`還是找不到 ${entries[0].code}`);
        list.bad.splice(list.bad.indexOf(bad), 1);
        if (add(entries, found)) app.toast(`${entries[0].code} 已經在清單裡`);
        saveList();
      } catch (e) {
        failed(e);
      }
    });
  }

  // The list can be days old. Before printing, bring the prices up to date; when something on it changed,
  // the clerk looks at the list again first. Returns false = do not print now.
  async function refresh() {
    if (Date.now() - list.checkedAt < CHECK_MS) return true;
    return await busy(async () => {
      try {
        const res = await Products.findMany(list.items.map(it => it.sku));
        app.onFound(res);
        let changed = 0;
        list.items.forEach(it => {
          const hits = res.found.get(it.sku);
          const now = hits ? facts(hits) : { hold: '商品資料裡沒有了' };
          if (it.on && (now.hold || now.price !== it.price)) changed++;
          const wasHeld = it.hold;
          Object.assign(it, now);
          if (it.hold) it.on = false;
          else if (wasHeld) Object.assign(it, { tag: canTag(it), qr: canQr(it) });
        });
        list.checkedAt = Date.now();
        saveList();
        const bySku = new Map(list.items.map(it => [it.sku, it]));
        batch.revise(entry => {
          const it = bySku.get(entry.sku);
          if (!it) return entry;
          return it.hold ? null : { ...entry, price: it.price, name: it.name, color: it.color, page: it.page, mark: it.mark, type: it.type, brand: it.brand, size: it.size };
        });
        if (changed) app.toast(`有 ${changed} 頂的資料更新了，請核對後再按一次列印`, 5000);
        return !changed;
      } catch (e) {
        app.toast('查不到最新價格，請檢查網路後再印', 4000);
        return false;
      }
    }) === true;
  }

  // ---- Printing ----

  async function print() {
    if (!app.isConnected()) {
      app.toast('請先點右上角「連線 P15」配對印表機');
      return;
    }
    if (!await refresh()) return;
    // Stickers of one helmet come out together
    batch.start(list.items.filter(it => it.on).flatMap(it => {
      const { sku, name, color, page, mark, type, brand, size, price } = it;
      const one = kind => ({ kind, sku, name, color, page, mark, type, brand, size, price });
      return Array.from({ length: it.n }, () => [it.tag && one('tag'), it.qr && one('qr')]).flat().filter(Boolean);
    }));
  }

  function notePrinted(sku) {
    printed[sku.trim().toUpperCase()] = Date.now();
    save(PRINTED_KEY, printed);
  }

  function countPrinted({ sku, kind }) {
    const it = list.items.find(i => i.sku === sku);
    if (it) it[kind === 'tag' ? 'gotTag' : 'gotQr']++;
    saveList();
    notePrinted(sku);
  }

  function endBatch(queue) {
    queue.forEach(({ sku }) => {
      const it = list.items.find(i => i.sku === sku);
      if (it) Object.assign(it, { on: false, done: it.gotTag + it.gotQr > 0, warn: '' });
    });
    saveList();
    render();
  }

  // What was not printed stays ticked, with only the stickers still missing
  function keepRest(rest) {
    new Set(rest.map(e => e.sku)).forEach(sku => {
      const it = list.items.find(i => i.sku === sku);
      if (!it) return;
      const missing = kind => rest.filter(e => e.sku === sku && e.kind === kind).length;
      const tag = missing('tag');
      const qr = missing('qr');
      Object.assign(it, { on: true, done: false, tag: tag > 0, qr: qr > 0, n: Math.max(tag, qr) });
    });
    saveList();
  }

  // ---- Rendering ----

  function update(it, change) {
    Object.assign(it, change);
    saveList();
    render();
  }

  function toggle(text, on, disabled, onClick) {
    const b = button(`h-11 px-3 rounded-xl border-2 text-base font-bold disabled:opacity-40 ${on ? 'border-blue-600 bg-blue-100 text-blue-900' : 'border-slate-300 bg-white text-slate-600'}`, text, onClick);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = disabled;
    return b;
  }

  function todoRow(it) {
    const row = node('div', `border-t border-slate-200 ${it.on ? 'bg-blue-50' : ''}`);
    const label = node('label', 'flex items-center gap-3 px-4 py-2.5');
    const box = node('input', 'w-7 h-7 accent-blue-600 shrink-0');
    box.type = 'checkbox';
    box.checked = it.on;
    box.disabled = !!it.hold;
    // Unticking a helmet that has stickers already puts it back under 印好了
    box.addEventListener('change', () => update(it, { on: box.checked, done: !box.checked && it.gotTag + it.gotQr > 0 }));
    const text = node('span', 'flex-1 min-w-0');
    text.append(
      node('span', 'block text-base font-bold break-words', fullName(it)),
      node('span', 'block text-xs text-slate-600 break-words', [it.model, Stickers.isRainwear(it) && it.size, it.sku, it.page].filter(Boolean).join('・'))
    );
    if (it.hold) text.append(node('span', 'block text-sm font-bold text-rose-700', `資料待確認（${it.hold}），請通知店長`));
    else if (it.warn) text.append(node('span', 'block text-sm font-bold text-amber-800', it.warn));
    if (it.gotTag + it.gotQr > 0) text.append(node('span', 'block text-sm font-bold text-emerald-700', gotText(it)));
    label.append(box, text);
    if (!it.hold) label.append(node('span', 'shrink-0 text-xl leading-6 font-extrabold', Stickers.formatPrice(it.price)));
    row.append(label);
    if (it.on) {
      const line = node('div', 'flex items-center justify-between gap-1.5 pl-14 pr-4 pb-2.5');
      const kinds = node('div', 'flex gap-1.5');
      // At least one sticker stays chosen; to print none, untick the helmet
      kinds.append(
        toggle('標價', it.tag, !canTag(it), () => { if (it.qr || !it.tag) update(it, { tag: !it.tag }); }),
        toggle('QR', it.qr, !canQr(it), () => { if (it.tag || !it.qr) update(it, { qr: !it.qr }); })
      );
      line.append(kinds, stepper(`${it.n} 份`, it.n, MAX_COPIES, '份', n => update(it, { n })));
      row.append(line);
    }
    return row;
  }

  function gotText(it) {
    return '已印 ' + [it.gotTag && `標價 ${it.gotTag} 張`, it.gotQr && `QR ${it.gotQr} 張`].filter(Boolean).join('、');
  }

  function doneRow(it) {
    const row = node('div', 'border-t border-slate-200 flex items-center gap-3 px-4 py-2');
    const text = node('div', 'flex-1 min-w-0');
    text.append(node('div', 'text-sm font-bold text-slate-700 break-words', fullName(it)), node('div', 'text-sm font-bold text-emerald-700', gotText(it)));
    const again = button('shrink-0 h-11 px-3.5 rounded-xl bg-white border border-slate-300 text-sm font-bold disabled:opacity-40', '再印',
      () => update(it, { done: false, on: true, tag: canTag(it), qr: canQr(it), n: 1 }));
    again.disabled = !!it.hold;
    row.append(text, again);
    return row;
  }

  function badRow(bad) {
    const box = node('div', 'flex flex-col gap-1.5');
    const form = node('form', 'flex gap-2');
    const input = node('input', 'flex-1 min-w-0 h-11 px-3 rounded-xl border border-amber-600 bg-white text-lg font-bold uppercase outline-none focus:border-blue-600');
    input.value = bad.code;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'characters');
    input.setAttribute('aria-label', `改正 ${bad.code}`);
    const again = node('button', 'h-11 px-3.5 rounded-xl bg-slate-900 text-white text-sm font-bold disabled:opacity-50', '再查');
    again.disabled = looking;
    form.addEventListener('submit', e => { e.preventDefault(); correct(bad, input.value); });
    const drop = button('h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-bold', '刪掉', () => {
      list.bad.splice(list.bad.indexOf(bad), 1);
      saveList();
      render();
    });
    form.append(input, again, drop);
    box.append(form);
    if (bad.guess) {
      const yes = button('min-h-11 px-3 py-2 rounded-xl bg-white border border-amber-600 text-sm font-bold text-amber-900 disabled:opacity-50', `是 ${bad.guess.code} ${bad.guess.name} 嗎？點一下加入`, () => correct(bad, bad.guess.code));
      yes.disabled = looking;
      box.append(yes);
    }
    return box;
  }

  function renderPaste() {
    const { entries, repeated, unclear } = parse($('listText').value);
    const notes = [`讀到 ${entries.length} 頂`, repeated && `重複的 ${repeated} 個已略過`, unclear && `看不清楚的 ${unclear} 行沒有放進來`];
    $('listFound').textContent = entries.length || unclear ? notes.filter(Boolean).join('，') : '空格、逗號、換行、大小寫都可以';
    $('listLookBtn').classList.toggle('hidden', !entries.length);
    $('listLookBtn').disabled = looking;
    $('listLookBtn').textContent = looking ? '查詢中…' : `查詢這 ${entries.length} 頂`;
  }

  function renderList() {
    const todo = list.items.filter(it => !it.done);
    const done = list.items.filter(it => it.done);
    const count = todo.reduce((n, it) => n + total(it), 0);
    const left = todo.length + list.bad.length;

    $('listTitle').textContent = left ? `清單 ${left} 頂` : '這批印完了';
    $('listBad').classList.toggle('hidden', !list.bad.length);
    $('listBad').replaceChildren(node('div', 'text-sm font-bold text-amber-900', `找不到 ${list.bad.length} 個編碼，請對照存貨本改正`), ...list.bad.map(badRow));
    $('listAll').classList.toggle('hidden', !todo.some(it => !it.hold));
    $('listRows').replaceChildren(
      ...todo.map(todoRow),
      ...(done.length ? [node('div', 'border-t border-slate-200 px-4 pt-3.5 pb-1.5 text-sm font-bold text-slate-600', `印好了 ${done.length} 頂`)] : []),
      ...done.map(doneRow)
    );
    $('listPrintBtn').classList.toggle('hidden', !count);
    $('listPrintBtn').disabled = looking;
    $('listPrintBtn').textContent = looking ? '查詢中…' : `列印 ${todo.filter(it => it.on).length} 頂，共 ${count} 張`;
    $('listClearBtn').classList.toggle('hidden', !!count);
    $('listClearBtn').textContent = left ? `其餘 ${left} 頂不印，清掉清單` : '清掉清單，貼下一批';
  }

  function render() {
    $('shelfOne').classList.toggle('hidden', phase !== 'closed');
    $('listPaste').classList.toggle('hidden', phase !== 'paste');
    $('listView').classList.toggle('hidden', phase !== 'list');
    const left = list.items.filter(it => !it.done).length + list.bad.length;
    $('listOpenHint').textContent = isEmpty() ? '貼上 AI 讀出的 SKU，勾選後一次印完' : left ? `上次的清單還有 ${left} 頂` : '上次的清單印完了';
    $('listOpenBtn').textContent = isEmpty() ? '貼上 SKU 清單' : '回到清單';
    if (phase === 'paste') renderPaste();
    if (phase === 'list') renderList();
  }

  function show(next) {
    phase = next;
    render();
    window.scrollTo(0, 0);
  }

  function clear() {
    list = { items: [], bad: [], checkedAt: 0 };
    saveList();
    show('paste');
  }

  function askClear() {
    const left = list.items.filter(it => !it.done).length + list.bad.length;
    if (!left) {
      clear();
      return;
    }
    openSheet(
      heading(`其餘 ${left} 頂都不印嗎？`, '清掉後要重新貼上才會出現'),
      button(PRIMARY, '對，清掉清單', () => { batch.close(); clear(); }),
      button(SECONDARY, '再看一次', batch.close)
    );
  }

  // ---- Start ----

  // hooks: like Batch's app, plus stickerOptions(), isActivated() and onFound(result) for the data source notes
  function init(hooks) {
    app = hooks;
    const oldest = Date.now() - PRINTED_DAYS * 24 * 60 * 60 * 1000;
    printed = Object.fromEntries(Object.entries(printed).filter(([, at]) => at > oldest));
    batch = Batch.create({
      key: JOB_KEY,
      app,
      draw: (canvas, e) => (e.kind === 'tag' ? Stickers.drawShelf(canvas, e, app.stickerOptions()) : Stickers.drawQr(canvas, e, app.stickerOptions())),
      title: e => `${fullName(e)}${Stickers.isRainwear(e) && e.size ? ` ${e.size}` : ''} ${e.kind === 'tag' ? '標價' : 'QR'}`,
      group: e => e.sku,
      record: entries => {
        const { sku, name, color, page, mark, price } = entries[0];
        const tag = entries.filter(e => e.kind === 'tag').length;
        return { kind: 'shelf', price: Number(price), sku, name, color, page, mark, tag, qr: entries.length - tag };
      },
      doneHint: '同一頂的貼紙會連在一起出來',
      prepare: refresh,
      onPrinted: countPrinted,
      onEnd: endBatch,
      onLater: keepRest,
      onIdle: () => {},
      onClose: render
    });
    $('listOpenBtn').addEventListener('click', () => {
      if (app.isActivated()) show(isEmpty() ? 'paste' : 'list');
    });
    $('listText').addEventListener('input', renderPaste);
    $('listLookBtn').addEventListener('click', submit);
    $('listPasteBack').addEventListener('click', () => show(isEmpty() ? 'closed' : 'list'));
    $('listBack').addEventListener('click', () => show('closed'));
    $('listMoreBtn').addEventListener('click', () => show('paste'));
    $('listPrintBtn').addEventListener('click', print);
    $('listClearBtn').addEventListener('click', askClear);
    [['listAllBoth', true, true], ['listAllTag', true, false], ['listAllQr', false, true]].forEach(([id, tag, qr]) => {
      $(id).addEventListener('click', () => {
        list.items.filter(it => !it.done && !it.hold).forEach(it => {
          if ((tag && canTag(it)) || (qr && canQr(it))) Object.assign(it, { tag: tag && canTag(it), qr: qr && canQr(it) });
        });
        saveList();
        render();
      });
    });
    render();
  }

  /** The 商品上架 tab was opened: offer to finish a batch that was cut off (app closed, battery empty). */
  function open() {
    if (!batch.hasJob() || batch.isRunning()) return;
    phase = 'list';
    render();
    batch.offerResume();
  }

  return { init, open, notePrinted };
})();
