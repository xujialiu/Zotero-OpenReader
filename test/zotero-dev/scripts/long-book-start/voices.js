(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,p=Services.prefs,prefix=s.full('documentVoices.user/');
 const keys=p.getChildList(prefix);
 const matches=keys.map(key=>JSON.parse(Zotero.Prefs.get(key,true)).voice?.id===s.voice.id);
 s.check(s.gates()&&s.bound()&&!s.get('compatible.enabled')&&matches.every(Boolean)&&s.base.every(n=>n===0),'fixture voices');
 for(const key of keys){
 const name='documentVoices.user/'+key.slice(prefix.length);
 s.before[name]={user:false,value:undefined};
 if(!s.ids.some(id=>key.endsWith(s.files[id])))p.clearUserPref(key);
 }
 return JSON.stringify({matches,untracked:keys.length-s.ids.length,remaining:p.getChildList(prefix).length})
})()
