// 表情選択の結果を、元のメーカー・アプリが読むパーツ形式へ変換する。
// 動き自体は追加しない。既存の buildConfig と animator.Character を使う。
(function (root) {
  'use strict';
  const api = typeof module !== 'undefined' && module.exports ? require('./psd_expression.js') : root.MM.expression;
  const { alphaBox, selectionOverrides } = api;
  function fit(composer, reference, trim) {
    const box = trim ? alphaBox(reference) : [0, 0, reference.width, reference.height];
    if (!box) throw new Error('表示する絵がありません');
    const [x, y, w, h] = box, scale = Math.min(972 / w, 1215 / h);
    return { x, y, w, h, scale, left: (1080 - w * scale) / 2, top: (1350 - h * scale) / 2 };
  }
  function apply(source, mapping, createCanvas) {
    const out = createCanvas(1080, 1350), m = mapping;
    out.getContext('2d').drawImage(source, m.x, m.y, m.w, m.h, m.left, m.top, m.w * m.scale, m.h * m.scale);
    return out;
  }
  function intersect(a, b) { return a === b || a.startsWith(b + '.') || b.startsWith(a + '.'); }
  function build(composer, options, buildConfig) {
    const { choices, manual = {}, closedId = '', halfId = '', hairId = '', pivot = null, trim = true, breath = true } = options;
    const byId = new Map(composer.entries.map((entry) => [entry.id, entry]));
    const eyeChoice = choices[0], eyeGroup = byId.get(eyeChoice?.groupId);
    if (closedId || halfId) {
      if (!eyeGroup || !eyeChoice.selectedId) throw new Error('瞬きには、ふだんの目と閉じ目を選んでください');
      if (!closedId && halfId) throw new Error('半目だけでは瞬きにできません。閉じ目も選んでください');
      const frames = [eyeChoice.selectedId, ...(halfId ? [halfId] : []), closedId];
      if (new Set(frames).size !== frames.length) throw new Error('開き目・半目・閉じ目には、それぞれ別の差分を選んでください');
      for (const id of frames) if (!eyeGroup.children.some((e) => e.id === id)) throw new Error('目の差分を選び直してください');
    }
    const hair = hairId ? byId.get(hairId) : null;
    if (hairId && !hair) throw new Error('揺らす髪を選び直してください');
    if (hair) {
      if (hair.layer.clipping || (hair.layer.blendMode || 'normal') !== 'normal') throw new Error('揺らす髪は、通常合成の独立したレイヤーかフォルダを選んでください');
      if (choices.some((c) => c.groupId && intersect(c.groupId, hair.id))) throw new Error('髪は、目・口とは別のパーツを選んでください');
    }
    const baseline = selectionOverrides(composer.entries, choices, manual);
    if (hair) for (let e = hair; e; e = e.parent) baseline.set(e.id, true);
    const reference = composer.render(baseline), mapping = fit(composer, reference, trim);
    const preview = apply(reference, mapping, composer.createCanvas);
    reference.width = 1;
    const files = new Map(), blank = composer.createCanvas(1, 1);
    files.set('parts/blank.png', { canvas: blank, x: 0, y: 0 });
    const invisible = { file: 'parts/blank.png', x: 0, y: 0 };
    const frameIds = [eyeChoice?.selectedId || ''];
    if (closedId) { if (halfId) frameIds.push(halfId); frameIds.push(closedId); }
    const eyes = [];
    for (let i = 0; i < frameIds.length; i++) {
      const current = choices.map((c, index) => index === 0 ? { ...c, selectedId: frameIds[i] } : c);
      const overrides = selectionOverrides(composer.entries, current, manual);
      if (hair) {
        for (let e = hair.parent; e; e = e.parent) overrides.set(e.id, true);
        overrides.set(hair.id, false);
      }
      const full = composer.render(overrides), normalized = apply(full, mapping, composer.createCanvas);
      full.width = 1;
      const file = `parts/expression_${i + 1}.png`;
      files.set(file, { canvas: normalized, x: 0, y: 0 });
      eyes.push({ name: `${i + 1}_${i === 0 ? 'open' : i === frameIds.length - 1 ? 'closed' : 'half'}`, file, x: 0, y: 0 });
    }
    // 閉じ目のない素材を、視線の違いだけで勝手に瞬きさせない。
    if (!closedId) eyes.push({ ...eyes[0], name: '2_unchanged' });
    const face = { eyes, mouth: { close: invisible, half: invisible, open: invisible } };
    const parts = { body_idle: invisible, body_praise: invisible, faces: { face_normal: face, face_smile: face } };
    let hairPivot = null;
    if (hair) {
      const siblings = hair.parent ? hair.parent.children : composer.roots;
      const index = siblings.indexOf(hair), stack = [hair];
      for (let i = index + 1; i < siblings.length && siblings[i].layer.clipping; i++) stack.push(siblings[i]);
      const full = composer.canvas(); composer.stack(stack, full.getContext('2d'), baseline);
      const normalized = apply(full, mapping, composer.createCanvas); full.width = 1;
      const box = alphaBox(normalized);
      if (!box) throw new Error('選んだ髪のパーツが空です');
      const [x, y, w, h] = box, cropped = composer.createCanvas(w, h);
      cropped.getContext('2d').drawImage(normalized, -x, -y); normalized.width = 1;
      hairPivot = pivot || { x: x + w / 2, y: y + h * .15 };
      if (![hairPivot.x, hairPivot.y].every(Number.isFinite) || hairPivot.x < 0 || hairPivot.x > 1080 || hairPivot.y < 0 || hairPivot.y > 1350) throw new Error('髪の根元を画像の中に指定してください');
      files.set('parts/hair_1.png', { canvas: cropped, x, y });
      parts.hair = [{ part: 'hair_1', file: 'parts/hair_1.png', x, y, pivot: { ...hairPivot } }];
    }
    const config = buildConfig({ id: options.id, name: options.name, author: options.author,
      level: hair ? 2 : 1, canvasSize: [1080, 1350], parts, stamp: 'stamp.png', icon: 'icon.png' });
    if (!breath) config.breath = { ...config.breath, scale: 0 };
    // 全体を焼き込んだ目コマでも、顔のアップ・完走演出は目と口の位置を基準にする。
    const regions = [];
    for (const choice of choices) {
      const group = byId.get(choice.groupId); if (!group) continue;
      const layer = composer.node(group, baseline), box = alphaBox(layer); layer.width = 1;
      if (box) regions.push(box);
    }
    if (regions.length) {
      const x = Math.min(...regions.map((r) => r[0])), y = Math.min(...regions.map((r) => r[1]));
      const right = Math.max(...regions.map((r) => r[0] + r[2])), bottom = Math.max(...regions.map((r) => r[1] + r[3]));
      const size = Math.max(right - x, bottom - y) * 2.2 * mapping.scale;
      const cx = mapping.left + ((x + right) / 2 - mapping.x) * mapping.scale;
      const cy = mapping.top + ((y + bottom) / 2 - mapping.y) * mapping.scale;
      const left = Math.max(0, cx - size / 2), top = Math.max(0, cy - size / 2);
      config.cutin_face = { x: left, y: top, width: Math.min(1080, cx + size / 2) - left, height: Math.min(1350, cy + size / 2) - top };
    }
    const warnings = [];
    if (!closedId) warnings.push('閉じ目が未指定なので、瞬きは付けません。');
    if (hair) warnings.push('髪は最前面の独立パーツとして揺れます。目・前髪の重なりや、動いたときの隙間を確認してください。');
    return { config, files, preview, hairPivot, warnings, mapping };
  }
  const exported = { build };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  else (root.MM = root.MM || {}).motionBridge = exported;
})(globalThis);
