// キャラの動き（呼吸・瞬き・口パク・黒目・髪・褒めの弾み）と描画。
// アプリの lib/features/character/domain/*.dart と ui/character_painter.dart を写したもの。
// 数値は lib/core/motion/ のトークンと同じ値にそろえる（アプリ側を変えたらここも直す）。
(function (MM) {
  'use strict';

  const MOTION = {
    irisOffsetPx: 6, // CharacterMotionDefaults.irisOffsetPx。
    praisePopMs: 700, // MotionDurations.praisePop
    praiseStartScale: 0.96, // MotionValues.praiseStartScale
    praiseLift: 0.02, // MotionValues.praiseLift
    praiseHairSettleMs: 1500, // MotionDurations.praiseHairSettle
    praiseHairBoost: 2.0, // MotionValues.praiseHairBoost
    doubleBlinkChance: 0.15, // MotionValues.doubleBlinkChance
    doubleBlinkGapMs: 90, // MotionDurations.doubleBlinkGap
    gazeVerticalRatio: 0.6, // MotionValues.gazeVerticalRatio
    gazeIntervalMs: [3000, 7000], // CharacterMotionDefaults.gazeInterval*
    gazeMoveMs: 450, // MotionDurations.gazeMove
    gazeInputHoldMs: 2000, // MotionDurations.gazeInputHold
    mouthRepeatLimit: 2, // MotionValues.mouthRepeatLimit
    hairPeriodJitter: 0.1, // CharacterMotionDefaults.hairPeriodJitter
  };

  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  // Flutter の ElasticOutCurve(0.5)
  const elasticOut = (t) => {
    const period = 0.5;
    const s = period / 4;
    return Math.pow(2, -10 * t) * Math.sin(((t - s) * (Math.PI * 2)) / period) + 1;
  };
  const rand = (min, max) => min + Math.random() * (max - min);

  function irisOffset(settings, gaze) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('iris は黒目の設定にしてください');
    const maximum = settings.max_offset_px ?? MOTION.irisOffsetPx, bounds = settings.offset_limits_px ?? {};
    if (typeof bounds !== 'object' || Array.isArray(bounds)) throw new Error('iris.offset_limits_px は上下左右の設定にしてください');
    for (const key of ['left', 'right', 'up', 'down']) if (bounds[key] != null && (!Number.isFinite(bounds[key]) || bounds[key] < 0)) throw new Error(`iris.offset_limits_px.${key} は0以上の数にしてください`);
    if (!Number.isFinite(maximum) || maximum < 0) throw new Error('iris.max_offset_px は0以上の数にしてください');
    const x = Math.max(-1, Math.min(1, gaze[0])), y = Math.max(-1, Math.min(1, gaze[1]));
    return [x * (bounds[x < 0 ? 'left' : 'right'] ?? maximum), y * (bounds[y < 0 ? 'up' : 'down'] ?? maximum)];
  }

  /** 瞬き 1 回分：閉じる方向のコマ → 閉 → 開く方向のコマ。 */
  function blinkSteps(frameCount, framesMs) {
    if (frameCount < 2) return [];
    const frames = [];
    for (let i = 1; i < frameCount; i++) frames.push(i);
    for (let i = frameCount - 2; i >= 1; i--) frames.push(i);
    return frames.map((f, i) => ({ frame: f, ms: framesMs[Math.min(i, framesMs.length - 1)] }));
  }

  class Blink {
    constructor(settings) { this.settings = settings; this.nextAt = null; this.startedAt = null; this.double = false; }
    interval() { const [a, b] = this.settings.interval_sec; return rand(a, b) * 1000; }
    update(now, frameCount) {
      if (this.nextAt === null) this.nextAt = now + this.interval();
      if (this.startedAt === null) {
        if (now < this.nextAt) return 0;
        this.startedAt = now;
        this.double = Math.random() < MOTION.doubleBlinkChance;
      }
      let elapsed = now - this.startedAt;
      for (const step of blinkSteps(frameCount, this.settings.frames_ms)) {
        if (elapsed < step.ms) return Math.min(step.frame, frameCount - 1);
        elapsed -= step.ms;
      }
      this.startedAt = null;
      if (this.double) { this.double = false; this.nextAt = now + MOTION.doubleBlinkGapMs; }
      else this.nextAt = now + this.interval();
      return 0;
    }
  }

  class Mouth {
    constructor() { this.shape = 'close'; this.repeat = 0; this.nextAt = null; }
    update(now, talking, fps) {
      if (!talking) { this.shape = 'close'; this.repeat = 0; this.nextAt = null; return this.shape; }
      if (this.nextAt === null || now >= this.nextAt) {
        const candidates = ['close', 'half', 'open'].filter(
          (s) => !(s === this.shape && this.repeat >= MOTION.mouthRepeatLimit));
        const next = candidates[Math.floor(Math.random() * candidates.length)];
        this.repeat = next === this.shape ? this.repeat + 1 : 1;
        this.shape = next;
        this.nextAt = now + 1000 / fps;
      }
      return this.shape;
    }
  }

  class Gaze {
    constructor() { this.from = [0, 0]; this.to = [0, 0]; this.cur = [0, 0]; this.movedAt = null; this.nextAt = null; }
    update(now, input) {
      if (input) {
        this.cur = [Math.max(-1, Math.min(1, input[0])), Math.max(-1, Math.min(1, input[1]))];
        this.from = this.cur; this.to = this.cur; this.movedAt = null;
        this.nextAt = now + MOTION.gazeInputHoldMs;
        return this.cur;
      }
      if (this.nextAt === null) this.nextAt = now + rand(...MOTION.gazeIntervalMs);
      if (now >= this.nextAt) {
        const r = Math.sqrt(Math.random());
        const a = Math.random() * Math.PI * 2;
        this.from = this.cur;
        this.to = [Math.cos(a) * r, Math.sin(a) * r * MOTION.gazeVerticalRatio];
        this.movedAt = now;
        this.nextAt = now + rand(...MOTION.gazeIntervalMs);
      }
      if (this.movedAt !== null) {
        const t = Math.min(1, (now - this.movedAt) / MOTION.gazeMoveMs);
        const e = easeOutCubic(t);
        this.cur = [this.from[0] + (this.to[0] - this.from[0]) * e, this.from[1] + (this.to[1] - this.from[1]) * e];
        if (t >= 1) this.movedAt = null;
      }
      return this.cur;
    }
  }

  /**
   * 書き出したパーツ（files：相対パス → { canvas, x, y }）と config を受け取り、
   * 毎フレーム描く。config は画面で直すたびに差し替えてよい。
   */
  class Character {
    constructor(config, files) {
      this.config = config;
      this.files = files;
      this.blink = new Blink(config.blink);
      this.mouth = new Mouth();
      this.gaze = new Gaze();
      this.mood = 'idle';
      this.praisedAt = null;
      this.talking = false;
      this.gazeInput = null;
      this.hairJitter = (config.hair || []).map(() => ({
        factor: 1 + (Math.random() * 2 - 1) * MOTION.hairPeriodJitter,
        phase: Math.random() * Math.PI * 2,
      }));
    }

    setConfig(config) {
      this.config = config;
      this.blink.settings = config.blink;
      while (this.hairJitter.length < (config.hair || []).length) {
        this.hairJitter.push({ factor: 1, phase: Math.random() * Math.PI * 2 });
      }
    }

    setMood(mood, now) {
      if (mood === this.mood) return;
      if (mood === 'praise') this.praisedAt = now;
      else this.praisedAt = null;
      this.mood = mood;
    }

    pose(now) {
      const c = this.config;
      const state = c.states[this.mood];
      const face = c.parts.faces[state.face];
      const eyeFrame = this.blink.update(now, face.eyes.length);
      const sec = now / 1000;
      const breath = 1 + c.breath.scale * Math.sin((2 * Math.PI * sec) / c.breath.period_sec);
      let popScale = 1, popLift = 0, hairBoost = 1;
      if (this.praisedAt !== null) {
        const since = now - this.praisedAt;
        if (since < MOTION.praisePopMs) {
          const p = elasticOut(since / MOTION.praisePopMs);
          popScale = MOTION.praiseStartScale + (1 - MOTION.praiseStartScale) * p;
          popLift = MOTION.praiseLift * (1 - p);
        }
        if (since < MOTION.praiseHairSettleMs) {
          hairBoost = 1 + (MOTION.praiseHairBoost - 1) * (1 - since / MOTION.praiseHairSettleMs);
        }
      }
      const hairAngles = (c.hair || []).map((h, i) => {
        const j = this.hairJitter[i];
        return h.angle_deg * hairBoost * Math.sin((2 * Math.PI * sec) / (h.period_sec * j.factor) + j.phase);
      });
      return {
        state, face, eyeFrame,
        mouth: this.mouth.update(now, this.talking, c.mouth.flap_fps),
        gaze: this.gaze.update(now, this.gazeInput),
        breath, popScale, popLift, hairAngles,
      };
    }

    _draw(ctx, part, dx = 0, dy = 0) {
      if (!part) return;
      const f = this.files.get(part.file);
      const skin=this.config.motion_rig?.skins?.[part.file];
      const matrix = skin ? null : this.rigMatrices?.get(this.config.motion_rig?.bindings[part.file]);
      ctx.save(); if (matrix) ctx.transform(...matrix);
      const bend=this.config.motion_rig?.bends?.[part.file];
      if (f && (bend || skin)) MM.motionRig.drawBend(ctx,f.canvas,{x:part.x+dx,y:part.y+dy},bend,this.rigSeconds,skin,this.rigMatrices);
      else if (f) ctx.drawImage(f.canvas, part.x + dx, part.y + dy);
      ctx.restore();
    }

    /** 動く目：白目を下地に、黒目を白目の範囲だけに描き、影を乗算、最後に線。 */
    _drawIris(ctx, iris, gx, gy) {
      const white = this.files.get(iris.white.file);
      const iri = this.files.get(iris.iris.file);
      if (!white || !iri) return;
      const layer = document.createElement('canvas');
      layer.width = white.canvas.width;
      layer.height = white.canvas.height;
      const lc = layer.getContext('2d');
      lc.drawImage(white.canvas, 0, 0);
      lc.globalCompositeOperation = 'source-atop';
      lc.drawImage(iri.canvas, iris.iris.x + gx - iris.white.x, iris.iris.y + gy - iris.white.y);
      ctx.save();
      const matrix = this.rigMatrices?.get(this.config.motion_rig?.bindings[iris.white.file]);
      if (matrix) ctx.transform(...matrix);
      ctx.drawImage(layer, iris.white.x, iris.white.y);
      ctx.restore();
      ctx.globalCompositeOperation = 'multiply';
      this._draw(ctx, iris.shadow);
      ctx.globalCompositeOperation = 'source-over';
      this._draw(ctx, iris.line);
    }

    /** キャンバス（config.canvas）を、縦横比を保って w×h に収めて描く。 */
    paint(ctx, w, h, now) {
      const c = this.config;
      const p = this.pose(now);
      this.rigMatrices = c.motion_rig ? MM.motionRig.matrices(c.motion_rig, now / 1000) : null;
      this.rigSeconds = now / 1000;
      const cw = c.canvas.width, ch = c.canvas.height;
      const s = Math.min(w / cw, h / ch);
      ctx.save();
      ctx.translate((w - cw * s) / 2, (h - ch * s) / 2);
      ctx.scale(s, s);
      // 呼吸と褒めの弾みは下端中央を支点に、キャラ全体へかける
      ctx.translate(cw / 2, ch);
      ctx.translate(0, -p.popLift * ch);
      ctx.scale(p.popScale, p.popScale * p.breath);
      ctx.translate(-cw / 2, -ch);
      const parts = c.parts;
      this._draw(ctx, parts.hair_back);
      for (const layer of parts.motion_layers || []) if(layer.behind_body) this._draw(ctx, layer);
      this._draw(ctx, parts[p.state.body]);
      for (const layer of parts.motion_layers || []) if(!layer.behind_body) this._draw(ctx, layer);
      this._draw(ctx, p.face.mouth[p.mouth]);
      const frame = p.face.eyes[Math.min(p.eyeFrame, p.face.eyes.length - 1)];
      // 同じ開き目を別のコマから参照していても、黒目の位置を保つ。
      if (frame.iris && c.iris) {
        const offset = irisOffset(c.iris, p.gaze);
        this._drawIris(ctx, frame.iris, offset[0], offset[1]);
      } else {
        this._draw(ctx, frame);
      }
      this._draw(ctx, parts.front);
      (parts.hair || []).forEach((strand, i) => {
        ctx.save();
        ctx.translate(strand.pivot.x, strand.pivot.y);
        ctx.rotate((p.hairAngles[i] || 0) * Math.PI / 180);
        ctx.translate(-strand.pivot.x, -strand.pivot.y);
        this._draw(ctx, strand);
        ctx.restore();
      });
      ctx.restore();
      return p;
    }
  }

  MM.animator = { Character, MOTION, blinkSteps, irisOffset };
})(window.MM = window.MM || {});
