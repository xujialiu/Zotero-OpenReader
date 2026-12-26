(async () => {
  try {
    const w=Services.wm.getMostRecentWindow("zotero:pref"), doc=w.document;
    const scroll=doc.getElementById("prefs-content"), top=scroll.scrollTop, out={};
    if(w.devicePixelRatio!==2)throw Error("Requires 2x display");
    try {
      for(const k of ["openrouter","mimo"]){
        const key=doc.querySelector('[preference$=".'+k+'.apiKey"]'), menu=doc.getElementById("ztts-"+k+"-model");
        const fields=[key,menu];
        if(k==="mimo")fields.push(doc.querySelector('[preference$=".mimo.voices"]'));
        if(fields.some(e=>e.localName==="input" && e.textLength>0))throw Error("nonempty");
        menu.scrollIntoView({block:"center",behavior:"instant"});
        await Zotero.Promise.delay(250);
        out[k]=[];
        for(const e of fields){
          const r=e.getBoundingClientRect(), x=Math.floor(r.x)-5,y=Math.floor(r.y)-5;
          const bmp=await w.browsingContext.currentWindowGlobal.drawSnapshot(new w.DOMRect(x,y,270,37),2,"rgb(255,255,255)");
          const canvas=new w.OffscreenCanvas(540,74), ctx=canvas.getContext("2d");
          ctx.drawImage(bmp,0,0);bmp.close();
          const edges=(a,b,width,height)=>{
            const data=ctx.getImageData(a,b,width,height).data, hits=[];
            const bg=ctx.getImageData(0,36,1,1).data[0];
            for(let i=0;i<data.length;i+=4)if((height===1 || (y+i/8>=r.y-1 && y+i/8<r.bottom+1)) && Math.abs(data[i]-bg)>=2)hits.push(i/4);
            if(!hits.length)throw Error("empty scan");
            return [hits[0]/2,(hits.at(-1)+1)/2];
          };
          const strip=ctx.getImageData(420,0,1,74).data;
          const bg=ctx.getImageData(0,36,1,1).data[0];
          let start=36,end=36;
          while(start>0 && Math.abs(strip[(start-1)*4]-bg)>=2)start--;
          while(end<74 && Math.abs(strip[end*4]-bg)>=2)end++;
          const [l,h]=edges(0,36,540,1),[t,b]=edges(420,0,1,74);
          if(start/2!==t || end/2!==b)throw Error("discontinuous paint");
          out[k].push([x+l,x+h,h-l,b-t,+(y+t-r.y).toFixed(2),+(r.bottom-y-b).toFixed(2)]);
        }
      }
    } finally {scroll.scrollTop=top}
    out.restored=scroll.scrollTop===top;
    return JSON.stringify(out);
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
