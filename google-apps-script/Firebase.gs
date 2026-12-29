/**
 * P15 價格貼紙快印 — 把商品表同步到 Firebase（Firestore），並讓店內裝置可以讀取。
 *
 * 與 Code.gs、Devices.gs 放在同一個 Apps Script 專案，appsscript.json 也要一起更新。
 * 第一次設定：重新整理試算表，選單「標籤機 → 啟用同步與裝置碼」。完整步驟見 docs/FIREBASE.md。
 *
 * 寫入使用設定者自己的 Google 授權，不需要服務帳戶金鑰。
 */

// 與備品管理系統共用同一個 Firebase 專案。網路 API 金鑰本來就是公開的，資料靠權限規則保護。
const FB_PROJECT = 'supplies-test-eb3312';
const FB_WEB_API_KEY = 'AIzaSyB18PHeoY2PUrD4nz-jGu98IGTeTvVw9Uk';
const FB_CATALOG = 'label_catalog';   // 商品：meta 和 p00～p15，每份裝一部分商品；ears 是常用耳邊清單
const FB_DEVICES = 'label_devices';   // 可以讀取的裝置
const FB_PACKS = 16;
const FB_SYNC_SHEET = '同步狀態';
const APP_SETTINGS_SHEET = 'App設定';
const FB_SYNC_HOUR = 5;               // 每天清晨幾點自動同步（台灣時間）
const FB_MAX_DELETE_RATIO = 0.05;     // 一次少掉超過這個比例就停下來，等人確認
const FB_DB = '(default)';
const FB_API = 'https://firestore.googleapis.com/v1/';
const FB_SIGN_UP = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=';

// 店員看不到、由後台控制的 App 設定。每一項的第一個選項是預設值，要和 index.html 的 DEFAULT_SETTINGS 一致。
const APP_SETTINGS = [
  { key: 'comma', name: '千分位逗號', options: [['關', false], ['開', true]], note: '開：$1,280　關：$1280。標價、商品上架、改價、常用耳邊都會套用' },
  { key: 'density', name: '列印濃度', options: [['深', 3], ['標準', 2], ['淡', 1]], note: '所有貼紙都會套用' },
  { key: 'fontScale', name: '標價字體大小', options: [['最大', 1], ['適中', 0.85]], note: '只影響「標價列印」分頁' },
  { key: 'flip', name: '貼紙旋轉180度', options: [['關', false], ['開', true]], note: '所有貼紙都會套用。貼紙印出來上下顛倒時才需要開' }
];

// ---- 選單與設定 ----

function onOpen() {
  SpreadsheetApp.getUi().createMenu('標籤機')
    .addItem('啟用同步與裝置碼', 'setupLabelApp')
    .addToUi();
}

/** 可以重複執行。觸發器會以執行者的身分運作，所以請用部署網頁應用程式的同一個帳號。 */
function setupLabelApp() {
  syncSheet_();
  appSettingsSheet_();
  labelDeviceSheet_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['dailyFirebaseSync', 'onLabelSheetEdit'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyFirebaseSync').timeBased().atHour(FB_SYNC_HOUR).everyDays(1).inTimezone(TIME_ZONE).create();
  ScriptApp.newTrigger('onLabelSheetEdit').forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet()).onEdit().create();
  const r = syncProducts_(false);
  SpreadsheetApp.getActiveSpreadsheet().toast('已同步 ' + r.count + ' 筆商品，並建立「' + LD_SHEET + '」。', '完成', 10);
}

// ---- 同步的時機 ----

function dailyFirebaseSync() {
  syncProducts_(false);
}

/** 安裝型觸發器會以設定者的身分執行，所以店長勾選「立即同步」或新增裝置時不需要另外授權。 */
function onLabelSheetEdit(e) {
  const range = e && e.range;
  if (!range) return;
  const name = range.getSheet().getName();
  if (name === LD_SHEET) return onLabelDeviceEdit_(range);
  if (name !== FB_SYNC_SHEET || range.getColumn() !== 2) return;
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
  // 商品的變動可能還在寫入試算表，先確定都完成
  SpreadsheetApp.flush();
  const checked = checkProducts_(readProducts_());
  const items = checked.items;
  if (!items.length) throw new Error('商品表沒有任何商品，已停止同步');

  const old = readCatalog_();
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
      writes.push(fbSet_(FB_CATALOG + '/' + id, { hash: { stringValue: hashes[id] }, json: { stringValue: json } }));
    }
  });
  const ears = packEars_(old.ears);
  if (ears.write) writes.push(ears.write);
  if (ears.problem) checked.problems.unshift([EAR_SHEET, ears.problem]);
  const app = readAppSettings_();
  checked.problems = app.problems.concat(checked.problems);
  const now = new Date();
  const meta = {
    packs: { stringValue: JSON.stringify(hashes) },
    count: { integerValue: String(items.length) },
    settings: { stringValue: JSON.stringify(app.settings) },
    syncedAt: { timestampValue: now.toISOString() }
  };
  if (ears.hash) meta.ears = { stringValue: ears.hash };
  writes.push(fbSet_(FB_CATALOG + '/meta', meta));
  // 同一次送出，App 不會讀到只更新一半的資料
  fbCall_('post', ':commit', { writes: writes });
  disableRemovedDevices_();
  return { count: items.length, added: added, changed: changed, deleted: deleted, ears: ears.count, problems: checked.problems };
}

/** 「App設定」工作表；沒有時自動建立並填入預設值。 */
function appSettingsSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(APP_SETTINGS_SHEET);
  if (sh) return sh;
  sh = ss.insertSheet(APP_SETTINGS_SHEET, ss.getSheets().length);
  const rows = APP_SETTINGS.map(function (s) { return [s.name, s.options[0][0], s.note]; });
  sh.getRange(1, 1, rows.length + 1, 3).setValues([['設定', '目前的值', '說明']].concat(rows));
  APP_SETTINGS.forEach(function (s, i) {
    sh.getRange(i + 2, 2).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(s.options.map(function (o) { return o[0]; }), true).setAllowInvalid(false).build());
  });
  sh.getRange(rows.length + 3, 1).setValue('改完後，到「' + FB_SYNC_SHEET + '」勾選「立即同步」（不勾的話，隔天清晨自動更新）。各裝置重新打開 App 就會套用。');
  sh.setFrozenRows(1);
  sh.setColumnWidth(1, 150);
  sh.setColumnWidth(3, 480);
  return sh;
}

/** 填錯或刪掉的項目用預設值並回報原因，不影響商品同步。 */
function readAppSettings_() {
  const values = {}, settings = {}, problems = [];
  appSettingsSheet_().getDataRange().getDisplayValues().forEach(function (v) { values[v[0].trim()] = String(v[1]).trim(); });
  APP_SETTINGS.forEach(function (s) {
    const hit = s.options.filter(function (o) { return o[0] === values[s.name]; })[0];
    settings[s.key] = (hit || s.options[0])[1];
    if (!hit) problems.push([APP_SETTINGS_SHEET, '「' + s.name + '」要填' + s.options.map(function (o) { return o[0]; }).join('、') + '其中一個，先用「' + s.options[0][0] + '」']);
  });
  return { settings: settings, problems: problems };
}

/**
 * 常用耳邊清單，照工作表的順序整份存成一份文件。
 * 工作表有問題時保留 Firebase 上一次的清單並回報原因，不影響商品同步。
 */
function packEars_(oldHash) {
  let list;
  try {
    list = earList_();
  } catch (err) {
    return { hash: oldHash, count: null, problem: String(err && err.message || err) + '，沒有同步' };
  }
  const json = JSON.stringify(list);
  const hash = sha256Hex_(json).slice(0, 16);
  return {
    hash: hash, count: list.length,
    write: hash === oldHash ? null : fbSet_(FB_CATALOG + '/ears', { hash: { stringValue: hash }, json: { stringValue: json } })
  };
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

function readCatalog_() {
  const names = ['meta', 'ears'];
  for (let i = 0; i < FB_PACKS; i++) names.push(packId_(i));
  const res = fbCall_('post', ':batchGet', {
    documents: names.map(function (n) { return fbName_(FB_CATALOG + '/' + n); })
  });
  const out = { hashes: {}, packs: [], ears: '' };
  res.forEach(function (r) {
    if (!r.found || /\/meta$/.test(r.found.name)) return;
    const f = r.found.fields;
    if (/\/ears$/.test(r.found.name)) {
      out.ears = f.hash.stringValue;
      return;
    }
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
    ['立即同步', false, '改完商品、價格或常用耳邊後勾選，完成後會自動取消勾選'],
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
    ['新增 ' + r.added + '、修改 ' + r.changed + '、刪除 ' + r.deleted +
      (r.ears == null ? '' : '；常用耳邊共 ' + r.ears + ' 項')]]);
  const last = sh.getLastRow();
  if (last > 8) sh.getRange(9, 1, last - 8, 2).clearContent();
  if (r.problems.length) sh.getRange(9, 1, r.problems.length, 2).setValues(r.problems);
}

// ---- 裝置 ----

/**
 * App 第一次讀 Firebase 前呼叫。只有 handle_() 核對過的裝置會走到這裡。
 * 替裝置建立一個匿名帳號並登記為可讀取，再把登入資料交給裝置，之後裝置自己續期。
 */
function firebaseLogin_(token, device) {
  const res = UrlFetchApp.fetch(FB_SIGN_UP + FB_WEB_API_KEY, {
    method: 'post', muteHttpExceptions: true, contentType: 'application/json', payload: '{"returnSecureToken":true}'
  });
  if (res.getResponseCode() !== 200) throw new Error('Firebase 登入失敗：' + res.getContentText().slice(0, 300));
  const user = JSON.parse(res.getContentText());
  const hash = sha256Hex_(token);
  fbCall_('post', ':commit', {
    writes: [fbSet_(FB_DEVICES + '/' + user.localId, {
      active: { booleanValue: true }, owner: { stringValue: hash },
      store: { stringValue: device.store }, label: { stringValue: device.label }
    })]
  });
  const own = findLabelDevice_(hash);
  if (own) {
    labelDeviceSheet_().getRange(own.row, LD_COL.uid).setValue(user.localId);
    if (own.uid) setFirebaseDevice_(own.uid, false);
  }
  return {
    ok: true, projectId: FB_PROJECT, apiKey: FB_WEB_API_KEY,
    idToken: user.idToken, refreshToken: user.refreshToken, expiresIn: Number(user.expiresIn)
  };
}

function setFirebaseDevice_(uid, active) {
  fbCall_('post', ':commit', {
    writes: [{
      update: { name: fbName_(FB_DEVICES + '/' + uid), fields: { active: { booleanValue: active } } },
      updateMask: { fieldPaths: ['active'] }
    }]
  });
}

/** 停用、重設或刪除的裝置，同步時再核對一次，確定不能讀取 Firebase。 */
function disableRemovedDevices_() {
  const active = {};
  const values = SpreadsheetApp.openById(DEVICE_SPREADSHEET_ID).getSheetByName(DEVICE_SHEET).getDataRange().getValues();
  const header = values[0].map(function (h) { return String(h).trim(); });
  const cToken = header.indexOf('token'), cActive = header.indexOf('active');
  if (cToken < 0 || cActive < 0) throw new Error('devices 工作表缺少 token 或 active 欄位');
  values.slice(1).forEach(function (v) {
    const stored = String(v[cToken]).trim();
    if (!stored || !isActive_(v[cActive])) return;
    // token 可能存明碼或雜湊，兩種寫法都算
    active[sha256Hex_(stored)] = true;
    active[stored.toLowerCase()] = true;
  });
  labelDevices_().forEach(function (d) { if (d.hash && !d.off) active[d.hash] = true; });
  const writes = [];
  let page = '';
  do {
    const res = fbCall_('get', '/' + FB_DEVICES + '?pageSize=300' + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    (res.documents || []).forEach(function (d) {
      if (d.fields.active.booleanValue && !active[d.fields.owner.stringValue]) {
        d.fields.active = { booleanValue: false };
        writes.push({ update: { name: d.name, fields: d.fields } });
      }
    });
    page = res.nextPageToken || '';
  } while (page);
  if (writes.length) fbCall_('post', ':commit', { writes: writes });
}

// ---- Firestore REST ----

function fbName_(path) {
  return 'projects/' + FB_PROJECT + '/databases/' + FB_DB + '/documents/' + path;
}

function fbSet_(path, fields) {
  return { update: { name: fbName_(path), fields: fields } };
}

function fbCall_(method, suffix, body) {
  const options = {
    method: method, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': FB_PROJECT }
  };
  if (body) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  const res = UrlFetchApp.fetch(FB_API + 'projects/' + FB_PROJECT + '/databases/' + FB_DB + '/documents' + suffix, options);
  if (res.getResponseCode() !== 200) {
    throw new Error('Firebase 回應 ' + res.getResponseCode() + '：' + res.getContentText().slice(0, 300));
  }
  return JSON.parse(res.getContentText());
}
