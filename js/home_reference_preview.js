// 実際のFlutterから取り出した基準画面と座標で描く。背景・UIの模写はしない。
(function (MM) {
  'use strict';
  const profile = MM.homePreviewAssets.profile;
  let cached;

  function images() {
    if (cached) return cached;
    cached = { ready: false, error: false };
    let count = 0;
    for (const [key, src] of Object.entries(MM.homePreviewAssets.images)) {
      const image = new Image();
      image.onload = () => { if (++count === 2) cached.ready = true; };
      image.onerror = () => { cached.error = true; console.error('ホームの基準画像を読み込めません', key); };
      image.src = src;
      cached[key] = image;
    }
    return cached;
  }

  function characterRect(placement = {}) {
    const [x,y,w,h]=profile.characterRect,scale=placement.scale??1;
    const rect=[x+w*(1-scale)/2+w*(placement.x??0),y+h*(1-scale)+h*(placement.y??0),w*scale,h*scale];
    return MM.homeFraming.rect(rect,'character',[profile.width,profile.height],profile.frontTop,profile.counterTop);
  }

  function paint(ctx, width, height, character, now, placement, loaded = images()) {
    if (!loaded.ready) {
      ctx.fillStyle = '#7A6455'; ctx.textAlign = 'center'; ctx.font = '14px sans-serif';
      ctx.fillText(loaded.error ? '背景を読み込めません。ページを開き直してください' : '背景を読み込んでいます', width / 2, height / 2);
      return;
    }
    const p = profile, scene = loaded.scene;
    const scale = Math.min(width / p.width, height / p.height);
    ctx.save();
    ctx.translate((width - p.width * scale) / 2, (height - p.height * scale) / 2);
    ctx.scale(scale, scale);
    ctx.beginPath(); ctx.rect(0, 0, p.width, p.height); ctx.clip();
    ctx.drawImage(scene, 0, 0, p.width, p.height);
    const rect = characterRect(placement);
    ctx.save(); ctx.translate(rect[0], rect[1]);
    character.paint(ctx, rect[2], rect[3], now); ctx.restore();
    // 小物はキャラより前。天板より下は実際の画面を重ね、ボタンも元の位置へ戻す。
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, p.width, p.display.counterRect[1]); ctx.clip();
    ctx.drawImage(loaded.props, ...p.display.propsRect);
    ctx.restore();
    const ratio = scene.height / p.height, cut = p.display.counterRect[1] * ratio;
    ctx.drawImage(scene, 0, cut, scene.width, scene.height - cut, 0, p.display.counterRect[1], p.width, p.height - p.display.counterRect[1]);
    // 日付には重なってよい。設定ボタンは必ず手前に置く。
    const [sx, sy, sw, sh] = p.settingsRect;
    ctx.drawImage(scene, sx * scene.width / p.width, sy * ratio, sw * scene.width / p.width, sh * ratio, sx, sy, sw, sh);
    ctx.restore();
  }

  MM.homeReferencePreview = { profile, characterRect, paint };
})(window.MM = window.MM || {});
