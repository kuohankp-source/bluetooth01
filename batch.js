// Batch printing shared by the 改價 tab (reprice.js) and the pasted SKU list (sku-list.js): one sticker at a
// time, with a sheet for progress, for where it stopped and for the result. The batch is saved on this device
// after every sticker, so it can go on after the paper runs out, the printer disconnects or the app is closed.
const Batch = (() => {
  const $ = id => document.getElementById(id);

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
  function save(key, value) {
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch (e) {}
  }

  // "−  2  +" for the number of copies
  function stepper(text, n, max, unit, change) {
    const step = (sign, name, value) => {
      const b = button('w-11 h-11 text-xl font-bold text-slate-900', sign, () => change(Math.min(max, Math.max(1, value))));
      b.setAttribute('aria-label', name + unit + '數');
      return b;
    };
    const box = node('div', 'flex items-center bg-white border border-slate-300 rounded-xl');
    box.append(step('−', '減少', n - 1), node('span', 'min-w-8 text-center text-base font-extrabold whitespace-nowrap', text), step('+', '增加', n + 1));
    return box;
  }

  // ---- Sheet over the page ----

  const PRIMARY = 'w-full py-3.5 rounded-xl bg-slate-900 text-white font-bold text-base active:scale-[0.99] transition';
  const SECONDARY = 'w-full py-3 rounded-xl bg-white border border-slate-300 font-bold text-base active:scale-[0.99] transition';

  let stopped = null; // the job whose stop sheet is open
  function openSheet(...parts) {
    stopped = null;
    $('batchSheetBody').replaceChildren(...parts.filter(Boolean));
    $('batchSheet').classList.remove('hidden');
  }
  function closeSheet() {
    stopped = null;
    $('batchSheet').classList.add('hidden');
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
    t.id = 'batchSheetTitle';
    text.append(t);
    if (sub) text.append(node('div', 'text-sm text-slate-600', sub));
    h.append(text);
    return h;
  }

  /**
   * One kind of batch. A queue entry is a plain object, one per sticker.
   *   key         localStorage key of the unfinished batch
   *   app         isConnected(), connect(), print(canvas) -> { sent, problem }, toast(text, ms)
   *   draw(canvas, entry), title(entry)
   *   group(entry), record(entries)   neighbours of the same group share one print log record
   *   doneHint    line under "N 張已送到標籤機"
   *   prepare()   optional, async: called before going on with a batch; false = not now
   *   onPrinted(entry), onEnd(queue)
   *   onLater(rest)  the clerk stopped here; called after onEnd
   *   onIdle()    printing stopped or finished
   *   onClose()   the sheet was closed
   */
  function create(opts) {
    const { app } = opts;
    // { queue, pos: index of the sticker to print next, tried: index of the last one sent to the printer,
    //   counted: index of the last one in the print log, log: record not written yet, problem }.
    // tried === pos: that sticker may be out already
    let job = Backend.loadJSON(opts.key, null);
    let running = false;
    let preparing = false;
    if (job && !(Array.isArray(job.queue) && job.pos < job.queue.length)) job = null;

    const saveJob = () => save(opts.key, job);

    function log(entry, again) {
      if (job.log && (job.log.again !== again || opts.group(job.log.entries[0]) !== opts.group(entry))) writeLog('');
      // The id is fixed here, so the sheet can drop a record that is sent twice
      job.log = job.log || { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, again, entries: [] };
      job.log.entries.push(entry);
      job.counted = job.pos;
    }
    function writeLog(note) {
      if (!job.log) return;
      const { id, again, entries } = job.log;
      if (!PrintLog.add({ id, ...opts.record(entries), reprint: again, note })) app.toast('紀錄沒有存到，請告訴店長', 4000);
      job.log = null;
    }

    function close() {
      closeSheet();
      opts.onClose();
    }

    function sticker(entry) {
      const box = node('span', 'block border border-slate-300 rounded-lg overflow-hidden');
      const c = node('canvas', 'w-full h-auto block');
      c.width = 240;
      c.height = 96;
      opts.draw(c, entry);
      box.append(c);
      return box;
    }

    function start(queue) {
      if (running || job || !queue.length) return;
      if (!app.isConnected()) {
        app.toast('請先點右上角「連線 P15」配對印表機');
        return;
      }
      job = { queue, pos: 0, tried: -1, counted: -1, log: null, problem: '' };
      run();
    }

    // One sticker is out: count it and remember where to go on from
    function settle() {
      opts.onPrinted(job.queue[job.pos]);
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
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 96;

      while (job.pos < job.queue.length) {
        const entry = job.queue[job.pos];
        const again = job.tried === job.pos;
        job.tried = job.pos;
        saveJob();
        showProgress();
        opts.draw(canvas, entry);
        const result = await app.print(canvas);
        if (result.sent) log(entry, again);
        if (result.problem) {
          job.problem = result.problem;
          writeLog(result.problem);
          saveJob();
          running = false;
          showStop();
          opts.onIdle();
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
      job.queue.forEach((entry, i) => {
        const [text, color] = i < job.pos ? ['印好了', 'text-emerald-700'] : i === job.pos && unsure ? ['不確定', 'text-amber-800'] : ['還沒印', 'text-slate-600'];
        const row = node('div', `flex items-center gap-2.5 px-3 py-2 text-sm font-bold ${i ? 'border-t border-slate-200' : ''} ${i === job.pos && unsure ? 'bg-amber-50' : ''}`);
        row.append(node('span', 'w-5 text-slate-600', String(i + 1)), node('span', 'flex-1 min-w-0 break-words', opts.title(entry)), node('span', `shrink-0 ${color}`, text));
        list.append(row);
      });
      const feed = node('button', `${SECONDARY} disabled:opacity-50`, '剛重裝過紙，先走紙');
      feed.type = 'button';
      feed.dataset.feed = ''; // handled in index.html, like every 走紙 button
      openSheet(
        heading(unsure ? `停在第 ${at} 張，共 ${job.queue.length} 張` : `還有 ${job.queue.length - job.pos} 張沒印`,
          `${job.problem && unsure ? `${job.problem}。` : ''}前面印好的不用重印`, '!', '#b45309'),
        list,
        app.isConnected() && feed,
        button(PRIMARY, app.isConnected() ? `${unsure ? '處理好了，' : ''}從第 ${at} 張接著印` : `連線標籤機，從第 ${at} 張接著印`, resume),
        unsure && button(SECONDARY, `第 ${at} 張其實有印好，跳過它`, skip),
        button('w-full py-3 font-bold text-sm text-slate-700', '先停在這裡，晚點再印', later)
      );
      stopped = job;
      const row = list.children[job.pos];
      list.scrollTop = row.offsetTop - list.offsetTop - 60;
    }

    async function resume() {
      if (running || preparing) return;
      if (!app.isConnected()) {
        await app.connect();
        if (!app.isConnected()) return;
      }
      if (opts.prepare) {
        preparing = true;
        try {
          if (!await opts.prepare()) return;
        } finally {
          preparing = false;
        }
      }
      if (!running && job) run();
    }

    function skip() {
      if (running || preparing || !job) return;
      // Printed, but the app was closed or the printer disconnected before it could be logged
      if (job.counted !== job.pos) {
        log(job.queue[job.pos], false);
        writeLog('店員確認有印出');
      }
      settle();
      if (job.pos < job.queue.length) showStop();
      else finish();
    }

    function later() {
      if (running || preparing || !job) return;
      const rest = job.queue.slice(job.pos);
      end();
      opts.onLater(rest);
      close();
      opts.onIdle();
    }

    function end() {
      const { queue } = job;
      job = null;
      saveJob();
      opts.onEnd(queue);
    }

    function finish() {
      const { queue } = job;
      end();
      const grid = node('div', 'grid grid-cols-2 auto-rows-max gap-2 max-h-80 overflow-y-auto shrink-0');
      queue.forEach(entry => grid.append(sticker(entry)));
      openSheet(
        heading(`${queue.length} 張已送到標籤機`, opts.doneHint, '✓', '#047857'),
        node('div', 'text-sm text-slate-600', '貼紙出來的順序'),
        grid,
        button(PRIMARY, '回到清單', close)
      );
      opts.onIdle();
    }

    // Changes what is still to print: change(entry) returns the entry to print, or null to leave it out
    function revise(change) {
      if (!job || running) return;
      const before = job.queue.slice(job.pos);
      const after = before.map(change);
      if (after.every((entry, i) => entry === before[i])) return;
      const showing = stopped === job;
      const rest = after.filter(Boolean);
      // The sticker that may be out already is gone from the queue, so the next one has not been tried
      if (!after[0]) job.tried = job.counted = -1;
      job.queue = [...job.queue.slice(0, job.pos), ...rest];
      if (rest.length) {
        saveJob();
        if (showing) showStop();
      } else {
        end();
        if (showing) close();
      }
    }

    // The app was closed in the middle of a batch: what was printed until then still goes into the log
    if (job && job.log) {
      writeLog('');
      saveJob();
    }

    return { start, revise, close, sticker, hasJob: () => !!job, isRunning: () => running, offerResume: () => { if (job && !running) showStop(); } };
  }

  return { create, node, button, stepper, save, openSheet, heading, PRIMARY, SECONDARY };
})();
