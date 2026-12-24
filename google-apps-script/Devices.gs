/**
 * 標籤機 App 的一次性裝置碼。與 Code.gs、Firebase.gs 放在同一個 Apps Script 專案。
 *
 * 在「標籤裝置」填店和裝置名稱，就會自動產生裝置碼。一個碼只能啟用一台裝置。
 * App 啟用時自己產生一組密鑰，這裡只存它的雜湊；之後每次連線都用密鑰核對。
 */

const LD_SHEET = '標籤裝置';
const LD_HEADER = ['店', '裝置名稱', '裝置碼', '狀態', '啟用時間', '停用', '重設', '系統用1', '系統用2'];
const LD_COL = { store: 1, label: 2, code: 3, status: 4, time: 5, off: 6, reset: 7, hash: 8, uid: 9 };
const LD_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 去掉容易看錯的 0、O、1、I、L
const LD_CODE_LENGTH = 8;
const LD_MAX_FAILS = 20; // 10 分鐘內輸錯這麼多次就暫停啟用，避免有人亂猜

function labelDeviceSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(LD_SHEET);
  if (sh) return sh;
  sh = ss.insertSheet(LD_SHEET);
  sh.getRange(1, 1, 1, LD_HEADER.length).setValues([LD_HEADER]);
  sh.setFrozenRows(1);
  // 純文字，避免裝置碼或雜湊像「2E5」時被試算表當成數字
  sh.getRange('C:C').setNumberFormat('@');
  sh.getRange('H:I').setNumberFormat('@');
  sh.hideColumns(LD_COL.hash, 2);
  return sh;
}

/** 每列一個物件，row 是工作表列號。工作表還沒建立時回傳空陣列。 */
function labelDevices_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LD_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, LD_HEADER.length).getValues().map(function (v, i) {
    const d = { row: i + 2 };
    Object.keys(LD_COL).forEach(function (k) {
      const x = v[LD_COL[k] - 1];
      d[k] = k === 'off' || k === 'reset' ? x === true : String(x == null ? '' : x).trim();
    });
    return d;
  });
}

function findLabelDevice_(hash) {
  return labelDevices_().filter(function (d) { return d.hash === hash && !d.off; })[0] || null;
}

function newDeviceCode_() {
  // UUID 的亂數來源比 Math.random() 安全
  const hex = sha256Hex_(Utilities.getUuid() + Utilities.getUuid());
  let code = '';
  for (let i = 0; i < LD_CODE_LENGTH; i++) {
    code += LD_CODE_CHARS.charAt(parseInt(hex.substr(i * 6, 6), 16) % LD_CODE_CHARS.length);
  }
  return code;
}

/** 「標籤裝置」有人編輯時呼叫：補裝置碼、處理停用和重設。 */
function onLabelDeviceEdit_(range) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = range.getSheet();
    const first = range.getRow(), last = first + range.getNumRows() - 1;
    labelDevices_().forEach(function (d) {
      if (d.row < first || d.row > last) return;
      const set = function (key, value) { sh.getRange(d.row, LD_COL[key]).setValue(value); };
      if (d.hash) CacheService.getScriptCache().remove('dev_' + d.hash);
      if (!d.store || !d.label) return;
      if (!d.code || d.reset) {
        const oldUid = d.uid;
        d.hash = d.uid = '';
        set('hash', '');
        set('uid', '');
        set('time', '');
        set('code', newDeviceCode_());
        sh.getRange(d.row, LD_COL.off, 1, 2).insertCheckboxes();
        set('reset', false);
        if (oldUid) setFirebaseDevice_(oldUid, false);
      }
      set('status', d.off ? '已停用' : d.hash ? '使用中' : '未啟用');
      if (d.uid) setFirebaseDevice_(d.uid, !d.off);
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * App 第一次輸入裝置碼。secret 由 App 產生並先存好，所以回應在半路遺失時，用同一組重送仍會成功。
 */
function activateDevice_(rawCode, secret) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('activate_fails')) || 0;
  if (fails >= LD_MAX_FAILS) return { ok: false, error: 'too_many_tries' };
  const code = String(rawCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[0-9a-f]{32,}$/.test(String(secret || ''))) return { ok: false, error: 'bad_request' };
  const hash = sha256Hex_(secret);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = code && labelDevices_().filter(function (x) { return x.code === code; })[0];
    if (!d) {
      cache.put('activate_fails', String(fails + 1), 600);
      return { ok: false, error: 'code_not_found' };
    }
    if (d.off) return { ok: false, error: 'code_disabled' };
    if (d.hash && d.hash !== hash) return { ok: false, error: 'code_used' };
    if (!d.hash) {
      const sh = labelDeviceSheet_();
      sh.getRange(d.row, LD_COL.hash).setValue(hash);
      sh.getRange(d.row, LD_COL.status, 1, 2).setValues([['使用中',
        Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd HH:mm:ss')]]);
      SpreadsheetApp.flush();
      cache.remove('dev_' + hash);
    }
    return { ok: true, label: d.label, store: d.store };
  } finally {
    lock.releaseLock();
  }
}
