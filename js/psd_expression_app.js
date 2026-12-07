(function () {
  'use strict';
  const { Composer, suggestGroups, selectionOverrides, portrait, flatConfig, alphaBox } = MM.expression;
  const { canvas } = MM.exporter;
  const $ = (id) => document.getElementById(id);
  const state = { psd: null, composer: null, choices: { eyes: '', mouth: '' }, manual: {}, source: null, result: null, output: null, reference: null, view: 'result', revision: 0, timer: null, saving: false,
    motion: null, actor: null, motionRevision: 0, building: false, pivot: null, pickPivot: false };
  // lib/core/motion/motion_durations.dart の既存値（ModDownloadCleanup）。
  const DOWNLOAD_CLEANUP_MS = 5000;
  function status(text) { $('status').textContent = text; }
  function error(text) { $('error').hidden = !text; $('error').textContent = text || ''; }
  function revoke(url) { if (url) URL.revokeObjectURL(url); }
  function releaseOutput() {
    invalidateMotion(); state.pivot = null; pivotLabel();
    revoke(state.result); state.result = null; state.output = null;
    $('save-png').disabled = true; $('save-mod').disabled = true;
  }
  const blobOf = (c) => new Promise((resolve, reject) => c.toBlob((b) => b ? resolve(b) : reject(new Error('画像をPNGにできませんでした')), 'image/png'));
  function chosen() { return ['eyes', 'mouth'].map((key) => ({ groupId: $(`${key}-group`).value, selectedId: state.choices[key] })); }
  function ready() { return !!state.output && chosen().every((c) => !c.groupId || c.selectedId); }
  function buttons() {
    const verified = ready() && $('approve').checked && !state.saving;
    $('save-png').disabled = !verified;
    $('save-mod').disabled = !verified || !$('permission').checked || !$('character-name').value.trim() || !$('author').value.trim() || !$('stamp-text').value.trim();
    $('save-motion').disabled = $('save-mod').disabled || !state.motion;
    $('build-motion').disabled = !ready() || state.building || state.saving;
  }
  function showView() {
    const home = state.view === 'home', motion = state.view === 'motion';
    $('home-preview').hidden = !home; $('preview').hidden = home || motion;
    $('motion-preview').hidden = !motion;
    const src = state.view === 'original' ? state.source : state.view === 'reference' ? state.reference : state.result;
    $('preview-image').hidden = !src; $('empty-preview').hidden = !!src;
    if (src) $('preview-image').src = src;
    $('home-image').hidden = !state.result;
    if (state.result) $('home-image').src = state.result;
    $('preview-label').textContent = { result: '選んだ姿・余白調整後', original: 'PSDに保存された全体画像', home: 'ホームの目安', motion: '元のメーカーの描画', reference: '描画ソフトからの基準画像' }[state.view];
    for (const name of ['result', 'original', 'home', 'motion', 'reference']) $(`view-${name}`).setAttribute('aria-pressed', String(state.view === name));
  }
  function layerList() {
    $('layer-list').replaceChildren();
    const controlled = new Set();
    for (const choice of chosen()) {
      const group = state.composer.entries.find((e) => e.id === choice.groupId);
      if (!group) continue;
      for (const child of group.children) controlled.add(child.id);
      for (let parent = group; parent; parent = parent.parent) controlled.add(parent.id);
    }
    for (const entry of state.composer.entries) {
      const label = document.createElement('label'); label.className = 'layer-row'; label.style.paddingLeft = `${entry.id.split('.').length * 8}px`;
      const input = document.createElement('input'); input.type = 'checkbox'; input.checked = entry.id in state.manual ? state.manual[entry.id] : !entry.layer.hidden;
      input.disabled = controlled.has(entry.id);
      if (input.disabled) { try { input.checked = selectionOverrides(state.composer.entries, chosen(), state.manual).get(entry.id) ?? input.checked; } catch (e) { error(e.message); } }
      input.onchange = () => { state.manual[entry.id] = input.checked; queueRender(); };
      const text = document.createElement('span'); text.textContent = entry.layer.name;
      const detail = document.createElement('small'); detail.textContent = input.disabled ? '目・口の選択で表示を管理' : `${entry.children.length ? 'フォルダ' : 'レイヤー'} · ${entry.path}`;
      text.append(detail); label.append(input, text); $('layer-list').append(label);
    }
  }
  async function candidates(key) {
    const groupId = $(`${key}-group`).value, group = state.composer.entries.find((e) => e.id === groupId);
    const target = $(`${key}-candidates`); target.replaceChildren();
    state.choices[key] = '';
    if (!group) { motionOptions(key); return; }
    for (const [i, entry] of group.children.entries()) {
      const label = document.createElement('label'); label.className = 'candidate';
      const image = document.createElement('img'); image.className = 'checker'; image.alt = `${key === 'eyes' ? '目' : '口'}の候補 ${i + 1}`;
      try { image.src = state.composer.thumbnail(groupId, entry.id).toDataURL('image/png'); }
      catch (e) { error(`候補「${entry.path}」を描画できません（${e.message}）`); }
      const input = document.createElement('input'); input.type = 'radio'; input.name = `${key}-candidate`; input.value = entry.id;
      input.onchange = () => { state.choices[key] = entry.id; layerList(); queueRender(); };
      const title = document.createElement('span'); title.textContent = ` ${i + 1}. ${entry.layer.name}`;
      label.append(image, input, title);
      if (entry.layer.clipping) { const hint = document.createElement('span'); hint.className = 'small'; hint.textContent = '必要な下地も一緒に表示'; label.append(hint); }
      target.append(label);
    }
    motionOptions(key);
  }
  function invalidateMotion() {
    state.motionRevision++; state.motion = null; state.actor = null; state.pickPivot = false;
    if (state.view === 'motion') state.view = 'result';
    $('view-motion').disabled = true; $('save-motion').disabled = true;
    $('motion-warning').hidden = true; $('preview-image').classList.remove('pick-root');
  }
  function motionOptions(key) {
    if (!state.composer) return;
    if (key === 'eyes') {
      const group = state.composer.entries.find((e) => e.id === $('eyes-group').value);
      for (const id of ['closed-eye', 'half-eye']) {
        const select = $(id); select.replaceChildren(new Option(id === 'closed-eye' ? '指定しない・瞬きなし' : '使わない', ''));
        (group?.children || []).forEach((e, i) => select.add(new Option(`${i + 1}. ${e.layer.name}`, e.id)));
      }
    }
    const select = $('hair-layer'), previous = select.value;
    select.replaceChildren(new Option('使わない', ''));
    for (const e of state.composer.entries) {
      if (e.layer.clipping || (e.layer.blendMode || 'normal') !== 'normal' || (!e.layer.canvas && !e.children.length)) continue;
      if (chosen().some((c) => c.groupId && (e.id === c.groupId || e.id.startsWith(c.groupId + '.') || c.groupId.startsWith(e.id + '.')))) continue;
      select.add(new Option(`${e.path}［${e.id}］`, e.id));
    }
    select.value = [...select.options].some((o) => o.value === previous) ? previous : '';
    hairSample();
  }
  function pivotLabel() {
    $('pivot-label').textContent = state.pivot ? `根元：左から ${Math.round(state.pivot.x / 1080 * 100)}%・上から ${Math.round(state.pivot.y / 1350 * 100)}%` : '未指定の場合は、髪の上寄りを仮の根元にします。';
  }
  function hairSample() {
    const entry = state.composer?.entries.find((e) => e.id === $('hair-layer').value);
    $('hair-sample').hidden = !entry; $('pick-pivot').disabled = !entry;
    if (!entry) return;
    let full;
    try {
      full = state.composer.node(entry, new Map()); const box = alphaBox(full);
      if (!box) throw new Error('選んだパーツには画像がありません');
      const [x, y, w, h] = box, image = canvas(220, 150), scale = Math.min(220 / w, 150 / h);
      image.getContext('2d').drawImage(full, x, y, w, h, (220 - w * scale) / 2, (150 - h * scale) / 2, w * scale, h * scale);
      $('hair-sample').src = image.toDataURL('image/png');
    } catch (e) { error(e.message); $('hair-sample').hidden = true; }
    finally { if (full) full.width = 1; }
  }
  async function buildMotion() {
    if (!ready() || state.building) return;
    invalidateMotion(); $('approve').checked = false; error(null);
    const revision = state.revision, motionRevision = state.motionRevision;
    state.building = true; buttons(); status('元のメーカーへ渡す動き用の画像を作っています…');
    try {
      await new Promise(requestAnimationFrame);
      if (revision !== state.revision || motionRevision !== state.motionRevision) return;
      const bundle = MM.motionBridge.build(state.composer, { choices: chosen(), manual: state.manual,
        closedId: $('closed-eye').value, halfId: $('half-eye').value, hairId: $('hair-layer').value,
        pivot: state.pivot, trim: $('trim').checked, breath: $('motion-breath').checked,
        id: 'character_motion_' + Date.now().toString(36), name: $('character-name').value.trim(), author: $('author').value.trim(),
      }, MM.exporter.buildConfig);
      if (revision !== state.revision || motionRevision !== state.motionRevision) return;
      state.motion = bundle; state.actor = new MM.animator.Character(bundle.config, bundle.files);
      state.pivot = bundle.hairPivot; pivotLabel();
      $('view-motion').disabled = false; state.view = 'motion';
      $('motion-warning').textContent = bundle.warnings.join(' '); $('motion-warning').hidden = !bundle.warnings.length;
      status('元のメーカーと同じ描画で動かしています。調整用MODを保存し、元のメーカーの「4 動き」で続けられます。');
      showView();
    } catch (e) { error(`動きを用意できませんでした（${e.message}）`); }
    finally { state.building = false; buttons(); }
  }
  function animate(now) {
    if (state.view === 'motion' && state.actor) {
      const view = $('motion-preview'), dpr = window.devicePixelRatio || 1;
      const w = view.clientWidth, h = view.clientHeight;
      if (view.width !== Math.round(w * dpr) || view.height !== Math.round(h * dpr)) { view.width = Math.round(w * dpr); view.height = Math.round(h * dpr); }
      const ctx = view.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      state.actor.paint(ctx, w, h, now);
    }
    requestAnimationFrame(animate);
  }
  async function render(revision) {
    if (!state.composer) return;
    let merged, output;
    try {
      const overrides = selectionOverrides(state.composer.entries, chosen(), state.manual);
      merged = state.composer.render(overrides);
      output = portrait(merged, canvas, $('trim').checked);
      const blob = await blobOf(output);
      if (revision !== state.revision) { output.width = 1; return; }
      state.output = output; state.result = URL.createObjectURL(blob);
      showView(); buttons();
      const pending = chosen().filter((c) => c.groupId && !c.selectedId).length;
      status(pending ? '見本を押して、ふだんの目と口を選んでください。選択前の差分は重なって表示されます。' : '選んだ姿を合成しました。意図した色・輪郭かを確認してください。');
    } catch (e) {
      if (revision === state.revision) { error(`合成できませんでした：${e.message}`); status('未対応の描画は、基準のPNGを使う方法を検討してください。'); }
      if (output) output.width = 1;
    } finally { if (merged) merged.width = 1; }
  }
  function queueRender() {
    $('approve').checked = false; releaseOutput(); error(null);
    const revision = ++state.revision;
    status('姿を合わせています…'); showView();
    cancelAnimationFrame(state.timer);
    state.timer = requestAnimationFrame(() => render(revision));
  }
  async function open(file) {
    if (!file) return;
    if (!/\.psd$/i.test(file.name)) { error('PSDファイルを選んでください'); return; }
    if (file.size > 128 * 1024 * 1024) { error('この試作では128MBまでのPSDを選んでください'); return; }
    ++state.revision; cancelAnimationFrame(state.timer);
    releaseOutput(); revoke(state.source); state.source = null;
    state.psd = null; state.composer = null; state.choices = { eyes: '', mouth: '' }; state.manual = {};
    $('hair-layer').replaceChildren(new Option('使わない', '')); $('hair-sample').hidden = true; state.pivot = null; pivotLabel();
    revoke(state.reference); state.reference = null; state.view = 'result'; $('view-reference').disabled = true;
    $('choose-psd').disabled = true;
    $('editor').disabled = true; $('approve').checked = false; $('permission').checked = false;
    $('source-info').textContent = ''; error(null); status('PSDを読んでいます…'); showView();
    try {
      const revision = state.revision, buffer = await file.arrayBuffer();
      if (revision !== state.revision) return;
      const psd = agPsd.readPsd(buffer, { skipThumbnail: true, totalMemoryLimit: 256 * 1024 * 1024 });
      if (psd.bitsPerChannel !== 8 || psd.colorMode !== 3) throw new Error('この試作ではRGB・8bitのPSDを使ってください');
      state.composer = new Composer(psd, canvas); state.psd = psd;
      if (psd.canvas) state.source = URL.createObjectURL(await blobOf(psd.canvas));
      const groups = state.composer.entries.filter((e) => e.children.length);
      const suggested = suggestGroups(state.composer.entries);
      for (const key of ['eyes', 'mouth']) {
        const select = $(`${key}-group`); select.replaceChildren(new Option('指定しない・表示をそのまま使う', ''));
        groups.forEach((g) => select.add(new Option(g.path, g.id)));
        select.value = suggested[key]; await candidates(key);
      }
      $('source-info').textContent = `${file.name} · ${psd.width} × ${psd.height}`;
      $('character-name').value = file.name.replace(/\.psd$/i, '').slice(0, 20);
      $('author').value = ''; $('stamp-text').value = '朝';
      $('editor').disabled = false; layerList(); queueRender();
    } catch (e) { error(`PSDを開けませんでした（${e.message}）`); status('原本は変更されていません。'); }
    finally { $('choose-psd').disabled = false; }
  }
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => revoke(a.href), DOWNLOAD_CLEANUP_MS); }
  async function saveMod() {
    if ($('save-mod').disabled) return;
    const output = state.output;
    state.saving = true; buttons();
    try {
      const id = 'character_' + Date.now().toString(36);
      const config = flatConfig(id, $('character-name').value.trim(), $('author').value.trim());
      const blank = canvas(1, 1), icon = canvas(256, 256);
      icon.getContext('2d').drawImage(output, 0, 0, 1080, 1350, 26, 0, 204, 256);
      const stamp = MM.stamp.fromText($('stamp-text').value.trim(), { frame: 'double', font: 'gothic', weight: 1 });
      if (!stamp) throw new Error('ハンコの文字を入れてください');
      const zip = new JSZip();
      zip.file('config.json', JSON.stringify(config, null, 2) + '\n');
      for (const [path, image] of [['parts/portrait.png', output], ['parts/blank.png', blank], ['icon.png', icon], ['stamp.png', stamp]]) zip.file(path, await blobOf(image));
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      download(blob, `${id}.zip`); status('声なし・固定画のMODを保存しました。アプリの「MODの管理」から読み込めます。');
    } catch (e) { error(`MODを保存できませんでした（${e.message}）`); }
    finally { state.saving = false; buttons(); }
  }
  async function saveMotion() {
    if ($('save-motion').disabled) return;
    state.saving = true; buttons();
    try {
      const { config, files } = state.motion;
      config.name = $('character-name').value.trim(); config.author = $('author').value.trim();
      const zip = new JSZip(); zip.file('config.json', JSON.stringify(config, null, 2) + '\n');
      for (const [path, file] of files) zip.file(path, await blobOf(file.canvas));
      const icon = canvas(256, 256); icon.getContext('2d').drawImage(state.motion.preview, 0, 0, 1080, 1350, 26, 0, 204, 256);
      const stamp = MM.stamp.fromText($('stamp-text').value.trim(), { frame: 'double', font: 'gothic', weight: 1 });
      if (!stamp) throw new Error('ハンコの文字を入れてください');
      zip.file('icon.png', await blobOf(icon)); zip.file('stamp.png', await blobOf(stamp));
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      if (blob.size > 30 * 1024 * 1024) throw new Error('MODが30MBを超えています。差分の数を減らしてください');
      download(blob, `${config.id}.zip`);
      status('調整用MODを保存しました。元のメーカーでzipを開き、「4 動き」で調整してください。');
    } catch (e) { error(`調整用MODを保存できませんでした（${e.message}）`); }
    finally { state.saving = false; buttons(); }
  }
  $('choose-psd').onclick = () => $('psd-file').click(); $('psd-file').onchange = (e) => { open(e.target.files[0]); e.target.value = ''; };
  for (const key of ['eyes', 'mouth']) $(`${key}-group`).onchange = async () => { await candidates(key); layerList(); queueRender(); };
  for (const name of ['result', 'original', 'home', 'motion', 'reference']) $(`view-${name}`).onclick = () => { state.view = name; showView(); };
  for (const id of ['closed-eye', 'half-eye', 'motion-breath']) $(id).onchange = () => { invalidateMotion(); $('approve').checked = false; buttons(); showView(); };
  $('hair-layer').onchange = () => { invalidateMotion(); state.pivot = null; pivotLabel(); hairSample(); $('approve').checked = false; buttons(); showView(); };
  $('build-motion').onclick = buildMotion; $('save-motion').onclick = saveMotion;
  $('pick-pivot').onclick = () => { if (!state.output) return; invalidateMotion(); state.pickPivot = true; state.view = 'result'; $('preview-image').classList.add('pick-root'); showView(); status('左の「選んだ姿」の画像で、髪の根元を押してください。'); };
  $('preview-image').onclick = (e) => {
    if (!state.pickPivot || state.view !== 'result') return;
    const box = $('preview-image').getBoundingClientRect();
    state.pivot = { x: Math.max(0, Math.min(1080, (e.clientX - box.left) / box.width * 1080)), y: Math.max(0, Math.min(1350, (e.clientY - box.top) / box.height * 1350)) };
    invalidateMotion(); pivotLabel(); $('approve').checked = false; buttons(); status('根元を指定しました。「動きをプレビュー」で確認してください。');
  };
  $('trim').onchange = queueRender;
  for (const id of ['approve', 'permission', 'character-name', 'author', 'stamp-text']) $(id).addEventListener('input', buttons);
  $('save-png').onclick = async () => { if ($('save-png').disabled) return; try { download(await blobOf(state.output), 'ohayo-portrait.png'); status('選んだ姿をPNGにしました。原本のPSDはそのまま残してください。'); } catch (e) { error(e.message); } };
  $('save-mod').onclick = saveMod;
  $('choose-reference').onclick = () => $('reference-file').click();
  $('reference-file').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    const url = URL.createObjectURL(file);
    try { const image = new Image(); image.src = url; await image.decode(); revoke(state.reference); state.reference = url; $('view-reference').disabled = false; state.view = 'reference'; showView(); }
    catch (err) { revoke(url); error(`基準画像を開けません（${err.message}）`); }
  };
  showView(); buttons(); requestAnimationFrame(animate);
})();
