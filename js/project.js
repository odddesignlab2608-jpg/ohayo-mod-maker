// 制作ファイルはアプリ用 MOD と別形式。未入力の名前・未完成の印影も保存する。
(function (MM) {
  'use strict';
  const FORMAT = 'ohayo-project';
  const VERSION = 1;
  const REVIEW_VERSION = 3; // 表示条件と補完記録を古いメーカーで失わないため。
  const JOINT_VERSION = 2; // 古いメーカーで関節データを黙って失わないため。
  const RIG_VERSION = 4;
  const MOTION_SWITCH_VERSION = 5;
  const imageCache = new WeakMap();
  const voiceCache = new WeakMap();
  const imageData = (c) => {
    if (!c) return null;
    if (!imageCache.has(c)) imageCache.set(c, c.toDataURL('image/png'));
    return imageCache.get(c);
  };
  const fileData = (file) => {
    if (!voiceCache.has(file)) voiceCache.set(file, new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`音声 ${file.name} を保存できません`));
      reader.readAsDataURL(new Blob([file], { type: 'audio/mpeg' }));
    }));
    return voiceCache.get(file);
  };

  class History {
    constructor(limit = 30) { this.limit = limit; this.items = []; this.index = -1; }
    push(snapshot) {
      if (this.items[this.index]?.key === snapshot.key) return;
      this.items.splice(this.index + 1);
      this.items.push(snapshot);
      if (this.items.length > this.limit) this.items.shift();
      this.index = this.items.length - 1;
    }
    get canUndo() { return this.index > 0; }
    get canRedo() { return this.index < this.items.length - 1; }
    undo() { return this.canUndo ? this.items[--this.index] : null; }
    redo() { return this.canRedo ? this.items[++this.index] : null; }
  }

  async function encode(s) {
    return JSON.stringify({
      format: FORMAT,
      version: s.config.maker_motion_off?.length ? MOTION_SWITCH_VERSION
        : s.config.motion_rig ? RIG_VERSION
        : (s.homeProfile || s.homeOptions || s.workNotes?.entries?.length || s.workNotes?.sourceRecord) ? REVIEW_VERSION
        : s.jointEditor ? JOINT_VERSION : VERSION,
      saved_at: new Date().toISOString(),
      homeProfile: s.homeProfile || null, homeOptions: s.homeOptions || null, workNotes: s.workNotes || null,
      config: s.config, controls: s.controls, tab: s.tab, view: s.view, baseFramesMs: s.baseFramesMs,
      files: [...s.files].map(([name, f]) => ({ name, x: f.x, y: f.y, image: imageData(f.canvas) })),
      icon: imageData(s.icon), overlay: imageData(s.overlay),
      stamp: { src: s.stamp.src, psdShape: imageData(s.stamp.psdShape), image: imageData(s.stamp.image), shape: imageData(s.stamp.shape) },
      jointEditor: s.jointEditor ? { ...s.jointEditor,
        normal: { ...s.jointEditor.normal, canvas: undefined, image: imageData(s.jointEditor.normal.canvas) },
        alternate: s.jointEditor.alternate ? { ...s.jointEditor.alternate, canvas: undefined, image: imageData(s.jointEditor.alternate.canvas) } : null,
      } : null,
      voices: await Promise.all(s.voices.map(async (v) => ({ name: v.file.name, slot: v.slot, data: await fileData(v.file) }))),
    });
  }

  function dataBlob(data, image = false) {
    const match = typeof data === 'string' && data.match(/^data:(image\/png|audio\/mpeg|application\/octet-stream);base64,([A-Za-z0-9+/=\r\n]*)$/);
    if (!match || (image && match[1] !== 'image/png')) throw new Error('制作ファイルの画像・音声の形式が違います');
    const binary = atob(match[2]);
    return new Blob([Uint8Array.from(binary, (c) => c.charCodeAt(0))], { type: match[1] });
  }

  async function decode(text, decodeImage) {
    const p = JSON.parse(text);
    if (!p || p.format !== FORMAT || ![VERSION, JOINT_VERSION, REVIEW_VERSION, RIG_VERSION, MOTION_SWITCH_VERSION].includes(p.version)) throw new Error('対応する Ohayo! 制作ファイルではありません');
    if (p.version === JOINT_VERSION && !p.jointEditor) throw new Error('関節の制作設定が足りません');
    if (!p.config || !p.config.parts || !p.config.states || !p.config.canvas || !p.controls ||
        !Array.isArray(p.files) || !p.files.length || !Array.isArray(p.voices) || !p.stamp) {
      throw new Error('制作ファイルの設定や素材の一覧が足りません');
    }
    if (![p.config.canvas.width, p.config.canvas.height].every((n) => Number.isFinite(n) && n > 0)) throw new Error('キャンバスの大きさが不正です');
    const off = p.config.maker_motion_off;
    if (off !== undefined && (p.version !== MOTION_SWITCH_VERSION ||
        !Array.isArray(off) || off.some((key) => typeof key !== 'string'))) {
      throw new Error('動きの切り替えに対応した制作ファイルで開いてください');
    }
    if (p.config.iris != null && MM.animator?.irisOffset) MM.animator.irisOffset(p.config.iris, [0, 0]);
    for (const mood of ['idle', 'praise']) {
      const pose = p.config.states[mood];
      const face = pose && p.config.parts.faces?.[pose.face];
      if (!pose || !p.config.parts[pose.body] || !face || !Array.isArray(face.eyes) || face.eyes.length < 2 || !face.mouth) throw new Error('体・表情の設定が足りません');
    }
    if (p.homeProfile && !MM.homeGeometry) throw new Error('表示条件に対応したメーカーで開いてください');
    if (p.workNotes && !MM.workNotes) throw new Error('補完記録に対応したメーカーで開いてください');
    if(p.homeOptions && (typeof p.homeOptions!=='object'||Array.isArray(p.homeOptions)||['ui','guides','ghost'].some((k)=>typeof p.homeOptions[k]!=='boolean')))throw new Error('ホームの表示切替を確認してください');
    const homeOptions=p.homeOptions||null;
    const homeProfile = p.homeProfile ? MM.homeGeometry.normalize(p.homeProfile) : null;
    const workNotes = MM.workNotes ? MM.workNotes.validate(p.workNotes) : null;
    const image = async (data) => data ? decodeImage(dataBlob(data, true)) : null;
    const files = new Map();
    for (const f of p.files) {
      if (typeof f.name !== 'string' || !/^[^/\\:]+(?:\/[^/\\:]+)*\.png$/i.test(f.name) || f.name.split('/').some((v) => v === '..') ||
          !Number.isFinite(f.x) || !Number.isFinite(f.y) || !f.image) throw new Error('パーツの名前・位置・画像を確かめてください');
      files.set(f.name, { canvas: await image(f.image), x: f.x, y: f.y });
    }
    if (p.config.motion_rig || p.version === RIG_VERSION || p.config.format_version === 2) {
      if (![RIG_VERSION, MOTION_SWITCH_VERSION].includes(p.version) ||
          p.config.format_version !== 2) throw new Error('関節に対応した制作ファイルで保存してください');
      MM.motionRig.validate(p.config.motion_rig, p.config.canvas, files);
    }
    const voices = p.voices.map((v) => {
      if (typeof v.name !== 'string' || ![...MM.exporter.VOICE_SLOTS, 'order', 'stamp'].includes(v.slot)) throw new Error('ボイスの名前・枠を確かめてください');
      return { file: new File([dataBlob(v.data)], v.name, { type: 'audio/mpeg' }), slot: v.slot };
    });
    let jointEditor = null;
    if (p.jointEditor) {
      if (!MM.makerJoint) throw new Error('関節の制作設定に対応したメーカーを使ってください');
      MM.makerJoint.validateMetadata(p.jointEditor);
      const record = async (r) => {
        if (!r) return null;
        if (!r.image) throw new Error('関節の表情画像がありません');
        const canvas = await image(r.image);
        if (canvas.width !== 432 || canvas.height !== 540) throw new Error('関節の表情画像の大きさが違います');
        const { image: ignored, ...metadata } = r;
        return { ...metadata, canvas };
      };
      jointEditor = { ...p.jointEditor, normal: await record(p.jointEditor.normal), alternate: await record(p.jointEditor.alternate) };
    }
    return {
      config: p.config, controls: p.controls, tab: p.tab, view: p.view, files, voices,
      jointEditor, homeProfile, homeOptions, workNotes,
      baseFramesMs: Array.isArray(p.baseFramesMs) && p.baseFramesMs.length && p.baseFramesMs.every((n) => Number.isFinite(n) && n > 0) ? p.baseFramesMs : p.config.blink?.frames_ms,
      icon: await image(p.icon), overlay: await image(p.overlay),
      stamp: { src: p.stamp.src, psdShape: await image(p.stamp.psdShape), image: await image(p.stamp.image), shape: await image(p.stamp.shape) },
    };
  }

  async function draft(mode, value) {
    if (typeof indexedDB === 'undefined') throw new Error('このブラウザでは自動保存を利用できません');
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('ohayo-mod-maker', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('drafts');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('drafts', mode === 'save' ? 'readwrite' : 'readonly');
        const store = tx.objectStore('drafts');
        const request = mode === 'save' ? store.put(value, 'latest') : store.get('latest');
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('自動保存が中断されました'));
      });
    } finally { db.close(); }
  }
  MM.project = { History, encode, decode, draft };
})(window.MM = window.MM || {});
