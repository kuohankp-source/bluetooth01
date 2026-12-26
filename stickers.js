// Sticker layouts shared by the clerk app (index.html) and the print log (log.html).
// Every sticker is 12 x 30 mm at 203 DPI, drawn landscape on a 240 x 96 canvas.
const Stickers = (() => {
  const W = 240;
  const H = 96;

  // QR size on the second sticker, in printer dots per QR square:
  // 4 = about 10.5 mm (large), 3 = about 8 mm (small). Bump CACHE_VERSION in sw.js after changing it.
  const QR_DOTS = 4;

  const QR_MODULES = 21; // version 1, level H: up to 10 characters of A-Z 0-9 -
  const TEXT_FONT = 'Inter, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
  // Android has no Times New Roman; Tinos is its metric-compatible web font
  const PRICE_FONT = '"Times New Roman", Tinos, Times, serif';

  function formatPrice(raw, useComma) {
    const cleaned = String(raw || '').replace(/[^\d]/g, '');
    if (!cleaned) return '$0';
    return '$' + (useComma ? Number(cleaned).toLocaleString('en-US') : cleaned);
  }

  // "1,280.00" / "$1280" / "NT$ 1,280" -> "1280". Blank and negative prices -> ""
  function normalizePrice(v) {
    const s = String(v == null ? '' : v);
    const n = parseFloat(s.replace(/[^\d.]/g, ''));
    return isFinite(n) && !/^[^\d]*-/.test(s) ? String(Math.round(n)) : '';
  }

  // Fixed small print on the first sticker: page, first 3 characters of name and colour
  const first3 = v => Array.from(dropBrackets(String(v || ''))).slice(0, 3).join('');

  // "素色(大)" -> "素色", so 3 characters never end in a lone bracket. Handles ( ) and （ ）, nested or
  // unclosed. If nothing is left, e.g. "(消光黑)", keeps the text and drops only the brackets.
  function dropBrackets(v) {
    if (!/[()（）]/.test(v)) return v;
    let s = v;
    let before;
    do {
      before = s;
      s = s.replace(/[(（][^()（）]*[)）]/g, '');
    } while (s !== before);
    s = s.replace(/[(（].*$/s, '').replace(/[)）]/g, '').trim();
    return s || v.replace(/[()（）]/g, '').trim();
  }

  function smallText(it) {
    return [String(it.page || '').trim(), first3(it.name), first3(it.color)].filter(Boolean).join('   ');
  }

  // 種類碼 16.雨衣 and 17.雨鞋套 have their own layout; every other category uses the helmet one
  const isRainwear = it => /^1[67](\D|$)/.test(String(it.type || '').trim());

  function fitFont(ctx, text, maxW, start, min, weight, family) {
    let size = start;
    ctx.font = `${weight} ${size}px ${family}`;
    while (ctx.measureText(text).width > maxW && size > min) {
      size -= 1;
      ctx.font = `${weight} ${size}px ${family}`;
    }
  }

  function paint(canvas, flip, draw) {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    if (flip) {
      ctx.translate(W, H);
      ctx.scale(-1, -1);
    }
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    draw(ctx);
    ctx.restore();
  }

  // 標價列印: price only
  function drawPrice(canvas, price, { flip = false, comma = false, scale = 1 } = {}) {
    paint(canvas, flip, ctx => {
      const text = formatPrice(price, comma);
      fitFont(ctx, text, W - 20, Math.round(58 * scale), 22, 400, PRICE_FONT);
      ctx.fillText(text, W / 2, H / 2 + 2);
    });
  }

  // Where a name that needs two lines is cut: at the word boundary that leaves the shortest lines, but never
  // inside "2XL" or "(薄底)", and never so that the second line starts with a suffix such as 式
  function splitName(ctx, name) {
    const cuts = window.Intl && Intl.Segmenter
      ? Array.from(new Intl.Segmenter('zh-Hant', { granularity: 'word' }).segment(name), s => s.index)
      : Array.from(name, (c, i) => i);
    let best = [name];
    let bestW = Infinity;
    cuts.filter(i => i > 0).forEach(i => {
      const a = name.slice(0, i).trim();
      const b = name.slice(i).trim();
      if (/[(（][^)）]*$/.test(a) || /^[式型款色)）]/.test(b)) return;
      if (/[0-9A-Za-z]$/.test(name.slice(0, i)) && /^[0-9A-Za-z]/.test(name.slice(i))) return;
      const w = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
      if (w < bestW) [best, bestW] = [[a, b], w];
    });
    return best;
  }

  // First raincoat sticker: page fixed in the top left corner with the brand below it, the name in the rest
  // of the top half on one or two lines, price at the bottom
  function drawRainShelf(canvas, it, { flip = false, comma = false } = {}) {
    paint(canvas, flip, ctx => {
      const line1 = 13;
      const line2 = 34;
      ctx.textAlign = 'left';
      [[it.page, line1], [it.brand, line2]].forEach(([v, y]) => {
        const text = String(v || '').trim();
        fitFont(ctx, text, 62, 20, 12, 500, TEXT_FONT);
        ctx.fillText(text, 8, y, 62);
      });

      ctx.textAlign = 'center';
      const left = 78;
      const nameW = W - 6 - left;
      const cx = left + nameW / 2;
      // 停產 is for the shop only
      const name = String(it.name || '').replace(/[(（]停產[)）]/g, '').trim();
      fitFont(ctx, name, nameW, 26, 20, 500, TEXT_FONT);
      if (ctx.measureText(name).width <= nameW) {
        ctx.fillText(name, cx, (line1 + line2) / 2 + 0.5);
      } else {
        const lines = splitName(ctx, name);
        const longest = lines.reduce((a, b) => (ctx.measureText(b).width > ctx.measureText(a).width ? b : a));
        fitFont(ctx, longest, nameW, 20, 14, 500, TEXT_FONT);
        lines.forEach((t, i) => ctx.fillText(t, cx, [line1, line2][i], nameW));
      }

      const text = formatPrice(it.price, comma);
      fitFont(ctx, text, W - 24, 44, 20, 400, PRICE_FONT);
      ctx.fillText(text, W / 2, 71);
    });
  }

  // First shelf sticker: top third = small clerk info, bottom two thirds = price
  function drawShelf(canvas, it, { flip = false, comma = false } = {}) {
    if (isRainwear(it)) {
      drawRainShelf(canvas, it, { flip, comma });
      return;
    }
    paint(canvas, flip, ctx => {
      const topH = H / 3;
      const small = smallText(it);
      if (small) {
        // Medium weight + 1 dot letter spacing so strokes don't merge as thermal paper ages
        if ('letterSpacing' in ctx) ctx.letterSpacing = '1px';
        fitFont(ctx, small, W - 12, 22, 12, 500, TEXT_FONT);
        ctx.fillText(small, W / 2, topH / 2 + 1);
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      }
      const text = formatPrice(it.price, comma);
      fitFont(ctx, text, W - 24, 48, 20, 400, PRICE_FONT);
      ctx.fillText(text, W / 2, topH + (H - topH) / 2 + 2);
    });
  }

  const qrSku = sku => String(sku || '').trim().toUpperCase();
  const canQr = sku => /^[0-9A-Z-]{1,10}$/.test(qrSku(sku));

  // A mark made only of 1 to 3 ■ / □, e.g. "■■□" -> [true, true, false]. Any other text -> null
  function markBlocks(mark) {
    const s = String(mark || '').replace(/[\s\uFE0E\uFE0F]/g, '');
    return /^[■□]{1,3}$/.test(s) ? Array.from(s, c => c === '■') : null;
  }

  // Drawn as shapes, not as font characters, so every device prints the same size. The thick frame
  // and large hole keep an empty block readable after the thermal print smears.
  const BLOCK = 26;
  const BLOCK_GAP = 8;
  const BLOCK_FRAME = 4;
  function drawBlocks(ctx, blocks, cx, top) {
    let x = Math.round(cx - (blocks.length * (BLOCK + BLOCK_GAP) - BLOCK_GAP) / 2);
    blocks.forEach(filled => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(x, top, BLOCK, BLOCK);
      if (!filled) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x + BLOCK_FRAME, top + BLOCK_FRAME, BLOCK - 2 * BLOCK_FRAME, BLOCK - 2 * BLOCK_FRAME);
      }
      x += BLOCK + BLOCK_GAP;
    });
  }

  // Second shelf sticker: QR (SKU only), big SKU, optional internal mark. Never print the model here:
  // customers would look the helmet up online. Raincoats show size and colour instead of SKU and mark.
  function drawQr(canvas, it, { flip = false } = {}) {
    const { sku, mark } = it;
    paint(canvas, flip, ctx => {
      if (!canQr(sku)) return;
      const text = qrSku(sku);
      const qr = qrcode(1, 'H');
      qr.addData(text, 'Alphanumeric');
      qr.make();
      const size = QR_MODULES * QR_DOTS;
      const quiet = 4 * QR_DOTS;
      const top = Math.floor((H - size) / 2);
      for (let r = 0; r < QR_MODULES; r++) {
        for (let c = 0; c < QR_MODULES; c++) {
          if (qr.isDark(r, c)) ctx.fillRect(quiet + c * QR_DOTS, top + r * QR_DOTS, QR_DOTS, QR_DOTS);
        }
      }
      const left = quiet + size + quiet;
      const textW = W - left - 6;
      const cx = left + textW / 2;
      const sizeText = String(it.size || '').trim();
      // "黑 色" -> "黑色"
      const color = String(it.color || '').trim().replace(/([^\x00-\x7F])\s+(?=[^\x00-\x7F])/g, '$1');
      if (isRainwear(it) && (sizeText || color)) {
        const both = sizeText && color;
        if (sizeText) {
          fitFont(ctx, sizeText, textW, 50, 14, 600, TEXT_FONT);
          ctx.fillText(sizeText, cx, both ? 32 : H / 2 + 2, textW);
        }
        if (color) {
          fitFont(ctx, color, textW, 30, 14, 600, TEXT_FONT);
          ctx.fillText(color, cx, both ? 74 : H / 2 + 2, textW);
        }
        return;
      }
      fitFont(ctx, text, textW, 48, 14, 600, TEXT_FONT);
      ctx.fillText(text, cx, mark ? 34 : H / 2 + 2, textW);
      const blocks = markBlocks(mark);
      if (blocks) {
        drawBlocks(ctx, blocks, cx, 60);
      } else if (mark) {
        fitFont(ctx, mark, textW, 32, 14, 600, TEXT_FONT);
        ctx.fillText(mark, cx, 74, textW);
      }
    });
  }

  // Resolves once the web fonts are in, so preview, print and log use the same glyphs
  function fontsReady() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.all(['600 48px Inter', '500 22px Inter', '400 48px Tinos'].map(f => document.fonts.load(f))).catch(() => {});
  }

  return { formatPrice, normalizePrice, canQr, isRainwear, drawPrice, drawShelf, drawQr, fontsReady };
})();
