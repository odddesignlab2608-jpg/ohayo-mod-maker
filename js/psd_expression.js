// 任意の名前の PSD を、表示する差分を選んで1枚に合成する。原本は変更しない。
(function (root) {
  'use strict';
  const OPS = { normal: 'source-over', 'pass through': 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', 'color dodge': 'color-dodge', 'color burn': 'color-burn', 'hard light': 'hard-light', 'soft light': 'soft-light', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity', 'linear dodge': 'lighter' };
  function indexLayers(psd) {
    const entries = [];
    function walk(children, parent = null) {
      (children || []).forEach((layer, i) => {
        const id = parent ? `${parent.id}.${i}` : `${i}`;
        const entry = { id, layer, parent, children: [], path: parent ? `${parent.path} / ${layer.name}` : layer.name };
        entries.push(entry); if (parent) parent.children.push(entry);
        walk(layer.children, entry);
      });
    }
    walk(psd.children);
    return entries;
  }
  function suggestGroups(entries) {
    const find = (names) => entries.find((e) => e.children.length && names.includes(e.layer.name.trim().toLowerCase()))?.id || '';
    return { eyes: find(['目', '眼', 'eyes', 'eye']), mouth: find(['口', 'mouth']) };
  }
  function selectionOverrides(entries, choices = [], manual = {}) {
    const byId = new Map(entries.map((e) => [e.id, e]));
    const result = new Map(Object.entries(manual));
    const groups = choices.filter((c) => c.groupId);
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i].groupId, b = groups[j].groupId;
      if (a === b || a.startsWith(b + '.') || b.startsWith(a + '.')) throw new Error('目と口には、重ならない別々のフォルダを選んでください');
    }
    for (const choice of groups) {
      const group = byId.get(choice.groupId);
      if (!group?.children.length) throw new Error('差分のフォルダを選び直してください');
      if (!choice.selectedId) continue;
      if (!group.children.some((e) => e.id === choice.selectedId)) throw new Error('選んだ差分がフォルダにありません');
      const shown = new Set([choice.selectedId, ...(choice.sharedIds || [])]);
      for (let i = 0; i < group.children.length; i++) {
        if (!shown.has(group.children[i].id) || !group.children[i].layer.clipping) continue;
        let base = i - 1;
        while (base >= 0 && group.children[base].layer.clipping) base--;
        if (base >= 0) shown.add(group.children[base].id);
      }
      for (const child of group.children) result.set(child.id, shown.has(child.id));
      for (let ancestor = group; ancestor; ancestor = ancestor.parent) result.set(ancestor.id, true);
    }
    return result;
  }
  function channel(mode, b, s) {
    switch (mode) {
      case 'normal': return s;
      case 'multiply': return b * s;
      case 'screen': return b + s - b * s;
      case 'overlay': return b <= .5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
      case 'hard light': return s <= .5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
      case 'soft light': return s <= .5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * ((b <= .25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b);
      case 'darken': return Math.min(b, s);
      case 'lighten': return Math.max(b, s);
      case 'difference': return Math.abs(b - s);
      case 'exclusion': return b + s - 2 * b * s;
      case 'color dodge': return s === 1 ? 1 : Math.min(1, b / (1 - s));
      case 'color burn': return s === 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
      case 'linear dodge': return Math.min(1, b + s);
      default: throw new Error(`クリッピングの合成「${mode}」はまだ対応していません。基準のPNGで取り込んでください`);
    }
  }
  class Composer {
    constructor(psd, createCanvas) {
      if (!(psd.width > 0 && psd.height > 0) || psd.width * psd.height > 24000000) throw new Error('PSDは合計2400万画素までにしてください');
      this.psd = psd; this.createCanvas = createCanvas;
      this.entries = indexLayers(psd); this.roots = this.entries.filter((e) => !e.parent);
    }
    canvas(w = this.psd.width, h = this.psd.height) { return this.createCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); }
    visible(entry, overrides) { return overrides.has(entry.id) ? overrides.get(entry.id) : !entry.layer.hidden; }
    mode(entry) {
      const mode = entry.layer.blendMode || 'normal';
      if (!(mode in OPS)) throw new Error(`「${entry.path}」の合成「${mode}」は未対応です。基準のPNGで取り込んでください`);
      return mode;
    }
    applyMask(layer, image) {
      if (!layer.mask || layer.mask.disabled) return;
      if (!layer.mask.canvas) throw new Error('描画できないレイヤーマスクがあります');
      const mask = this.canvas(), ctx = mask.getContext('2d');
      const value = layer.mask.defaultColor || 0;
      ctx.fillStyle = `rgb(${value},${value},${value})`; ctx.fillRect(0, 0, mask.width, mask.height);
      ctx.drawImage(layer.mask.canvas, layer.mask.left || 0, layer.mask.top || 0);
      const pixels = ctx.getImageData(0, 0, mask.width, mask.height);
      for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = pixels.data[i];
      ctx.putImageData(pixels, 0, 0);
      const target = image.getContext('2d'); target.save(); target.globalCompositeOperation = 'destination-in'; target.drawImage(mask, 0, 0); target.restore();
      mask.width = 1;
    }
    node(entry, overrides) {
      const image = this.canvas(), layer = entry.layer, ctx = image.getContext('2d');
      if (layer.adjustment || layer.vectorMask || (layer.effects && !layer.effects.disabled)) throw new Error(`「${entry.path}」に、この試作で再現を確認できない効果があります。基準のPNGをご利用ください`);
      if (entry.children.length) this.stack(entry.children, ctx, overrides);
      else if (layer.canvas) ctx.drawImage(layer.canvas, layer.left || 0, layer.top || 0);
      this.applyMask(layer, image);
      return image;
    }
    clip(base, overlay, entry) {
      const mode = this.mode(entry), layer = entry.layer;
      // クリッピングは土台の不透明度を保つ。半透明の縁へ同じ土台を2度重ねない。
      const x = Math.max(0, layer.canvas ? layer.left || 0 : 0), y = Math.max(0, layer.canvas ? layer.top || 0 : 0);
      const w = Math.min(base.width - x, layer.canvas?.width || base.width), h = Math.min(base.height - y, layer.canvas?.height || base.height);
      if (w <= 0 || h <= 0) return;
      const ctx = base.getContext('2d'), b = ctx.getImageData(x, y, w, h), s = overlay.getContext('2d').getImageData(x, y, w, h);
      for (let i = 0; i < b.data.length; i += 4) {
        if (!b.data[i + 3]) continue;
        const a = s.data[i + 3] / 255 * (layer.opacity ?? 1);
        if (!a) continue;
        for (let c = 0; c < 3; c++) b.data[i + c] = 255 * ((1 - a) * b.data[i + c] / 255 + a * channel(mode, b.data[i + c] / 255, s.data[i + c] / 255));
      }
      ctx.putImageData(b, x, y);
    }
    stack(entries, ctx, overrides) {
      for (let i = 0; i < entries.length; i++) {
        const base = entries[i]; if (base.layer.clipping) continue;
        const clips = []; while (i + 1 < entries.length && entries[i + 1].layer.clipping) clips.push(entries[++i]);
        if (!this.visible(base, overrides)) continue;
        const mode = this.mode(base);
        if (base.children.length && mode === 'pass through' && (base.layer.opacity ?? 1) === 1 && !base.layer.mask && !base.layer.effects && !clips.length) {
          this.stack(base.children, ctx, overrides); continue;
        }
        const piece = this.node(base, overrides);
        for (const clip of clips) {
          if (!this.visible(clip, overrides)) continue;
          const overlay = this.node(clip, overrides); this.clip(piece, overlay, clip); overlay.width = 1;
        }
        ctx.save(); ctx.globalCompositeOperation = OPS[mode]; ctx.globalAlpha = base.layer.opacity ?? 1; ctx.drawImage(piece, 0, 0); ctx.restore();
        piece.width = 1;
      }
    }
    render(overrides = new Map()) { const out = this.canvas(); this.stack(this.roots, out.getContext('2d'), overrides); return out; }
    thumbnail(groupId, selectedId) {
      const entry = this.entries.find((e) => e.id === groupId);
      const overrides = selectionOverrides(this.entries, [{ groupId, selectedId }]);
      const full = this.node(entry, overrides), box = alphaBox(full), out = this.canvas(128, 88);
      if (box) {
        const [x, y, w, h] = box, scale = Math.min(112 / w, 72 / h);
        out.getContext('2d').drawImage(full, x, y, w, h, (128 - w * scale) / 2, (88 - h * scale) / 2, w * scale, h * scale);
      }
      full.width = 1; return out;
    }
  }
  function alphaBox(canvas) {
    const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let x0 = canvas.width, y0 = canvas.height, x1 = -1, y1 = -1;
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) if (d[(y * canvas.width + x) * 4 + 3]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
  }
  function portrait(source, createCanvas, trim = true) {
    const box = trim ? alphaBox(source) : [0, 0, source.width, source.height];
    if (!box) throw new Error('表示する絵がありません');
    const result = createCanvas(1080, 1350), [x, y, w, h] = box;
    const scale = Math.min(972 / w, 1215 / h);
    result.getContext('2d').drawImage(source, x, y, w, h, (1080 - w * scale) / 2, (1350 - h * scale) / 2, w * scale, h * scale);
    return result;
  }
  function flatConfig(id, name, author = '') {
    const blank = { file: 'parts/blank.png', x: 0, y: 0 };
    const face = { eyes: [{ name: '1_open', ...blank }, { name: '2_closed', ...blank }], mouth: { close: blank, half: blank, open: blank } };
    return { format_version: 1, level: 1, id, name, author, canvas: { width: 1080, height: 1350 },
      states: { idle: { body: 'portrait', face: 'face_normal' }, praise: { body: 'portrait', face: 'face_smile' } },
      breath: { period_sec: 3.5, scale: 0 }, blink: { interval_sec: [2.5, 6], frames_ms: [30, 30, 60, 40, 40, 40] }, mouth: { flap_fps: 10 },
      voices: {}, stamp: 'stamp.png', icon: 'icon.png', cutin_face: { x: 0, y: 0, width: 1080, height: 1350 },
      parts: { portrait: { file: 'parts/portrait.png', x: 0, y: 0 }, faces: { face_normal: face, face_smile: face } } };
  }
  const api = { indexLayers, suggestGroups, selectionOverrides, Composer, alphaBox, portrait, flatConfig, channel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.MM = root.MM || {}).expression = api;
})(globalThis);
