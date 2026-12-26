/**
 * P15 價格貼紙快印 — 商品查詢與列印紀錄後端（Google Apps Script）
 *
 * 可以使用的裝置有兩種：用一次性裝置碼啟用的（Devices.gs），以及在「店面知識系統」登記過、
 * token 有效且 active 為 TRUE 的。
 *
 * 已經部署過、只是更新程式：貼上整個檔案並儲存，然後「部署 → 管理部署作業 → 編輯（鉛筆）→
 * 版本選『新版本』→ 部署」。不要按「新增部署作業」，網址會變。
 *
 * 第一次安裝：在商品試算表中點「擴充功能 → Apps Script」，把這整個檔案貼上，
 * 然後「部署 → 新增部署作業 → 網頁應用程式」：
 *   執行身分：我
 *   誰可以存取：所有人
 * 第一次部署時 Google 會要求授權讀取試算表，請允許。
 * 把部署後的 …/exec 網址填進 backend.js 的 SHEET_API。
 */

// 店面知識系統試算表 ID 與裝置工作表名稱
const DEVICE_SPREADSHEET_ID = '1n-mmjrAKAPaqDUJbyx-R-F1glmZSWTUciqeU0jmkL0A';
const DEVICE_SHEET = 'devices';

// 商品資料所在的工作表名稱（A01店面標籤列印 的「商品」）；留空則使用第一個工作表
const PRODUCT_SHEET = '商品';

// 常用耳邊清單（App 的「常用耳邊清單」分頁），第一列是表頭
const EAR_SHEET = '常用耳邊';
const EAR_COLUMNS = {
  page: ['頁碼', '存貨本頁碼'],
  brand: ['廠牌', '品牌'],
  model: ['適用帽款', '帽款'],
  sku: ['編碼', 'sku'],
  size: ['尺寸'],
  price: ['價格', '售價']
};

// 列印紀錄工作表；第一次收到紀錄時自動建立
const LOG_SHEET = '列印紀錄';
const LOG_HEADER = ['列印時間', '店', '裝置', '貼紙', 'SKU', '品名', '顏色', '價格', '標價張數', 'QR張數',
  '重印', '存貨本頁碼', '標記', '備註', '收到時間', '紀錄編號'];
const TIME_ZONE = 'Asia/Taipei';
const LOG_READ_LIMIT = 5000; // 查詢時最多往回讀幾列

// 商品表頭名稱對照（不分大小寫）
const COLUMNS = {
  sku: ['sku', '貨號', '商品編號', '料號'],
  brand: ['廠牌', '品牌', 'brand'],
  model: ['型號', 'model'],
  name: ['品名', '商品名稱', '名稱', 'name'],
  color: ['顏色', '色號', 'color'],
  size: ['尺寸', 'size'],
  price: ['價格', '售價', '定價', '單價', 'price'],
  page: ['存貨本頁碼', '紙本存貨本頁碼', '頁碼'],
  mark: ['標記', '內部標記'],
  type: ['種類碼']
};

function doGet(e) {
  return handle_(e.parameter || {});
}

function doPost(e) {
  let body = {};
  try {
    body = JSON.parse((e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }
  return handle_(body);
}

function handle_(p) {
  try {
    if (p.action === 'activate') return json_(activateDevice_(p.code, p.secret)); // Devices.gs
    const device = verifyDevice_(String(p.deviceToken || ''));
    if (!device) return json_({ ok: false, error: 'device_invalid' });
    switch (p.action) {
      case 'ping':
        return json_({ ok: true, device: device, count: readProducts_().length });
      case 'lookup':
        return json_({ ok: true, items: lookup_(String(p.sku || '')) });
      case 'firebase': // Firebase.gs
        return json_(firebaseLogin_(String(p.deviceToken), device));
      case 'ears':
        return json_({ ok: true, items: earList_() });
      case 'log':
        return json_({ ok: true, saved: appendLog_(device, p.records) });
      case 'logs':
        return json_(readLog_(Number(p.days) || 0));
      case 'prices': // PriceList.gs
        return json_(priceListFor_(device));
      case 'pricemark':
        return json_(markPriceList_(device, p.marks));
      default:
        return json_({ ok: false, error: 'unknown_action' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

// ---- 裝置驗證 ----

function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function isActive_(v) {
  return v === true || String(v).trim().toUpperCase() === 'TRUE';
}

/** 回傳 { label, store }；token 無效或裝置停用則回傳 null。結果快取 60 秒。 */
function verifyDevice_(token) {
  if (!token || token.length < 8) return null;
  const cache = CacheService.getScriptCache();
  const cacheKey = 'dev_' + sha256Hex_(token);
  const hit = cache.get(cacheKey);
  if (hit) return hit === '-' ? null : JSON.parse(hit);

  // 用一次性裝置碼啟用的裝置（Devices.gs）
  const own = findLabelDevice_(sha256Hex_(token));
  if (own) {
    const device = { label: own.label, store: own.store };
    cache.put(cacheKey, JSON.stringify(device), 60);
    return device;
  }

  const sh = SpreadsheetApp.openById(DEVICE_SPREADSHEET_ID).getSheetByName(DEVICE_SHEET);
  if (!sh) throw new Error('找不到裝置工作表：' + DEVICE_SHEET);
  const values = sh.getDataRange().getValues();
  const header = values[0].map(function (h) { return String(h).trim(); });
  const col = function (name) { return header.indexOf(name); };
  const cToken = col('token'), cActive = col('active'), cLabel = col('label'), cStore = col('store');
  if (cToken < 0 || cActive < 0) throw new Error('devices 工作表缺少 token 或 active 欄位');

  // 知識系統可能存明碼或 SHA-256 雜湊，兩種都比對
  const hashed = sha256Hex_(token);
  let found = null;
  for (let r = 1; r < values.length; r++) {
    const stored = String(values[r][cToken]).trim();
    if (!stored) continue;
    if ((stored === token || stored.toLowerCase() === hashed) && isActive_(values[r][cActive])) {
      found = {
        label: cLabel >= 0 ? String(values[r][cLabel]) : '',
        store: cStore >= 0 ? String(values[r][cStore]) : ''
      };
      break;
    }
  }
  cache.put(cacheKey, found ? JSON.stringify(found) : '-', 60);
  return found;
}

// ---- 商品查詢（唯讀）----

function productSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = PRODUCT_SHEET ? ss.getSheetByName(PRODUCT_SHEET) : ss.getSheets()[0];
  if (!sh) throw new Error('找不到工作表：' + PRODUCT_SHEET);
  return sh;
}

function norm_(h) {
  return String(h == null ? '' : h).trim().toLowerCase().replace(/\s+/g, '');
}

function readProducts_() {
  const values = productSheet_().getDataRange().getDisplayValues();
  if (values.length < 1) return [];
  const header = values[0].map(norm_);
  const cols = {};
  Object.keys(COLUMNS).forEach(function (k) {
    const idx = header.findIndex(function (h) { return COLUMNS[k].indexOf(h) >= 0; });
    if (idx >= 0) cols[k] = idx;
  });
  if (cols.sku == null) throw new Error('第一列找不到 SKU 欄位');
  const items = [];
  for (let r = 1; r < values.length; r++) {
    const it = {};
    Object.keys(COLUMNS).forEach(function (k) {
      it[k] = cols[k] != null ? String(values[r][cols[k]]).trim() : '';
    });
    if (it.sku) items.push(it);
  }
  return items;
}

function lookup_(q) {
  const needle = q.trim().toUpperCase();
  if (!needle) return [];
  const items = readProducts_();
  let hits = items.filter(function (it) { return it.sku.toUpperCase() === needle; });
  if (!hits.length) {
    hits = items.filter(function (it) {
      return it.sku.toUpperCase().indexOf(needle) >= 0;
    }).slice(0, 8);
  }
  return hits;
}

// ---- 常用耳邊清單（唯讀）----

function earList_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(EAR_SHEET);
  if (!sh) throw new Error('找不到「' + EAR_SHEET + '」工作表');
  const values = sh.getDataRange().getDisplayValues();
  const header = values[0].map(norm_);
  const cols = {};
  Object.keys(EAR_COLUMNS).forEach(function (k) {
    cols[k] = header.findIndex(function (h) { return EAR_COLUMNS[k].indexOf(h) >= 0; });
  });
  ['brand', 'model', 'size', 'price'].forEach(function (k) {
    if (cols[k] < 0) throw new Error('「' + EAR_SHEET + '」第一列找不到「' + EAR_COLUMNS[k][0] + '」');
  });
  return values.slice(1).map(function (v) {
    const it = {};
    Object.keys(cols).forEach(function (k) { it[k] = cols[k] >= 0 ? v[cols[k]].trim() : ''; });
    return it;
  }).filter(function (it) { return it.model || it.sku; });
}

// ---- 列印紀錄 ----

function text_(v, max) {
  // 開頭的 = 或 + 會被試算表當成公式
  return String(v == null ? '' : v).trim().replace(/^[=+]+/, '').slice(0, max || 60);
}

function count_(v) {
  return Math.min(999, Math.max(0, Math.floor(Number(v) || 0)));
}

function stickerKind_(r) {
  if (r.kind === 'price') return '手動標價';
  if (r.kind === 'reprice') return '改價標價';
  if (r.kind === 'ear') return '常用耳邊';
  if (count_(r.tag) && count_(r.qr)) return '標價＋QR';
  return count_(r.qr) ? '只有 QR' : '只有標價';
}

function logSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(LOG_SHEET);
  if (!sh) {
    sh = ss.insertSheet(LOG_SHEET);
    sh.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER]);
    sh.setFrozenRows(1);
  }
  return sh;
}

/**
 * 寫入一批紀錄，回傳已存好的紀錄編號，App 收到後才會刪掉裝置上的暫存。
 * 店和裝置以伺服器核對 token 的結果為準。列印時間用「幾毫秒前印的」回推，不受裝置時鐘不準影響。
 */
function appendLog_(device, records) {
  const list = (Array.isArray(records) ? records : []).slice(0, 100).filter(function (r) { return r && r.id; });
  if (!list.length) return [];
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = logSheet_();
    const last = sh.getLastRow();
    const idCol = LOG_HEADER.length;
    const seen = {};
    // 回應在半路遺失時 App 會重送，用紀錄編號擋掉重複
    const recent = Math.min(last - 1, LOG_READ_LIMIT);
    if (recent > 0) {
      sh.getRange(last - recent + 1, idCol, recent, 1).getDisplayValues().forEach(function (v) { seen[v[0]] = true; });
    }
    const now = Date.now();
    const time = function (ms) { return Utilities.formatDate(new Date(ms), TIME_ZONE, 'yyyy-MM-dd HH:mm:ss'); };
    const rows = [];
    list.forEach(function (r) {
      const id = text_(r.id);
      if (seen[id]) return;
      seen[id] = true;
      rows.push([
        time(now - Math.max(0, Number(r.ago) || 0)), text_(device.store), text_(device.label), stickerKind_(r),
        text_(r.sku), text_(r.name, 120), text_(r.color), Math.max(0, Math.round(Number(r.price) || 0)),
        count_(r.tag), count_(r.qr), r.reprint ? '重印' : '', text_(r.page), text_(r.mark), text_(r.note), time(now), id
      ]);
    });
    if (rows.length) {
      const range = sh.getRange(last + 1, 1, rows.length, LOG_HEADER.length);
      // 先設成純文字，避免 SKU 或時間被試算表自動轉換；價格和張數維持數字
      range.setNumberFormat('@');
      sh.getRange(last + 1, 8, rows.length, 3).setNumberFormat('0');
      range.setValues(rows);
    }
    return list.map(function (r) { return r.id; });
  } finally {
    lock.releaseLock();
  }
}

/** 最近 days 天（含今天，0 = 全部）的紀錄，新的在前；prices 是這些 SKU 在商品表的現價，goods 是重畫貼紙要用的資料。 */
function readLog_(days) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LOG_SHEET);
  const total = sh ? sh.getLastRow() - 1 : 0;
  if (total < 1) return { ok: true, rows: [], prices: {}, goods: {}, truncated: false };
  const n = Math.min(total, LOG_READ_LIMIT);
  const values = sh.getRange(total + 2 - n, 1, n, LOG_HEADER.length).getDisplayValues();
  const from = days > 0
    ? Utilities.formatDate(new Date(Date.now() - (days - 1) * 86400000), TIME_ZONE, 'yyyy-MM-dd') : '';
  const wanted = {};
  const rows = values.filter(function (v) { return v[0] >= from; }).map(function (v) {
    if (v[4]) wanted[v[4]] = true;
    return {
      at: v[0], store: v[1], device: v[2], kind: v[3], sku: v[4], name: v[5], color: v[6], price: v[7],
      tag: Number(v[8]) || 0, qr: Number(v[9]) || 0, reprint: !!v[10], page: v[11], mark: v[12], note: v[13],
      received: v[14], id: v[15]
    };
  });
  // 斷網補傳的紀錄會晚寫入，所以依列印時間排序
  rows.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  const prices = {}, goods = {};
  readProducts_().forEach(function (it) {
    if (!wanted[it.sku]) return;
    prices[it.sku] = it.price;
    goods[it.sku] = { type: it.type, brand: it.brand, size: it.size };
  });
  return { ok: true, rows: rows, prices: prices, goods: goods, truncated: total > n && values[0][0] >= from };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
