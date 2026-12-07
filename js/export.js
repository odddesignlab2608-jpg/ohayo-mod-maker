// パーツを合成・縮小・切り詰めして PNG にし、キャンバス上の位置を記録する。
// tools/psd_export/psd_export/export.py・config.py と同じ決まりごと（ブラウザ版）。
(function (MM) {
  'use strict';

  const { skipped, isGroup, IRIS_LAYERS, MOUTH_SHAPES } = MM.structure;

  // ボイスの枠（01_character_spec.md「ボイスと印影」）。
  const VOICE_SLOTS = ['greeting', 'tap', 'start', 'next', 'complete'];

  // PSD の合成モード → canvas の合成方法。ここに無いものは「通常」で重ねて注意を出す。
  const BLEND = {
    normal: 'source-over',
    'pass through': 'source-over',
    multiply: 'multiply',
    screen: 'screen',
    overlay: 'overlay',
    darken: 'darken',
    lighten: 'lighten',
    'color dodge': 'color-dodge',
    'color burn': 'color-burn',
    'hard light': 'hard-light',
    'soft light': 'soft-light',
    difference: 'difference',
    exclusion: 'exclusion',
    hue: 'hue',
    saturation: 'saturation',
    color: 'color',
    luminosity: 'luminosity',
    'linear dodge': 'lighter',
  };

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }
  const ctx2d = (c) => c.getContext('2d', { willReadFrequently: true });

  /** 描かれている範囲 [x0, y0, x1, y1)（空なら null）。 */
  function alphaBox(c) {
    const { width: w, height: h } = c;
    const data = ctx2d(c).getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        if (data[row + x * 4 + 3] !== 0) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          y1 = y;
        }
      }
    }
    return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
  }

  class Exporter {
    /** @param width 書き出す幅（PSD がこれより小さければ拡大しない） */
    constructor(psd, structure, width, report) {
      this.psd = psd;
      this.s = structure;
      this.report = report;
      this.scale = Math.min(1, width / psd.width);
      this.cw = Math.round(psd.width * this.scale);
      this.ch = Math.round(psd.height * this.scale);
      /** 相対パス → { canvas（切り詰め後）, x, y, full（キャンバス全体） } */
      this.files = new Map();
      this.warnedBlend = new Set();
    }

    // --- 合成（PSD の大きさのまま） ---

    /** レイヤーのマスクを当てる。 */
    _applyMask(layer, c) {
      const mask = layer.mask;
      if (!mask || mask.disabled || !mask.canvas) return;
      const m = canvas(c.width, c.height);
      const mc = ctx2d(m);
      const fill = mask.defaultColor || 0;
      mc.fillStyle = `rgb(${fill},${fill},${fill})`;
      mc.fillRect(0, 0, m.width, m.height);
      mc.drawImage(mask.canvas, mask.left || 0, mask.top || 0);
      // 明るさを不透明度にする
      const img = mc.getImageData(0, 0, m.width, m.height);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        d[i + 3] = d[i];
      }
      mc.putImageData(img, 0, 0);
      const cc = ctx2d(c);
      cc.globalCompositeOperation = 'destination-in';
      cc.drawImage(m, 0, 0);
      cc.globalCompositeOperation = 'source-over';
    }

    _blend(layer, path) {
      const mode = layer.blendMode || 'normal';
      const op = BLEND[mode];
      if (!op && !this.warnedBlend.has(path)) {
        this.warnedBlend.add(path);
        this.report.warnings.push(`「${path}」の合成モード「${mode}」はブラウザで再現できないので「通常」で重ねます。気になる場合は書き出し用コピーで結合してください`);
      }
      return op || 'source-over';
    }

    /**
     * レイヤー（フォルダなら中身を合成）を PSD 全体の大きさの canvas で返す。
     * 目のコマなどは作業中に非表示にしていることが多いので、表示・非表示に関係なく合成する。
     */
    _compose(layer, path) {
      const out = canvas(this.psd.width, this.psd.height);
      if (isGroup(layer)) {
        const ctx = ctx2d(out);
        const kids = layer.children.filter((c) => !skipped(c));
        for (let i = 0; i < kids.length; i++) {
          const base = kids[i];
          if (base.clipping) continue; // 下に土台が無いクリッピングは無視
          let piece = this._compose(base, `${path}/${base.name}`);
          // すぐ上に続くクリッピングのレイヤーを、土台の形で切り抜いて重ねる
          while (i + 1 < kids.length && kids[i + 1].clipping) {
            const clip = kids[++i];
            const top = this._compose(clip, `${path}/${clip.name}`);
            const mixed = canvas(out.width, out.height);
            const mc = ctx2d(mixed);
            // 色だけを不透明な下地として合成し、最後に元の透明度を一度だけ戻す。
            const opaque = ctx2d(piece).getImageData(0, 0, piece.width, piece.height);
            for (let p = 3; p < opaque.data.length; p += 4) opaque.data[p] = 255;
            mc.putImageData(opaque, 0, 0);
            mc.globalCompositeOperation = this._blend(clip, `${path}/${clip.name}`);
            mc.globalAlpha = clip.opacity ?? 1;
            mc.drawImage(top, 0, 0);
            mc.globalAlpha = 1;
            mc.globalCompositeOperation = 'destination-in';
            mc.drawImage(piece, 0, 0);
            piece = mixed;
          }
          ctx.globalCompositeOperation = this._blend(base, `${path}/${base.name}`);
          ctx.globalAlpha = base.opacity ?? 1;
          ctx.drawImage(piece, 0, 0);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        }
      } else if (layer.canvas) {
        ctx2d(out).drawImage(layer.canvas, layer.left || 0, layer.top || 0);
      }
      this._applyMask(layer, out);
      return out;
    }

    /** 合成して書き出す大きさに縮めた、キャンバス全体の画像（空なら null）。 */
    render(layer, path) {
      let full;
      try {
        full = this._compose(layer, path);
      } catch (e) {
        this.report.errors.push(`「${path}」を合成できませんでした（${e.message}）。クリスタ特有の機能を使っていれば、書き出し用コピーで結合してください`);
        return null;
      }
      if (!alphaBox(full)) {
        this.report.errors.push(`「${path}」が空です（描かれていません）`);
        return null;
      }
      if (this.scale === 1) return full;
      const small = canvas(this.cw, this.ch);
      const c = ctx2d(small);
      c.imageSmoothingQuality = 'high';
      c.drawImage(full, 0, 0, this.cw, this.ch);
      return small;
    }

    /** 透明な余白を切り詰めて登録し、parts 用の位置を返す。 */
    save(full, relative) {
      const box = alphaBox(full);
      if (!box) throw new Error(`${relative} が空です`);
      const [x0, y0, x1, y1] = box;
      const cropped = canvas(x1 - x0, y1 - y0);
      ctx2d(cropped).drawImage(full, -x0, -y0);
      this.files.set(relative, { canvas: cropped, x: x0, y: y0, full });
      return { file: relative, x: x0, y: y0 };
    }

    part(layer, path, relative) {
      const image = this.render(layer, path);
      return image ? this.save(image, relative) : null;
    }

    // --- パーツごと ---

    exportParts() {
      const s = this.s;
      const parts = {};
      for (const name of ['hair_back', 'body_idle', 'body_praise', 'front']) {
        if (s.parts[name]) {
          const e = this.part(s.parts[name], name, `parts/${name}.png`);
          if (e) parts[name] = e;
        }
      }
      const faces = {};
      for (const face of Object.values(s.faces)) {
        const eyes = [];
        for (const eye of face.eyes) {
          const base = `parts/${face.name}/eyes/${eye.fullName}`;
          const path = `${face.name}/eyes/${eye.fullName}`;
          const frame = eye.iris ? this._iris(eye.iris, path, base) : this.part(eye.layer, path, `${base}.png`);
          if (frame) eyes.push({ name: eye.fullName, ...frame });
        }
        const mouth = {};
        for (const shape of MOUTH_SHAPES) {
          if (face.mouth[shape]) {
            const e = this.part(face.mouth[shape], `${face.name}/mouth/${shape}`, `parts/${face.name}/mouth/${shape}.png`);
            if (e) mouth[shape] = e;
          }
        }
        faces[face.name] = { eyes, mouth };
      }
      parts.faces = faces;
      const hair = [];
      for (const strand of s.hair) {
        const e = this.part(strand.art, `${strand.name}/art`, `parts/${strand.name}.png`);
        const pivot = this._pivot(strand.pivot, `${strand.name}/pivot`);
        if (e && pivot) hair.push({ part: strand.name, ...e, pivot });
      }
      if (hair.length) parts.hair = hair;
      return parts;
    }

    /** 動く目：4 枚を別々に書き出し、黒目と影は白目の形で切り抜く。予備に重ねた 1 枚も書き出す。 */
    _iris(layers, path, base) {
      const images = {};
      for (const n of IRIS_LAYERS) images[n] = this.render(layers[n], `${path}/${n}`);
      if (IRIS_LAYERS.some((n) => !images[n])) return null;
      if (layers.highlight) {
        const highlight = this.render(layers.highlight, `${path}/highlight`);
        if (!highlight) return null;
        const c = ctx2d(images.iris); c.save(); c.globalCompositeOperation = 'source-atop'; c.drawImage(highlight, 0, 0); c.restore();
      }
      for (const n of ['shadow']) {
        const c = ctx2d(images[n]);
        c.globalCompositeOperation = 'destination-in';
        c.drawImage(images.white, 0, 0);
        c.globalCompositeOperation = 'source-over';
      }
      const iris = {};
      for (const n of IRIS_LAYERS) iris[n] = this.save(images[n], `${base}_${n}.png`);
      const combined = canvas(this.cw, this.ch);
      const cc = ctx2d(combined);
      cc.drawImage(images.white, 0, 0);
      const clippedIris = canvas(this.cw, this.ch), ic = ctx2d(clippedIris);
      ic.drawImage(images.iris, 0, 0); ic.globalCompositeOperation = 'destination-in'; ic.drawImage(images.white, 0, 0);
      cc.drawImage(clippedIris, 0, 0);
      cc.globalCompositeOperation = 'multiply';
      cc.drawImage(images.shadow, 0, 0);
      cc.globalCompositeOperation = 'source-over';
      cc.drawImage(images.line, 0, 0);
      const frame = this.save(combined, `${base}.png`);
      frame.iris = iris;
      return frame;
    }

    /** pivot（小さな点）の中心をキャンバス座標で返す。 */
    _pivot(layer, path) {
      const full = this._compose(layer, path);
      const box = alphaBox(full);
      if (!box) {
        this.report.errors.push(`「${path}」が空です。支点に小さな点を描いてください`);
        return null;
      }
      const cx = (box[0] + box[2] - 1) / 2;
      const cy = (box[1] + box[3] - 1) / 2;
      return { x: Math.round(cx * this.scale), y: Math.round(cy * this.scale) };
    }

    exportStamp() {
      const layer = this.s.parts.stamp;
      if (!layer) return null;
      const image = this.render(layer, 'stamp');
      if (!image) return null;
      this.save(image, 'stamp.png');
      return 'stamp.png';
    }
  }

  // --- config.json ---

  const DEFAULTS = {
    states: {
      idle: { body: 'body_idle', face: 'face_normal' },
      praise: { body: 'body_praise', face: 'face_smile' },
    },
    breath: { period_sec: 3.5, scale: 0.01 },
    blink: { interval_sec: [2.5, 6.0], frames_ms: [30, 30, 60, 40, 40, 40] },
    mouth: { flap_fps: 10 },
  };

  function hasIris(parts) {
    return Object.values(parts.faces || {}).some((f) => f.eyes.some((e) => e.iris));
  }

  /** config.json の下書き。settings は画面で直した調整値（あれば優先）。 */
  function buildConfig({ id, name, level, canvasSize, parts, stamp, voices, settings, author, version, cv, icon, morningNotice }) {
    const st = settings || {};
    const config = {
      format_version: st.motion_rig ? 2 : 1,
      level: level ?? 2,
      id,
      name,
      canvas: { width: canvasSize[0], height: canvasSize[1] },
      states: st.states || DEFAULTS.states,
      breath: st.breath || DEFAULTS.breath,
      blink: st.blink || DEFAULTS.blink,
      mouth: st.mouth || DEFAULTS.mouth,
      home_placement: { scale: 1, x: 0, y: 0, ...(st.home_placement || {}) },
    };
    if (hasIris(parts)) config.iris = st.iris || { max_offset_px: 6, gyro: true };
    const hair = parts.hair || [];
    if (hair.length) {
      const kept = Object.fromEntries((st.hair || []).map((h) => [h.part, h]));
      config.hair = hair.map((h) => kept[h.part] || { part: h.part, angle_deg: 3, period_sec: 2.8 });
    }
    // 任意の項目（01_character_spec.md）。空なら書かない。
    if (author) config.author = author;
    if (version) config.version = version;
    if (cv) config.cv = cv;
    const notice = morningNotice?.trim().replace(/\s+/gu, ' ');
    if (notice) config.morning_notice = notice.slice(0, 80);
    config.voices = voices || {};
    if (stamp) config.stamp = stamp;
    if (icon) config.icon = icon;
    if (st.cutin_face) config.cutin_face = st.cutin_face;
    config.parts = parts;
    if (st.motion_rig) config.motion_rig = JSON.parse(JSON.stringify(st.motion_rig));
    if (Array.isArray(st.maker_motion_off) && st.maker_motion_off.length) {
      config.maker_motion_off = st.maker_motion_off.filter((key) => typeof key === 'string');
    }
    return config;
  }

  // 制作ファイルには調整値を残し、プレビューと完成MODには有効な動きだけを渡す。
  function effectiveMotionConfig(config) {
    const { maker_motion_off = [], ...result } = config;
    const off = new Set(maker_motion_off);
    if (!off.size) return result;
    if (off.has('breath')) result.breath = { ...result.breath, scale: 0 };
    if (off.has('gaze') && result.iris) {
      result.iris = { ...result.iris, gyro: false, max_offset_px: 0,
        offset_limits_px: { left: 0, right: 0, up: 0, down: 0 } };
    }
    if (off.has('blink') || off.has('mouth')) {
      const faces = Object.fromEntries(Object.entries(result.parts.faces).map(([id, face]) => {
        const eyes = off.has('blink') ? [face.eyes[0], face.eyes[0]] : face.eyes;
        const mouth = off.has('mouth') ? { close: face.mouth.close, half: face.mouth.close, open: face.mouth.close } : face.mouth;
        return [id, { ...face, eyes, mouth }];
      }));
      result.parts = { ...result.parts, faces };
    }
    if (result.hair) {
      result.hair = result.hair.map((strand) => off.has('hair:' + strand.part)
        ? { ...strand, angle_deg: 0 } : strand);
    }
    if (result.motion_rig) {
      const rig = result.motion_rig;
      const bones = rig.bones.map((bone) => off.has('bone:' + bone.id)
        ? { ...bone, angle_deg: 0, move_x: 0, move_y: 0 } : bone);
      result.motion_rig = { ...rig, bones };
      if (rig.bends) {
        result.motion_rig.bends = Object.fromEntries(Object.entries(rig.bends).map(([file, bend]) =>
          [file, off.has('bend:' + file) ? { ...bend, amplitude_px: 0 } : bend]));
      }
    }
    return result;
  }

  /** ファイル名の頭（greeting_ など）から枠を推し量る。分からなければ null。 */
  function guessSlot(fileName) {
    return VOICE_SLOTS.find((s) => fileName.startsWith(`${s}_`)) || null;
  }

  MM.exporter = { Exporter, buildConfig, effectiveMotionConfig, guessSlot, alphaBox, DEFAULTS, VOICE_SLOTS, canvas, ctx2d };
})(window.MM = window.MM || {});
