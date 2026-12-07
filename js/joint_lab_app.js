(function () {
  'use strict';
  const lab = MM.jointLab, $ = (id) => document.getElementById(id), W = 432, H = 540;
  // 既存メーカーと lib/core/motion/motion_values.dart の呼吸周期・量を使う。
  const defaults = MM.exporter.buildConfig({ id: 'joint_lab', name: '', canvasSize: [1080, 1350], parts: {} }).breath;
  // lib/core/motion/motion_durations.dart / ModDownloadCleanup と同じ既存値。
  const DOWNLOAD_CLEANUP_MS = 5000;
  const initialRig = () => ({ ...lab.copy(lab.defaultRig), handFollow: .5, deformation: 'rotation', rotationGain: 1 });
  const expressions = new MM.jointExpressions.ExpressionSet();
  let rig = initialRig(), model = lab.compile(rig), source = null, bitmap = null, playing = true, phase = 0, previous = null, dragging = false, loadRevision = 0, smileRevision = 0;
  const labels = ['腕A：肩', '腕A：肘', '腕A：手首', '腕B：肩', '腕B：肘', '腕B：手首', '手を保つ枠：左上', '手を保つ枠：右下'];
  const keys = ['shoulder', 'elbow', 'wrist'];
  labels.forEach((label, i) => $('point').add(new Option(label, i)));
  const paintBuffer = document.createElement('canvas'); paintBuffer.width = W; paintBuffer.height = H;
  function error(e) { $('error').hidden = !e; $('error').textContent = e?.message || ''; }
  function points(r = rig) {
    return [...r.arms.flatMap((a) => keys.map((key) => a[key])), { x: r.hand.x, y: r.hand.y }, { x: r.hand.x + r.hand.width, y: r.hand.y + r.hand.height }];
  }
  function fields() { const p = points()[+$('point').value]; $('point-x').value = +(p.x * 100).toFixed(1); $('point-y').value = +(p.y * 100).toFixed(1); $('hand-follow').value = (rig.handFollow ?? 0) * 100; $('hand-follow-label').textContent = `${$('hand-follow').value}%`; $('method').value = rig.deformation ?? 'pull'; $('rotation-gain').value = (rig.rotationGain ?? 1) * 100; $('rotation-label').textContent = `${$('rotation-gain').value}%`; }
  function pause() { playing = false; $('play').textContent = '再生'; }
  function setPoint(p) {
    pause(); phase = 0;
    const next = lab.copy(rig), index = +$('point').value;
    if (index < 6) next.arms[Math.floor(index / 3)][keys[index % 3]] = p;
    else if (index === 6) { const right = next.hand.x + next.hand.width, bottom = next.hand.y + next.hand.height; next.hand = { x: p.x, y: p.y, width: right - p.x, height: bottom - p.y }; }
    else { next.hand.width = p.x - next.hand.x; next.hand.height = p.y - next.hand.y; }
    try { const nextModel = lab.compile(next); rig = next; model = nextModel; error(null); fields(); draw(); }
    catch (e) { error(e); }
  }
  function guides(ctx, current) {
    if (!$('guides').checked) return;
    ctx.save(); ctx.lineWidth = 1.5;
    current.arms.forEach((arm, i) => {
      ctx.strokeStyle = ctx.fillStyle = i ? '#075f86' : '#a84a16'; ctx.beginPath();
      for (const [j, key] of keys.entries()) { const p = arm[key]; if (j) ctx.lineTo(p.x * W, p.y * H); else ctx.moveTo(p.x * W, p.y * H); }
      ctx.stroke();
      keys.forEach((key, j) => { const p = arm[key]; ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 4, 0, Math.PI * 2); ctx.fill(); ctx.font = '12px sans-serif'; ctx.fillText(`${i ? 'B' : 'A'}${j + 1}`, p.x * W + 7, p.y * H - 4); });
    });
    if (rig.deformation === 'rotation') for (const bone of lab.rotations(model, current)) {
      const x = bone.target.x * W, y = bone.target.y * H;
      ctx.strokeStyle = '#6b1e22'; ctx.beginPath(); ctx.arc(x, y, 12, -.7, .7); ctx.stroke();
      ctx.fillStyle = '#6b1e22'; ctx.fillText(`${(bone.angle * 180 / Math.PI).toFixed(1)}°`, x + 14, y + 14);
    }
    const h = rig.hand, offset = current.handOffset; ctx.strokeStyle = '#226a38'; ctx.setLineDash([4, 3]); ctx.strokeRect((h.x + offset.x) * W, (h.y + offset.y) * H, h.width * W, h.height * H); ctx.restore();
  }
  function draw() {
    if (!source) return;
    try {
      const current = lab.pose(rig, phase, +$('amount').value / 100), out = lab.render(source, model, current);
      const buffer = paintBuffer.getContext('2d'), data = buffer.createImageData(W, H); data.data.set(out.data); buffer.putImageData(data, 0, 0);
      const held = $('held').getContext('2d'), whole = $('whole').getContext('2d');
      for (const ctx of [held, whole]) { ctx.fillStyle = '#fff6ea'; ctx.fillRect(0, 0, W, H); }
      held.drawImage(paintBuffer, 0, 0);
      if ($('expression-overlay').checked && expressions.active === 'smile') {
        const neutral = lab.render(expressions.get('normal').source, model, current), overlay = buffer.createImageData(W, H); overlay.data.set(neutral.data); buffer.putImageData(overlay, 0, 0);
        held.save(); held.globalAlpha = .3; held.drawImage(paintBuffer, 0, 0); held.restore();
      }
      const scale = 1 + defaults.scale * (1 - Math.cos(phase * Math.PI * 2)) / 2;
      whole.drawImage(bitmap, (W - W * scale) / 2, H - H * scale, W * scale, H * scale);
      guides(held, current);
      $('phase').value = Math.round(phase * 100);
      const drift = Math.max(...rig.arms.map((a) => Math.hypot((a.wrist.x - .5) * W * (scale - 1), (a.wrist.y - 1) * H * (scale - 1))));
      const handTravel = Math.abs(current.handOffset.y * H);
      const maxAngle = Math.max(...lab.rotations(model, current).map((bone) => Math.abs(bone.angle * 180 / Math.PI)));
      $('metrics').textContent = `最大の回転 ${maxAngle.toFixed(1)}° ／ 両手の移動 ${handTravel.toFixed(1)}px（全体方式 ${drift.toFixed(1)}px）${current.limited ? '　腕の届く範囲に肩の動きを制限中' : ''}${current.rotationLimited ? '　関節の移動量を2%の上限に制限中' : ''}`;
    } catch (e) { pause(); error(e); }
  }
  function animate(now) {
    if (source && playing) { if (previous !== null) phase = (phase + (now - previous) / (defaults.period_sec * 1000)) % 1; draw(); }
    previous = now; requestAnimationFrame(animate);
  }
  async function decodePng(file) {
    if (file.size > 30 * 1024 * 1024) throw new Error('この試作では30MBまでのPNGを選んでください');
    const url = URL.createObjectURL(file);
    try {
      const header = new Uint8Array(await file.slice(0, 24).arrayBuffer());
      if (header.length < 24 || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => header[i] === v)) throw new Error('PNG画像を選んでください');
      const dimensions = new DataView(header.buffer), width = dimensions.getUint32(16), height = dimensions.getUint32(20);
      if (!width || !height || width * height > 24000000) throw new Error('2400万画素以下のPNGを使ってください');
      const image = new Image(); image.src = url; await image.decode();
      if (image.naturalWidth * image.naturalHeight > 24000000) throw new Error('2400万画素以下のPNGを使ってください');
      const bitmap = document.createElement('canvas'); bitmap.width = W; bitmap.height = H;
      const ctx = bitmap.getContext('2d'), scale = Math.min(W / image.width, H / image.height);
      ctx.drawImage(image, (W - image.width * scale) / 2, (H - image.height * scale) / 2, image.width * scale, image.height * scale);
      return { bitmap, source: ctx.getImageData(0, 0, W, H), originalWidth: image.naturalWidth, originalHeight: image.naturalHeight, name: file.name };
    }
    finally { URL.revokeObjectURL(url); }
  }
  function showExpression(key) {
    const selected = expressions.select(key); source = selected.source; bitmap = selected.bitmap;
    $('expression').value = key;
    $('expression-info').textContent = `基本表情：${expressions.get('normal').name} ／ 表情2：${expressions.get('smile')?.name ?? '未登録'}`;
    error(null); draw();
  }
  $('image').onchange = async (event) => {
    const file = event.target.files[0]; event.target.value = ''; if (!file) return;
    const revision = ++loadRevision; ++smileRevision;
    try {
      const item = await decodePng(file); if (revision !== loadRevision) return;
      expressions.set('normal', item); phase = 0; previous = null;
      $('motion').disabled = $('editing').disabled = $('expressions').disabled = false;
      $('smile-option').disabled = true; $('smile-option').textContent = '表情2（PNGを選んでください）';
      fields(); showExpression('normal');
      $('status').textContent = `${file.name}：左右を見比べてください。別の表情は同じ体・立ち位置のPNGを追加します。位置合わせを変えると動きを止めます。`;
    } catch (e) { if (revision === loadRevision) error(e); }
  };
  $('smile-image').onchange = async (event) => {
    const file = event.target.files[0]; event.target.value = ''; if (!file) return;
    const revision = ++smileRevision, baseRevision = loadRevision;
    try {
      const item = await decodePng(file); if (revision !== smileRevision || baseRevision !== loadRevision) return;
      expressions.set('smile', item); $('smile-option').disabled = false; $('smile-option').textContent = '表情2'; showExpression('smile');
    } catch (e) { if (revision === smileRevision && baseRevision === loadRevision) error(e); }
  };
  $('expression').onchange = () => { try { showExpression($('expression').value); } catch (e) { error(e); } };
  $('expression-overlay').onchange = draw;
  $('play').onclick = () => { error(null); playing = !playing; previous = null; $('play').textContent = playing ? '一時停止' : '再生'; };
  $('amount').oninput = () => { error(null); $('amount-label').textContent = `${$('amount').value}%`; draw(); };
  $('hand-follow').oninput = () => {
    const next = { ...rig, handFollow: +$('hand-follow').value / 100 };
    try { const nextModel = lab.compile(next); rig = next; model = nextModel; $('hand-follow-label').textContent = `${$('hand-follow').value}%`; error(null); draw(); }
    catch (e) { error(e); }
  };
  $('method').onchange = () => {
    const next = { ...rig, deformation: $('method').value };
    try { const nextModel = lab.compile(next); rig = next; model = nextModel; error(null); draw(); }
    catch (e) { error(e); }
  };
  $('rotation-gain').oninput = () => {
    const next = { ...rig, rotationGain: +$('rotation-gain').value / 100 };
    try { const nextModel = lab.compile(next); rig = next; model = nextModel; $('rotation-label').textContent = `${$('rotation-gain').value}%`; error(null); draw(); }
    catch (e) { error(e); }
  };
  $('phase').oninput = () => { error(null); pause(); phase = +$('phase').value / 100; draw(); };
  $('guides').onchange = draw;
  $('point').onchange = () => { pause(); phase = 0; fields(); draw(); };
  for (const id of ['point-x', 'point-y']) $(id).onchange = () => setPoint({ x: +$('point-x').value / 100, y: +$('point-y').value / 100 });
  function location(event) { const rect = $('held').getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) }; }
  $('held').onpointerdown = (e) => {
    if (!source) return;
    pause(); phase = 0;
    const p = location(e), all = points(), near = all.findIndex((q) => Math.hypot((p.x - q.x) * W, (p.y - q.y) * H) < 14);
    if (near >= 0) { $('point').value = near; fields(); } else setPoint(p);
    dragging = true; $('held').setPointerCapture(e.pointerId); draw();
  };
  $('held').onpointermove = (e) => { if (dragging) setPoint(location(e)); };
  $('held').onpointerup = $('held').onpointercancel = () => { dragging = false; };
  $('reset').onclick = () => { rig = initialRig(); model = lab.compile(rig); pause(); phase = 0; error(null); fields(); draw(); };
  $('save').onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(rig, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'ohayo-joints.json'; a.click();
    a.remove(); setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_CLEANUP_MS);
  };
  $('settings-file').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
      if (file.size > 65536) throw new Error('関節設定のファイルが大きすぎます');
      const next = JSON.parse(await file.text());
      if (Math.abs(next.aspect - W / H) > 1e-8) throw new Error('このページでは4:5の関節設定を使ってください');
      const nextModel = lab.compile(next); rig = next; model = nextModel; pause(); phase = 0; error(null); fields(); draw();
    }
    catch (err) { error(err); }
  };
  requestAnimationFrame(animate);
})();
