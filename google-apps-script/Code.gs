/**
 * P15 價格貼紙快印 — Google 試算表後端
 *
 * 安裝方式：在商品試算表中點「擴充功能 → Apps Script」，把這整個檔案貼上，
 * 修改下方 TOKEN，然後「部署 → 新增部署作業 → 網頁應用程式」：
 *   執行身分：我
 *   誰可以存取：所有人
 * 把部署後的 …/exec 網址和 TOKEN 填進 App 的「試算表設定」。
 */

// 自訂一組密碼，App 端要填一樣的。不要用預設值。
const TOKEN = 'change-me';

// 商品資料所在的工作表名稱；留空則使用第一個工作表
const PRODUCT_SHEET = '';

// 上架紀錄工作表（不存在會自動建立）
const LOG_SHEET = '上架紀錄';

// 表頭名稱對照（不分大小寫）
const COLUMNS = {
  sku: ['sku', '貨號', '商品編號', '料號'],
  brand: ['廠牌', '品牌', 'brand'],
  model: ['型號', 'model'],
  code: ['編碼', '條碼', '國際條碼', 'code', 'barcode', 'ean'],
  name: ['品名', '商品名稱', '名稱', 'name'],
  color: ['顏色', '色號', 'color'],
  price: ['價格', '售價', '定價', '單價', 'price'],
  location: ['位置', '儲位', '區域', 'location']
};

function doGet(e) {
  return handle_(e.parameter || {});
}

function doPost(e) {
  let body = {};
  try {
    body = JSON.parse((e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: '資料格式錯誤' });
  }
  return handle_(body);
}

function handle_(p) {
  if (String(p.token || '') !== TOKEN || TOKEN === 'change-me') {
    return json_({ ok: false, error: '密碼錯誤，或 Apps Script 尚未修改 TOKEN' });
  }
  try {
    switch (p.action) {
      case 'ping':
        return json_({ ok: true, count: readTable_().items.length });
      case 'lookup':
        return json_({ ok: true, items: lookup_(String(p.sku || '')) });
      case 'move':
        return json_(move_(String(p.sku || ''), String(p.to || '展示區'), String(p.page || '')));
      default:
        return json_({ ok: false, error: '未知的動作' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function productSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = PRODUCT_SHEET ? ss.getSheetByName(PRODUCT_SHEET) : ss.getSheets()[0];
  if (!sh) throw new Error('找不到工作表：' + PRODUCT_SHEET);
  return sh;
}

function norm_(h) {
  return String(h == null ? '' : h).trim().toLowerCase().replace(/\s+/g, '');
}

function readTable_() {
  const sh = productSheet_();
  const values = sh.getDataRange().getDisplayValues();
  if (values.length < 1) return { sh: sh, cols: {}, items: [] };
  const header = values[0].map(norm_);
  const cols = {};
  Object.keys(COLUMNS).forEach(function (k) {
    const idx = header.findIndex(function (h) { return COLUMNS[k].indexOf(h) >= 0; });
    if (idx >= 0) cols[k] = idx;
  });
  if (cols.sku == null) throw new Error('第一列找不到 SKU 欄位');
  const items = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const it = { _row: r + 1 };
    Object.keys(COLUMNS).forEach(function (k) {
      it[k] = cols[k] != null ? String(row[cols[k]]).trim() : '';
    });
    if (it.sku) items.push(it);
  }
  return { sh: sh, cols: cols, items: items };
}

function strip_(it) {
  const o = {};
  Object.keys(COLUMNS).forEach(function (k) { o[k] = it[k]; });
  return o;
}

function lookup_(q) {
  const needle = q.trim().toUpperCase();
  if (!needle) return [];
  const items = readTable_().items;
  let hits = items.filter(function (it) { return it.sku.toUpperCase() === needle; });
  if (!hits.length) {
    hits = items.filter(function (it) {
      return it.sku.toUpperCase().indexOf(needle) >= 0 || (it.code && it.code.toUpperCase() === needle);
    }).slice(0, 8);
  }
  return hits.map(strip_);
}

function move_(sku, to, page) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const t = readTable_();
    if (t.cols.location == null) throw new Error('試算表沒有「位置」欄位');
    const needle = sku.trim().toUpperCase();
    const it = t.items.find(function (x) { return x.sku.toUpperCase() === needle; });
    if (!it) throw new Error('查無此 SKU：' + sku);
    const from = it.location;
    t.sh.getRange(it._row, t.cols.location + 1).setValue(to);
    it.location = to;

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let log = ss.getSheetByName(LOG_SHEET);
    if (!log) {
      log = ss.insertSheet(LOG_SHEET);
      log.appendRow(['時間', 'SKU', '品名', '顏色', '存貨本頁碼', '原位置', '新位置']);
    }
    log.appendRow([new Date(), it.sku, it.name, it.color, page, from, to]);
    return { ok: true, item: strip_(it) };
  } finally {
    lock.releaseLock();
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
