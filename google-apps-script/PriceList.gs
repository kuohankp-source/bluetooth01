/**
 * P15 價格貼紙快印 — 改價清單。
 *
 * 店長在「改價清單」填 SKU、新價格、生效日，核對後打勾。生效日一到，程式把新價格寫進商品表，
 * 各店在 App 勾選展示架上有的，整批重印標價，結果寫回清單右邊的各店欄位。
 *
 * 與 Code.gs 放在同一個 Apps Script 專案，共用它的 COLUMNS、norm_()、text_()、productSheet_()、isActive_()。
 * 第一次設定：在 Apps Script 上方選 setupPriceList，按「執行」。
 */

const PL_SHEET = '改價清單';
const PL_HEADER = ['SKU', '新價格', '生效日', '確認', '品名', '顏色', '原價', '狀態'];
const PL_COL = { sku: 1, price: 2, date: 3, ok: 4, name: 5, status: 8, store: 9 };
const PL_ROWS = 300;       // 先畫好勾選格的列數；超過時，填到哪一列就補到哪一列
const PL_APPLY_HOUR = 4;   // 每天清晨幾點套用新價格（要早於 Firebase 每日同步的 5 點）
const PL_KEEP_DAYS = 3;    // 處理完的商品在 App 多留幾天，讓店員可以再印或改回
// 填在這裡的店可以看清單和試印，但不列欄位、不記錄處理結果。例如 ['V']
const PL_SKIP_STORES = [];
const PL_LIVE = '已生效';
const PL_TODO = '未處理';
const PL_NONE = '架上沒有';
const PL_REPLACED = '已有新價';

// ---- 設定 ----

/** 建立工作表與觸發器。可以重複執行，不會動到已經填的內容。 */
function setupPriceList() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(PL_SHEET);
  if (!sh) {
    sh = ss.insertSheet(PL_SHEET);
    sh.getRange(1, 1, 1, PL_HEADER.length).setValues([PL_HEADER]).setFontWeight('bold').setBackground('#f1f5f9');
    sh.getRange(1, 1, 1, PL_COL.ok).setBackground('#dbeafe');
    sh.setFrozenRows(1);
    sh.getRange(2, PL_COL.sku, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    sh.getRange(2, PL_COL.date, sh.getMaxRows() - 1, 1).setNumberFormat('yyyy/m/d');
    sh.getRange(2, PL_COL.ok, PL_ROWS, 1).insertCheckboxes();
    sh.setColumnWidth(PL_COL.status, 230);
    const stores = sh.getRange(2, PL_COL.store, sh.getMaxRows() - 1, 10);
    const status = sh.getRange(2, PL_COL.status, sh.getMaxRows() - 1, 1);
    const rule = function () { return SpreadsheetApp.newConditionalFormatRule(); };
    sh.setConditionalFormatRules([
      rule().whenTextEqualTo(PL_TODO).setBackground('#fee2e2').setFontColor('#991b1b').setRanges([stores]).build(),
      rule().whenTextStartsWith('已印').setBackground('#ecfdf5').setFontColor('#065f46').setRanges([stores]).build(),
      rule().whenTextEndsWith('生效').setFontColor('#065f46').setRanges([status]).build(),
      rule().whenTextContains('打勾').setFontColor('#92400e').setRanges([status]).build(),
      rule().whenCellNotEmpty().setFontColor('#b91c1c').setRanges([status]).build()
    ]);
  }
  activeStores_().forEach(function (name) { storeColumn_(sh, name, true); });

  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['dailyPriceList', 'onPriceListEdit'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyPriceList').timeBased().atHour(PL_APPLY_HOUR).everyDays(1).inTimezone(TIME_ZONE).create();
  ScriptApp.newTrigger('onPriceListEdit').forSpreadsheet(ss).onEdit().create();
}

/** 有啟用中裝置的店：用裝置碼啟用的（Devices.gs），加上店面知識系統登記的 */
function activeStores_() {
  const names = [];
  const add = function (name) { if (name && PL_SKIP_STORES.indexOf(name) < 0 && names.indexOf(name) < 0) names.push(name); };
  if (typeof labelDevices_ === 'function') {
    labelDevices_().forEach(function (d) { if (d.hash && !d.off) add(d.store); });
  }
  const sh = SpreadsheetApp.openById(DEVICE_SPREADSHEET_ID).getSheetByName(DEVICE_SHEET);
  const values = sh ? sh.getDataRange().getValues() : [[]];
  const header = values[0].map(function (h) { return String(h).trim(); });
  const cStore = header.indexOf('store'), cActive = header.indexOf('active');
  values.slice(1).forEach(function (v) {
    if (cStore >= 0 && isActive_(v[cActive])) add(text_(v[cStore]));
  });
  return names;
}

/** 補上還沒有欄位的店。讀不到裝置名單時照樣讓改價生效，只用現有的欄位。 */
function addStoreColumns_(sh) {
  try {
    activeStores_().forEach(function (name) { storeColumn_(sh, name, true); });
  } catch (err) {
    console.error(err);
  }
}

// ---- 各店欄位 ----

// 表頭是「二店：剩 9 頂」這樣的公式，冒號前面是店名
function storeColumns_(sh) {
  const n = sh.getLastColumn() - PL_COL.store + 1;
  if (n < 1) return [];
  return sh.getRange(1, PL_COL.store, 1, n).getDisplayValues()[0]
    .map(function (h, i) { return { name: h.split('：')[0].trim(), col: PL_COL.store + i }; })
    .filter(function (s) { return s.name; });
}

function storeColumn_(sh, name, create) {
  const all = storeColumns_(sh);
  const hit = all.filter(function (s) { return s.name === name; })[0];
  if (hit) return hit.col;
  if (!create) return 0;
  const col = all.length ? all[all.length - 1].col + 1 : PL_COL.store;
  if (col > sh.getMaxColumns()) sh.insertColumnAfter(sh.getMaxColumns());
  const letter = sh.getRange(1, col).getA1Notation().replace(/\d+/, '');
  const count = 'COUNTIF(' + letter + '2:' + letter + ',"' + PL_TODO + '")';
  sh.getRange(1, col).setFontWeight('bold').setBackground('#f1f5f9')
    .setFormula('="' + name.replace(/"/g, '""') + '："&IF(' + count + '=0,"完成","剩 "&' + count + '&" 頂")');
  sh.setColumnWidth(col, 170);
  return col;
}

// ---- 讀取 ----

function today_() {
  return Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd');
}

function shortDate_(ymd) {
  return Number(ymd.slice(5, 7)) + '/' + Number(ymd.slice(8, 10));
}

function toYmd_(v) {
  return v instanceof Date && !isNaN(v)
    ? Utilities.formatDate(v, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd') : '';
}

function toPrice_(v) {
  const s = String(v == null ? '' : v).replace(/NT|[$,\s]/gi, '');
  return /^\d+(\.0+)?$/.test(s) ? Number(s) : 0;
}

/** SKU（大寫）→ 商品表裡符合的列。同一個 SKU 有兩列以上時無法判斷要改哪一列。 */
function productIndex_() {
  const sh = productSheet_();
  const values = sh.getDataRange().getDisplayValues();
  const header = values[0].map(norm_);
  const cols = {};
  Object.keys(COLUMNS).forEach(function (k) {
    cols[k] = header.findIndex(function (h) { return COLUMNS[k].indexOf(h) >= 0; });
  });
  if (cols.sku < 0 || cols.price < 0) throw new Error('商品表找不到 SKU 或價格欄位');
  const bySku = {};
  for (let r = 1; r < values.length; r++) {
    const sku = values[r][cols.sku].trim().toUpperCase();
    if (!sku) continue;
    const it = { row: r + 1 };
    Object.keys(cols).forEach(function (k) { it[k] = cols[k] >= 0 ? values[r][cols[k]].trim() : ''; });
    (bySku[sku] = bySku[sku] || []).push(it);
  }
  return { sheet: sh, priceCol: cols.price + 1, bySku: bySku };
}

/**
 * 清單的每一列。生效時的內容記在「狀態」格的附註，附註是判斷是否已生效的依據，
 * 所以之後有人改到儲存格，也能還原，不會讓店員印出沒有生效的價格。
 */
function readList_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, PL_HEADER.length).getValues();
  const notes = sh.getRange(2, PL_COL.status, last - 1, 1).getNotes();
  return values.map(function (v, i) {
    const live = parseNote_(notes[i][0]);
    const row = {
      row: i + 2, live: live, ok: v[3] === true, name: v[4], color: v[5], old: v[6], status: v[7],
      sku: String(v[0]).trim().toUpperCase(), rawPrice: v[1], price: toPrice_(v[1]), rawDate: v[2], date: toYmd_(v[2])
    };
    if (live) { row.sku = live.sku; row.price = live.price; row.date = live.date; row.old = live.old; }
    row.blank = !row.sku && v[1] === '' && v[2] === '';
    return row;
  });
}

function makeNote_(r) {
  return [PL_LIVE, r.sku, r.price, r.date, r.old].join('｜');
}

function parseNote_(note) {
  const p = String(note || '').split('｜');
  return p.length === 5 && p[0] === PL_LIVE ? { sku: p[1], price: Number(p[2]), date: p[3], old: p[4] === '' ? '' : Number(p[4]) } : null;
}

// ---- 核對與生效 ----

/** 填入還沒生效的列的品名、顏色、原價，以及 r.error 或 r.hint。r.fresh = 這次才填寫或打勾，要從嚴核對。 */
function checkRows_(rows, products, today) {
  const open = rows.filter(function (r) { return !r.live && !r.blank; });
  open.forEach(function (r) {
    const found = products.bySku[r.sku] || [];
    const p = found[0];
    const settled = r.ok && !r.fresh;
    const oldBefore = toPrice_(r.old) || '';
    r.product = found.length === 1 ? p : null;
    r.name = p ? text_(p.name) : '';
    r.color = p ? text_(p.color) : '';
    // 同一頂已經排了更早的改價時，原價是那一次的新價格
    const before = open.filter(function (o) { return o !== r && o.ok && o.sku === r.sku && o.date && o.date < r.date && (o.date >= today || !o.fresh); })
      .sort(function (a, b) { return a.date < b.date ? 1 : -1; })[0];
    r.old = before ? before.price : p ? toPrice_(p.price) || '' : '';
    // 打勾後商品表被人先改成新價格：保留打勾時的原價，到生效日照樣通知店員重印
    if (settled && r.old === r.price) r.old = oldBefore;
    r.error = '';
    r.hint = '核對後請打勾';
    if (!r.sku) r.error = '還沒填 SKU';
    else if (!p) r.error = '找不到這個 SKU';
    else if (found.length > 1) r.error = '商品表有 ' + found.length + ' 列相同的 SKU';
    else if (r.rawPrice === '') r.error = '還沒填新價格';
    else if (!r.price) r.error = '新價格要填大於 0 的整數';
    else if (r.rawDate === '') r.error = '還沒填生效日';
    else if (!r.date) r.error = '生效日看不懂，請填像 12/28';
    else if (!settled && r.date < today) r.error = '日期已經過了';
    else if (rows.some(function (o) { return o.row < r.row && !o.live && !o.blank && o.sku === r.sku && o.date === r.date; })) r.error = '同一天重複填了這個 SKU';
    else if (!settled && r.price === r.old) r.error = '和原價一樣';
    else if (r.old && (r.price < r.old / 2 || r.price > r.old * 2)) r.hint = '和原價差很多，確定沒錯再打勾';
  });
}

/** 套用一列：寫進商品表、鎖定清單內容，並把各店設成未處理。 */
function applyRow_(sh, rows, r, products) {
  const now = toPrice_(r.product.price);
  if (now !== r.price) {
    r.old = now || '';
    products.sheet.getRange(r.product.row, products.priceCol).setValue(r.price);
    r.product.price = String(r.price);
  }
  sh.getRange(r.row, PL_COL.status).setNote(makeNote_(r));
  r.live = { sku: r.sku, price: r.price, date: r.date, old: r.old };
  storeColumns_(sh).forEach(function (s) {
    sh.getRange(r.row, s.col).setValue(PL_TODO);
    // 上一次改價還沒處理的，直接換成這一次的價格就好
    rows.forEach(function (o) {
      if (o === r || !o.live || o.sku !== r.sku) return;
      const cell = sh.getRange(o.row, s.col);
      if (cell.getDisplayValue() === PL_TODO) cell.setValue(PL_REPLACED);
    });
  });
}

function statusText_(r) {
  if (r.blank) return '';
  if (r.live) return PL_LIVE;
  if (r.error) return r.ok ? '沒有套用：' + r.error : r.error;
  return r.ok ? shortDate_(r.date) + ' 生效' : r.hint;
}

/**
 * 重新核對整張清單，並套用已到生效日的列。edited 是剛被改到的範圍 { from, to, content }。
 * 回傳 { applied, failed }。呼叫前要先取得鎖。
 */
function refreshList_(sh, edited) {
  const today = today_();
  const products = productIndex_();
  const rows = readList_(sh);
  const touched = function (r) { return !!edited && r.row >= edited.from && r.row <= edited.to; };
  const untick = [];
  rows.forEach(function (r) { r.fresh = touched(r); });
  rows.forEach(function (r) {
    if (r.live && r.fresh) {
      sh.getRange(r.row, 1, 1, 4).setValues([[r.sku, r.price, new Date(r.date + 'T12:00:00+08:00'), true]]);
    } else if (!r.live && r.ok && r.fresh && edited.content) {
      // 打勾之後又改內容，要重新核對
      r.ok = false;
      untick.push(r);
    }
  });
  checkRows_(rows, products, today);
  rows.forEach(function (r) {
    if (!r.live && r.ok && (r.blank || (r.error && r.fresh))) {
      r.ok = false;
      untick.push(r);
    }
  });
  untick.forEach(function (r) { sh.getRange(r.row, PL_COL.ok).setValue(false); });

  const due = rows.filter(function (r) { return !r.live && !r.blank && r.ok && r.date && r.date <= today; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  const applied = [];
  const failed = [];
  // 設定之後才啟用裝置的店，也要看得到「未處理」
  if (due.some(function (r) { return !r.error; })) addStoreColumns_(sh);
  due.forEach(function (r) {
    if (r.error) { failed.push(r); return; }
    applyRow_(sh, rows, r, products);
    applied.push(r);
  });

  if (rows.length) {
    sh.getRange(2, PL_COL.name, rows.length, 4).setValues(rows.map(function (r) {
      return r.blank ? ['', '', '', ''] : [r.name, r.color, r.old, statusText_(r)];
    }));
  }
  return { applied: applied, failed: failed };
}

function withListLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

/** 新價格寫進商品表後，立即同步到 Firebase。「同步狀態」是 setupLabelApp 建立的，沒有就表示還沒啟用同步。 */
function syncAfterApply_(applied) {
  if (!applied.length || typeof syncProducts_ !== 'function') return;
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('同步狀態')) return;
  try {
    syncProducts_(false);
  } catch (err) {
    // syncProducts_ 已經寄信並寫在「同步狀態」。改價本身已完成，不要因此中斷
    console.error(err);
  }
}

// ---- 觸發器 ----

function onPriceListEdit(e) {
  const range = e && e.range;
  if (!range || range.getSheet().getName() !== PL_SHEET || range.getColumn() > PL_COL.ok || range.getLastRow() < 2) return;
  const sh = range.getSheet();
  const from = Math.max(2, range.getRow());
  const to = Math.min(range.getLastRow(), Math.max(from, sh.getLastRow()));
  const r = withListLock_(function () {
    if (to > PL_ROWS + 1) {
      const boxes = sh.getRange(from, PL_COL.ok, to - from + 1, 1);
      if (boxes.getDataValidations().some(function (v) { return !v[0]; })) boxes.insertCheckboxes();
    }
    return refreshList_(sh, { from: from, to: to, content: range.getColumn() < PL_COL.ok });
  });
  syncAfterApply_(r.applied);
}

function dailyPriceList() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PL_SHEET);
  if (!sh) return;
  const r = withListLock_(function () { return refreshList_(sh, null); });
  syncAfterApply_(r.applied);
  if (r.failed.length) {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '有改價沒有生效',
      r.failed.map(function (f) { return f.sku + '：' + f.error; }).join('\n') +
      '\n\n請到「改價清單」修正，再重新打勾。\n' + SpreadsheetApp.getActiveSpreadsheet().getUrl());
  }
}

// ---- App 的讀取與回報 ----

const keyOf_ = function (r) { return [r.date, r.sku, r.price].join('|'); };

/** 這家店要處理的改價，加上還沒到生效日的（只能看）。 */
function priceListFor_(device) {
  const store = text_(device.store);
  const empty = { ok: true, store: store, items: [] };
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PL_SHEET);
  if (!sh) return empty;
  const today = today_();
  let rows = readList_(sh);
  // 清晨的觸發器沒跑到時，第一個打開 App 的裝置會補做
  if (rows.some(function (r) { return !r.live && r.ok && r.date && r.date <= today && String(r.status).indexOf('沒有套用') !== 0; })) {
    const r = withListLock_(function () { return refreshList_(sh, null); });
    syncAfterApply_(r.applied);
    rows = readList_(sh);
  }
  const col = storeColumn_(sh, store, false);
  const cells = col && rows.length ? sh.getRange(2, col, rows.length, 1).getDisplayValues() : [];
  const keepFrom = Utilities.formatDate(new Date(Date.now() - PL_KEEP_DAYS * 86400000), TIME_ZONE, 'yyyy-MM-dd');
  // 同一頂只留最新一次的價格。當天填錯價格時，會在下面另加一列更正
  const newest = {};
  rows.forEach(function (r) {
    if (r.live && (!newest[r.sku] || newest[r.sku].date <= r.date)) newest[r.sku] = r;
  });
  const picked = rows.filter(function (r, i) {
    if (!r.live) return !r.blank && r.ok && r.date > today && String(r.status).indexOf('沒有套用') !== 0;
    const text = cells[i] ? cells[i][0] : '';
    r.printed = Number((/^已印 (\d+) 張/.exec(text) || [])[1]) || 0;
    r.state = r.printed ? 'printed' : text === PL_NONE ? 'none' : 'todo';
    return newest[r.sku] === r && text !== PL_REPLACED && (r.state === 'todo' || r.date >= keepFrom);
  });
  if (!picked.length) return empty;
  const products = productIndex_().bySku;
  return {
    ok: true, store: store,
    items: picked.map(function (r) {
      const p = (products[r.sku] || [{}])[0];
      return {
        key: keyOf_(r), sku: r.sku, name: String(r.name), color: String(r.color), model: p.model || '', page: p.page || '', mark: p.mark || '',
        type: p.type || '', brand: p.brand || '', size: p.size || '',
        old: r.old === '' ? '' : String(r.old), price: String(r.price), date: r.date, live: !!r.live, state: r.state || 'todo', printed: r.printed || 0
      };
    })
  };
}

/** 回報處理結果 [{ key, state: printed / none / todo, printed: 累計張數, ago }]。重送同一筆不會重複計算。 */
function markPriceList_(device, marks) {
  const store = text_(device.store);
  if (!store) throw new Error('這台裝置沒有設定店別');
  if (PL_SKIP_STORES.indexOf(store) >= 0) return { ok: true };
  const list = (Array.isArray(marks) ? marks : []).slice(0, 200).filter(function (m) { return m && m.key; });
  if (!list.length) return { ok: true };
  return withListLock_(function () {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PL_SHEET);
    if (!sh) return { ok: true };
    const col = storeColumn_(sh, store, true);
    const byKey = {};
    readList_(sh).forEach(function (r) { if (r.live) byKey[keyOf_(r)] = r; });
    list.forEach(function (m) {
      const r = byKey[m.key];
      if (!r) return; // 店長已經刪掉這一列
      const time = Utilities.formatDate(new Date(Date.now() - Math.max(0, Number(m.ago) || 0)), TIME_ZONE, 'M/d HH:mm');
      const n = count_(m.printed);
      sh.getRange(r.row, col).setValue(m.state === 'printed' && n ? '已印 ' + n + ' 張 ' + time : m.state === 'none' ? PL_NONE : PL_TODO);
    });
    return { ok: true };
  });
}
