// 画面の操作：左にプレビュー（固定）、右のタブで 1 項目ずつ進める。
//   PNG・PSD（または作った MOD の zip）→ 情報 → パーツ → 動き → ボイス → スタンプ → 保存
(function (MM) {
  'use strict';

  const { Exporter, buildConfig, guessSlot, alphaBox, DEFAULTS, VOICE_SLOTS, canvas, ctx2d } = MM.exporter;

  // アプリの MOD 読み込み（F14）の上限。lib/features/mod/data/mod_archive.dart と同じ値。
  const LIMITS = { zipBytes: 30 * 1024 * 1024, extractedBytes: 60 * 1024 * 1024, imageSidePx: 2400, fileCount: 300 };
  const SLOT_LABEL = { greeting: 'おはよう・試聴', tap: 'ホームでタップ', start: 'ルーティン開始', next: '項目完了', complete: '完走ポップアップ', order: '旧：注文（場面を選び直してください）', stamp: '旧：ハンコ（場面を選び直してください）' };
  // ボイスの長さの目安（素材一覧 design/ohayo_assets.ai と同じ）。超えたら注意だけ出す。
  const SLOT_DESCRIPTION = { greeting: '起動時の挨拶・詳細の試聴', tap: 'ホームでスタッフをタップしたとき（声の切替は1秒間隔）', start: 'カウントダウンの後', next: '最後以外の項目が終わったとき', complete: '完走のポップアップが出たとき', order: '元の音声は保持しています。別の場面へ移して使えます', stamp: '元の音声は保持しています。別の場面へ移して使えます' };
  const VOICE_MAX_SEC = { greeting: 10, tap: 10, start: 10, next: 10, complete: 10 };
  const DEFAULT_FRAMES_MS = [30, 30, 60, 40, 40, 40];
  const PNG_OPEN = 'parts/png/normal.png';
  const PNG_CLOSED = 'parts/png/closed.png';
  const PNG_BLANK = 'parts/png/blank.png';
  const PNG_BREATH = 'png_breath';
  let pngReadRevision = 0;
  const STAMP_FILE = 'stamp.png';
  const ICON_FILE = 'icon.png';
  /** アイコンを保存する大きさ（正方形の一辺 px）。 */
  const ICON_PX = 256;
  // lib/core/motion/motion_durations.dart：MotionDurations.modDraftDebounce。
  const DRAFT_DEBOUNCE_MS = 600;
  const DOWNLOAD_CLEANUP_MS = 5000; // MotionDurations.modDownloadCleanup。
  const FORM_FIELDS = ['pack-name', 'pack-id', 'level', 'pack-author', 'pack-version', 'pack-cv', 'pack-notice-text',
    'stamp-text', 'stamp-frame', 'stamp-font', 'stamp-weight', 'stamp-threshold', 'stamp-invert', 'stamp-image-frame'];
  const history = new MM.project.History();
  const assetIds = new WeakMap();
  let nextAssetId = 1, editTimer = null, restoring = false, pendingDraft = null;
  let voiceRevision = 0, voiceBusy = false;
  let draftQueue = Promise.resolve();
  let draftRevision = 0, draftPending = false;

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  const state = {
    source: null, // 'png' | 'psd' | 'zip' | 'project'
    psd: null, structure: null, psdReport: null,
    files: null, // 相対パス → { canvas, x, y }
    canvasSize: null, parts: null,
    config: null, character: null,
    voices: [], // { file, slot, url, duration }
    playing: null, playingVoiceUrl: null,
    baseFramesMs: DEFAULT_FRAMES_MS,
    stamp: { src: null, psdShape: null, image: null, shape: null },
    /** キャラのアイコン（ICON_PX 四方の canvas）。無ければ null。 */
    icon: null,
    tab: 'source',
    view: 'full',
    jointData: null, jointEditor: null,
    homeProfile: MM.homeGeometry.normalize(MM.homeGeometry.profiles[0]),
    workNotes: MM.workNotes.empty(), homeAssetsError: null, customHomeProfile: null,
  };

  // ================================================================ タブ

  const TABS = $$('.panel').map((p) => ({ id: p.dataset.tab, title: p.dataset.title }));

  function renderTabs() {
    const nav = $('#tabs');
    nav.innerHTML = '';
    TABS.forEach((t, i) => {
      const b = document.createElement('button');
      const mark = tabMark(t.id);
      b.innerHTML = `<span class="no">${i + 1}</span>${t.title}${mark ? `<span class="mark ${mark.cls}">${mark.text}</span>` : ''}`;
      b.className = t.id === state.tab ? 'on' : '';
      b.setAttribute('aria-current', t.id === state.tab ? 'step' : 'false');
      b.disabled = t.id !== 'source' && !state.files;
      b.onclick = () => showTab(t.id);
      nav.appendChild(b);
    });
    const idx = TABS.findIndex((t) => t.id === state.tab);
    $('#prev').disabled = idx === 0;
    $('#next').disabled = idx === TABS.length - 1 || !state.files;
  }

  /** タブの見出しの印（✓ 済み・! 直すところあり）。 */
  function tabMark(id) {
    if (!state.files) {
      if (id === 'source' && state.psdReport && state.psdReport.errors.length) return { cls: 'ng', text: '!' };
      return null;
    }
    switch (id) {
      case 'source': return { cls: 'ok', text: '✓' };
      case 'info': return infoProblems().length ? { cls: 'ng', text: '!' } : { cls: 'ok', text: '✓' };
      case 'voice': return state.voices.some((v) => v.long) ? { cls: 'warn', text: '!' } : (state.voices.length ? { cls: 'ok', text: '✓' } : null);
      case 'stamp': return state.stamp.shape ? { cls: 'ok', text: '✓' } : { cls: 'ng', text: '!' };
      default: return null;
    }
  }

  function showTab(id) {
    const section = ['voice', 'stamp'].includes(id) ? document.getElementById('section-' + id) : null;
    if (section) { section.open = true; id = 'info'; }
    if (id === 'parts') id = 'source';
    state.tab = id;
    $$('.panel').forEach((p) => p.classList.toggle('on', p.dataset.tab === id));
    if (id === 'save') renderChecklist();
    renderTabs();
    $('.panel-wrap').scrollTop = 0;
  }

  function step(delta) {
    const idx = TABS.findIndex((t) => t.id === state.tab);
    const next = TABS[idx + delta];
    if (next) showTab(next.id);
  }

  // ================================================================ PSD

  async function openPsd(buffer, fileName) {
    resetAll();
    setStatus('PSD を読んでいます…');
    await pause();
    let psd;
    try {
      psd = agPsd.readPsd(buffer, { skipThumbnail: true });
    } catch (e) {
      showReport({ errors: [`PSD として読めませんでした（${e.message}）。クリスタなら「ファイル → 複製を保存 → .psd」で保存したファイルを選んでください`], warnings: [] });
      setStatus('');
      return;
    }
    state.source = 'psd';
    state.psd = psd;
    state.workNotes = MM.workNotes.fromPsd(psd);
    $('#source-info').textContent = `${fileName}（${psd.width}×${psd.height}px）`;
    const { structure, report } = MM.structure.readStructure(psd);
    // スタンプはこのページで作れるので、PSD に無くても止めない
    const noStamp = '「stamp」がありません（必須のパーツです）';
    if (report.errors.includes(noStamp)) {
      report.errors = report.errors.filter((e) => e !== noStamp);
      report.warnings.push('PSD に stamp（スタンプの形）がありません。「スタンプ」タブで画像や文字から作れます');
    }
    state.structure = structure;
    if(!report.errors.length)state.workNotes=MM.workNotes.fromStructure(structure,state.workNotes);
    state.psdReport = report;
    if (!$('#pack-id').value) $('#pack-id').value = suggestId(fileName);
    if (report.errors.length) {
      showReport(report);
      setStatus('');
      renderTabs();
      return;
    }
    await exportParts();
  }

  async function exportParts() {
    const report = { errors: [], warnings: [...state.psdReport.warnings] };
    setStatus('パーツに分けています…（大きな PSD は数十秒かかります）');
    await pause();
    const ex = new Exporter(state.psd, state.structure, Number($('#export-width').value), report);
    const parts = ex.exportParts();
    const psdStamp = ex.exportStamp();
    checkSizes(ex.files, report);
    showReport(report);
    setStatus('');
    if (report.errors.length) { renderTabs(); return; }
    state.files = ex.files;
    state.canvasSize = [ex.cw, ex.ch];
    state.parts = parts;
    state.stamp.psdShape = psdStamp ? MM.stamp.fromLayer(ex.files.get(STAMP_FILE).canvas) : null;
    ex.files.delete(STAMP_FILE); // スタンプは「スタンプ」タブで決めた形を書き出す
    $('#level').value = hasMotion(parts) ? '2' : '1';
    if (!$('#stamp-text').value) $('#stamp-text').value = defaultStampText();
    setStampSource(state.stamp.psdShape ? 'psd' : 'text');
    const placement = state.config?.home_placement || state.structure.home_placement;
    afterLoad(placement ? { home_placement: placement } : null);
  }

  function checkSizes(files, report) {
    for (const [file, f] of files) {
      if (f.canvas.width > LIMITS.imageSidePx || f.canvas.height > LIMITS.imageSidePx) {
        report.errors.push(`${file} が ${f.canvas.width}×${f.canvas.height}px です。アプリは縦横 ${LIMITS.imageSidePx}px までしか読めません（書き出す幅を小さくしてください）`);
      }
    }
  }

  const hasMotion = (parts) => (parts.hair || []).length > 0 ||
    Object.values(parts.faces).some((f) => f.eyes.some((e) => e.iris));

  function suggestId(fileName) {
    const base = fileName.replace(/\.(png|psd|zip)$/i, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    return base || 'my_character';
  }

  // ================================================================ 透過PNG

  function isPngPack(config) {
    return config?.parts?.faces?.face_normal?.eyes?.[0]?.file === PNG_OPEN &&
      config.motion_rig?.bones?.[0]?.id === PNG_BREATH;
  }

  const pngPart = (file) => ({ file, x: 0, y: 0 });

  function pngParts(hasClosed) {
    const blank = pngPart(PNG_BLANK);
    return {
      body_idle: blank,
      faces: {
        face_normal: {
          // 瞬きのコマで全身を切り替える。口と体の描画枠は透明にする。
          eyes: [pngPart(PNG_OPEN), pngPart(hasClosed ? PNG_CLOSED : PNG_OPEN)],
          mouth: { close: blank, half: blank, open: blank },
        },
      },
    };
  }

  function pngMotion(files, height, period, scale) {
    // 既存の形式2で、両方の立ち絵を変形させず、同じ量だけ上下に動かす。
    const bindings = Object.fromEntries([PNG_OPEN, PNG_CLOSED]
      .filter((file) => files.has(file)).map((file) => [file, PNG_BREATH]));
    return {
      version: 1,
      bones: [{ id: PNG_BREATH, name: '呼吸', parent: null, pivot: { x: 0, y: 0 },
        angle_deg: 0, move_x: 0, move_y: height * scale, period_sec: period, phase: 0 }],
      bindings,
    };
  }

  async function readStandingPng(file) {
    const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => header[i] === byte)) {
      throw new Error('PNG ファイルを選んでください');
    }
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, LIMITS.imageSidePx / Math.max(bitmap.width, bitmap.height));
      const art = canvas(bitmap.width * scale, bitmap.height * scale);
      ctx2d(art).drawImage(bitmap, 0, 0, art.width, art.height);
      if (!alphaBox(art)) throw new Error('透明な部分以外に絵がありません');
      return art;
    } finally {
      bitmap.close();
    }
  }

  async function openStandingPng(file, closed = false) {
    let revision = ++pngReadRevision;
    try {
      const art = await readStandingPng(file);
      if (revision !== pngReadRevision) return;
      if (closed) {
        if (!isPngPack(state.config)) return;
        if (art.width !== state.canvasSize[0] || art.height !== state.canvasSize[1]) {
          throw new Error('通常のPNGと閉じ目のPNGは同じキャンバスサイズで書き出してください');
        }
        setClosedPng(art);
        showReport({ errors: [], warnings: [] }, '✓ 閉じ目を追加しました。「まばたき」で確認できます');
        return;
      }

      resetAll();
      revision = pngReadRevision;
      state.source = 'png';
      state.files = new Map([[PNG_OPEN, { canvas: art, x: 0, y: 0 }],
        [PNG_BLANK, { canvas: canvas(1, 1), x: 0, y: 0 }]]);
      state.canvasSize = [art.width, art.height];
      state.parts = pngParts(false);
      $('#pack-id').value = suggestId(file.name);
      $('#pack-name').value = file.name.replace(/\.png$/i, '');
      $('#level').value = '1';
      $('#stamp-text').value = defaultStampText($('#pack-name').value);
      setStampSource('text');
      $('#source-info').textContent = `${file.name}（${art.width}×${art.height}px）`;
      const pose = { body: 'body_idle', face: 'face_normal' };
      afterLoad({
        states: { idle: pose, praise: pose },
        breath: { ...DEFAULTS.breath, scale: 0 },
        blink: { ...DEFAULTS.blink, frames_ms: [DEFAULTS.blink.frames_ms[2]] },
        motion_rig: pngMotion(state.files, art.height, DEFAULTS.breath.period_sec, DEFAULTS.breath.scale),
      });
      showReport({ errors: [], warnings: [] }, '✓ 通常のPNGを開きました');
    } catch (e) {
      if (revision === pngReadRevision) {
        showReport({ errors: [`${file.name} を開けませんでした（${e.message}）`], warnings: [] });
      }
    }
  }

  function setClosedPng(art) {
    state.files = new Map(state.files);
    if (art) state.files.set(PNG_CLOSED, { canvas: art, x: 0, y: 0 });
    else state.files.delete(PNG_CLOSED);
    state.parts = pngParts(Boolean(art));
    rebuildConfig(false);
    renderGallery();
    renderWorkNotes();
    commitEdit();
  }

  // ================================================================ 作った MOD の zip を開く

  async function openZip(file) {
    resetAll();
    setStatus('zip を読んでいます…');
    try {
      await loadZip(file);
    } catch (e) {
      resetAll();
      showReport({ errors: [`MOD を開けませんでした（${e.message}）。元の zip の設定と画像を確かめてください`], warnings: [] });
    } finally {
      setStatus('');
    }
  }

  async function loadZip(file) {
    let zip;
    try {
      zip = await JSZip.loadAsync(file);
    } catch (e) {
      showReport({ errors: [`zip として開けませんでした（${e.message}）`], warnings: [] });
      setStatus('');
      return;
    }
    const configEntry = Object.keys(zip.files).find((n) => /(^|\/)config\.json$/.test(n) && n.split('/').length <= 2 && !n.startsWith('__MACOSX'));
    if (!configEntry) {
      showReport({ errors: ['config.json が見つかりません（Ohayo! の MOD の zip を選んでください）'], warnings: [] });
      setStatus('');
      return;
    }
    const root = configEntry.slice(0, -'config.json'.length);
    let config;
    try {
      config = JSON.parse(await zip.file(configEntry).async('string'));
    } catch (e) {
      showReport({ errors: [`config.json が読めません（${e.message}）`], warnings: [] });
      setStatus('');
      return;
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error('config.json の一番外側はオブジェクトにしてください');
    }
    if (![1, 2].includes(config.format_version)) throw new Error('このMODに対応したメーカーを使ってください');
    if(config.motion_rig && config.format_version!==2)throw new Error('関節を使うMODは形式2で保存してください');
    if(config.parts?.motion_layers && (!Array.isArray(config.parts.motion_layers)||config.parts.motion_layers.length>64||config.parts.motion_layers.some(p=>p.behind_body!==undefined&&typeof p.behind_body!=='boolean')))throw new Error('動く部品の数・重なりを確認してください');
    if (config.distribution === 'finished') throw new Error('完成配布データは編集用ではありません。制作者の .ohayo-project または声入れを許可された制作素材を開いてください');
    config.canvas = config.canvas || { width: 1080, height: 1350 };
    if (![config.canvas.width, config.canvas.height].every((n) => Number.isFinite(n) && n > 0)) {
      throw new Error('canvas の width・height は 0 より大きい数にしてください');
    }
    if (config.home_placement) {
      for (const [key, min, max] of [['scale', 0.5, 2], ['x', -0.5, 0.5], ['y', -0.5, 0.5]]) {
        const value = config.home_placement[key];
        if (value !== undefined && (!Number.isFinite(value) || value < min || value > max)) {
          throw new Error(`home_placement.${key} は ${min}〜${max} の数にしてください`);
        }
      }
    }
    if (config.iris != null) {
      if (typeof config.iris !== 'object' || Array.isArray(config.iris)) throw new Error('iris は黒目の設定にしてください');
      const bounds = config.iris.offset_limits_px;
      if (bounds != null && (typeof bounds !== 'object' || Array.isArray(bounds))) throw new Error('iris.offset_limits_px は上下左右の設定にしてください');
      MM.animator.irisOffset(config.iris, [0, 0]);
    }
    for (const mood of ['idle', 'praise']) {
      const pose = config.states && config.states[mood];
      const face = pose && config.parts && config.parts.faces && config.parts.faces[pose.face];
      if (!pose || !config.parts || !config.parts[pose.body] || !face || !Array.isArray(face.eyes) || !face.mouth) {
        throw new Error(`states.${mood} の体・表情と、表情の eyes・mouth を確かめてください`);
      }
    }
    const files = new Map();
    const report = { errors: [], warnings: [] };
    // parts に書かれた PNG を読む
    const refs = [];
    (function collect(node) {
      if (Array.isArray(node)) node.forEach(collect);
      else if (node && typeof node === 'object') {
        if (typeof node.file === 'string' && typeof node.x === 'number') refs.push(node);
        Object.values(node).forEach(collect);
      }
    })(config.parts);
    for (const ref of refs) {
      const entry = zip.file(root + ref.file);
      if (!entry) { report.errors.push(`${ref.file} が zip にありません`); continue; }
      try {
        const img = await blobToCanvas(await entry.async('blob'));
        files.set(ref.file, { canvas: img, x: ref.x, y: ref.y });
      } catch (e) {
        report.errors.push(`${ref.file} の画像を読めません（${e.message}）`);
      }
    }
    checkSizes(files, report);
    if (config.format_version === 2) MM.motionRig.validate(config.motion_rig, config.canvas, files);
    for (const key of ['stamp', 'icon']) {
      if (config[key] && !zip.file(root + config[key])) report.errors.push(`${config[key]} が zip にありません（${key}）`);
    }
    if (report.errors.length) { showReport(report); setStatus(''); return; }
    state.source = 'zip';
    state.files = files;
    state.canvasSize = [config.canvas.width, config.canvas.height];
    state.parts = config.parts;
    $('#pack-name').value = config.name || '';
    $('#pack-id').value = config.id || suggestId(file.name);
    $('#level').value = String(config.level || 2);
    $('#pack-author').value = config.author || '';
    $('#pack-version').value = config.version || '';
    $('#pack-cv').value = config.cv || '';
    $('#pack-notice-text').value = typeof config.morning_notice === 'string' ? config.morning_notice.trim().slice(0, 80) : '';
    const iconEntry = config.icon && zip.file(root + config.icon);
    setIcon(iconEntry ? await blobToCanvas(await iconEntry.async('blob')) : null);
    // ボイス
    for (const [slot, names] of Object.entries(config.voices || {})) {
      for (const n of names) {
        const entry = zip.file(`${root}voices/${n}`);
        if (!entry) { report.warnings.push(`voices/${n} が zip にないので外しました`); continue; }
        const blob = await entry.async('blob');
        await addVoice(new File([blob], n, { type: 'audio/mpeg' }), slot);
      }
    }
    // スタンプ
    const stampEntry = config.stamp && zip.file(root + config.stamp);
    if (stampEntry) state.stamp.psdShape = MM.stamp.fromLayer(await blobToCanvas(await stampEntry.async('blob')));
    $('.choice input[value=psd]').parentElement.lastChild.textContent = 'いまのスタンプ';
    if (!$('#stamp-text').value) $('#stamp-text').value = defaultStampText(config.name);
    setStampSource(state.stamp.psdShape ? 'psd' : 'text');
    $('#source-info').textContent = `${file.name}（${config.name}・${config.canvas.width}×${config.canvas.height}px）`;
    showReport(report, '✓ MOD を開きました。直したいタブへ進んでください');
    setStatus('');
    const creatorRecord = zip.file(root + '制作記録.json');
    if (creatorRecord) {
      try { state.workNotes = MM.workNotes.fromRecord(JSON.parse(await creatorRecord.async('string')), state.files); }
      catch (e) { report.warnings.push(`制作記録は読み込めませんでした（${e.message}）。元の記録JSONを保管してください`); showReport(report); }
    }
    afterLoad(config);
  }

  /** 画像のまん中を正方形に切り抜き、ICON_PX 四方にする。 */
  function squareIcon(src) {
    const side = Math.min(src.width, src.height);
    const c = canvas(ICON_PX, ICON_PX);
    ctx2d(c).drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 0, 0, ICON_PX, ICON_PX);
    return c;
  }

  /** アイコンを決めて、情報タブの見本を描き直す（null で外す）。 */
  function setIcon(icon) {
    state.icon = icon;
    const view = $('#icon-preview');
    const vc = ctx2d(view);
    vc.clearRect(0, 0, view.width, view.height);
    if (icon) vc.drawImage(icon, 0, 0, view.width, view.height);
    $('#icon-clear').disabled = !icon;
  }

  async function blobToCanvas(blob) {
    const bmp = await createImageBitmap(blob);
    const c = canvas(bmp.width, bmp.height);
    ctx2d(c).drawImage(bmp, 0, 0);
    bmp.close();
    return c;
  }

  // ================================================================ 読み込んだあと

  function afterLoad(existingConfig) {
    state.baseFramesMs = (existingConfig && existingConfig.blink && existingConfig.blink.frames_ms) || DEFAULT_FRAMES_MS;
    rebuildConfig(existingConfig || true);
    renderGallery();
    renderWorkNotes();
    renderVoices();
    for (const id of ['btn-praise', 'btn-talk', 'btn-blink']) $(`#${id}`).disabled = false;
    syncBlinkButton();
    renderTabs();
    if (state.jointEditor) state.jointEditor.refresh();
    if (!restoring) {
      history.items = []; history.index = -1;
      commitEdit();
    }
  }

  /**
   * 画面の入力から config を作り直す。
   * initial：true なら既定値で入力欄を埋める。config を渡すとその調整値で埋める。
   */
  function rebuildConfig(initial) {
    if (!state.files) return;
    let settings = null;
    if (initial && initial !== true) settings = initial;
    else if (!initial) settings = readSettings();
    const config = buildConfig({
      id: $('#pack-id').value.trim(),
      name: $('#pack-name').value.trim(),
      level: Number($('#level').value),
      canvasSize: state.canvasSize,
      parts: state.parts,
      stamp: state.stamp.shape ? STAMP_FILE : null,
      voices: voicesConfig(),
      settings,
      author: $('#pack-author').value.trim(),
      version: $('#pack-version').value.trim(),
      cv: $('#pack-cv').value.trim(),
      morningNotice: $('#pack-notice-text').value,
      icon: state.icon ? ICON_FILE : null,
    });
    if (initial && initial !== true && initial.states) config.states = initial.states;
    state.config = config;
    if (initial) fillSettings(config);
    syncPngControls(config);
    const effective = MM.exporter.effectiveMotionConfig(config);
    if (!state.character) {
      state.character = new MM.animator.Character(effective, state.files);
    } else {
      state.character.files = state.files;
      state.character.setConfig(effective);
    }
    $('#config-json').value = JSON.stringify(effective, null, 2);
    syncBlinkButton();
    renderInfoProblems();
    renderTabs();
    if (!restoring) scheduleEdit();
  }

  function syncPngControls(config) {
    const png = isPngPack(config);
    $('#png-blink').hidden = !png;
    $('#png-closed-clear').hidden = !png || !state.files.has(PNG_CLOSED);
    $('#psd-export-size').hidden = png;
    $('#mouth-settings').hidden = png;
    $('#overlay-psd-control').hidden = png;
    $('#blink-enabled-control').hidden = png;
    $('#blink-settings').hidden = png && !state.files.has(PNG_CLOSED);
    $('#btn-talk').disabled = png || !state.files || (!config?.motion_rig && Boolean(state.jointData?.enabled));
    $('#joint-settings').hidden = png;
    $('#hair-empty').hidden = png || Boolean(config?.hair?.length);
  }

  function fillSettings(c) {
    const png = isPngPack(c);
    $('#breath-enabled').dataset.motion = png ? 'bone:' + PNG_BREATH : 'breath';
    const off = new Set(c.maker_motion_off || []);
    const motionSwitch = (key) => `<label class="motion-switch"><input type="checkbox" data-motion="${escapeHtml(key)}" ${off.has(key) ? '' : 'checked'}>使う</label>`;
    for (const input of $$('#settings .motion-switch input')) {
      input.checked = !off.has(input.dataset.motion);
    }
    const rigBox = $('#rig-settings'); rigBox.innerHTML = '';
    $('#maker-joint').hidden = Boolean(c.motion_rig);
    for (const bone of (png ? [] : c.motion_rig?.bones || [])) {
      const row = document.createElement('details'); row.className = 'hair-row rig-row'; row.dataset.bone = bone.id;
      row.innerHTML = `<summary>${escapeHtml(bone.name)}</summary>` + motionSwitch('bone:' + bone.id) + [
        ['angle_deg','ゆれの大きさ',-30,30,.1,'°'], ['move_x','左右の動き',-120,120,1,'px'],
        ['move_y','上下の動き',-120,120,1,'px'], ['period_sec','ゆっくりさ',.8,20,.1,'秒'],
        ['phase','動きのずれ',0,1,.05,''], ['pivot_x','位置：左から',0,c.canvas.width,1,'px'],
        ['pivot_y','位置：上から',0,c.canvas.height,1,'px']
      ].map(([key,label,min,max,step,unit]) => `<label>${label}<input type="range" data-rig="${key}" min="${min}" max="${max}" step="${step}" value="${key === 'pivot_x' ? bone.pivot.x : key === 'pivot_y' ? bone.pivot.y : bone[key]}" data-unit="${unit}"><output></output></label>`).join('');
      rigBox.appendChild(row);
    }
    for (const [file,bend] of Object.entries(c.motion_rig?.bends || {})) {
      const row=document.createElement('details');row.className='hair-row bend-row';row.dataset.file=file;
      row.innerHTML=`<summary>毛先のゆれ ${rigBox.querySelectorAll('.bend-row').length+1}</summary>`+motionSwitch('bend:' + file)+[
        ['amplitude_px','ゆれの大きさ',0,40,.5,'px'],['period_sec','ゆっくりさ',.8,20,.1,'秒'],['delay','毛先の遅れ',0,.5,.01,''],
        ['root_x','根元：左から',0,c.canvas.width,1,'px'],['root_y','根元：上から',0,c.canvas.height,1,'px'],
        ['tip_x','毛先：左から',0,c.canvas.width,1,'px'],['tip_y','毛先：上から',0,c.canvas.height,1,'px']
      ].map(([key,label,min,max,step,unit])=>`<label>${label}<input type="range" data-bend="${key}" min="${min}" max="${max}" step="${step}" value="${key.includes('_x')||key.includes('_y')?bend[key.split('_')[0]][key.split('_')[1]]:bend[key]}" data-unit="${unit}"><output></output></label>`).join('');
      rigBox.appendChild(row);
    }
    for(const [index,pin] of (c.motion_rig?.pins||[]).entries()) {
      const row=document.createElement('div');row.className='pin-row';row.dataset.pin=index;
      const name=c.motion_rig.bones.find(b=>b.id===pin.end).name;
      row.innerHTML=`<label>${escapeHtml(name)}を保つ<input type="range" min="0" max="100" step="1" value="${pin.amount*100}" data-unit="%"><output></output></label>`;
      rigBox.appendChild(row);
    }
    const placement = c.home_placement || { scale: 1, x: 0, y: 0 };
    $('#home-scale').value = placement.scale * 100;
    $('#home-x').value = placement.x * 100;
    $('#home-y').value = placement.y * 100;
    const breathBone = png ? c.motion_rig.bones[0] : null;
    $('#breath-period').value = breathBone?.period_sec ?? c.breath.period_sec;
    $('#breath-scale').value = (breathBone ? breathBone.move_y / c.canvas.height : c.breath.scale) * 100;
    $('#blink-min').value = c.blink.interval_sec[0];
    $('#blink-max').value = c.blink.interval_sec[1];
    const speed = state.baseFramesMs[0] / (c.blink.frames_ms[0] || state.baseFramesMs[0]);
    $('#blink-speed').value = Math.round(speed * 10) / 10 || 1;
    $('#flap-fps').value = c.mouth.flap_fps;
    $('#iris-row').hidden = !c.iris;
    if (c.iris) {
      const maximum = c.iris.max_offset_px ?? MM.animator.MOTION.irisOffsetPx;
      $('#iris-offset').value = maximum;
      for (const direction of ['left', 'right', 'up', 'down']) $(`#iris-${direction}`).value = c.iris.offset_limits_px?.[direction] ?? maximum;
    }
    const box = $('#hair-settings');
    box.innerHTML = '';
    for (const h of c.hair || []) {
      const row = document.createElement('div');
      row.className = 'hair-row';
      row.dataset.part = h.part;
      row.innerHTML = `
        <div class="hair-name"><canvas class="part-thumb" width="96" height="96" aria-label="動く部品"></canvas>${escapeHtml(/arm/i.test(h.part) ? "腕 " + h.part.replace(/[^0-9]/g, "") : /hair/i.test(h.part) ? "髪 " + h.part.replace(/[^0-9]/g, "") : h.part)}</div>
        ${motionSwitch('hair:' + h.part)}
        <label>ゆれの大きさ <input type="range" min="0" max="15" step="0.01" value="${h.angle_deg}" data-k="angle_deg" data-unit="°"><output></output></label>
        <label>ゆっくりさ <input type="range" min="0.8" max="6" step="0.1" value="${h.period_sec}" data-k="period_sec" data-unit=" 秒"><output></output></label>`;
      box.appendChild(row);
      const part = (c.parts.hair || []).find((p) => p.part === h.part);
      const art = part && state.files.get(part.file)?.canvas;
      if (art) { const thumb = row.querySelector('.part-thumb'), context = thumb.getContext('2d'), scale = Math.min(88 / art.width, 88 / art.height); context.drawImage(art, (96 - art.width * scale) / 2, (96 - art.height * scale) / 2, art.width * scale, art.height * scale); }
    }
    refreshOutputs();
  }

  function readRig() {
    if (!state.config.motion_rig) return undefined;
    const rig = JSON.parse(JSON.stringify(state.config.motion_rig));
    for (const row of $$('.rig-row')) {
      const bone = rig.bones.find((b) => b.id === row.dataset.bone);
      for (const input of row.querySelectorAll('[data-rig]')) {
        const key = input.dataset.rig;
        if (key === 'pivot_x') bone.pivot.x = Number(input.value);
        else if (key === 'pivot_y') bone.pivot.y = Number(input.value);
        else bone[key] = Number(input.value);
      }
    }
    for (const row of $$('.bend-row')) {
      const bend=rig.bends[row.dataset.file];
      for(const input of row.querySelectorAll('[data-bend]')) {
        const key=input.dataset.bend;
        if(key.startsWith('root_')||key.startsWith('tip_')){const [part,axis]=key.split('_');bend[part][axis]=Number(input.value);}
        else bend[key]=Number(input.value);
      }
    }
    for(const row of $$('.pin-row')) rig.pins[Number(row.dataset.pin)].amount=Number(row.querySelector('input').value)/100;
    return MM.motionRig.validate(rig, state.config.canvas, state.files);
  }
  function readSettings() {
    const num = (sel) => Number($(sel).value);
    const speed = num('#blink-speed') || 1;
    const png = isPngPack(state.config);
    const period = num('#breath-period');
    const breathScale = Math.round(num('#breath-scale') * 10) / 1000;
    const s = {
      maker_motion_off: $$('#settings [data-motion]')
        .filter((input) => !input.checked && !(png && input.dataset.motion === 'blink'))
        .map((input) => input.dataset.motion),
      motion_rig: png ? pngMotion(state.files, state.canvasSize[1], period, breathScale) : readRig(),
      states: state.config.states,
      cutin_face: state.config.cutin_face,
      home_placement: { scale: Number((num('#home-scale') / 100).toFixed(4)),
        x: Number((num('#home-x') / 100).toFixed(4)), y: Number((num('#home-y') / 100).toFixed(4)) },
      breath: { period_sec: period, scale: png ? 0 : breathScale },
      blink: {
        interval_sec: [Math.min(num('#blink-min'), num('#blink-max')), Math.max(num('#blink-min'), num('#blink-max'))],
        frames_ms: state.baseFramesMs.map((ms) => Math.max(10, Math.round(ms / speed))),
      },
      mouth: { flap_fps: num('#flap-fps') },
      hair: $$('#hair-settings .hair-row').map((row) => ({
        part: row.dataset.part,
        angle_deg: Number(row.querySelector('[data-k=angle_deg]').value),
        period_sec: Number(row.querySelector('[data-k=period_sec]').value),
      })),
    };
    if (!$('#iris-row').hidden) {
      const limits = Object.fromEntries(['left', 'right', 'up', 'down'].map((key) => [key, num(`#iris-${key}`)]));
      s.iris = { ...state.config.iris, max_offset_px: Math.max(...Object.values(limits)), offset_limits_px: limits };
    }
    return s;
  }

  function refreshOutputs() {
    for (const input of $$('#settings input[type=range]')) {
      const out = input.parentElement.querySelector('output');
      if (out) out.textContent = `${input.value}${input.dataset.unit || ''}`;
    }
  }

  function infoProblems() {
    const problems = [];
    if (!/^[a-z0-9_]+$/.test($('#pack-id').value.trim())) problems.push('キャラ ID は半角英数字の小文字と「_」で入れてください（例：master_01）');
    if (!$('#pack-name').value.trim()) problems.push('キャラの名前を入れてください');
    if ([...$('#pack-name').value.trim()].length > 20) problems.push('キャラの名前は 20 文字までにしてください');
    return problems;
  }

  function renderInfoProblems() {
    $('#info-problems').innerHTML = infoProblems().map((p) => `<li>${escapeHtml(p)}</li>`).join('');
  }

  // ================================================================ パーツ一覧

  function renderGallery() {
    const box = $('#gallery');
    box.innerHTML = '';
    const groups = {};
    for (const [file, f] of state.files) {
      const parts = file.split('/');
      const key = parts.length > 3 ? `${parts[1]} / ${parts[2]}` : 'からだ・前髪・髪';
      (groups[key] = groups[key] || []).push([file, f]);
    }
    for (const [title, items] of Object.entries(groups)) {
      const h = document.createElement('h3');
      h.textContent = title;
      box.appendChild(h);
      for (const [file, f] of items) {
        const fig = document.createElement('figure');
        const c = canvas(240, 192);
        const s = Math.min(240 / f.canvas.width, 192 / f.canvas.height, 4);
        ctx2d(c).drawImage(f.canvas, (240 - f.canvas.width * s) / 2, (192 - f.canvas.height * s) / 2, f.canvas.width * s, f.canvas.height * s);
        fig.appendChild(c);
        const cap = document.createElement('figcaption');
        cap.textContent = `${file.replace(/^parts\//, '')}（${f.canvas.width}×${f.canvas.height}）`;
        const note=state.workNotes.entries.filter((e)=>e.part===file);
        if(note.length)cap.textContent+=' ／ '+note.map((e)=>MM.workNotes.kinds[e.kind]).join('・');
        fig.appendChild(cap);
        box.appendChild(fig);
      }
    }
  }

  // ================================================================ ボイス

  function voiceStatus(text) { $('#voice-status').textContent = text; }

  async function readVoice(file, slot, revision = voiceRevision) {
    if (![...VOICE_SLOTS, 'order', 'stamp'].includes(slot)) throw new Error('音声を使う場面を選んでください');
    const voice = { file, slot, ...await MM.voiceAudio.read(file) };
    if (revision !== voiceRevision) { URL.revokeObjectURL(voice.url); throw new Error('素材を切り替えたため、読み込みを中止しました'); }
    return voice;
  }

  async function editVoices(action) {
    if (voiceBusy || !state.files) return false;
    commitEdit();
    const revision = voiceRevision;
    voiceBusy = true; voiceStatus('音声を読み込んでいます…'); renderVoices();
    let changed = false;
    try {
      const result = await action(revision);
      if (revision !== voiceRevision) return false;
      changed = result.changed; voiceStatus(result.message);
    } catch (error) { if (revision === voiceRevision) voiceStatus(error.message); }
    finally {
      if (revision === voiceRevision) {
        voiceBusy = false; renderVoices();
        if (changed) rebuildConfig(false);
      }
    }
    return changed;
  }

  async function addVoices(files, slot = null) {
    const selected = [...files]; if (!selected.length) return false;
    return editVoices(async (revision) => {
      let count = 0; const errors = [];
      for (const [index, file] of selected.entries()) {
        if (revision !== voiceRevision) break;
        voiceStatus(`音声を読み込んでいます… ${index + 1}/${selected.length}`);
        try {
          const target = slot || guessSlot(file.name) || $('#voice-default-slot').value || 'greeting';
          const voice = await readVoice(file, target, revision);
          state.voices.push(voice); count++;
        } catch (error) {
          if (revision !== voiceRevision) break;
          errors.push(`「${file.name}」：${error.message}`);
        }
      }
      return { changed: count > 0, message: [count ? `${count}本追加しました` : '', ...errors].filter(Boolean).join(' ／ ') };
    });
  }

  async function addVoice(file, slot) {
    state.voices.push(await readVoice(file, slot));
  }

  async function replaceVoice(voice, file) {
    if (!file) return false;
    return editVoices(async (revision) => {
      const replacement = await readVoice(file, voice.slot, revision);
      const index = state.voices.indexOf(voice);
      if (index < 0) { URL.revokeObjectURL(replacement.url); throw new Error('差し替える音声が見つかりません'); }
      if (state.playingVoiceUrl === voice.url) stopVoice();
      state.voices[index] = replacement; URL.revokeObjectURL(voice.url);
      return { changed: true, message: `「${SLOT_LABEL[voice.slot]}」の音声を差し替えました` };
    });
  }

  function removeVoice(voice) {
    if (voiceBusy) return;
    const index = state.voices.indexOf(voice); if (index < 0) return;
    if (state.playingVoiceUrl === voice.url) stopVoice();
    URL.revokeObjectURL(voice.url); state.voices.splice(index, 1);
    voiceStatus('音声を外しました。「元に戻す」で戻せます'); renderVoices(); rebuildConfig(false);
  }

  /** zip の中の名前は「枠_番号.mp3」にそろえる。 */
  function voiceNames() {
    const count = {};
    return state.voices.map((v) => {
      count[v.slot] = (count[v.slot] || 0) + 1;
      return `${v.slot}_${String(count[v.slot]).padStart(2, '0')}.mp3`;
    });
  }

  function voicesConfig() {
    const names = voiceNames();
    const out = {};
    state.voices.forEach((v, i) => { (out[v.slot] = out[v.slot] || []).push(names[i]); });
    return out;
  }

  function renderVoices() {
    const list = $('#voice-list'); list.innerHTML = '';
    const disabled = voiceBusy || !state.files;
    for (const slot of [...VOICE_SLOTS, ...['order', 'stamp'].filter((s) => state.voices.some((v) => v.slot === s))]) {
      const voices = state.voices.filter((voice) => voice.slot === slot);
      const card = document.createElement('section'); card.className = 'voice-card'; card.dataset.slot = slot;
      card.innerHTML = `<header><h3>${SLOT_LABEL[slot]}<small>${voices.length}本</small></h3><label class="file-btn">音声を追加<input class="voice-add" type="file" accept=".mp3,audio/mpeg" multiple aria-label="${SLOT_LABEL[slot]}の音声を追加" ${disabled ? 'disabled' : ''}></label></header><p class="hint">${SLOT_DESCRIPTION[slot]} ・ 1本${VOICE_MAX_SEC[slot]}秒まで（複数登録できます）</p>`;
      card.querySelector('.voice-add').onchange = (event) => { const files = [...event.target.files]; event.target.value = ''; addVoices(files, slot); };
      dropZone(card, (files) => addVoices(files, slot));
      if (!voices.length) {
        const empty = document.createElement('p'); empty.className = 'hint'; empty.textContent = 'まだ音声はありません'; card.appendChild(empty);
      }
      for (const voice of voices) {
        voice.long = voice.duration > VOICE_MAX_SEC[slot];
        const row = document.createElement('div'); row.className = 'voice-row';
        const playing = state.playingVoiceUrl === voice.url;
        const length = Number.isFinite(voice.duration) ? `${voice.duration.toFixed(1)}秒` : '長さ不明';
        const warning = voice.long ? `<span class="long">10秒を超えています（完成書出には短い音声へ差し替えてください）</span>` : '';
        const options = VOICE_SLOTS.map((target) => `<option value="${target}" ${target === slot ? 'selected' : ''}>${SLOT_LABEL[target]}</option>`).join('');
        row.innerHTML = `<button class="play" type="button" aria-label="${escapeHtml(voice.file.name)}を${playing ? '停止' : '試聴'}">${playing ? '止める' : '試聴'}</button><div class="voice-name">${escapeHtml(voice.file.name)}<small>${length}${warning}</small></div><label class="file-btn">差し替え<input class="voice-replace" type="file" accept=".mp3,audio/mpeg" aria-label="${escapeHtml(voice.file.name)}を差し替え" ${disabled ? 'disabled' : ''}></label><button class="remove" type="button" aria-label="${escapeHtml(voice.file.name)}を外す">外す</button><details class="voice-move"><summary>別の場面へ移す</summary><select aria-label="${escapeHtml(voice.file.name)}を使う場面">${options}</select></details>`;
        row.querySelector('select').disabled = disabled;
        row.querySelector('select').onchange = (event) => { if (!VOICE_SLOTS.includes(event.target.value)) return; voice.slot = event.target.value; renderVoices(); rebuildConfig(false); };
        row.querySelector('.remove').disabled = disabled;
        row.querySelector('.remove').onclick = () => removeVoice(voice);
        row.querySelector('.voice-replace').onchange = (event) => { const file = event.target.files[0]; event.target.value = ''; replaceVoice(voice, file); };
        row.querySelector('.play').onclick = () => playVoice(voice.url);
        card.appendChild(row);
      }
      list.appendChild(card);
    }
    $('#voice-file').disabled = disabled; $('#voice-default-slot').disabled = disabled;
    $('#voice-empty').hidden = state.voices.length > 0;
    historyButtons();
    if (state.tab === 'save' && state.files) renderChecklist();
    const box = $('#slot-buttons'); box.innerHTML = '';
    for (const slot of VOICE_SLOTS) {
      const has = state.voices.filter((voice) => voice.slot === slot), button = document.createElement('button');
      button.textContent = `${SLOT_LABEL[slot]}${has.length ? `（${has.length}）` : ''}`;
      button.disabled = !has.length || !state.character;
      button.onclick = () => playVoice(has[Math.floor(Math.random() * has.length)].url); box.appendChild(button);
    }
    renderTabs();
  }

  function stopVoice() {
    if (state.playing) state.playing.pause();
    state.playing = null; state.playingVoiceUrl = null;
  }

  function playVoice(url) {
    if (state.playingVoiceUrl === url) { stopVoice(); renderVoices(); return; }
    stopVoice();
    const audio = new Audio(url); state.playing = audio; state.playingVoiceUrl = url;
    const ended = () => { if (state.playing === audio) { stopVoice(); renderVoices(); } };
    const failed = (error) => { if (state.playing === audio) { ended(); voiceStatus(`試聴できませんでした（${error.message || '音声の読み込みエラー'}）`); } };
    audio.onended = ended; audio.onerror = failed;
    renderVoices();
    try { Promise.resolve(audio.play()).catch(failed); } catch (error) { failed(error); }
  }

  // ================================================================ スタンプ

  function defaultStampText(name) {
    const n = (name || $('#pack-name').value || '').trim();
    return n ? [...n].slice(0, 1).join('') : '朝';
  }

  function setStampSource(src) {
    const radio = $(`.choice input[value=${src}]`);
    if (radio) radio.checked = true;
    state.stamp.src = src;
    $$('.stamp-opts').forEach((o) => o.classList.toggle('on', o.dataset.src === src));
    $('.choice input[value=psd]').disabled = !state.stamp.psdShape;
    updateStamp();
  }

  function updateStamp() {
    const st = state.stamp;
    let shape = null;
    if (st.src === 'psd') shape = st.psdShape;
    if (st.src === 'image' && st.image) {
      shape = MM.stamp.withFrame(
        MM.stamp.fromImage(st.image, { threshold: Number($('#stamp-threshold').value), invert: $('#stamp-invert').checked }),
        $('#stamp-image-frame').value);
    }
    if (st.src === 'text') {
      shape = MM.stamp.fromText($('#stamp-text').value, { frame: $('#stamp-frame').value, font: $('#stamp-font').value, weight: Number($('#stamp-weight').value) });
    }
    st.shape = shape;
    const problems = [];
    if (!shape) problems.push(st.src === 'image' ? '画像を選んでください' : 'スタンプがありません');
    else if (MM.exporter.alphaBox(shape) === null) problems.push('形が空です（濃さを変えるか、別の画像を選んでください）');
    $('#stamp-problems').innerHTML = problems.map((p) => `<li>${escapeHtml(p)}</li>`).join('');
    if (problems.length) st.shape = null;
    drawStampPreviews();
    if (state.config) rebuildConfig(false);
  }

  function drawStampPreviews() {
    const shapeView = $('#stamp-shape');
    const sc = shapeView.getContext('2d');
    sc.fillStyle = '#fff';
    sc.fillRect(0, 0, 200, 200);
    if (state.stamp.shape) sc.drawImage(state.stamp.shape, 10, 10, 180, 180);
    // スタンプカードのマス（アプリの stamp_card.dart の見た目の目安）
    const card = $('#stamp-card');
    const cc = card.getContext('2d');
    cc.fillStyle = '#fff';
    cc.fillRect(0, 0, 240, 150);
    cc.fillStyle = '#7A6455';
    cc.font = '12px sans-serif';
    cc.textAlign = 'center';
    ['月', '火', '水'].forEach((d, i) => {
      const cx = 45 + i * 75;
      cc.fillText(d, cx, 20);
      cc.strokeStyle = 'rgba(178,58,46,.35)';
      cc.lineWidth = 1.5;
      cc.beginPath(); cc.arc(cx, 82, 32, 0, Math.PI * 2); cc.stroke();
      if (state.stamp.shape && i < 2) {
        cc.save();
        cc.translate(cx, 82);
        cc.rotate((i === 0 ? -4 : 3) * Math.PI / 180);
        MM.stamp.paintInk(cc, state.stamp.shape, -28, -28, 56, 11 + i);
        cc.restore();
      }
    });
  }

  async function loadStampImage(file) {
    if (!/\.(png|jpe?g)$/i.test(file.name)) { alert('PNG か JPG の画像を選んでください'); return; }
    state.stamp.image = await blobToCanvas(file);
    setStampSource('image');
  }

  // ================================================================ プレビュー

  function loop(now) {
    const view = $('#preview');
    const dpr = window.devicePixelRatio || 1;
    const w = view.clientWidth, h = view.clientHeight;
    if (view.width !== Math.round(w * dpr) || view.height !== Math.round(h * dpr)) {
      view.width = Math.round(w * dpr);
      view.height = Math.round(h * dpr);
    }
    const ctx = view.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const ch = state.character;
    if (!ch) {
      ctx.fillStyle = '#7A6455';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('PNGやPSDを開くと、ここでキャラが動きます', w / 2, h / 2);
    } else {
      drawPreview(ctx, w, h, now);
    }
    requestAnimationFrame(loop);
  }

  // 表示する枠とキャラの描画を分け、保存・再開後も同じ表示経路を使う。
  function drawPreview(ctx, w, h, now) {
    const ch = state.character;
    const joint = !state.config.motion_rig && state.jointData?.enabled && state.jointEditor;
    const renderer = joint ? { paint: (target, width, height, time) => state.jointEditor.paint(target, width, height, time, { guides: state.view === 'full' }) } : ch;
    if (!joint) {
      ch.talking = $('#btn-talk').classList.contains('on') || !!(state.playing && !state.playing.paused && !state.playing.ended);
      ch.setMood($('#btn-praise').classList.contains('on') ? 'praise' : 'idle', now);
    }
    if (state.view === 'home') drawHome(ctx, w, h, renderer, now);
    else if (state.view === 'face') drawFace(ctx, w, h, renderer, now);
    else {
      renderer.paint(ctx, w, h, now);
      if (!joint && $('#overlay-psd').checked) drawPsdOverlay(ctx, 0, 0, w, h);
    }
  }

  function syncPreviewMode(enabled) {
    if (state.config?.motion_rig) enabled = false;
    $('#joint-settings').disabled = !state.files;
    $('#preview-mode-status').textContent = !state.files ? 'キャラを読み込むと使えます' : enabled
      ? '腕のお試し中（アプリには反映されません）'
      : state.config?.motion_rig ? '部位を選んで動きと位置を調整できます' : '絵を見ながら位置を合わせられます';
    for (const id of ['btn-praise', 'btn-talk', 'btn-blink']) {
      const button = $(`#${id}`);
      button.disabled = enabled || !state.files || (id === 'btn-talk' && isPngPack(state.config));
      if (enabled) button.classList.remove('on');
    }
    if (!enabled) syncBlinkButton();
    $$('.view-switch button').forEach((button) => { button.disabled = !state.files; button.classList.toggle('on', button.dataset.view === state.view); });
    $$('#iris-row button').forEach((button) => { button.disabled = enabled || !state.files; });
  }

  function syncBlinkButton() {
    $('#btn-blink').disabled = !state.files || Boolean(state.config?.maker_motion_off?.includes('blink')) ||
      (!state.config?.motion_rig && Boolean(state.jointData?.enabled)) ||
      !Object.values(state.parts.faces).some((face) => new Set(face.eyes.map((eye) => eye.file)).size > 1);
  }

  function drawHome(ctx, w, h, ch, now) {
    MM.homePreview.paint(ctx,w,h,ch,now,state.homeProfile,state.config.home_placement,
      {ui:$('#home-show-ui').checked,guides:$('#home-show-guides').checked,ghost:$('#home-show-hidden').checked});
  }

  function renderHomeProfile() {
    const profiles=[...MM.homeGeometry.profiles];
    if(state.customHomeProfile)profiles.push(state.customHomeProfile);
    if(!profiles.some((p)=>p.id===state.homeProfile.id))profiles.push(state.homeProfile);
    $('#home-profile').innerHTML=profiles.map((p)=>`<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join('');
    $('#home-profile').value=state.homeProfile.id;
    const p=state.homeProfile, mismatch=MM.homeGeometry.differences(p);
    $('#home-profile-status').textContent=state.homeAssetsError || `${p.viewport.map((v)=>+v.toFixed(2)).join(' × ')} ／ 文字${Math.round(MM.homeGeometry.textScale(p,20)/20*100)}%`+
      (mismatch.length ? `・アプリ記録との差：${mismatch.join('、')}` : p.expectedLayout ? '・実測の配置計算と一致' : '・計算による見本');
  }

  function renderWorkNotes() {
    const notes=MM.workNotes.validate(state.workNotes), select=$('#work-note-part'), previous=select.value;
    const files=state.files?[...state.files.keys(),'stamp.png']:[];
    select.innerHTML=files.map((name)=>`<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
    if(files.includes(previous))select.value=previous;
    const list=$('#work-notes-list');list.innerHTML='';
    notes.entries.forEach((entry,index)=>{
      const li=document.createElement('li'), label=document.createElement('span'), button=document.createElement('button');
      label.textContent=`${entry.part}：${MM.workNotes.kinds[entry.kind]} — ${entry.note}`;
      if(entry.bbox)label.textContent+=`（範囲 ${entry.bbox.join(', ')}）`;
      button.textContent='記録を外す';button.type='button';button.onclick=()=>{state.workNotes.entries.splice(index,1);renderWorkNotes();renderGallery();commitEdit();};
      li.appendChild(label);li.appendChild(button);list.appendChild(li);
    });
    $('#work-source-record').textContent=notes.sourceRecord?JSON.stringify(notes.sourceRecord,null,2):'元の制作記録はありません';
    $('#work-note-download').disabled=!notes.entries.length&&!notes.sourceRecord;
  }

  function saveWorkNotes() {
    const notes=MM.workNotes.validate(state.workNotes), url=URL.createObjectURL(new Blob([JSON.stringify(notes,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download=`${state.config?.id||'character'}-制作記録.json`;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),DOWNLOAD_CLEANUP_MS);
  }

  /** 顔のまわりを大きく（目・口のずれを確かめる用）。 */
  function drawFace(ctx, w, h, ch, now) {
    const face = state.parts.faces[state.config.states.idle.face];
    const boxes = [];
    for (const e of face.eyes) boxes.push(e);
    for (const m of Object.values(face.mouth)) boxes.push(m);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const b of boxes) {
      const f = state.files.get(b.file);
      if (!f) continue;
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + f.canvas.width); y1 = Math.max(y1, b.y + f.canvas.height);
    }
    if (!Number.isFinite(x0)) { ch.paint(ctx, w, h, now); return; }
    const custom = state.config.cutin_face;
    if (custom) { x0 = custom.x; y0 = custom.y; x1 = x0 + custom.width; y1 = y0 + custom.height; }
    const pad = custom ? 0 : Math.max(x1 - x0, y1 - y0) * 0.6;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, size = Math.max(x1 - x0, y1 - y0) + pad * 2;
    const s = Math.min(w, h) / size;
    const [CW, CH] = state.canvasSize;
    ctx.save();
    ctx.translate(w / 2 - cx * s, h / 2 - cy * s);
    ch.paint(ctx, CW * s, CH * s, now);
    if ($('#overlay-psd').checked) drawPsdOverlay(ctx, 0, 0, CW * s, CH * s);
    ctx.restore();
  }

  /** PSD の統合画像を半透明で重ねる（パーツの位置ずれの確認用）。 */
  function drawPsdOverlay(ctx, x, y, w, h) {
    if (!state.psd || !state.psd.canvas) return;
    const [CW, CH] = state.canvasSize;
    const s = Math.min(w / CW, h / CH);
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.translate(x + (w - CW * s) / 2, y + (h - CH * s) / 2);
    ctx.scale(s, s);
    ctx.drawImage(state.psd.canvas, 0, 0, CW, CH);
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ================================================================ 保存

  function checks() {
    const items = [];
    if (voiceBusy) items.push({ ok: false, text: '音声の読み込みが終わるまでお待ちください', tab: 'voice' });
    const info = infoProblems();
    items.push({ ok: !info.length, text: info.length ? info.join('／') : `名前「${$('#pack-name').value.trim()}」・ID「${$('#pack-id').value.trim()}」`, tab: 'info' });
    items.push({ ok: !!state.stamp.shape, text: state.stamp.shape ? 'スタンプがあります' : 'スタンプがありません', tab: 'stamp' });
    const long = state.voices.filter((v) => v.long).length;
    items.push({ ok: true, warn: !state.voices.length || long > 0, text: state.voices.length ? `ボイス ${state.voices.length} 本${long ? `（長めのものが ${long} 本）` : ''}` : 'ボイスなし（鳴らないだけです）', tab: 'voice' });
    items.push({ ok: true, text: `パーツ ${state.files.size} 枚・キャンバス ${state.canvasSize[0]}×${state.canvasSize[1]}`, tab: 'parts' });
    if (state.jointData) items.push({ ok: true, warn: true, text: '関節と追加表情は制作途中ファイルに保存されます。このMOD zipには反映されません', tab: 'motion' });
    return items;
  }

  function renderChecklist() {
    if (!state.files) return;
    const items = checks();
    $('#checklist').innerHTML = items.map((i) =>
      `<li><span class="mark ${i.ok ? (i.warn ? 'warn' : 'ok') : 'ng'}">${i.ok ? (i.warn ? '△' : '✓') : '✕'}</span> ${escapeHtml(i.text)} <a href="#" data-tab="${i.tab}">直す</a></li>`).join('');
    $$('#checklist a').forEach((a) => { a.onclick = (e) => { e.preventDefault(); showTab(a.dataset.tab); }; });
    $('#download').disabled = items.some((i) => !i.ok);
  }

  const toBlob = (c) => new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG にできませんでした'))), 'image/png'));

  async function download() {
    if (voiceBusy) { voiceStatus('音声の読み込みが終わってから保存してください'); showTab('voice'); return; }
    try {
      rebuildConfig(false);
      renderChecklist();
      if ($('#download').disabled) return;
      setStatus('完成データ（.ohayo）を検査して保存します…');
      const zip = new JSZip();
      let total = 0, count = 0;
      for (const [file, f] of state.files) {
        const blob = await toBlob(f.canvas);
        total += blob.size; count++;
        zip.file(file, blob);
      }
      const stampBlob = await toBlob(state.stamp.shape);
      zip.file(STAMP_FILE, stampBlob);
      total += stampBlob.size; count++;
      if (state.icon) {
        const iconBlob = await toBlob(state.icon);
        zip.file(ICON_FILE, iconBlob);
        total += iconBlob.size; count++;
      }
      const names = voiceNames();
      for (let i = 0; i < state.voices.length; i++) {
        total += state.voices[i].file.size; count++;
        zip.file(`voices/${names[i]}`, state.voices[i].file);
      }
      const json = JSON.stringify({ ...MM.exporter.effectiveMotionConfig(state.config), distribution: 'finished' }, null, 2) + '\n';
      zip.file('config.json', json);
      total += json.length; count++;
      const problems = [];
      if (count > LIMITS.fileCount) problems.push(`ファイルが ${count} 個あります（アプリの上限は ${LIMITS.fileCount} 個）`);
      if (total > LIMITS.extractedBytes) problems.push(`中身が ${mb(total)} あります（アプリの上限は ${mb(LIMITS.extractedBytes)}）`);
      for (const v of state.voices) { if (!VOICE_SLOTS.includes(v.slot)) problems.push(`旧場面（${v.slot}）の音声を新しい場面へ移すか、途中保存で保管してください`); if (v.duration > 10) problems.push(`${v.file.name}は10秒以内にしてください`); }
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      if (blob.size > LIMITS.zipBytes) problems.push(`zip が ${mb(blob.size)} あります（アプリの上限は ${mb(LIMITS.zipBytes)}）。ボイスを短くするか、書き出す幅を小さくしてください`);
      if (problems.length) {
        setStatus('');
        alert(problems.join('\n'));
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${state.config.id}.ohayo`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), DOWNLOAD_CLEANUP_MS);
      setStatus(`${state.config.id}.ohayo を保存しました（${mb(blob.size)}・${count} ファイル）`);
    } catch (e) {
      setStatus('');
      alert(`zip を作れませんでした（${e.message}）`);
    }
  }

  // ================================================================ 共通

  function resetAll() {
    pngReadRevision++;
    voiceRevision++; voiceBusy = false; voiceStatus('');
    clearTimeout(editTimer); editTimer = null;
    if (state.playing) state.playing.pause();
    for (const v of state.voices) URL.revokeObjectURL(v.url);
    Object.assign(state, {
      source: null, psd: null, structure: null, psdReport: null, files: null, canvasSize: null,
      parts: null, config: null, character: null, voices: [], playing: null, playingVoiceUrl: null,
      stamp: { src: null, psdShape: null, image: null, shape: null },
      icon: null,
      jointData: null, workNotes: MM.workNotes.empty(),
    });
    if (state.jointEditor) state.jointEditor.clear();
    for (const sel of ['#pack-name', '#pack-id', '#pack-author', '#pack-version', '#pack-cv', '#pack-notice-text', '#stamp-text']) $(sel).value = '';
    for (const id of ['btn-praise', 'btn-talk']) $(`#${id}`).classList.remove('on');
    setIcon(null);
    $('#report').innerHTML = '';
    $('#source-info').textContent = '';
    $('#work-note-text').value='';$('#work-note-status').textContent='';renderWorkNotes();
    $('.choice input[value=psd]').parentElement.lastChild.textContent = 'PSD の stamp';
    for (const id of ['btn-praise', 'btn-talk', 'btn-blink']) $(`#${id}`).disabled = true;
    syncPngControls(null);
    renderVoices();
    renderTabs();
    showTab('source');
    $('#project-save').disabled = true;
    $('#undo').disabled = true; $('#redo').disabled = true;
  }

  // ================================================================ 制作途中の保存・履歴

  function assetId(value) {
    if (!value) return null;
    if (!assetIds.has(value)) assetIds.set(value, nextAssetId++);
    return assetIds.get(value);
  }

  function captureProject() {
    const controls = Object.fromEntries(FORM_FIELDS.map((id) => [id, id === 'stamp-invert' ? $(`#${id}`).checked : $(`#${id}`).value]));
    const snapshot = {
      config: JSON.parse(JSON.stringify(state.config)), controls,
      homeOptions: {ui:$('#home-show-ui').checked,guides:$('#home-show-guides').checked,ghost:$('#home-show-hidden').checked},
      homeProfile: MM.homeGeometry.normalize(state.homeProfile), workNotes: MM.workNotes.validate(state.workNotes),
      files: new Map(state.files), icon: state.icon, overlay: state.psd?.canvas || null,
      stamp: { ...state.stamp }, voices: state.voices.map((v) => ({ ...v })),
      tab: state.tab, view: state.view, baseFramesMs: [...state.baseFramesMs],
      jointEditor: state.jointData,
    };
    snapshot.key = JSON.stringify([snapshot.config, controls, snapshot.homeProfile, snapshot.homeOptions, snapshot.workNotes, [...state.files].map(([name, f]) => [name, assetId(f.canvas), f.x, f.y]), assetId(state.icon),
      assetId(state.stamp.shape), assetId(state.stamp.image), snapshot.voices.map((v) => [assetId(v.file), v.slot]),
      snapshot.jointEditor && { ...snapshot.jointEditor, normal: { ...snapshot.jointEditor.normal, canvas: assetId(snapshot.jointEditor.normal.canvas) }, alternate: snapshot.jointEditor.alternate && { ...snapshot.jointEditor.alternate, canvas: assetId(snapshot.jointEditor.alternate.canvas) } }]);
    return snapshot;
  }

  function historyButtons() {
    $('#undo').disabled = voiceBusy || !history.canUndo; $('#redo').disabled = voiceBusy || !history.canRedo;
    $('#project-save').disabled = voiceBusy || !state.files;
  }

  function saveDraft(snapshot) {
    const revision = ++draftRevision;
    draftPending = true;
    $('#draft-status').textContent = '自動保存しています…';
    draftQueue = draftQueue.then(async () => {
      const text = await MM.project.encode(snapshot);
      await MM.project.draft('save', text);
      pendingDraft = text;
      $('#draft-restore').disabled = false;
      if (revision === draftRevision) {
        draftPending = false;
        $('#draft-status').textContent = 'このブラウザに自動保存済み。別のPCへは「制作途中を保存」を使ってください';
      }
    }).catch((e) => {
      $('#draft-status').textContent = `自動保存できません（${e.message}）。「制作途中を保存」でファイルに残してください`;
    });
  }

  function commitEdit() {
    clearTimeout(editTimer); editTimer = null;
    if (!state.files || !state.config || restoring || voiceBusy) return;
    const snapshot = captureProject();
    history.push(snapshot); historyButtons(); saveDraft(snapshot);
  }

  function scheduleEdit() {
    if (!state.files || restoring) return;
    clearTimeout(editTimer);
    $('#draft-status').textContent = '変更あり・まもなく自動保存';
    editTimer = setTimeout(commitEdit, DRAFT_DEBOUNCE_MS);
  }

  async function restoreProject(snapshot, resumeView = true) {
    const tab = resumeView ? snapshot.tab : state.tab;
    const view = resumeView ? snapshot.view : state.view;
    restoring = true;
    try {
      resetAll();
      state.source = 'project'; state.files = snapshot.files;
      if(snapshot.homeProfile){state.homeProfile=MM.homeGeometry.normalize(snapshot.homeProfile);if(!MM.homeGeometry.profiles.some((p)=>p.id===state.homeProfile.id))state.customHomeProfile=state.homeProfile;}
      state.workNotes=MM.workNotes.validate(snapshot.workNotes);
      if(snapshot.homeOptions){for(const [key,id] of Object.entries({ui:'home-show-ui',guides:'home-show-guides',ghost:'home-show-hidden'}))$('#'+id).checked=snapshot.homeOptions[key];}
      renderHomeProfile();
      state.parts = snapshot.config.parts;
      state.canvasSize = [snapshot.config.canvas.width, snapshot.config.canvas.height];
      state.stamp = { ...snapshot.stamp };
      state.psd = snapshot.overlay ? { canvas: snapshot.overlay } : null;
      setIcon(snapshot.icon);
      $('#pack-notice-text').value = '';
      for (const [id, value] of Object.entries(snapshot.controls)) {
        if (!FORM_FIELDS.includes(id)) continue;
        if (id === 'stamp-invert') $(`#${id}`).checked = !!value;
        else $(`#${id}`).value = value;
      }
      for (const v of snapshot.voices) {
        if ('duration' in v) state.voices.push({ ...v, url: URL.createObjectURL(v.file) });
        else await addVoice(v.file, v.slot);
      }
      afterLoad(snapshot.config);
      state.jointData = snapshot.jointEditor || null;
      if (state.jointEditor) state.jointEditor.restore(state.jointData);
      if (snapshot.baseFramesMs) {
        state.baseFramesMs = [...snapshot.baseFramesMs];
        fillSettings(snapshot.config);
      }
      state.view = ['full', 'home', 'face'].includes(view) ? view : 'full';
      $('#home-options').hidden=state.view!=='home';
      $$('.view-switch button').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
      $$('.stamp-opts').forEach((o) => o.classList.toggle('on', o.dataset.src === state.stamp.src));
      const radio = $(`.choice input[value=${['psd', 'image', 'text'].includes(state.stamp.src) ? state.stamp.src : 'text'}]`);
      radio.checked = true;
      $('.choice input[value=psd]').disabled = !state.stamp.psdShape;
      drawStampPreviews();
      $('#source-info').textContent = '制作途中から再開しました';
      showTab(TABS.some((t) => t.id === tab) ? tab : 'info');
    } finally { restoring = false; }
    historyButtons();
  }

  async function moveHistory(redo) {
    commitEdit();
    const snapshot = redo ? history.redo() : history.undo();
    if (snapshot) { await restoreProject(snapshot, false); saveDraft(captureProject()); }
    historyButtons();
  }

  async function openProjectText(text) {
    // 画像・音声をすべて読めてから今の作業を置き換える。
    const snapshot = await MM.project.decode(text, blobToCanvas);
    const previous = state.files && state.config ? captureProject() : null;
    try { await restoreProject(snapshot); }
    catch (error) {
      if (previous) await restoreProject(previous);
      throw error;
    }
    history.items = []; history.index = -1; commitEdit();
  }

  async function saveProjectFile() {
    if (!state.files || voiceBusy) return;
    try {
      rebuildConfig(false);
      commitEdit();
      const snapshot = captureProject();
      const text = await MM.project.encode(snapshot);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = `${$('#pack-id').value.trim().replace(/[^a-z0-9_]/g, '') || 'my_character'}.ohayo-project`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), DOWNLOAD_CLEANUP_MS);
      if (snapshot.key === captureProject().key) draftPending = false;
      setStatus('制作ファイルを保存しました。再開は「制作ファイルを開く」から');
    } catch (e) { alert(`制作途中を保存できませんでした（${e.message}）`); }
  }

  function showReport(report, okText) {
    const err = report.errors.map((e) => `<li class="error">${escapeHtml(e)}</li>`).join('');
    const warn = report.warnings.map((w) => `<li class="warning">${escapeHtml(w)}</li>`).join('');
    $('#report').innerHTML =
      (err ? `<p class="error-title">直してほしいところ（${report.errors.length} 件）</p><ul>${err}</ul>` : `<p class="ok">${okText || '✓ 規格どおりです。パーツに分けました。「次へ」で進んでください'}</p>`) +
      (warn ? `<p class="warning-title">気をつけること（${report.warnings.length} 件）</p><ul>${warn}</ul>` : '');
  }

  const setStatus = (text) => { $('#status').textContent = text; };
  // 表示を書き換える隙を作る。裏のタブでは描画の合図（requestAnimationFrame）が来ないので、タイマーで待つ。
  const pause = () => new Promise((r) => setTimeout(r, 30));
  const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function dropZone(el, onFiles) {
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('over'); onFiles([...e.dataTransfer.files]); });
  }

  async function readPsdFile(file) {
    if (!/\.psd$/i.test(file.name)) { alert('PSD ファイル（.psd）を選んでください'); return; }
    await openPsd(await file.arrayBuffer(), file.name);
  }

  function init() {
    state.jointEditor = MM.makerJoint.mount({
      root: $('#maker-joint'), preview: $('#preview'), getPack: () => state.config ? { config: state.config, files: state.files } : null, decodeImage: blobToCanvas,
      onChange: (snapshot) => { state.jointData = snapshot; scheduleEdit(); },
      enableControl: $('#mj-enable'),
      canEditPreview: () => state.view === 'full',
      onToggle: syncPreviewMode,
      onEdit: () => { state.view = 'full'; syncPreviewMode(true); },
    });
    $('#joint-settings').onclick = () => {
      showTab('motion');
      const target = state.config?.motion_rig ? $('#rig-settings') : $('#maker-joint');
      if (!state.config?.motion_rig) target.open = true;
      target.scrollIntoView({ block: 'nearest' });
    };
    $('#undo').onclick = () => moveHistory(false).catch((e) => alert(`元に戻せませんでした（${e.message}）`));
    $('#redo').onclick = () => moveHistory(true).catch((e) => alert(`やり直せませんでした（${e.message}）`));
    $('#project-save').onclick = saveProjectFile;
    $('#project-file').onchange = async (e) => {
      const file = e.target.files[0]; e.target.value = '';
      if (!file) return;
      try { await openProjectText(await file.text()); }
      catch (err) { alert(`制作ファイルを開けませんでした（${err.message}）`); }
    };
    $('#draft-restore').onclick = async () => {
      if (!pendingDraft) return;
      try { await openProjectText(pendingDraft); }
      catch (err) { alert(`自動保存を開けませんでした（${err.message}）`); }
    };
    MM.project.draft('load').then((text) => {
      if (!pendingDraft) pendingDraft = text;
      $('#draft-restore').disabled = !pendingDraft;
      if (!state.files) $('#draft-status').textContent = text ? '自動保存があります。「自動保存から再開」で続きを開けます' : '素材を開くと、このブラウザへ自動保存します';
    }).catch((e) => { $('#draft-status').textContent = `自動保存を利用できません（${e.message}）。制作ファイルで保存してください`; });
    window.addEventListener('beforeunload', (e) => {
      if (editTimer || draftPending || voiceBusy) { e.preventDefault(); e.returnValue = ''; }
    });
    $('#placement-reset').onclick = () => {
      $('#home-scale').value = 100; $('#home-x').value = 0; $('#home-y').value = 0;
      refreshOutputs(); rebuildConfig(false);
    };
    dropZone($('#png-drop'), (files) => {
      if (files[0]) openStandingPng(files[0]);
    });
    for (const [id, closed] of [['png-file', false], ['png-closed-file', true]]) {
      $(`#${id}`).onchange = (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (file) openStandingPng(file, closed);
      };
    }
    $('#png-closed-clear').onclick = () => {
      pngReadRevision++;
      setClosedPng(null);
      showReport({ errors: [], warnings: [] }, '✓ 閉じ目を外しました');
    };
    dropZone($('#psd-drop'), (f) => f[0] && readPsdFile(f[0]));
    $('#psd-file').onchange = (e) => { if (e.target.files[0]) readPsdFile(e.target.files[0]); e.target.value = ''; };
    dropZone($('#zip-drop'), (f) => f[0] && openZip(f[0]));
    $('#zip-file').onchange = (e) => { if (e.target.files[0]) openZip(e.target.files[0]); e.target.value = ''; };
    dropZone($('#voice-drop'), (files) => addVoices(files));
    $('#voice-file').onchange = (e) => { addVoices([...e.target.files]); e.target.value = ''; };
    dropZone($('#stamp-drop'), (f) => f[0] && loadStampImage(f[0]));
    $('#stamp-file').onchange = (e) => { if (e.target.files[0]) loadStampImage(e.target.files[0]); e.target.value = ''; };
    $('#export-width').onchange = () => state.source === 'psd' && state.psdReport && !state.psdReport.errors.length && exportParts();
    for (const sel of ['#pack-id', '#pack-name', '#level', '#pack-author', '#pack-version', '#pack-cv', '#pack-notice-text']) $(sel).addEventListener('input', () => rebuildConfig(false));
    $('#icon-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        setIcon(squareIcon(await blobToCanvas(file)));
      } catch (err) {
        alert(`アイコンの画像を読めませんでした（${err.message}）`);
      }
      rebuildConfig(false);
    });
    $('#icon-clear').addEventListener('click', () => { setIcon(null); rebuildConfig(false); });
    $('#settings').addEventListener('input', (e) => {
      if (e.target.closest('#maker-joint')) return;
      refreshOutputs();
      try { rebuildConfig(false); $('#motion-error').textContent=''; }
      catch(error) { $('#motion-error').textContent=error.message; }
    });
    $$('.choice input').forEach((r) => { r.onchange = () => setStampSource(r.value); });
    for (const sel of ['#stamp-text', '#stamp-frame', '#stamp-font', '#stamp-weight', '#stamp-threshold', '#stamp-invert', '#stamp-image-frame']) {
      $(sel).addEventListener('input', updateStamp);
    }
    $('#download').onclick = download;
    $('#prev').onclick = () => step(-1);
    $('#next').onclick = () => step(1);
    renderHomeProfile();
    Promise.all([MM.homePreview.loadAssets(),document.fonts?.load('700 20px ZenMaruGothic')]).then(()=>renderHomeProfile()).catch((e)=>{state.homeAssetsError=e.message;renderHomeProfile();});
    $('#home-profile').onchange=()=>{const selected=[...MM.homeGeometry.profiles,state.customHomeProfile].find((p)=>p?.id===$('#home-profile').value);if(selected){state.homeProfile=MM.homeGeometry.normalize(selected);renderHomeProfile();commitEdit();}};
    $('#home-profile-file').onchange=async(e)=>{
      const file=e.target.files[0];if(!file)return;
      try {if(file.size>128000)throw new Error('表示情報JSONは128KB以内にしてください');
        const profile=MM.homeGeometry.fromSnapshot(JSON.parse(await file.text()));profile.label='読み込んだ実機：'+file.name.slice(0,70);
        state.homeProfile=profile;state.customHomeProfile=profile;renderHomeProfile();commitEdit();
      } catch(error){$('#home-profile-status').textContent=error.message;}
      e.target.value='';
    };
    $('#work-note-add').onclick=()=>{
      try {state.workNotes=MM.workNotes.validate({...state.workNotes,entries:[...state.workNotes.entries,{part:$('#work-note-part').value,kind:$('#work-note-kind').value,note:$('#work-note-text').value.trim()}]});
        renderWorkNotes();renderGallery();commitEdit();$('#work-note-text').value='';$('#work-note-status').textContent='補完記録を追加しました';
      }catch(e){$('#work-note-status').textContent=e.message;}
    };
    $('#work-record-file').onchange=async(e)=>{
      const file=e.target.files[0];if(!file)return;
      try {if(file.size>256000)throw new Error('制作記録は256KB以内にしてください');const record=JSON.parse(await file.text());
        state.workNotes=record.schema===1?MM.workNotes.validate(record):MM.workNotes.fromRecord(record,state.files);
        renderWorkNotes();renderGallery();commitEdit();$('#work-note-status').textContent='制作記録を読み込みました';
      }catch(error){$('#work-note-status').textContent=error.message;}e.target.value='';
    };
    $('#work-note-download').onclick=saveWorkNotes;
    for(const id of ['home-show-ui','home-show-guides','home-show-hidden'])$('#'+id).onchange=()=>commitEdit();
    // プレビューの操作
    const toggle = (id) => $(id).addEventListener('click', () => $(id).classList.toggle('on'));
    toggle('#btn-praise');
    toggle('#btn-talk');
    $('#btn-blink').onclick = () => { if (state.character) state.character.blink.nextAt = performance.now(); };
    for (const [direction, value] of Object.entries({ left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], auto: null })) {
      $(`#iris-test-${direction}`).onclick = () => { if (state.character) state.character.gazeInput = value; };
    }
    $$('.view-switch button').forEach((b) => {
      b.onclick = () => { state.view = b.dataset.view; $('#home-options').hidden=state.view!=='home'; $$('.view-switch button').forEach((x) => x.classList.toggle('on', x === b)); };
    });
    renderVoices();
    showTab('source');
    requestAnimationFrame(loop);
    // 開発用：?psd=<URL> / ?zip=<URL> で開く（ローカルのサーバーで動かしたときだけ使える）
    const q = new URLSearchParams(location.search);
    const open = (url, fn) => fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.status))))
      .then(fn).catch((e) => showReport({ errors: [`${url} を開けませんでした（${e.message}）`], warnings: [] }));
    if (q.get('psd')) open(q.get('psd'), async (b) => openPsd(await b.arrayBuffer(), q.get('psd').split('/').pop()));
    if (q.get('zip')) open(q.get('zip'), (b) => openZip(new File([b], q.get('zip').split('/').pop())));
  }

  document.addEventListener('DOMContentLoaded', init);
})(window.MM = window.MM || {});
