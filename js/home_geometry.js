// 現行Flutter HomeGeometryと同じ座標。端末条件は作者のMOD設定と分けて持つ。
(function (MM) {
  'use strict';
  const measured = {"schema":1,"platform":"android","buildMode":"debug","viewport":[460.8,1020.5866666666667],"media":{"size":[460.8,1020.5866666666667],"devicePixelRatio":2.34375,"padding":[0.0,53.76,0.0,0.0],"viewPadding":[0.0,53.76,0.0,0.0],"viewInsets":[0.0,0.0,0.0,0.0],"textSamples":{"12.0":10.199999809265137,"14.0":11.899999618530273,"17.0":14.449999809265137,"20.0":17.0,"33.2":28.2199993133545,"56.0":47.599998474121094,"74.9":63.66500015258789}},"character":{"id":"master_temp","scale":1.0,"x":0.0,"y":0.0},"layout":{"stageScale":1.2184814490413598,"imageWidth":832.4129032258063,"counterTop":741.1760251870969,"frontTop":807.2141155096775,"controlsTop":862.5866666666667,"wallRect":[-143.03707664516114,-468.8022881944484,832.4129032258063,1243.4571042760688],"counterRect":[-257.433084696774,741.1760251870969,1002.2251354838709,448.282095483871],"propsRect":[-257.433084696774,559.3770471225807,1002.2251354838709,234.62945032258062],"characterRect":[72.0591459096774,463.78012665593576,317.4558521806452,396.81981522580645],"waveCenter":185.08213740458015,"waveAmplitude":9.380152671755726}};
  const constants = {zoom:4000/1860, backgroundAlignmentX:2*1017/(4000-1860)-1,
    characterWidthRatio:.79,characterMaxWidthRatio:1527/1860,characterAspect:5/4,
    counterCoverRatio:314/1908,counterFrontStart:85/577,counterImageAspect:577/1290,
    bandBelowSafe:96,frontPadTop:166/1860*393,propsOnCounter:.8,
    slotWidth:300,slotGap:10,noteFontSize:14,bottomGap:22};
  const sample = (scale) => Object.fromEntries([12,14,17,20,33.2,56,74.9].map((v) => [v, v * scale]));
  function normalize(p) {
    if (!p || typeof p !== 'object' || !Array.isArray(p.viewport) || p.viewport.length !== 2 || !p.viewport.every((v) => Number.isFinite(v) && v >= 100 && v <= 4096)) throw new Error('表示情報のviewportを確認してください');
    if (!Array.isArray(p.padding) || p.padding.length !== 4 || !p.padding.every((v) => Number.isFinite(v) && v >= 0 && v < Math.min(...p.viewport)/2)) throw new Error('安全領域の値を確認してください');
    const entries = Object.entries(p.textSamples || {});
    if (!entries.length || entries.length > 100 || entries.some(([k,v]) => !Number.isFinite(+k) || +k <= 0 || +k > 1000 || !Number.isFinite(v) || v <= 0 || v > +k * 5)) throw new Error('文字サイズの記録を確認してください');
    if(new Set(entries.map(([k])=>+k)).size!==entries.length)throw new Error('同じ文字サイズの記録が重複しています');
    const placement = {scale:p.sourcePlacement?.scale??1,x:p.sourcePlacement?.x??0,y:p.sourcePlacement?.y??0};
    if(!Object.values(placement).every(Number.isFinite)||placement.scale<.5||placement.scale>2||Math.abs(placement.x)>.5||Math.abs(placement.y)>.5)throw new Error('表示情報の元のキャラ配置を確認してください');
    let expectedLayout=null;
    if(p.expectedLayout!=null){
      if(typeof p.expectedLayout!=='object'||Array.isArray(p.expectedLayout))throw new Error('配置記録の形式を確認してください');
      expectedLayout={};
      for(const key of ['stageScale','imageWidth','counterTop','frontTop','controlsTop','waveCenter','waveAmplitude'])if(p.expectedLayout[key]!=null){const v=p.expectedLayout[key];if(!Number.isFinite(v)||Math.abs(v)>100000)throw new Error('配置記録の数値を確認してください');expectedLayout[key]=v;}
      if(p.expectedLayout.characterRect!=null){const r=p.expectedLayout.characterRect;if(!Array.isArray(r)||r.length!==4||!r.every((v)=>Number.isFinite(v)&&Math.abs(v)<100000)||r[2]<=0||r[3]<=0)throw new Error('人物枠の記録を確認してください');expectedLayout.characterRect=[...r];}
    }
    if(expectedLayout && Object.keys(expectedLayout).length<8)expectedLayout=null;
    return { id: String(p.id || 'custom').slice(0,80), label: String(p.label || '読み込んだ実機').slice(0,120), viewport: [...p.viewport], padding: [...p.padding], textSamples: Object.fromEntries(entries), sourcePlacement: placement, expectedLayout };
  }
  function fromSnapshot(s) {
    if (!s || s.schema !== 1 || !s.media) throw new Error('アプリの「表示情報をコピー」で取得したJSONを選んでください');
    return normalize({ id:'custom', label:'読み込んだ実機', viewport:s.viewport, padding:s.media.padding, textSamples:s.media.textSamples, sourcePlacement:s.character, expectedLayout:s.layout });
  }
  const profiles = [
    {...fromSnapshot(measured), id:'measured', label:'本人端末 1080×2392（実測）'},
    normalize({id:'standard',label:'標準 393×852・文字100%',viewport:[393,852],padding:[0,59,0,34],textSamples:sample(1)}),
    normalize({id:'small',label:'小画面 375×667・文字100%',viewport:[375,667],padding:[0,20,0,0],textSamples:sample(1)}),
    normalize({id:'large_text',label:'小画面 320×640・文字200%',viewport:[320,640],padding:[0,24,0,24],textSamples:sample(2)}),
  ];
  function textScale(p, size) {
    const samples=Object.entries(p.textSamples).map(([k,v])=>[+k,v]).sort((a,b)=>a[0]-b[0]);
    if(size<=samples[0][0])return size*samples[0][1]/samples[0][0];
    for(let i=1;i<samples.length;i++){const a=samples[i-1],b=samples[i];if(size<=b[0])return a[1]+(b[1]-a[1])*(size-a[0])/(b[0]-a[0]);}
    const end=samples[samples.length-1];return size*end[1]/end[0];
  }
  function labelHeight(label,fontSize,width,scale,measure) {
    const actual=scale(fontSize), available=Math.max(1,width-33);let lines=1,used=0;
    for(const c of label){const cw=(measure ? measure(c,actual) : actual)+1;if(used && used+cw>available){lines++;used=0;}used+=cw;}
    return Math.ceil(lines*actual*1.3);
  }
  function controls(p,measure,noScaling=false){
    const [w,h]=p.viewport,[left,,right,bottom]=p.padding;
    const width=Math.min(300,Math.max(1,w-left-right-48));
    const scale=noScaling?(v)=>v:(v)=>textScale(p,v);
    const buttonHeight=Math.max(58,labelHeight('おはよう！',20,width,scale,measure)+22,labelHeight('はじめる',18,width-104,scale,measure)+22);
    const below=10+scale(14)*1.5;
    return {actionWidth:width,buttonHeight,controlsTop:h-Math.max(bottom+22,100-below)-buttonHeight-below};
  }
  function geometry(p,measure){
    const [w,h]=p.viewport, top=p.padding[1];const c=controls(p,measure);
    const stage=(controls(p,measure,true).controlsTop-top-96)/539;
    const stageScale=Math.max(0,Math.min(stage,w*constants.characterMaxWidthRatio/(393*constants.characterWidthRatio)));
    const imageWidth=w*constants.zoom;
    const imageScale=imageWidth/1290,frontTop=c.controlsTop-constants.frontPadTop*w/393,counterTop=frontTop-85*imageScale;
    const cw=Math.min(393*stageScale*constants.characterWidthRatio,w*constants.characterMaxWidthRatio),ch=cw*constants.characterAspect;
    return {...c,stageScale,imageWidth,frontTop,counterTop,propsTop:counterTop+(85*.8-302)*imageScale,characterRect:[(w-cw)/2,counterTop-(1-constants.counterCoverRatio)*ch,cw,ch],waveCenter:top+112*w/393,waveAmplitude:8*w/393};
  }
  function placed(rect,placement={}) {
    const {scale=1,x=0,y=0}=placement;
    if(![scale,x,y].every(Number.isFinite)||scale<.5||scale>2||Math.abs(x)>.5||Math.abs(y)>.5)throw new Error('キャラクターの配置値を確認してください');
    return [rect[0]+rect[2]*(1-scale)/2+rect[2]*x,rect[1]+rect[3]*(1-scale)+rect[3]*y,rect[2]*scale,rect[3]*scale];
  }
  function layerRects(g,p){
    const [w,h]=p.viewport,sx=(w-g.imageWidth)*(constants.backgroundAlignmentX+1)/2,unit=g.imageWidth/1290;
    const map=(rect,kind)=>MM.homeFraming.rect(rect,kind,[w,h],g.frontTop,g.counterTop);
    return {wallRect:map([sx,g.counterTop-1927*unit,g.imageWidth,1927*unit],'background'),
      counterRect:map([sx,g.counterTop,g.imageWidth,577*unit],'foreground'),
      propsRect:map([sx,g.propsTop,g.imageWidth,302*unit],'foreground')};
  }
  function positionCharacter(g,placement,p){return MM.homeFraming.rect(placed(g.characterRect,placement),'character',p.viewport,g.frontTop,g.counterTop);}
  function displayGeometry(p,measure){const raw=geometry(p,measure),r=layerRects(raw,p);return {...raw,...r,imageWidth:r.wallRect[2],counterTop:r.counterRect[1],frontTop:r.counterRect[1]+r.counterRect[3]*85/577,characterRect:positionCharacter(raw,{},p)};}
  function differences(p,measure){
    if(!p.expectedLayout)return [];
    const actual=displayGeometry(p,measure), mismatch=[];
    for(const k of ['stageScale','imageWidth','counterTop','frontTop','controlsTop','waveCenter','waveAmplitude'])if(typeof p.expectedLayout[k]==='number' && Math.abs(actual[k]-p.expectedLayout[k])>1e-5)mismatch.push(k);
    if(Array.isArray(p.expectedLayout.characterRect)){
      const r=positionCharacter(geometry(p,measure),p.sourcePlacement,p);
      if(r.some((v,i)=>Math.abs(v-p.expectedLayout.characterRect[i])>1e-5))mismatch.push('characterRect');
    }
    return mismatch;
  }
  MM.homeGeometry={layerRects,positionCharacter,displayGeometry,constants,profiles,normalize,fromSnapshot,textScale,geometry,placed,differences};
})(window.MM=window.MM||{});
