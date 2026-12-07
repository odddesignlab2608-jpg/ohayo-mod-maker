// アプリと共通の関節形式。角度は度、座標は原画キャンバスのpx。
(function (root) {
  'use strict';
  const LIMITS = { bones: 32, angle: 30, travel: 120, minPeriod: .8, maxPeriod: 20 };
  const identity = () => [1, 0, 0, 1, 0, 0];
  const point = (m, p) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
  function multiply(a, b) {
    return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
  }
  function validate(rig, size, files) {
    const object = v => v && typeof v === 'object' && !Array.isArray(v);
    const number = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
    if (!object(rig) || rig.version !== 1 || !Array.isArray(rig.bones) || !rig.bones.length || rig.bones.length > LIMITS.bones || !object(rig.bindings)) throw new Error('動きの設定を読み直してください');
    const known = new Set();
    for (const b of rig.bones) {
      if (!object(b) || typeof b.id !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(b.id) || known.has(b.id) || (b.parent !== null && !known.has(b.parent))) throw new Error('関節の名前・つながりを確認してください');
      if (typeof b.name !== 'string' || !b.name.trim() || [...b.name].length > 30 || !object(b.pivot) || !number(b.pivot.x, 0, size.width) || !number(b.pivot.y, 0, size.height)) throw new Error('関節の位置を絵の中に置いてください');
      if (!number(b.angle_deg, -LIMITS.angle, LIMITS.angle) || !number(b.move_x, -LIMITS.travel, LIMITS.travel) || !number(b.move_y, -LIMITS.travel, LIMITS.travel) || !number(b.period_sec, LIMITS.minPeriod, LIMITS.maxPeriod) || !number(b.phase, 0, 1)) throw new Error('動きの大きさ・速さを確認してください');
      known.add(b.id);
    }
    for (const [file, id] of Object.entries(rig.bindings)) if (!files.has(file) || !known.has(id)) throw new Error('動かす部品が見つかりません：' + file);
    if(rig.skins!==undefined){
      if(!object(rig.skins)||Object.keys(rig.skins).length>32)throw new Error('部品の曲げ方を確認してください');
      for(const [file,zones]of Object.entries(rig.skins)){
        if(!files.has(file)||!Array.isArray(zones)||!zones.length||zones.length>8)throw new Error('曲げる部品を確認してください');
        for(const z of zones)if(!object(z)||!known.has(z.bone)||!object(z.from)||!object(z.to)||!number(z.from.x,0,size.width)||!number(z.from.y,0,size.height)||!number(z.to.x,0,size.width)||!number(z.to.y,0,size.height)||!number(z.radius,1,Math.max(size.width,size.height)))throw new Error('部品の曲がる範囲を確認してください');
      }
    }
    if (rig.pins !== undefined) {
      if (!Array.isArray(rig.pins) || rig.pins.length>8) throw new Error('手を保つ設定を確認してください');
      const byId=new Map(rig.bones.map(b=>[b.id,b])),used=new Set();
      for(const p of rig.pins){
        const upper=byId.get(p?.upper),lower=byId.get(p?.lower),end=byId.get(p?.end);
        if(!upper||!lower||!end||lower.parent!==upper.id||end.parent!==lower.id||!number(p.amount,0,1)||[upper.id,lower.id,end.id].some(id=>used.has(id)))throw new Error('肩・ひじ・手首のつながりを確認してください');
        let ancestor=upper.parent;while(ancestor!==null&&ancestor!==p.target_parent)ancestor=byId.get(ancestor).parent;
        if(ancestor!==p.target_parent||Math.hypot(upper.pivot.x-lower.pivot.x,upper.pivot.y-lower.pivot.y)<1||Math.hypot(lower.pivot.x-end.pivot.x,lower.pivot.y-end.pivot.y)<1)throw new Error('手を保つ位置を確認してください');
        for(const id of [upper.id,lower.id,end.id])used.add(id);
      }
    }
    if (rig.bends !== undefined) {
      if (!object(rig.bends) || Object.keys(rig.bends).length > 32) throw new Error('髪の動きの設定を確認してください');
      for (const [file, bend] of Object.entries(rig.bends)) {
        if (!files.has(file) || !object(bend) || !object(bend.root) || !object(bend.tip) || !number(bend.root.x,0,size.width) || !number(bend.root.y,0,size.height) || !number(bend.tip.x,0,size.width) || !number(bend.tip.y,0,size.height) || Math.hypot(bend.tip.x-bend.root.x,bend.tip.y-bend.root.y)<1 || !number(bend.amplitude_px,0,40) || !number(bend.period_sec,.8,20) || !number(bend.delay,0,.5)) throw new Error('髪の根元・毛先・動きの設定を確認してください：'+file);
      }
    }
    return rig;
  }
  function bendPoint(b, p, seconds) {
    const dx=b.tip.x-b.root.x,dy=b.tip.y-b.root.y,length=Math.hypot(dx,dy);
    const t=Math.max(0,Math.min(1,((p.x-b.root.x)*dx+(p.y-b.root.y)*dy)/(length*length)));
    const shift=b.amplitude_px*t*t*Math.sin(2*Math.PI*(seconds/b.period_sec-b.delay*t));
    return {x:p.x-dy/length*shift,y:p.y+dx/length*shift};
  }
  // 画像を小さな三角形で描き、根元を動かさず毛先だけ曲げる。
  function skinPoint(zones, p, transforms){
    const samples=zones.map(z=>{
      const dx=z.to.x-z.from.x,dy=z.to.y-z.from.y,l=dx*dx+dy*dy;
      const t=l?Math.max(0,Math.min(1,((p.x-z.from.x)*dx+(p.y-z.from.y)*dy)/l)):0;
      const distance=Math.hypot(p.x-z.from.x-t*dx,p.y-z.from.y-t*dy);
      return {weight:Math.pow(Math.max(0,1-distance/z.radius),2),distance,point:point(transforms.get(z.bone),p)};
    });
    const sum=samples.reduce((a,b)=>a+b.weight,0);
    if(sum<1e-9)return samples.sort((a,b)=>a.distance-b.distance)[0].point;
    return samples.reduce((a,b)=>({x:a.x+b.point.x*b.weight/sum,y:a.y+b.point.y*b.weight/sum}),{x:0,y:0});
  }
  function drawBend(ctx, image, part, bend, seconds, skin, transforms) {
    if (!bend?.amplitude_px && !skin) { ctx.drawImage(image,part.x,part.y); return; }
    const cols=4,rows=12,vertices=[];
    for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
      const source={x:image.width*x/cols,y:image.height*y/rows};
      let target={x:part.x+source.x,y:part.y+source.y};
      if(bend)target=bendPoint(bend,target,seconds);
      if(skin)target=skinPoint(skin,target,transforms);
      vertices.push({source,target});
    }
    function triangle(a,b,c){
      const s0=a.source,s1=b.source,s2=c.source,t0=a.target,t1=b.target,t2=c.target;
      const ux=s1.x-s0.x,uy=s1.y-s0.y,vx=s2.x-s0.x,vy=s2.y-s0.y,det=ux*vy-uy*vx;
      const ax=((t1.x-t0.x)*vy-(t2.x-t0.x)*uy)/det,bx=((t1.y-t0.y)*vy-(t2.y-t0.y)*uy)/det;
      const ay=((t2.x-t0.x)*ux-(t1.x-t0.x)*vx)/det,by=((t2.y-t0.y)*ux-(t1.y-t0.y)*vx)/det;
      // Canvas2Dは三角形の縁を個別にぼかすため、半画素重ねて白い網目を防ぐ。
      const transform=ctx.getTransform(),pad=.6/Math.max(.01,Math.hypot(transform.a,transform.b));
      const points=[t0,t1,t2],sign=Math.sign((t1.x-t0.x)*(t2.y-t0.y)-(t1.y-t0.y)*(t2.x-t0.x));
      const normals=points.map((p,i)=>{const q=points[(i+1)%3],dx=q.x-p.x,dy=q.y-p.y,l=Math.hypot(dx,dy);return {x:sign*dy/l,y:-sign*dx/l};});
      const expanded=points.map((p,i)=>{const a=normals[(i+2)%3],b=normals[i],k=pad/(1+a.x*b.x+a.y*b.y);return {x:p.x+(a.x+b.x)*k,y:p.y+(a.y+b.y)*k};});
      ctx.save();ctx.beginPath();ctx.moveTo(expanded[0].x,expanded[0].y);ctx.lineTo(expanded[1].x,expanded[1].y);ctx.lineTo(expanded[2].x,expanded[2].y);ctx.closePath();ctx.clip();
      ctx.transform(ax,bx,ay,by,t0.x-ax*s0.x-ay*s0.y,t0.y-bx*s0.x-by*s0.y);ctx.drawImage(image,0,0);ctx.restore();
    }
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){const a=y*(cols+1)+x,b=a+1,c=a+cols+1,d=c+1;triangle(vertices[a],vertices[b],vertices[d]);triangle(vertices[a],vertices[d],vertices[c]);}
  }
  function matrices(rig, seconds) {
    const result = new Map(),locals=new Map();
    for (const b of rig.bones) {
      const wave = Math.sin(2 * Math.PI * (seconds / b.period_sec + b.phase));
      const angle = b.angle_deg * wave * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle), p = b.pivot;
      const local = [c, s, -s, c, p.x - c*p.x + s*p.y + b.move_x*wave, p.y - s*p.x - c*p.y + b.move_y*wave];
      locals.set(b.id,local);
      result.set(b.id, multiply(b.parent === null ? identity() : result.get(b.parent), local));
    }
    for(const pin of rig.pins||[]) {
      if(!pin.amount)continue;
      const byId=new Map(rig.bones.map(b=>[b.id,b])),u=byId.get(pin.upper),l=byId.get(pin.lower),e=byId.get(pin.end);
      const start=point(result.get(u.id),u.pivot),free=point(result.get(e.id),e.pivot),anchor=point(result.get(pin.target_parent)||identity(),e.pivot);
      const desired={x:free.x+(anchor.x-free.x)*pin.amount,y:free.y+(anchor.y-free.y)*pin.amount};
      const solved=solveArm(u.pivot,l.pivot,e.pivot,start,desired);
      result.set(u.id,segmentMatrix(u.pivot,l.pivot,start,solved.elbow));
      result.set(l.id,segmentMatrix(l.pivot,e.pivot,solved.elbow,solved.wrist));
      const hand=multiply(result.get(l.id),locals.get(e.id)),at=point(hand,e.pivot);hand[4]+=solved.wrist.x-at.x;hand[5]+=solved.wrist.y-at.y;result.set(e.id,hand);
      const changed=new Set([u.id,l.id,e.id]);
      for(const b of rig.bones)if(!changed.has(b.id)&&changed.has(b.parent)){result.set(b.id,multiply(result.get(b.parent),locals.get(b.id)));changed.add(b.id);}
    }
    return result;
  }
  function segmentMatrix(a,b,c,d){const angle=Math.atan2(d.y-c.y,d.x-c.x)-Math.atan2(b.y-a.y,b.x-a.x),cos=Math.cos(angle),sin=Math.sin(angle);return [cos,sin,-sin,cos,c.x-cos*a.x+sin*a.y,c.y-sin*a.x-cos*a.y];}
  function solveArm(s,e,w,start,target){
    const first=Math.hypot(e.x-s.x,e.y-s.y),second=Math.hypot(w.x-e.x,w.y-e.y),dx=target.x-start.x,dy=target.y-start.y,raw=Math.hypot(dx,dy);
    const distance=Math.max(Math.abs(first-second)+1e-6,Math.min(first+second-1e-6,raw));
    const ux=raw>1e-9?dx/raw:1,uy=raw>1e-9?dy/raw:0;
    const along=(first*first-second*second+distance*distance)/(2*distance),height=Math.sqrt(Math.max(0,first*first-along*along));
    const sign=Math.sign((w.x-s.x)*(e.y-s.y)-(w.y-s.y)*(e.x-s.x))||1;
    return {elbow:{x:start.x+ux*along-uy*height*sign,y:start.y+uy*along+ux*height*sign},wrist:{x:start.x+ux*distance,y:start.y+uy*distance}};
  }
  const api = { LIMITS, validate, matrices, point, multiply, identity, bendPoint, drawBend, solveArm, skinPoint };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.MM = root.MM || {}).motionRig = api;
})(globalThis);
