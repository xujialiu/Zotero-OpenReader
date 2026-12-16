(async()=>{
  const s=Zotero.ZoteroTTSRun.state, p=Services.prefs, k=s.fullKey;
  if(!s.raw || Services.wm.getMostRecentWindow('zotero:pref')) throw Error('baseline');
  const fixture=()=>Zotero.Utilities.randomString(24);
  s.official=fixture();
  const [a,b]=['openai-official::alloy','compatible::alloy'];
  const values={
    'openai-official.voices':'alloy','openai-official.apiKey':s.official,
    'compatible.enabled':false,'compatible.voices':'alloy','compatible.baseURL':'https://example.invalid',
    'compatible.apiKey':fixture(),'compatible.headers':'X-Fixture: '+fixture(),
    'openai-official.enabled':true,
    'readAloud.defaultVoice':JSON.stringify({id:a,lang:'mul'}),
    'readAloud.favoriteVoices':JSON.stringify([a,b]),
    'documentVoices.user/TEST0306':JSON.stringify({voice:{id:b,lang:'mul'},manual:true,ts:12})
  };
  p.clearUserPref(k('openai-official.model'));
  for(const [name,v] of Object.entries(values))
    typeof v==='boolean'?p.setBoolPref(k(name),v):p.setStringPref(k(name),v);
  s.untouched=()=>Object.keys(s.raw).filter(n=>n.startsWith('mimo.')||n==='openai.server')
    .every(n=>JSON.stringify(s.raw[n])===JSON.stringify(s.readEntry(n)));
  return JSON.stringify({seed:Object.entries(values).every(([n,v])=>s.readEntry(n).value===v),
    modelUser:s.readEntry('openai-official.model').user,untouched:s.untouched(),requests:s.requests});
})()
