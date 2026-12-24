// Camera QR reader. Knows nothing about products: it hands the text it reads to a callback.
const Scanner = (() => {
  // Share of the picture's shorter side that is read. Must match the frame drawn over the video (#scanFrame).
  const FRAME = 0.7;

  let stream = null;
  let run = 0;
  let read = null;
  let builtIn = false;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => {
        s.remove();
        reject(new Error('掃描程式載入失敗，請檢查網路。'));
      };
      document.head.appendChild(s);
    });
  }

  async function useFallback() {
    if (!window.jsQR) await loadScript('vendor/jsQR-1.4.0.js');
    builtIn = false;
    read = async (canvas, ctx) => {
      const hit = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      return hit ? hit.data : '';
    };
  }

  // Chrome's built-in reader where it exists, otherwise the bundled jsQR
  async function prepare() {
    if (read) return;
    if ('BarcodeDetector' in window) {
      try {
        if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
          const detector = new BarcodeDetector({ formats: ['qr_code'] });
          builtIn = true;
          read = async canvas => ((await detector.detect(canvas))[0] || {}).rawValue || '';
          return;
        }
      } catch (e) {}
    }
    await useFallback();
  }

  function stop(video) {
    run++;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    video.srcObject = null;
  }

  function explain(err) {
    const messages = {
      NotAllowedError: '鏡頭權限沒有開啟。請在手機或瀏覽器的設定允許使用相機，再重新掃碼。',
      NotFoundError: '這台裝置找不到鏡頭。',
      NotReadableError: '鏡頭正被其他 App 使用。請先關閉那個 App，再重新掃碼。'
    };
    // Messages written in this file are plain Errors; the browser's own are in English
    return new Error(messages[err.name] || (err.name === 'Error' && err.message) || '鏡頭無法開啟，請再試一次。');
  }

  // Reads until onText(text) returns true, then turns the camera off. Rejects with a message for the
  // clerk if the camera cannot be used; the camera is off by then. stop() ends it without a result.
  async function start(video, onText) {
    stop(video);
    const mine = run;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('這個瀏覽器不能使用鏡頭。');
      const opened = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      });
      if (mine !== run) {
        opened.getTracks().forEach(t => t.stop());
        return;
      }
      stream = opened;
      video.srcObject = stream;
      await video.play();
      const track = stream.getVideoTracks()[0];
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if ((caps.focusMode || []).includes('continuous')) {
        track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      }
      await prepare();

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      while (mine === run) {
        // Only what is inside the frame, at full resolution: small codes need the pixels,
        // and a sticker outside the frame must not be read by mistake
        const side = Math.round(Math.min(video.videoWidth, video.videoHeight) * FRAME);
        let text = '';
        if (side) {
          canvas.width = canvas.height = side;
          ctx.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, side, side);
          try {
            text = await read(canvas, ctx);
          } catch (e) {
            // The built-in reader can exist yet fail (e.g. Google Play services missing)
            if (!builtIn) throw e;
            await useFallback();
          }
        }
        if (mine !== run) return;
        if (text && onText(text)) {
          stop(video);
          return;
        }
        await new Promise(r => setTimeout(r, 80));
      }
    } catch (err) {
      if (mine !== run) return;
      stop(video);
      throw explain(err);
    }
  }

  return { start, stop };
})();
