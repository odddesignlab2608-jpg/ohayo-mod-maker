// 関節実験の表情スロット。画像を生成・推測せず、作者が指定したPNGだけを使う。
// smile は旧試作の内部キーで、画像の意味や作者の付ける名前を表さない。
(function (root) {
  'use strict';
  class ExpressionSet {
    constructor() { this.items = new Map(); this.active = 'normal'; }
    set(key, item) {
      if (!['normal', 'smile'].includes(key)) throw new Error('基本か追加の表情を選んでください');
      const image = item?.source;
      if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width <= 0 || image.height <= 0 || image.width * image.height > 24000000 || image.data?.length !== image.width * image.height * 4) throw new Error('表情の画像を読み直してください');
      if (![item.originalWidth, item.originalHeight].every((v) => Number.isInteger(v) && v > 0)) throw new Error('元画像の大きさを確認してください');
      if (key === 'smile') {
        const normal = this.items.get('normal');
        if (!normal) throw new Error('先に基本の表情を選んでください');
        if (normal.originalWidth !== item.originalWidth || normal.originalHeight !== item.originalHeight || normal.source.width !== image.width || normal.source.height !== image.height) throw new Error('追加表情は基本と同じキャンバスの大きさで保存してください。位置合わせも同じにしてください');
      }
      if (key === 'normal') { this.items.clear(); this.active = 'normal'; }
      this.items.set(key, item);
    }
    select(key) {
      if (!this.items.has(key)) throw new Error('その表情のPNGを先に選んでください');
      this.active = key; return this.items.get(key);
    }
    get(key) { return this.items.get(key); }
  }
  const api = { ExpressionSet };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.MM = root.MM || {}).jointExpressions = api;
})(globalThis);
