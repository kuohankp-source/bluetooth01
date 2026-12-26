// Test version only: sample products instead of the backend, so printer and camera can be tried
// before device codes exist. Nothing is sent to the print log.
Products.find = async q => {
  const sku = q.trim().toUpperCase();
  const items = [{ sku, brand: '測試', model: '', name: '測試商品', color: '奶茶色', size: '', price: '1280', page: 'E07', mark: '■□' }];
  // Older index.html versions expect the list itself, newer ones { items, source }
  return Object.assign(items, { items, source: 'sheet' });
};
Backend.deviceToken = () => 'trial-device';
Backend.deviceLabel = () => '測試版';
Backend.get = Backend.post = async () => { throw new Error('測試版不連線到試算表'); };
PrintLog.add = () => true;

window.addEventListener('DOMContentLoaded', () => {
  const note = document.createElement('div');
  note.textContent = '測試版：商品都是假資料，貼紙請勿使用';
  note.style.cssText = 'width:100%;max-width:28rem;margin-bottom:.75rem;padding:.6rem 1rem;border-radius:1rem;background:#b45309;color:#fff;font-weight:700;text-align:center';
  document.body.prepend(note);
});
