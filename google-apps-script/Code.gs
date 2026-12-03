/**
 * P15 價格貼紙快印 — 商品查詢後端（Google Apps Script）
 *
 * 裝置驗證沿用「店面知識系統」的 devices 工作表：
 * 只有在知識系統登記過、token 有效且 active 為 TRUE 的店內裝置可以查詢。
 *
 * 安裝方式：在商品試算表中點「擴充功能 → Apps Script」，把這整個檔案貼上，
 * 然後「部署 → 新增部署作業 → 網頁應用程式」：
 *   執行身分：我
 *   誰可以存取：所有人
 * 第一次部署時 Google 會要求授權讀取試算表，請允許。
 * 把部署後的 …/exec 網址填進 App 的「連線設定」（或 index.html 的 DEFAULT_SHEET_API）。
 */

// 店面知識系統試算表 ID 與裝置工作表名稱
const DEVICE_SPREADSHEET_ID = '1n-mmjrAKAPaqDUJbyx-R-F1glmZSWTUciqeU0jmkL0A';
const DEVICE_SHEET = 'devices';

// 商品資料所在的工作表名稱；留空則使用這份試算表的第一個工作表
const PRODUCT_SHEET = '';

// 商品表頭名稱對照（不分大小寫）
const COLUMNS = {
  sku: ['sku', '貨號', '商品編號', '料號'],
  brand: ['廠牌', '品牌', 'brand'],
  model: ['型號', 'model'],
  code: ['編碼', '條碼', '國際條碼', 'code', 'barcode', 'ean'],
  name: ['品名', '商品名稱', '名稱', 'name'],
  color: ['顏色', '色號', 'color'],
  price: ['價格', '售價', '定價', '單價', 'price']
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
    const device = verifyDevice_(String(p.deviceToken || ''));
    if (!device) return json_({ ok: false, error: 'device_invalid' });
    switch (p.action) {
      case 'ping':
        return json_({ ok: true, device: device, count: readProducts_().length });
      case 'lookup':
        return json_({ ok: true, items: lookup_(String(p.sku || '')) });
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
      return it.sku.toUpperCase().indexOf(needle) >= 0 || (it.code && it.code.toUpperCase() === needle);
    }).slice(0, 8);
  }
  return hits;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
