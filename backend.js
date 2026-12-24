// Google Apps Script backend (google-apps-script/Code.gs), shared by index.html and log.html.
const Backend = (() => {
  const SHEET_API = 'https://script.google.com/macros/s/AKfycbwPYSiRAY8FqdiqiB-Ce7CtkEa_7ux-Yfn6Zt4Ohri0tHx1BVMPk3djP9kYi8kFoSYcFA/exec';

  // Written by 店面知識系統 (same origin: kuohankp-source.github.io) when a device registers
  const TOKEN_KEY = 'sanada_device_token';
  const INFO_KEY = 'sanada_device_info';

  function loadJSON(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || 'null');
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }

  function deviceToken() {
    const t = loadJSON(TOKEN_KEY, '');
    return typeof t === 'string' ? t : '';
  }
  function deviceLabel() {
    const d = loadJSON(INFO_KEY, null);
    return (d && d.label) || '';
  }

  async function read(res) {
    const json = await res.json();
    if (json.ok) return json;
    const err = new Error(json.error === 'device_invalid' ? '這台裝置的登記無效或已停用' : json.error || '試算表回傳錯誤');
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

  return { TOKEN_KEY, loadJSON, deviceToken, deviceLabel, get, post };
})();
