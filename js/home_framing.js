// adopt_framing.pyで生成。アプリと同じ画角JSON。
(function(MM){
const values={"sceneScale":84,"sceneY":4.4,"backgroundScale":100,"backgroundX":8.2,"backgroundY":-4.3,"characterScale":99.9,"characterX":0.1,"characterY":-1.9,"foregroundScale":120.4,"foregroundY":-6.9};

function rect(base,layer,size,frontTop,counterTop){
 const [w,h]=size,s=values[layer+'Scale']/100,dx=(values[layer+'X']||0)*w/100,dy=(values[layer+'Y']||0)*h/100;
 const anchor=layer==='background'?[w/2,counterTop]:layer==='character'?[base[0]+base[2]/2,base[1]+base[3]]:[w/2,frontTop];
 const x=anchor[0]+(base[0]-anchor[0])*s+dx,y=anchor[1]+(base[1]-anchor[1])*s+dy,z=values.sceneScale/100;
 return [w/2+(x-w/2)*z,frontTop+(y-frontTop)*z+h*values.sceneY/100,base[2]*s*z,base[3]*s*z];
}
MM.homeFraming={values,rect};
})(window.MM=window.MM||{});
