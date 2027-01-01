(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,b=s.items[p.book],v=b.v;
 const el=v._sectionRenderers[Number(p.action)].container;
 const lists=el.querySelectorAll('dl'),para=lists[0]?.previousElementSibling;
 return JSON.stringify({lists:lists.length,length:para?.textContent.length,nodes:Array.from(para?.childNodes??[],x=>x.textContent.length),mounted:v._sectionRenderers[Number(p.action)].mounted});
})()
