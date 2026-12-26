(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const s = state.or411, sync = await s.diagnostics('positionSync');
  const a = JSON.parse(Zotero.ZoteroTTS.diagnostics.startup());
  const file = Services.dirsvc.get('ProfD', Ci.nsIFile);
  file.append('extensions');
  file.append('zotero-tts@xujialiu.top.xpi');
  const zip = Cc['@mozilla.org/libjar/zip-reader;1'].createInstance(Ci.nsIZipReader);
  zip.open(file);
  try {
    const input = zip.getInputStream('content/zotero-tts.js');
    const hash = Cc['@mozilla.org/security/hash;1'].createInstance(Ci.nsICryptoHash);
    hash.init(hash.SHA256);
    hash.updateFromStream(input, 0xffffffff);
    input.close();
    const bundle = Array.from(hash.finish(false), c => c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
    return JSON.stringify({bundle,folder:sync.folder,volume:s.read('readAloud.volume'),
      version:a.version,steps:a.steps.length,ok:a.steps.every(x=>x.ok),failed:a.failed});
  } finally { zip.close(); }
})()
