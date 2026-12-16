(async()=>{
  const s=Zotero.ZoteroTTSRun.state,p=Services.prefs;
  const doc=s.compatible306PaneWindow.document;
  const get=id=>doc.getElementById('ztts-'+id);
  const toggle=get('enable-compatible'),address=get('compatible-address');
  const fields=Array.from(get('provider-compatible').querySelectorAll('input[preference]')).filter(x=>x!==address);
  const message=get('test-result-compatible');
  const key=n=>s.fullKey('compatible.'+n);
  const flag=n=>p.getBoolPref(key(n),false);
  if(!flag('enabled')||!flag('officialKey')||toggle.getAttribute('label')!=='Disable'||toggle.disabled)
    throw Error('Disable unavailable');
  toggle.click();
  const open=()=>!flag('enabled')&&fields.length===4&&fields.every(x=>!x.disabled);
  for(let i=0;i<50&&!open();i++) await Zotero.Promise.delay(100);
  if(!open()||!address.disabled||p.getStringPref(key('apiKey'),'')!==s.official) throw Error('lock state');
  const lockedMessage=message.textContent==='Clear the transferred OpenAI key before changing servers.';
  p.clearUserPref(key('apiKey'));
  for(let i=0;i<50&&(address.disabled||flag('officialKey'));i++) await Zotero.Promise.delay(100);
  return JSON.stringify({disabled:!flag('enabled'),othersOpen:fields.length,addressLockedBefore:true,
    lockedMessage,empty:p.getStringPref(key('apiKey'),'')==='',officialKey:flag('officialKey'),
    unlocked:!address.disabled,messageGone:!message.textContent,requests:s.requests});
})()
