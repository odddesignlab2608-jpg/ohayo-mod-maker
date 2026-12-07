// 作者の補完・仮流用の記録。完成MODには入れず、制作ファイルへ保存する。
(function(MM){
 'use strict';
 const kinds={unclassified:'旧記録（分類未指定）',original:'原画のまま',derived:'仮補完・変形',placeholder:'既存パーツの仮流用',manual:'手で描き足し'};
 const empty=()=>({schema:1,entries:[],sourceRecord:null});
 function validate(value){
   if(value==null)return empty();
   if(value.schema!==1||!Array.isArray(value.entries)||value.entries.length>500)throw new Error('補完記録の形式を確認してください');
   const entries=value.entries.map((e)=>{
     if(!e||typeof e.part!=='string'||!e.part.length||e.part.length>300||!Object.hasOwn(kinds,e.kind)||typeof e.note!=='string'||e.note.length>4000)throw new Error('補完記録の部品・種類・メモを確認してください');
     const result={part:e.part,kind:e.kind,note:e.note};
     if(e.bbox!=null){if(!Array.isArray(e.bbox)||e.bbox.length!==4||!e.bbox.every(Number.isFinite))throw new Error('補完記録の範囲を確認してください');result.bbox=[...e.bbox];}
     return result;
   });
   const sourceRecord=value.sourceRecord??null;
   if(sourceRecord!==null && (typeof sourceRecord!=='object'||Array.isArray(sourceRecord)||JSON.stringify(sourceRecord).length>256000))throw new Error('元の制作記録が大きすぎるか、形式が違います');
   return JSON.parse(JSON.stringify({schema:1,entries,sourceRecord}));
 }
 function fromRecord(record,files=new Map()){
   if(!record||!Array.isArray(record.supplements))throw new Error('制作記録のsupplementsがありません');
   const find=(part)=>[...files.keys()].find((name)=>name.endsWith('/'+part+'.png'))||part;
   const entries=record.supplements.flatMap((s)=>{
     const part=String(s.part||'不明'),base={note:String(s.kind||''),...(Array.isArray(s.bbox)?{bbox:s.bbox}:{})};
     if(Array.isArray(s.targets)){
       return s.targets.map((target)=>({...base,part:target.part,kind:target.kind}));
     }
     // 旧記録は元の部位名と説明を残す。作品名から不足コマを推測しない。
     return [{...base,part:part==='stamp'?'stamp.png':find(part),kind:'unclassified'}];
   });
   return validate({schema:1,sourceRecord:record,entries});
 }
 function fromPsd(psd){
   const entries=[];
   const visit=(node,inside=false)=>{
     const within=inside||String(node.name||'').startsWith('_AI_derived');
     if(within&&!node.children)entries.push({part:String(node.name||'補完パーツ'),kind:String(node.name||'').startsWith('PLACEHOLDER')?'placeholder':'derived',note:'PSDの補完・仮流用フォルダから記録。元の絵との対応は制作者が確認してください'});
     for(const child of node.children||[])visit(child,within);
   };
   visit(psd);return validate({schema:1,entries,sourceRecord:null});
 }
 function fromStructure(structure,existing){
   const notes=validate(existing),entries=notes.entries;
   if(structure.parts.body_praise===structure.parts.body_idle)entries.push({part:'parts/body_praise.png',kind:'placeholder',note:'テンプレートの_use_idle指定により、通常の体を兼用'});
   for(const face of Object.values(structure.faces))if(face.mouth.half===face.mouth.open)entries.push({part:'parts/'+face.name+'/mouth/half.png',kind:'placeholder',note:'テンプレートの_use_open指定により、開き口を半開きにも兼用'});
   const normal=structure.faces.face_normal,alternate=structure.faces.face_smile;
   if(normal&&alternate&&normal.eyes===alternate.eyes&&normal.mouth===alternate.mouth)entries.push({part:'face_smile',kind:'placeholder',note:'テンプレートの_use_normal指定により、完走時の表情にも基本表情を兼用'});
   return validate(notes);
 }
 MM.workNotes={kinds,empty,validate,fromRecord,fromPsd,fromStructure};
})(window.MM=window.MM||{});
