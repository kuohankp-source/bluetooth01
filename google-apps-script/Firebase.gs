/**
 * P15 價格貼紙快印 — 把商品表同步到 Firebase（Firestore），並發給店內裝置讀取的資格。
 *
 * 與 Code.gs 放在同一個 Apps Script 專案，共用它的 readProducts_()、verifyDevice_()、sha256Hex_()。
 * 第一次設定：重新整理試算表，選單「標籤機 → Firebase 設定」。完整步驟見 docs/FIREBASE.md。
 *
 * 服務帳戶金鑰存在設定者自己的 UserProperties，不寫在程式裡，其他試算表編輯者的設定也讀不到。
 * 所以每日同步、立即同步和 App 登入都以設定者的身分執行。
 */

const FB_CATALOG = 'label_catalog';   // 商品：meta 和 p00～p15，每份裝一部分商品
const FB_DEVICES = 'label_devices';   // 可以讀取的裝置
const FB_PACKS = 16;
const FB_SYNC_SHEET = '同步狀態';
const FB_SYNC_HOUR = 5;               // 每天清晨幾點自動同步（台灣時間）
const FB_MAX_DELETE_RATIO = 0.05;     // 一次少掉超過這個比例就停下來，等人確認
const FB_DB = '(default)';
const FB_API = 'https://firestore.googleapis.com/v1/';
const FB_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FB_CUSTOM_TOKEN_AUD = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';

// ---- 選單與設定 ----

function onOpen() {
  SpreadsheetApp.getUi().createMenu('標籤機')
    .addItem('Firebase 設定', 'showFirebaseSetup')
    .addToUi();
}

function showFirebaseSetup() {
  const html = HtmlService.createHtmlOutput(
    '<style>body{font:14px sans-serif}textarea,input{width:100%;box-sizing:border-box;margin:4px 0 12px}</style>' +
    '<label>服務帳戶金鑰（整個 JSON 檔的內容）<textarea id="k" rows="8"></textarea></label>' +
    '<label>網路 API 金鑰<input id="a"></label>' +
    '<button id="b">儲存並開始同步</button><p id="m"></p>' +
    '<script>var b=document.getElementById("b"),m=document.getElementById("m");b.onclick=function(){' +
    'b.disabled=true;m.textContent="設定中，第一次約需一分鐘…";' +
    'google.script.run.withSuccessHandler(function(t){m.textContent=t;document.getElementById("k").value="";})' +
    '.withFailureHandler(function(e){m.textContent="失敗："+e.message;b.disabled=false;})' +
    '.saveFirebaseSetup(document.getElementById("k").value,document.getElementById("a").value);};</script>'
  ).setWidth(480).setHeight(360);
  SpreadsheetApp.getUi().showModalDialog(html, 'Firebase 設定');
}

function saveFirebaseSetup(keyJson, apiKey) {
  let key;
  try { key = JSON.parse(keyJson); } catch (err) { throw new Error('金鑰內容不完整，請貼上整個 JSON 檔'); }
  if (!key.project_id || !key.client_email || !key.private_key) throw new Error('這不是服務帳戶金鑰');
  if (!String(apiKey || '').trim()) throw new Error('請填網路 API 金鑰');
  PropertiesService.getUserProperties().setProperty('FIREBASE', JSON.stringify({
    projectId: key.project_id, email: key.client_email, privateKey: key.private_key, apiKey: String(apiKey).trim()
  }));
  CacheService.getUserCache().remove('fb_access');
  syncSheet_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['dailyFirebaseSync', 'onFirebaseEdit'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyFirebaseSync').timeBased().atHour(FB_SYNC_HOUR).everyDays(1).inTimezone(TIME_ZONE).create();
  ScriptApp.newTrigger('onFirebaseEdit').forSpreadsheet(ss).onEdit().create();
  const r = syncProducts_(false);
  return '完成，已同步 ' + r.count + ' 筆商品。可以關閉這個視窗。';
}

function fbConfig_() {
  const raw = PropertiesService.getUserProperties().getProperty('FIREBASE');
  if (!raw) throw new Error('firebase_not_configured');
  return JSON.parse(raw);
}

// ---- 同步的時機 ----

function dailyFirebaseSync() {
  syncProducts_(false);
}

/** 「同步狀態」的勾選格。安裝型觸發器會以設定者的身分執行，所以店長勾選不需要另外授權。 */
function onFirebaseEdit(e) {
  const range = e && e.range;
  if (!range || range.getColumn() !== 2 || range.getSheet().getName() !== FB_SYNC_SHEET) return;
  const row = range.getRow();
  if (row > 2 || range.getValue() !== true) return;
  try {
    syncProducts_(row === 2);
  } finally {
    range.setValue(false);
  }
}

// ---- 同步 ----

/**
 * 比對商品表與 Firebase，只寫入有變動的部分。其他功能（例如改價）存檔後也可以直接呼叫。
 * 失敗時寫在「同步狀態」並寄信給設定者，Firebase 維持上一次的資料。
 */
function syncProducts_(allowDeletes) {
  const lock = LockService.getDocumentLock();
  lock.waitLock(120000);
  try {
    const r = pushProducts_(allowDeletes);
    reportSync_('成功', r);
    return r;
  } catch (err) {
    const message = String(err && err.message || err);
    reportSync_('失敗：' + message, null);
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '標籤機商品同步失敗',
      message + '\n\nApp 仍會使用上一次同步的資料，請盡快處理。\n' + SpreadsheetApp.getActiveSpreadsheet().getUrl());
    throw err;
  } finally {
    lock.releaseLock();
  }
}

function pushProducts_(allowDeletes) {
  const cfg = fbConfig_();
  // 商品的變動可能還在寫入試算表，先確定都完成
  SpreadsheetApp.flush();
  const checked = checkProducts_(readProducts_());
  const items = checked.items;
  if (!items.length) throw new Error('商品表沒有任何商品，已停止同步');

  const old = readCatalog_(cfg);
  const before = {}, after = {};
  old.packs.forEach(function (p) { p.items.forEach(function (it) { before[it.sku] = JSON.stringify(it); }); });
  items.forEach(function (it) { after[it.sku] = JSON.stringify(it); });
  const added = Object.keys(after).filter(function (k) { return !(k in before); }).length;
  const changed = Object.keys(after).filter(function (k) { return k in before && before[k] !== after[k]; }).length;
  const total = Object.keys(before).length;
  const deleted = Object.keys(before).filter(function (k) { return !(k in after); }).length;
  if (!allowDeletes && deleted > total * FB_MAX_DELETE_RATIO) {
    throw new Error('商品一次少了 ' + deleted + ' 筆（原本 ' + total + ' 筆），已停止同步。' +
      '確定要刪除的話，請在「' + FB_SYNC_SHEET + '」勾選「允許這次大量刪除」');
  }

  const packs = [];
  for (let i = 0; i < FB_PACKS; i++) packs.push([]);
  items.forEach(function (it) { packs[packIndex_(it.sku)].push(it); });
  const hashes = {};
  const writes = [];
  packs.forEach(function (list, i) {
    list.sort(function (a, b) { return a.sku < b.sku ? -1 : 1; });
    const json = JSON.stringify(list);
    const id = packId_(i);
    hashes[id] = sha256Hex_(json).slice(0, 16);
    if (hashes[id] !== old.hashes[id]) {
      writes.push(fbSet_(cfg, FB_CATALOG + '/' + id, { hash: { stringValue: hashes[id] }, json: { stringValue: json } }));
    }
  });
  const now = new Date();
  writes.push(fbSet_(cfg, FB_CATALOG + '/meta', {
    packs: { stringValue: JSON.stringify(hashes) },
    count: { integerValue: String(items.length) },
    syncedAt: { timestampValue: now.toISOString() }
  }));
  // 同一次送出，App 不會讀到只更新一半的資料
  fbCall_(cfg, 'post', ':commit', { writes: writes });
  disableRemovedDevices_(cfg);
  return { count: items.length, added: added, changed: changed, deleted: deleted, problems: checked.problems };
}

/** 整理成要送出的商品。有問題的商品只送 SKU 和原因，App 會擋下來，不讓店員印出錯的價格。 */
function checkProducts_(rows) {
  const count = {};
  rows.forEach(function (it) { it.sku = it.sku.toUpperCase(); count[it.sku] = (count[it.sku] || 0) + 1; });
  const problems = [], items = [], seen = {};
  rows.forEach(function (it) {
    if (seen[it.sku]) return;
    seen[it.sku] = true;
    if (it.sku.charAt(0) === '#') {
      problems.push([it.sku, count[it.sku] + ' 列的 SKU 是錯誤值，沒有同步']);
      return;
    }
    let hold = '';
    if (count[it.sku] > 1) hold = 'SKU 重複 ' + count[it.sku] + ' 筆';
    else if (!/^(NT)?\$?\s*\d[\d,]*(\.\d+)?$/i.test(it.price) || !/[1-9]/.test(it.price)) hold = it.price ? '價格不正確：' + it.price : '沒有價格';
    if (hold) {
      problems.push([it.sku, hold]);
      items.push({ sku: it.sku, hold: hold });
      return;
    }
    const out = {};
    Object.keys(COLUMNS).forEach(function (k) { if (it[k]) out[k] = it[k]; });
    items.push(out);
  });
  return { items: items, problems: problems };
}

function packIndex_(sku) {
  let h = 0;
  for (let i = 0; i < sku.length; i++) h = (h * 31 + sku.charCodeAt(i)) % 65521;
  return h % FB_PACKS;
}

function packId_(i) {
  return 'p' + ('0' + i).slice(-2);
}

function readCatalog_(cfg) {
  const names = ['meta'];
  for (let i = 0; i < FB_PACKS; i++) names.push(packId_(i));
  const res = fbCall_(cfg, 'post', ':batchGet', {
    documents: names.map(function (n) { return fbName_(cfg, FB_CATALOG + '/' + n); })
  });
  const out = { hashes: {}, packs: [] };
  res.forEach(function (r) {
    if (!r.found || /\/meta$/.test(r.found.name)) return;
    const f = r.found.fields;
    out.hashes[r.found.name.split('/').pop()] = f.hash.stringValue;
    out.packs.push({ items: JSON.parse(f.json.stringValue) });
  });
  return out;
}

// ---- 「同步狀態」工作表 ----

function syncSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(FB_SYNC_SHEET);
  if (sh) return sh;
  sh = ss.insertSheet(FB_SYNC_SHEET);
  sh.getRange(1, 1, 8, 3).setValues([
    ['立即同步', false, '改完商品或價格後勾選，完成後會自動取消勾選'],
    ['允許這次大量刪除', false, '只有同步因為商品少太多而停止、而且確定要刪除時才勾選'],
    ['結果', '', ''],
    ['完成時間', '', ''],
    ['商品筆數', '', ''],
    ['這次變動', '', ''],
    ['', '', ''],
    ['待修正的 SKU', '問題', '修正前 App 查這個 SKU 不能列印']
  ]);
  sh.getRange(1, 2, 2, 1).insertCheckboxes();
  sh.setColumnWidth(1, 160);
  sh.setColumnWidth(2, 260);
  return sh;
}

function reportSync_(result, r) {
  const sh = syncSheet_();
  const time = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
  if (!r) {
    sh.getRange(3, 2).setValue(result + '（' + time + '）');
    return;
  }
  sh.getRange(3, 2, 4, 1).setValues([[result], [time], [r.count],
    ['新增 ' + r.added + '、修改 ' + r.changed + '、刪除 ' + r.deleted]]);
  const last = sh.getLastRow();
  if (last > 8) sh.getRange(9, 1, last - 8, 2).clearContent();
  if (r.problems.length) sh.getRange(9, 1, r.problems.length, 2).setValues(r.problems);
}

// ---- 裝置 ----

function deviceUid_(hash) {
  return 'label-' + hash;
}

/** App 登入 Firebase 用。只有 handle_() 核對過的裝置會走到這裡。 */
function firebaseLogin_(token, device) {
  const cfg = fbConfig_();
  const uid = deviceUid_(sha256Hex_(token));
  fbCall_(cfg, 'post', ':commit', {
    writes: [fbSet_(cfg, FB_DEVICES + '/' + uid, {
      active: { booleanValue: true }, store: { stringValue: device.store }, label: { stringValue: device.label }
    })]
  });
  const now = Math.floor(Date.now() / 1000);
  return {
    ok: true, projectId: cfg.projectId, apiKey: cfg.apiKey,
    token: signJwt_(cfg, {
      iss: cfg.email, sub: cfg.email, aud: FB_CUSTOM_TOKEN_AUD, iat: now, exp: now + 3600,
      uid: uid, claims: { labelApp: true }
    })
  };
}

/** 知識系統停用或刪除的裝置，同步時一併停止它讀取 Firebase。 */
function disableRemovedDevices_(cfg) {
  const active = {};
  const values = SpreadsheetApp.openById(DEVICE_SPREADSHEET_ID).getSheetByName(DEVICE_SHEET).getDataRange().getValues();
  const header = values[0].map(function (h) { return String(h).trim(); });
  const cToken = header.indexOf('token'), cActive = header.indexOf('active');
  if (cToken < 0 || cActive < 0) throw new Error('devices 工作表缺少 token 或 active 欄位');
  values.slice(1).forEach(function (v) {
    const stored = String(v[cToken]).trim();
    if (!stored || !isActive_(v[cActive])) return;
    // token 可能存明碼或雜湊，兩種寫法都算
    active[deviceUid_(sha256Hex_(stored))] = true;
    active[deviceUid_(stored.toLowerCase())] = true;
  });
  const writes = [];
  let page = '';
  do {
    const res = fbCall_(cfg, 'get', '/' + FB_DEVICES + '?pageSize=300' + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    (res.documents || []).forEach(function (d) {
      if (d.fields.active.booleanValue && !active[d.name.split('/').pop()]) {
        d.fields.active = { booleanValue: false };
        writes.push({ update: { name: d.name, fields: d.fields } });
      }
    });
    page = res.nextPageToken || '';
  } while (page);
  if (writes.length) fbCall_(cfg, 'post', ':commit', { writes: writes });
}

// ---- Firestore REST ----

function fbName_(cfg, path) {
  return 'projects/' + cfg.projectId + '/databases/' + FB_DB + '/documents/' + path;
}

function fbSet_(cfg, path, fields) {
  return { update: { name: fbName_(cfg, path), fields: fields } };
}

function fbCall_(cfg, method, suffix, body) {
  const options = {
    method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + fbAccessToken_(cfg) }
  };
  if (body) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  const res = UrlFetchApp.fetch(FB_API + 'projects/' + cfg.projectId + '/databases/' + FB_DB + '/documents' + suffix, options);
  if (res.getResponseCode() !== 200) {
    throw new Error('Firebase 回應 ' + res.getResponseCode() + '：' + res.getContentText().slice(0, 300));
  }
  return JSON.parse(res.getContentText());
}

function fbAccessToken_(cfg) {
  const cache = CacheService.getUserCache();
  const hit = cache.get('fb_access');
  if (hit) return hit;
  const now = Math.floor(Date.now() / 1000);
  const res = UrlFetchApp.fetch(FB_TOKEN_URL, {
    method: 'post', muteHttpExceptions: true,
    payload: {
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: signJwt_(cfg, {
        iss: cfg.email, scope: 'https://www.googleapis.com/auth/datastore', aud: FB_TOKEN_URL, iat: now, exp: now + 3600
      })
    }
  });
  if (res.getResponseCode() !== 200) throw new Error('Firebase 金鑰無法使用：' + res.getContentText().slice(0, 300));
  const token = JSON.parse(res.getContentText()).access_token;
  cache.put('fb_access', token, 3000);
  return token;
}

function signJwt_(cfg, claims) {
  const enc = function (v) { return Utilities.base64EncodeWebSafe(v).replace(/=+$/, ''); };
  const head = enc(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + enc(JSON.stringify(claims));
  return head + '.' + enc(Utilities.computeRsaSha256Signature(head, cfg.privateKey));
}
