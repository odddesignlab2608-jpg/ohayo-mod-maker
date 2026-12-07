// 人型の呼吸・接触維持の実験。アプリ用MODの規格には含めない。
(function (root) {
  'use strict';
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const defaultRig = {
    format: 'ohayo-joint-lab', version: 1, aspect: .8,
    arms: [
      { shoulder: { x: .70, y: .49 }, elbow: { x: .59, y: .70 }, wrist: { x: .38, y: .59 } },
      { shoulder: { x: .49, y: .46 }, elbow: { x: .33, y: .69 }, wrist: { x: .33, y: .60 } },
    ],
    hand: { x: .15, y: .38, width: .30, height: .26 },
  };
  function validate(rig) {
    if (rig?.format !== 'ohayo-joint-lab' || rig.version !== 1 || rig.arms?.length !== 2) throw new Error('この試作の関節設定を選んでください');
    if (!Number.isFinite(rig.aspect) || rig.aspect < .1 || rig.aspect > 10) throw new Error('画像の縦横比を確認してください');
    if (rig.handFollow !== undefined && (!Number.isFinite(rig.handFollow) || rig.handFollow < 0 || rig.handFollow > 1)) throw new Error('手の追従を0〜100%で指定してください');
    if (rig.deformation !== undefined && !['pull', 'rotation'].includes(rig.deformation)) throw new Error('画像の動かし方を選び直してください');
    if (rig.rotationGain !== undefined && (!Number.isFinite(rig.rotationGain) || rig.rotationGain < 0 || rig.rotationGain > 2)) throw new Error('関節の動きの強さを0〜200%で指定してください');
    for (const arm of rig.arms) {
      for (const key of ['shoulder', 'elbow', 'wrist']) {
        const p = arm[key];
        if (!p || ![p.x, p.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) throw new Error('関節は画像の中に指定してください');
      }
      if (distance(arm.shoulder, arm.elbow) < .01 || distance(arm.elbow, arm.wrist) < .01) throw new Error('肩・肘・手首は別の位置に指定してください');
    }
    const h = rig.hand;
    if (!h || ![h.x, h.y, h.width, h.height].every(Number.isFinite) || h.x < 0 || h.y < 0 || h.width <= 0 || h.height <= 0 || h.x + h.width > 1 || h.y + h.height > 1) throw new Error('手を保つ範囲は画像の中に指定してください');
    for (const a of rig.arms) if (a.wrist.x < h.x || a.wrist.x > h.x + h.width || a.wrist.y < h.y || a.wrist.y > h.y + h.height) throw new Error('両方の手首が入るように、手を保つ範囲を広げてください');
    return rig;
  }
  // 長さと曲がる側は、作者が置いた初期の肩・肘・手首から決める。
  function solveArm(input, desired, aspect = 1, targetWrist = input.wrist) {
    const arm = Object.fromEntries(['shoulder', 'elbow', 'wrist'].map((key) => [key, { x: input[key].x * aspect, y: input[key].y }]));
    const desiredShoulder = { x: desired.x * aspect, y: desired.y };
    const wrist = { x: targetWrist.x * aspect, y: targetWrist.y }, shoulder = { ...desiredShoulder };
    const upper = distance(arm.shoulder, arm.elbow), lower = distance(arm.elbow, arm.wrist);
    let dx = wrist.x - shoulder.x, dy = wrist.y - shoulder.y, d = Math.hypot(dx, dy);
    if (d < 1e-8) { dx = wrist.x - arm.shoulder.x; dy = wrist.y - arm.shoulder.y; d = Math.hypot(dx, dy); }
    const ux = dx / d, uy = dy / d;
    const reach = Math.max(Math.abs(upper - lower) + 1e-7, Math.min(upper + lower - 1e-7, d));
    const limited = Math.abs(reach - d) > 1e-8;
    if (limited) { shoulder.x = wrist.x - ux * reach; shoulder.y = wrist.y - uy * reach; }
    const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
    const height = Math.sqrt(Math.max(0, upper * upper - along * along));
    const ax = arm.wrist.x - arm.shoulder.x, ay = arm.wrist.y - arm.shoulder.y;
    const bend = Math.sign(ax * (arm.elbow.y - arm.shoulder.y) - ay * (arm.elbow.x - arm.shoulder.x)) || 1;
    const elbow = { x: shoulder.x + ux * along - uy * height * bend, y: shoulder.y + uy * along + ux * height * bend };
    return { shoulder: { x: shoulder.x / aspect, y: shoulder.y }, elbow: { x: elbow.x / aspect, y: elbow.y }, wrist: { x: wrist.x / aspect, y: wrist.y }, limited };
  }
  function pose(rig, phase, amount) {
    validate(rig);
    if (!Number.isFinite(phase) || !Number.isFinite(amount) || amount < 0 || amount > .02) throw new Error('呼吸の量を0〜2%で指定してください');
    const rise = amount * (1 - Math.cos(phase * Math.PI * 2)) / 2;
    // 軸を動かしてIKを解き直す。画像の角度だけを掛け算して手を離さない。
    const requestedArmRise = rise * (rig.rotationGain ?? 1), armRise = Math.min(.02, requestedArmRise);
    // 両手は同じ移動量で持ち上げ、接触・向き・手首間の距離を保つ。
    // 以前の設定（handFollowなし）は固定のまま再現する。
    const handOffset = { x: 0, y: -armRise * (rig.handFollow ?? 0) };
    const arms = rig.arms.map((a, i) => solveArm(a, { x: a.shoulder.x + armRise * (i ? -.12 : .12), y: a.shoulder.y - armRise }, rig.aspect, { x: a.wrist.x + handOffset.x, y: a.wrist.y + handOffset.y }));
    return { arms, rise, armRise, handOffset, rotationLimited: requestedArmRise > armRise, limited: arms.some((a) => a.limited) };
  }
  // ガウス補間の係数を一度求め、肩・肘の移動を周りの袖へ滑らかに伝える。
  // 服の構造を理解した自動作画ではない。作者の確認が必要な画像変形の実験。
  function inverse(matrix) {
    const n = matrix.length, a = matrix.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => +(i === j))]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
      if (Math.abs(a[p][c]) < 1e-11) throw new Error('関節が重なっています。少し離して指定してください');
      [a[c], a[p]] = [a[p], a[c]];
      const v = a[c][c]; for (let j = 0; j < 2 * n; j++) a[c][j] /= v;
      for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c]; for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j]; }
    }
    return a.map((row) => row.slice(n));
  }
  const kernel = (a, b) => Math.exp(-((a.x - b.x) ** 2 + (a.y - b.y) ** 2) / (.16 ** 2));
  function compile(input) {
    const rig = copy(validate(input));
    const controls = [];
    for (const [i, arm] of rig.arms.entries()) for (const key of ['shoulder', 'elbow', 'wrist']) controls.push({ ...arm[key], arm: i, key });
    for (const p of [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: .50, y: .86 }, { x: .78, y: .86 }, { x: .56, y: .26 }, { x: .60, y: .42 }, { x: .59, y: .58 }]) controls.push(p);
    const inv = inverse(controls.map((p, i) => controls.map((q, j) => kernel(p, q) + (i === j ? 1e-9 : 0))));
    const vertices = [], columns = 24, rows = 30;
    for (let y = 0; y <= rows; y++) for (let x = 0; x <= columns; x++) {
      const p = { x: x / columns, y: y / rows }, k = controls.map((q) => kernel(p, q));
      const weights = controls.map((_, j) => k.reduce((sum, v, i) => sum + v * inv[i][j], 0));
      vertices.push({ ...p, weights });
    }
    const triangles = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      const a = y * (columns + 1) + x, b = a + 1, c = a + columns + 1, d = c + 1;
      triangles.push([a, b, d], [a, d, c]);
    }
    const segments = rig.arms.flatMap((arm, index) => [
      { arm: index, from: 'shoulder', to: 'elbow' }, { arm: index, from: 'elbow', to: 'wrist' },
    ]);
    const bindings = vertices.map((p) => {
      const distances = segments.map((s) => {
        const a = rig.arms[s.arm][s.from], b = rig.arms[s.arm][s.to], aspect = rig.aspect;
        const dx = (b.x - a.x) * aspect, dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, (((p.x - a.x) * aspect) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
        return Math.hypot((p.x - a.x - (b.x - a.x) * t) * aspect, p.y - a.y - dy * t);
      });
      const values = distances.map((d) => Math.exp(-(d * d) / (.045 ** 2))), sum = values.reduce((a, b) => a + b, 0);
      const neck = Math.max(0, Math.min(1, (p.y - .36) / .10));
      return { weights: values.map((v) => sum ? v / sum : 0), influence: Math.exp(-(Math.min(...distances) ** 2) / (.075 ** 2)) * neck * neck * (3 - 2 * neck) * freeWeight(p, rig.hand) };
    });
    return { rig, controls, vertices, triangles, segments, bindings };
  }
  function freeWeight(p, hand) {
    const dx = Math.max(hand.x - p.x, 0, p.x - hand.x - hand.width);
    const dy = Math.max(hand.y - p.y, 0, p.y - hand.y - hand.height);
    const t = Math.min(1, Math.hypot(dx, dy) / .055);
    return t * t * (3 - 2 * t);
  }
  function deformPull(model, current) {
    const delta = model.controls.map((p) => p.key ? { x: current.arms[p.arm][p.key].x - p.x, y: current.arms[p.arm][p.key].y - p.y } : { x: 0, y: (p.y < .7 && p.x > .2 && p.x < .9) ? -current.rise * .65 : 0 });
    return model.vertices.map((p) => {
      // 今回は上半身の試験。頭の上部を変形させず、首元から滑らかにつなぐ。
      const neck = Math.max(0, Math.min(1, (p.y - .36) / .10));
      const free = freeWeight(p, model.rig.hand), f = free * neck * neck * (3 - 2 * neck);
      return { x: p.x + f * p.weights.reduce((s, w, j) => s + w * delta[j].x, 0) + (1 - free) * current.handOffset.x, y: p.y + f * p.weights.reduce((s, w, j) => s + w * delta[j].y, 0) + (1 - free) * current.handOffset.y };
    });
  }
  // 関節軸の剛体回転。長さを変えずに回し、親側の軸の移動を最後に足す。
  function rotatePoint(point, pivot, target, angle, aspect = 1) {
    const x = (point.x - pivot.x) * aspect, y = point.y - pivot.y, c = Math.cos(angle), s = Math.sin(angle);
    return { x: target.x + (x * c - y * s) / aspect, y: target.y + x * s + y * c };
  }
  function rotations(model, current) {
    return model.segments.map((segment) => {
      const bind = model.rig.arms[segment.arm], posed = current.arms[segment.arm], aspect = model.rig.aspect;
      const angle = (arm) => Math.atan2(arm[segment.to].y - arm[segment.from].y, (arm[segment.to].x - arm[segment.from].x) * aspect);
      const difference = angle(posed) - angle(bind);
      return { pivot: bind[segment.from], target: posed[segment.from], angle: Math.atan2(Math.sin(difference), Math.cos(difference)), ...segment };
    });
  }
  function deform(model, current) {
    const base = deformPull(model, current);
    if (model.rig.deformation !== 'rotation') return base;
    const bones = rotations(model, current);
    return model.vertices.map((p, i) => {
      const binding = model.bindings[i], moved = bones.map((bone) => rotatePoint(p, bone.pivot, bone.target, bone.angle, model.rig.aspect));
      const x = moved.reduce((sum, point, j) => sum + point.x * binding.weights[j], 0);
      const y = moved.reduce((sum, point, j) => sum + point.y * binding.weights[j], 0);
      return { x: base[i].x * (1 - binding.influence) + x * binding.influence, y: base[i].y * (1 - binding.influence) + y * binding.influence };
    });
  }
  function signedArea(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
  function meshSafe(model, points) { return model.triangles.every(([a, b, c]) => signedArea(points[a], points[b], points[c]) > 1e-9); }
  // ソフトウェア描画。各三角形を画素へ写すため、透明画像でも継ぎ目の罫線が出ない。
  function render(source, model, current) {
    const { width, height, data } = source, out = new Uint8ClampedArray(data.length);
    if (!current.rise) return { width, height, data: new Uint8ClampedArray(data), safe: true };
    const moved = deform(model, current);
    if (!meshSafe(model, moved)) throw new Error('変形が強く、絵が折り返します。呼吸の量を減らすか関節を離してください');
    const from = model.vertices.map((p) => ({ x: p.x * width, y: p.y * height }));
    const to = moved.map((p) => ({ x: p.x * width, y: p.y * height }));
    function sample(sx, sy, t) {
      const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
      let alpha = 0, r = 0, g = 0, blue = 0;
      for (let oy = 0; oy < 2; oy++) for (let ox = 0; ox < 2; ox++) {
        const xx = ix + ox, yy = iy + oy;
        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const s = (yy * width + xx) * 4, weight = (ox ? fx : 1 - fx) * (oy ? fy : 1 - fy), al = data[s + 3] * weight;
        alpha += al; r += data[s] * al; g += data[s + 1] * al; blue += data[s + 2] * al;
      }
      out[t] = alpha > 0 ? r / alpha : 0; out[t + 1] = alpha > 0 ? g / alpha : 0;
      out[t + 2] = alpha > 0 ? blue / alpha : 0; out[t + 3] = alpha;
    }
    for (const [i, j, k] of model.triangles) {
      const a = to[i], b = to[j], c = to[k], den = signedArea(a, b, c);
      const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), maxX = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
      const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), maxY = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const p = { x: x + .5, y: y + .5 }, u = signedArea(p, b, c) / den, v = signedArea(a, p, c) / den, w = 1 - u - v;
        if (Math.min(u, v, w) < -1e-7) continue;
        const sx = u * from[i].x + v * from[j].x + w * from[k].x - .5, sy = u * from[i].y + v * from[j].y + w * from[k].y - .5;
        sample(sx, sy, (y * width + x) * 4);
      }
    }
    // 手の形は一体の平行移動として復元。固定モードは従来の画素をそのまま保持。
    const h = model.rig.hand;
    const dx = current.handOffset.x * width, dy = current.handOffset.y * height;
    if (!dx && !dy) {
      for (let y = Math.floor(h.y * height); y < Math.ceil((h.y + h.height) * height); y++) {
        const start = (y * width + Math.floor(h.x * width)) * 4, end = (y * width + Math.ceil((h.x + h.width) * width)) * 4;
        out.set(data.subarray(start, end), start);
      }
    } else {
      for (let y = Math.max(0, Math.floor(h.y * height + dy)); y < Math.min(height, Math.ceil((h.y + h.height) * height + dy)); y++) {
        for (let x = Math.max(0, Math.floor(h.x * width + dx)); x < Math.min(width, Math.ceil((h.x + h.width) * width + dx)); x++) {
          sample(x - dx, y - dy, (y * width + x) * 4);
        }
      }
    }
    return { width, height, data: out, safe: true };
  }
  const api = { defaultRig, copy, validate, solveArm, pose, compile, rotatePoint, rotations, deform, meshSafe, render };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.MM = root.MM || {}).jointLab = api;
})(globalThis);
