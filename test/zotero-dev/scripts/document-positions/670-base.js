// Keep the empty-profile guard and snapshots identical to the schema 6 kit.
(async()=>{
  const {params,state}=Zotero.ZoteroTTSRun;
  const source=await IOUtils.readUTF8(PathUtils.join(params.root,'test','zotero-dev','scripts','_shared','positions-baseline.js'));
  if(params.issue!==670 || !source.includes('[486,487,431]')) throw Error('review baseline gate');
  if(state.off670) throw Error("existing snapshot");
  const names=["sync.storage.enabled","sync.storage.groups.enabled","sync.fulltext.enabled","backup.numBackups"];
  const saved=state.off670=names.map(n=>[n,Zotero.Prefs.get(n),Services.prefs.prefHasUserValue("extensions.zotero."+n)]);
  state.restore670=()=>{
    for(const [n,v,user] of saved) {
      if(user) Zotero.Prefs.set(n,v); else Services.prefs.clearUserPref("extensions.zotero."+n);
    }
    return saved.every(([n,v,user])=>Zotero.Prefs.get(n)===v && Services.prefs.prefHasUserValue("extensions.zotero."+n)===user);
  };
  for(const [n] of saved) Zotero.Prefs.set(n,names[3]===n?0:false);
  return (0,eval)(source.replace('[486,487,431]','[670]'));
})()
