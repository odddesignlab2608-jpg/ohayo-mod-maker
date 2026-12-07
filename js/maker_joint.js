// 元メーカーの「4 動き」で使う制作専用の関節調整。MODの再生設定とは分ける。
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const lab = node ? require('./joint_lab.js') : root.MM.jointLab;
  const { ExpressionSet } = node ? require('./joint_expressions.js') : root.MM.jointExpressions;
  const W = 432, H = 540;
  function movePoint(input, index, p) {
    const rig = lab.copy(input);
    if (index < 6) {
      rig.arms[Math.floor(index / 3)][['shoulder', 'elbow', 'wrist'][index % 3]] = p;
      if (index % 3 === 2) {
        const h = rig.hand, right = Math.max(h.x + h.width, p.x), bottom = Math.max(h.y + h.height, p.y);
        h.x = Math.min(h.x, p.x); h.y = Math.min(h.y, p.y);
        h.width = right - h.x; h.height = bottom - h.y;
      }
    } else if (index === 6) {
      const right = rig.hand.x + rig.hand.width, bottom = rig.hand.y + rig.hand.height;
      rig.hand = { x: p.x, y: p.y, width: right - p.x, height: bottom - p.y };
    } else { rig.hand.width = p.x - rig.hand.x; rig.hand.height = p.y - rig.hand.y; }
    lab.validate(rig);
    return rig;
  }
  function validateMetadata(value) {
    if (!value || value.version !== 1 || typeof value.enabled !== 'boolean') throw new Error('関節の制作設定の形式が違います');
    lab.validate(value.rig);
    if (!Number.isFinite(value.amount) || value.amount < 0 || value.amount > .02 || !Number.isFinite(value.period) || value.period < 2 || value.period > 6) throw new Error('関節の呼吸設定を確かめてください');
    if (!['normal', 'smile'].includes(value.active) || !value.normal || (value.active === 'smile' && !value.alternate)) throw new Error('関節に使う表情が足りません');
    for (const name of ['normal', 'alternate']) if (value[name]) {
      const record = value[name];
      if (typeof record.name !== 'string' || !record.name.trim() || [...record.name].length > 20 || ![record.originalWidth, record.originalHeight].every((n) => Number.isInteger(n) && n > 0 && n <= 2400)) throw new Error('表情の名前・画像の大きさを確かめてください');
    }
    if (value.alternate && (value.alternate.originalWidth !== value.normal.originalWidth || value.alternate.originalHeight !== value.normal.originalHeight)) throw new Error('追加表情は基本表情と同じキャンバスで保存してください');
    return value;
  }
  class Session {
    constructor(createCanvas) { this.canvas = createCanvas; this.clear(); }
    clear() {
      this.enabled = false; this.rig = { ...lab.copy(lab.defaultRig), deformation: 'rotation', rotationGain: 1, handFollow: .5 };
      this.amount = .006; this.period = null; this.expressions = new ExpressionSet(); this.records = {};
      this.model = lab.compile(this.rig); this.playing = true; this.phase = 0; this.editPoint = '';
    }
    record(canvas, name, originalWidth, originalHeight) {
      const bitmap = this.canvas(W, H), ctx = bitmap.getContext('2d'), s = Math.min(W / canvas.width, H / canvas.height);
      ctx.drawImage(canvas, (W - canvas.width * s) / 2, (H - canvas.height * s) / 2, canvas.width * s, canvas.height * s);
      return { bitmap, source: ctx.getImageData(0, 0, W, H), name, originalWidth, originalHeight };
    }
    add(key, canvas, name, originalWidth = canvas.width, originalHeight = canvas.height) {
      const record = this.record(canvas, name, originalWidth, originalHeight);
      this.expressions.set(key, record);
      if (key === 'normal') this.records = {};
      this.records[key] = record;
    }
    update(patch) { const next = { ...this.rig, ...patch }; const model = lab.compile(next); this.rig = next; this.model = model; }
    snapshot() {
      if (!this.records.normal) return null;
      const record = (key) => { const r = this.records[key]; return r ? { canvas: r.bitmap, name: r.name, originalWidth: r.originalWidth, originalHeight: r.originalHeight } : null; };
      return { version: 1, enabled: this.enabled, rig: lab.copy(this.rig), amount: this.amount, period: this.period, active: this.expressions.active, normal: record('normal'), alternate: record('smile') };
    }
    restore(snapshot) {
      if (!snapshot) { this.clear(); return; }
      validateMetadata(snapshot);
      const next = new Session(this.canvas); next.update(snapshot.rig); next.amount = snapshot.amount; next.period = snapshot.period;
      for (const [key, prop] of [['normal', 'normal'], ['smile', 'alternate']]) if (snapshot[prop]) {
        const r = snapshot[prop];
        if (r.canvas.width !== W || r.canvas.height !== H) throw new Error('関節の制作画像は432×540で保存してください');
        next.add(key, r.canvas, r.name, r.originalWidth, r.originalHeight);
      }
      next.expressions.select(snapshot.active); next.enabled = snapshot.enabled;
      Object.assign(this, next);
    }
    frame(phase) {
      const source = this.expressions.get(this.expressions.active)?.source;
      if (!source) throw new Error('先にこのキャラの絵を取り込んでください');
      const pose = lab.pose(this.rig, phase, this.amount), result = lab.render(source, this.model, pose), canvas = this.canvas(W, H), ctx = canvas.getContext('2d'), data = ctx.createImageData(W, H);
      data.data.set(result.data); ctx.putImageData(data, 0, 0);
      return { canvas, pose };
    }
  }
  function capture(pack, createCanvas, faceKey) {
    const config = JSON.parse(JSON.stringify(pack.config));
    if (![config.canvas.width, config.canvas.height].every((n) => Number.isInteger(n) && n > 0 && n <= 2400)) throw new Error('関節調整では一辺2400pxまでのキャンバスを使ってください');
    const body = config.states.praise.face === faceKey ? config.states.praise.body : config.states.idle.body;
    config.states.idle = { body, face: faceKey || config.states.idle.face };
    const actor = new root.MM.animator.Character(config, pack.files), pose = actor.pose.bind(actor);
    actor.pose = () => ({ ...pose(0), eyeFrame: 0, mouth: 'close', gaze: [0, 0], breath: 1, popScale: 1, popLift: 0, hairAngles: (config.hair || []).map(() => 0) });
    const canvas = createCanvas(config.canvas.width, config.canvas.height);
    actor.paint(canvas.getContext('2d'), canvas.width, canvas.height, 0);
    return canvas;
  }
  function mount({ root: panel, preview, getPack, decodeImage, onChange, onToggle, onEdit = () => {}, canEditPreview = () => true, enableControl }) {
    const $ = (id) => id === 'enable' && enableControl ? enableControl : panel.querySelector('#mj-' + id), createCanvas = root.MM.exporter.canvas, session = new Session(createCanvas);
    let previous = null, sequence = 0, failed = false;
    function error(e) { $('error').hidden = !e; $('error').textContent = e?.message || ''; }
    function changed() { failed = false; error(null); onChange(session.snapshot()); sync(); }
    function sync() {
      $('enable').checked = session.enabled; $('enable').disabled = !getPack()?.config;
      $('fields').disabled = !session.enabled; $('gain').value = (session.rig.rotationGain ?? 1) * 100; $('gain-out').textContent = $('gain').value + '%';
      $('follow').value = (session.rig.handFollow ?? 0) * 100; $('follow-out').textContent = $('follow').value + '%';
      $('amount').value = session.amount * 100; $('amount-out').textContent = $('amount').value + '%'; $('period').value = session.period ?? 3.5;
      $('active').value = session.expressions.active;
      $('active').options[0].textContent = session.records.normal?.name || '基本表情';
      $('active').options[1].textContent = session.records.smile?.name || '表情2（未登録）'; $('active').options[1].disabled = !session.records.smile;
      $('name').value = session.records[session.expressions.active]?.name || '';
      $('edit').value = session.editPoint; $('play').textContent = session.playing ? '一時停止して位置を合わせる' : '再生';
      const selected = session.editPoint;
      $('coordinates').hidden = !selected;
      if (selected) { const p = points()[selected]; $('x').value = +(p.x * 100).toFixed(1); $('y').value = +(p.y * 100).toFixed(1); }
      onToggle(session.enabled);
    }
    function points() { const r = session.rig; return [...r.arms.flatMap((a) => ['shoulder', 'elbow', 'wrist'].map((key) => a[key])), { x: r.hand.x, y: r.hand.y }, { x: r.hand.x + r.hand.width, y: r.hand.y + r.hand.height }]; }
    function place(p) {
      const rig = movePoint(session.rig, +session.editPoint, p);
      session.update(rig); changed();
    }
    $('enable').onchange = () => {
      try {
        if ($('enable').checked && !session.records.normal) {
          const pack = getPack(); session.add('normal', capture(pack, createCanvas), '基本表情'); session.period = pack.config.breath.period_sec;
          session.period = Math.max(2, Math.min(6, session.period));
        }
        session.enabled = $('enable').checked; previous = null; changed();
      } catch (e) { error(e); $('enable').checked = false; }
    };
    for (const [id, key] of [['gain', 'rotationGain'], ['follow', 'handFollow']]) $(id).oninput = () => { try { session.update({ [key]: +$(id).value / 100 }); changed(); } catch (e) { error(e); } };
    $('amount').oninput = () => { session.amount = +$('amount').value / 100; changed(); };
    $('period').oninput = () => { session.period = +$('period').value; changed(); };
    $('play').onclick = () => { session.playing = !session.playing; if (!session.playing) session.phase = 0; previous = null; sync(); };
    $('edit').onchange = () => { session.editPoint = $('edit').value; if (session.editPoint) { session.playing = false; session.phase = 0; onEdit(); } sync(); };
    for (const id of ['x', 'y']) $(id).onchange = () => { try { place({ x: +$('x').value / 100, y: +$('y').value / 100 }); } catch (e) { error(e); } };
    let dragging = false;
    function pointerPlace(event) {
      if (!session.enabled || !session.editPoint || !session.records.normal || !canEditPreview()) return;
      const rect = preview.getBoundingClientRect(), w = rect.width, h = rect.height, s = Math.min(w / W, h / H);
      const x = (event.clientX - rect.left - (w - W * s) / 2) / (W * s), y = (event.clientY - rect.top - (h - H * s) / 2) / (H * s);
      try { place({ x, y }); } catch (e) { error(e); }
    }
    preview.addEventListener('pointerdown', (event) => {
      if (!session.enabled || !session.records.normal || !canEditPreview()) return;
      const rect = preview.getBoundingClientRect(), s = Math.min(rect.width / W, rect.height / H);
      const x = (event.clientX - rect.left - (rect.width - W * s) / 2) / (W * s), y = (event.clientY - rect.top - (rect.height - H * s) / 2) / (H * s);
      const nearest = points().map((p, index) => ({ index, distance: Math.hypot((p.x - x) * W * s, (p.y - y) * H * s) })).sort((a,b) => a.distance - b.distance)[0];
      if (nearest.distance <= 18) session.editPoint = String(nearest.index);
      if (!session.editPoint) return;
      session.playing = false; session.phase = 0; previous = null;
      dragging = true; preview.setPointerCapture?.(event.pointerId); pointerPlace(event);
    });
    preview.addEventListener('pointermove', (event) => { if (dragging) pointerPlace(event); });
    preview.addEventListener('pointerup', () => { dragging = false; });
    preview.addEventListener('pointercancel', () => { dragging = false; });
    $('active').onchange = () => { try { session.expressions.select($('active').value); changed(); } catch (e) { error(e); } };
    $('name').onchange = () => { const name = $('name').value.trim(); if (!name || [...name].length > 20) { error(new Error('表情名を1〜20文字で入れてください')); return; } session.records[session.expressions.active].name = name; changed(); };
    $('alternate').onchange = async (event) => {
      const file = event.target.files[0]; event.target.value = ''; if (!file) return;
      const revision = ++sequence;
      try {
        if (file.size > 30 * 1024 * 1024) throw new Error('画像は30MBまでです');
        const bytes = new Uint8Array(await file.slice(0, 24).arrayBuffer());
        if (bytes.length !== 24 || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) throw new Error('PNG画像を選んでください');
        const size = new DataView(bytes.buffer);
        if (!size.getUint32(16) || !size.getUint32(20) || size.getUint32(16) > 2400 || size.getUint32(20) > 2400) throw new Error('画像は一辺2400pxまでです');
        const canvas = await decodeImage(file);
        if (revision !== sequence) return;
        session.add('smile', canvas, '表情2'); session.expressions.select('smile'); changed();
      } catch (e) { if (revision === sequence) error(e); }
    };
    return {
      clear() { sequence++; session.clear(); previous = null; failed = false; error(null); sync(); },
      restore(snapshot) { sequence++; session.restore(snapshot); previous = null; failed = false; error(null); sync(); },
      refresh: sync,
      paint(ctx, w, h, now, { guides = true } = {}) {
        if (!session.enabled || failed) return false;
        try {
          if (session.playing && previous !== null) session.phase = (session.phase + (now - previous) / (session.period * 1000)) % 1;
          previous = now;
          const { canvas, pose } = session.frame(session.phase), s = Math.min(w / W, h / H);
          ctx.save(); ctx.translate((w - W * s) / 2, (h - H * s) / 2); ctx.scale(s, s); ctx.drawImage(canvas, 0, 0);
          if (guides && $('guides').checked) {
            ctx.lineWidth = 1.5;
            for (const [i, arm] of pose.arms.entries()) { ctx.strokeStyle = ctx.fillStyle = i ? '#075f86' : '#a84a16'; ctx.beginPath(); ['shoulder', 'elbow', 'wrist'].forEach((key, j) => { const p = arm[key]; if (j) ctx.lineTo(p.x * W, p.y * H); else ctx.moveTo(p.x * W, p.y * H); }); ctx.stroke(); for (const key of ['shoulder', 'elbow', 'wrist']) { const p = arm[key]; ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 4, 0, Math.PI * 2); ctx.fill(); } }
            const r = session.rig.hand, d = pose.handOffset; ctx.strokeStyle = '#226a38'; ctx.strokeRect((r.x + d.x) * W, (r.y + d.y) * H, r.width * W, r.height * H);
          }
          ctx.restore();
          const angle = Math.max(...lab.rotations(session.model, pose).map((b) => Math.abs(b.angle * 180 / Math.PI)));
          $('metrics').textContent = `最大の回転 ${angle.toFixed(1)}° ／ 手の移動 ${Math.abs(pose.handOffset.y * H).toFixed(1)}px${pose.rotationLimited ? '（関節の移動は2%まで）' : ''}`;
          return true;
        } catch (e) { session.playing = false; previous = null; failed = true; error(e); sync(); return false; }
      },
    };
  }
  const api = { Session, validateMetadata, capture, mount, movePoint };
  if (node) module.exports = api; else (root.MM = root.MM || {}).makerJoint = api;
})(globalThis);
