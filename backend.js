// Google Apps Script backend (google-apps-script/Code.gs), shared by index.html and log.html.
const Backend = (() => {
  const SHEET_API = 'https://script.google.com/macros/s/AKfycbwPYSiRAY8FqdiqiB-Ce7CtkEa_7ux-Yfn6Zt4Ohri0tHx1BVMPk3djP9kYi8kFoSYcFA/exec';

  // Written by activate(), after the clerk enters a one-time device code
  const OWN_TOKEN_KEY = 'p15_device_token';
  const OWN_INFO_KEY = 'p15_device_info';
  const PENDING_KEY = 'p15_device_pending';
  // Older registration, still accepted. Written by 店面知識系統 (same origin: kuohankp-source.github.io) when a device registers
  const TOKEN_KEY = 'sanada_device_token';
  const INFO_KEY = 'sanada_device_info';

  function loadJSON(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || 'null');
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }

  function deviceToken() {
    const t = loadJSON(OWN_TOKEN_KEY, '') || loadJSON(TOKEN_KEY, '');
    return typeof t === 'string' ? t : '';
  }
  function deviceLabel() {
    const d = loadJSON(loadJSON(OWN_TOKEN_KEY, '') ? OWN_INFO_KEY : INFO_KEY, null);
    return (d && d.label) || '';
  }

  async function read(res) {
    const json = await res.json();
    if (json.ok) return json;
    const err = new Error(json.error === 'device_invalid' ? '這台裝置已停用或重設' : json.error || '試算表回傳錯誤');
    err.code = json.error;
    throw err;
  }

  async function get(params) {
    const u = new URL(SHEET_API);
    Object.entries({ ...params, deviceToken: deviceToken() }).forEach(([k, v]) => u.searchParams.set(k, v));
    return read(await fetch(u.toString(), { redirect: 'follow' }));
  }

  // A string body is sent as text/plain, which avoids a CORS preflight that Apps Script cannot answer
  async function post(params) {
    return read(await fetch(SHEET_API, {
      method: 'POST', redirect: 'follow', body: JSON.stringify({ ...params, deviceToken: deviceToken() })
    }));
  }

  const ACTIVATE_ERRORS = {
    code_not_found: '沒有這個裝置碼，請再核對一次',
    code_used: '這個裝置碼已經用過，請店長重設後給你新的碼',
    code_disabled: '這個裝置碼已停用，請找店長',
    too_many_tries: '輸入錯誤太多次，請 10 分鐘後再試'
  };

  /** Bind this device with a one-time code. Resolves to { label, store }; throws an Error whose code is a key above. */
  async function activate(code) {
    // Kept until it succeeds: if the reply is lost, trying again with the same secret still works
    let secret = loadJSON(PENDING_KEY, '');
    if (!secret) {
      secret = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(PENDING_KEY, JSON.stringify(secret));
    }
    let r;
    try {
      r = await read(await fetch(SHEET_API, {
        method: 'POST', redirect: 'follow', body: JSON.stringify({ action: 'activate', code, secret })
      }));
    } catch (e) {
      if (ACTIVATE_ERRORS[e.code]) e.message = ACTIVATE_ERRORS[e.code];
      throw e;
    }
    const info = { label: r.label, store: r.store };
    localStorage.setItem(OWN_INFO_KEY, JSON.stringify(info));
    localStorage.setItem(OWN_TOKEN_KEY, JSON.stringify(secret));
    localStorage.removeItem(PENDING_KEY);
    return info;
  }

  return { TOKEN_KEY, OWN_TOKEN_KEY, activate, loadJSON, deviceToken, deviceLabel, get, post };
})();
