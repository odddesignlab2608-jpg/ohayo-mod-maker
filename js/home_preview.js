// オフラインのホーム確認。背景はアプリ同梱素材、配置はhome_geometry.jsを使用。
(function(MM){
 'use strict';
 const images={};
 async function loadAssets(){
   if(typeof Image==='undefined')return;
   await Promise.all(Object.entries({wall:'wall.jpg',counter:'counter.png',props:'props.png',date:'date.png',menu:'menu.png',greet:'greet.png'}).map(([key,file])=>new Promise((resolve,reject)=>{
     const image=new Image();image.onload=()=>{images[key]=image;resolve();};image.onerror=()=>reject(new Error('ホーム素材を読めません: '+file));image.src='assets/home/'+file;
   })));
 }
 function round(ctx,x,y,w,h,r){ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();}
 function paint(ctx,w,h,ch,now,profile,placement,options={},assets=images){
   const H=MM.homeGeometry,[pw,ph]=profile.viewport;
   if(MM.homeReferencePreview && profile.id==='measured' && options.ui!==false && !options.guides && !options.ghost && assets===images){
     MM.homeReferencePreview.paint(ctx,w,h,ch,now,placement);
     return H.displayGeometry(profile);
   }
   const measure=(text,size)=>{ctx.font=`700 ${size}px ZenMaruGothic`;const metrics=ctx.measureText(text);return Number.isFinite(metrics?.width)?metrics.width:size;};
   const base=H.geometry(profile,measure),g=H.displayGeometry(profile,measure),r=H.positionCharacter(base,placement,profile);
   const zoom=Math.min(w/pw,h/ph);ctx.save();ctx.translate((w-pw*zoom)/2,(h-ph*zoom)/2);ctx.scale(zoom,zoom);
   ctx.beginPath();ctx.rect(0,0,pw,ph);ctx.clip();
   ctx.fillStyle='#B68C6B';ctx.fillRect(0,0,pw,ph);
   const sx=(pw-g.imageWidth)*(2*1017/(4000-1860))/2,unit=g.imageWidth/1290;
   ctx.save();ctx.beginPath();ctx.rect(0,0,pw,g.counterTop);ctx.clip();
   if(assets.wall)ctx.drawImage(assets.wall,...g.wallRect);ctx.restore();
   const k=pw/393,top=profile.padding[1];
   if(options.ui!==false){
     ctx.beginPath();
     const wy=(x)=>top+k*(112+8*Math.cos(2*Math.PI*(x/k-49)/570));
     ctx.moveTo(0,0);ctx.lineTo(pw,0);ctx.lineTo(pw,wy(pw));
     for(let x=pw;x>=0;x-=4)ctx.lineTo(x,wy(x));ctx.closePath();ctx.fillStyle='#FFF6EA';ctx.fill();
     ctx.beginPath();ctx.moveTo(0,wy(0));for(let x=4;x<pw+4;x+=4)ctx.lineTo(x,wy(x));ctx.strokeStyle='#E5711D';ctx.lineWidth=3*k;ctx.stroke();
     const dateRatio=(pw-profile.padding[0]-profile.padding[2])/460.8;
     if(assets.date)ctx.drawImage(assets.date,profile.padding[0]+57/2.34375*dateRatio,top+(118/2.34375-53.76)*dateRatio,436/2.34375*dateRatio,232/2.34375*dateRatio);
   }
   const character=()=>{ctx.save();ctx.translate(r[0],r[1]);ch.paint(ctx,r[2],r[3],now);ctx.restore();};
   character();ctx.save();ctx.beginPath();ctx.rect(0,g.counterTop,pw,ph-g.counterTop);ctx.clip();
   ctx.fillStyle='#1F110E';ctx.fillRect(0,g.counterTop,pw,ph-g.counterTop);
   if(assets.counter)ctx.drawImage(assets.counter,...g.counterRect);ctx.restore();
   if(assets.props)ctx.drawImage(assets.props,...g.propsRect);
   if(options.ghost){ctx.save();ctx.beginPath();ctx.rect(0,g.counterTop,pw,ph-g.counterTop);ctx.clip();ctx.globalAlpha=.28;character();ctx.restore();}
   if(options.ui!==false){
     if(assets.menu)ctx.drawImage(assets.menu,pw-profile.padding[2]-64,top+20+(173/2.34375-73.76),104/2.34375,108/2.34375);
     const left=profile.padding[0]+(pw-profile.padding[0]-profile.padding[2]-g.actionWidth)/2;
     const baseline=Math.abs(H.textScale(profile,20)-17)<1e-5&&g.actionWidth===300&&g.buttonHeight===58;
     if(baseline&&assets.greet)ctx.drawImage(assets.greet,left+(188/2.34375-80.4),g.controlsTop+(2021/2.34375-862.5866666666667),704/2.34375,143/2.34375);
     else{
       ctx.save();ctx.shadowColor='#681f23';ctx.shadowOffsetY=2.5;ctx.fillStyle='#ff9b2a';round(ctx,left,g.controlsTop,g.actionWidth,g.buttonHeight,g.buttonHeight/2);ctx.fill();ctx.shadowOffsetY=0;ctx.lineWidth=2.5;ctx.strokeStyle='#681f23';ctx.stroke();
       ctx.fillStyle='#271512';ctx.font=`700 ${H.textScale(profile,20)}px ZenMaruGothic`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('おはよう！',left+g.actionWidth/2,g.controlsTop+g.buttonHeight/2);ctx.restore();
     }
   }
   if(options.guides){ctx.save();ctx.strokeStyle='#e52b8c';ctx.lineWidth=1;ctx.setLineDash([4,3]);ctx.strokeRect(...r);ctx.beginPath();ctx.moveTo(0,g.counterTop);ctx.lineTo(pw,g.counterTop);ctx.stroke();ctx.restore();}
   ctx.restore();return g;
 }
 MM.homePreview={loadAssets,paint,images};
})(window.MM=window.MM||{});
