// スタンプづくり：PSD の stamp レイヤー・画像・文字のどれかから、黒一色の stamp.png を作る。
// アプリはスタンプの形（不透明なところ）を朱肉の色で塗るので、ここでは黒一色にそろえる。
(function (MM) {
  'use strict';

  const SIZE = 600; // 書き出す一辺（px）
  const RED = '#B23A2E'; // lib/core/theme/ohayo_colors.dart の stampRed

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  /** 画像を黒一色の形にする。濃さ（0〜255）より暗いところを形にする。透明なところは使わない。 */
  function fromImage(img, { threshold = 160, invert = false } = {}) {
    const s = Math.min(SIZE / img.width, SIZE / img.height);
    const w = Math.round(img.width * s), h = Math.round(img.height * s);
    const c = canvas(SIZE, SIZE);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    const data = ctx.getImageData(0, 0, SIZE, SIZE);
    const d = data.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      let on = d[i + 3] > 40 && (invert ? lum >= threshold : lum < threshold);
      d[i] = d[i + 1] = d[i + 2] = 0;
      d[i + 3] = on ? 255 : 0;
    }
    ctx.putImageData(data, 0, 0);
    return c;
  }

  /** PSD の stamp レイヤーの形（色は問わず、不透明なところ）を黒一色で、正方形に収める。 */
  function fromLayer(layerCanvas) {
    const c = canvas(SIZE, SIZE);
    const ctx = c.getContext('2d');
    const s = Math.min(SIZE / layerCanvas.width, SIZE / layerCanvas.height) * 0.96;
    const w = layerCanvas.width * s, h = layerCanvas.height * s;
    ctx.drawImage(layerCanvas, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SIZE, SIZE);
    return c;
  }

  const FONTS = {
    mincho: '"Hiragino Mincho ProN", "Yu Mincho", "YuMincho", "Noto Serif JP", serif',
    gothic: '"Hiragino Sans", "Yu Gothic", "Noto Sans JP", sans-serif',
    round: '"Hiragino Maru Gothic ProN", "BIZ UDGothic", "Zen Maru Gothic", "Noto Sans JP", sans-serif',
  };

  /** 枠を描く。描いた枠の内側の大きさ（中身を入れられる一辺）を返す。 */
  function drawFrame(ctx, frame, weight) {
    const lw = 22 * weight;
    const r = SIZE / 2 - lw;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = lw;
    if (frame === 'none') return SIZE;
    if (frame === 'square') {
      ctx.strokeRect(lw, lw, SIZE - lw * 2, SIZE - lw * 2);
      return SIZE - lw * 4;
    }
    ctx.beginPath(); ctx.arc(SIZE / 2, SIZE / 2, r, 0, Math.PI * 2); ctx.stroke();
    if (frame === 'double') {
      ctx.lineWidth = lw * 0.45;
      ctx.beginPath(); ctx.arc(SIZE / 2, SIZE / 2, r - lw * 1.4, 0, Math.PI * 2); ctx.stroke();
      return r * 1.35 - lw * 2;
    }
    return r * 1.35;
  }

  /** 形（黒一色）を枠の中に収め直す。 */
  function withFrame(shape, frame, weight = 1) {
    if (!shape || frame === 'none') return shape;
    const c = canvas(SIZE, SIZE);
    const ctx = c.getContext('2d');
    const inner = drawFrame(ctx, frame, weight) * 0.95;
    ctx.drawImage(shape, (SIZE - inner) / 2, (SIZE - inner) / 2, inner, inner);
    return c;
  }

  /**
   * 文字でスタンプを作る。frame：circle（丸）/ double（二重丸）/ square（角）。
   * 1 文字は大きく 1 つ、2〜3 文字は縦書き、4 文字は 2×2（右上から縦に読む）。
   */
  function fromText(text, { frame = 'circle', font = 'mincho', weight = 1 } = {}) {
    const chars = [...(text || '').replace(/\s/g, '')].slice(0, 4);
    const c = canvas(SIZE, SIZE);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000';
    const inner = drawFrame(ctx, frame, weight);
    if (!chars.length) return c;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontWeight = weight >= 1 ? 700 : 400;
    const put = (ch, x, y, size) => {
      ctx.font = `${fontWeight} ${size}px ${FONTS[font] || FONTS.mincho}`;
      ctx.fillText(ch, x, y);
    };
    const cx = SIZE / 2, cy = SIZE / 2;
    if (chars.length === 1) {
      put(chars[0], cx, cy + inner * 0.03, inner * 0.82);
    } else if (chars.length <= 3) {
      const size = inner / chars.length * 0.98;
      chars.forEach((ch, i) => put(ch, cx, cy + (i - (chars.length - 1) / 2) * size, size));
    } else {
      const size = inner / 2 * 0.88;
      // 右の列から縦に読む（はんこの読み順）
      const pos = [[1, 0], [1, 1], [0, 0], [0, 1]];
      chars.forEach((ch, i) => put(ch, cx + (pos[i][0] - 0.5) * size, cy + (pos[i][1] - 0.5) * size, size));
    }
    return c;
  }

  /** 朱肉の色で、かすれ（点々）を少し入れて描く（アプリでの見え方の目安）。 */
  function paintInk(target, shape, x, y, size, seed = 7) {
    const tmp = canvas(Math.round(size), Math.round(size));
    const t = tmp.getContext('2d');
    t.drawImage(shape, 0, 0, size, size);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = RED;
    t.fillRect(0, 0, size, size);
    t.globalCompositeOperation = 'destination-out';
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < size * 1.6; i++) {
      t.globalAlpha = 0.2 + rnd() * 0.5;
      t.beginPath();
      t.arc(rnd() * size, rnd() * size, 0.5 + rnd() * size * 0.012, 0, Math.PI * 2);
      t.fill();
    }
    target.drawImage(tmp, x, y);
  }

  /** 黒以外の色や半透明が多い形か（スタンプは黒一色の想定なので注意を出す）。 */
  function looksColored(c) {
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    let colored = 0, total = 0;
    for (let i = 0; i < d.length; i += 16) {
      if (d[i + 3] === 0) continue;
      total++;
      if (d[i] + d[i + 1] + d[i + 2] > 120) colored++;
    }
    return total > 0 && colored / total > 0.2;
  }

  MM.stamp = { fromImage, fromLayer, fromText, withFrame, paintInk, looksColored, SIZE, RED };
})(window.MM = window.MM || {});
