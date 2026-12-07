// PSD のレイヤー構成を docs/01_character_spec.md の規格と照らし合わせて読む。
// tools/psd_export/psd_export/structure.py と同じ決まりごと。
// 問題は途中で止めずにすべて集め、「どのレイヤーをどう直すか」が分かる日本語で返す。
(function (MM) {
  'use strict';

  const NAME_RE = /^[a-z0-9_]+$/;
  const FRAME_RE = /^(\d+)_([a-z0-9_]+)$/;
  const IRIS_LAYERS = ['white', 'iris', 'shadow', 'line'];
  const MOUTH_SHAPES = ['close', 'half', 'open'];
  const REQUIRED_PARTS = ['body_idle', 'body_praise', 'stamp'];
  const REQUIRED_FACES = ['face_normal', 'face_smile'];
  const OPTIONAL_PARTS = ['front', 'hair_back'];

  /** 「_」で始まるものは書き出さない。 */
  const skipped = (layer) => layer.name.startsWith('_');
  const isGroup = (layer) => Array.isArray(layer.children);
  /** ag-psd の children は下から上の順。 */
  const children = (layer) => (isGroup(layer) ? layer.children.filter((c) => !skipped(c)) : []);
  const byName = (layers) => Object.fromEntries(layers.map((l) => [l.name, l]));

  function descendants(layer, out = []) {
    for (const child of layer.children || []) {
      if (skipped(child)) continue; // 「_」のフォルダの中は見ない
      out.push(child);
      descendants(child, out);
    }
    return out;
  }

  function readFace(group, report) {
    const face = { name: group.name, eyes: [], mouth: {} };
    const named = byName(children(group));
    const eyes = named.eyes;
    if (!eyes || !isGroup(eyes)) {
      report.errors.push(`「${group.name}」に eyes フォルダがありません`);
    } else {
      for (const frame of children(eyes)) {
        const path = `${group.name}/eyes/${frame.name}`;
        const m = FRAME_RE.exec(frame.name);
        if (!m) {
          report.errors.push(`「${path}」：目のコマは「1_open」「5_closed」のように番号から始めてください`);
          continue;
        }
        const eye = { number: Number(m[1]), name: m[2], layer: frame, iris: null };
        eye.fullName = `${eye.number}_${eye.name}`;
        if (isGroup(frame)) {
          const layers = byName(children(frame));
          const present = IRIS_LAYERS.filter((n) => n in layers);
          if (present.length) {
            if (!('white' in layers)) {
              report.errors.push(`「${path}」：動く目（iris）があるのに white（白目）がありません`);
            }
            const missing = IRIS_LAYERS.filter((n) => !(n in layers));
            if (missing.length) {
              report.errors.push(`「${path}」：動く目には ${missing.join(' / ')} も必要です`);
            } else {
              eye.iris = Object.fromEntries(IRIS_LAYERS.map((n) => [n, layers[n]]));
              if (layers.highlight) eye.iris.highlight = layers.highlight;
            }
          }
        }
        face.eyes.push(eye);
      }
      face.eyes.sort((a, b) => a.number - b.number);
      const numbers = face.eyes.map((e) => e.number);
      if (face.eyes.length < 2) {
        report.errors.push(`「${group.name}/eyes」：目のコマは 2 枚以上必要です（開き目と閉じ目）`);
      } else if (numbers.some((n, i) => n !== i + 1)) {
        report.errors.push(`「${group.name}/eyes」：コマの番号が飛んでいます（${numbers.join(', ')}）。1 から順につけてください`);
      }
      if (new Set(numbers).size !== numbers.length) {
        report.errors.push(`「${group.name}/eyes」：同じ番号のコマがあります`);
      }
    }
    const mouth = named.mouth;
    if (!mouth || !isGroup(mouth)) {
      report.errors.push(`「${group.name}」に mouth フォルダがありません`);
    } else {
      const shapes = byName(children(mouth));
      for (const shape of MOUTH_SHAPES) {
        if (shape === 'half' && shapes.open && shapes.half?.children?.some((l) => l.name === '_use_open')) {
          face.mouth.half = shapes.open;
          report.warnings.push(`「${group.name}/mouth/half」は open を兼用します（テンプレートの指定）`);
        } else if (shape in shapes) face.mouth[shape] = shapes[shape];
        else report.errors.push(`「${group.name}/mouth」に ${shape} がありません`);
      }
    }
    return face;
  }

  /** PSD（ag-psd の readPsd の結果）を読み、構成と問題点を返す。 */
  function readStructure(psd) {
    const report = { errors: [], warnings: [] };
    const s = { width: psd.width, height: psd.height, parts: {}, faces: {}, hair: [] };
    const guides = (psd.children || []).filter((layer) => layer.name.split('｜')[0] === '_ohayo_home_placement');
    if (guides.length > 1) report.errors.push('ホーム配置の記録が重複しています。_ohayo_home_placement は1つにしてください');
    if (guides.length === 1) {
      const placement = {};
      for (const layer of guides[0].children || []) {
        const match = /^(scale|x|y)=(-?\d+(?:\.\d+)?)$/.exec(layer.name);
        if (!match || Object.hasOwn(placement, match[1])) {
          report.errors.push('ホーム配置の記録が読めません。scale・x・yを確認してください');
          continue;
        }
        placement[match[1]] = Number(match[2]);
      }
      if (!Number.isFinite(placement.scale) || placement.scale < 0.5 || placement.scale > 2 ||
          !['x', 'y'].every((key) => Number.isFinite(placement[key]) && Math.abs(placement[key]) <= 0.5)) {
        report.errors.push('ホーム配置は大きさ50〜200%、上下左右±50%にしてください');
      } else s.home_placement = placement;
    }
    for (const layer of psd.children || []) {
      if (skipped(layer)) continue;
      const name = layer.name;
      if (!NAME_RE.test(name)) {
        report.errors.push(`「${name}」：名前は半角英数字の小文字と「_」だけにしてください（大文字・日本語・スペースは使えません）`);
      }
      if (name.startsWith('face_')) {
        if (!isGroup(layer)) {
          report.errors.push(`「${name}」：表情はフォルダにしてください（中に eyes と mouth）`);
          continue;
        }
        if (name === 'face_smile' && layer.children.some((l) => l.name === '_use_normal')) s.faces[name] = null;
        else s.faces[name] = readFace(layer, report);
      } else if (name.startsWith('hair_') && name !== 'hair_back') {
        const named = byName(children(layer));
        if (!('pivot' in named)) report.errors.push(`「${name}」：揺れる髪の束には pivot（支点の小さな点）が必要です`);
        if (!('art' in named)) report.errors.push(`「${name}」：揺れる髪の束には art（髪の絵）が必要です`);
        if (named.pivot && named.art) s.hair.push({ name, art: named.art, pivot: named.pivot });
      } else if (REQUIRED_PARTS.includes(name) || OPTIONAL_PARTS.includes(name)) {
        s.parts[name] = layer;
      } else {
        report.warnings.push(`「${name}」は規格に無いので書き出しません（不要なら名前を「_」で始めてください）`);
      }
      for (const child of descendants(layer)) {
        if (!NAME_RE.test(child.name)) {
          report.errors.push(`「${name}」の中の「${child.name}」：名前は半角英数字の小文字と「_」だけにしてください`);
        }
      }
    }
    if (s.parts.body_praise?.children?.some((l) => l.name === '_use_idle')) {
      s.parts.body_praise = s.parts.body_idle;
      report.warnings.push('「body_praise」は body_idle を兼用します（テンプレートの指定）');
    }
    if (Object.hasOwn(s.faces, 'face_smile') && s.faces.face_smile === null && s.faces.face_normal) {
      s.faces.face_smile = { ...s.faces.face_normal, name: 'face_smile' };
      report.warnings.push('「face_smile」は基本表情を兼用します。笑顔を描く必要はありません（テンプレートの指定）');
    }
    for (const part of REQUIRED_PARTS) {
      if (!(part in s.parts)) report.errors.push(`「${part}」がありません（必須のパーツです）`);
    }
    for (const face of REQUIRED_FACES) {
      if (!(face in s.faces)) report.errors.push(`「${face}」フォルダがありません（必須の表情です）`);
    }
    return { structure: s, report };
  }

  MM.structure = { readStructure, skipped, isGroup, IRIS_LAYERS, MOUTH_SHAPES };
})(window.MM = window.MM || {});
