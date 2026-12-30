(async () => {
  const {state, params} = Zotero.ZoteroTTSRun
  const w = Zotero.getMainWindow(), p = Zotero.Prefs
  const s = state.practice = {
    tab: w.Zotero_Tabs.selectedID, debug: Zotero.Debug.storing, errors: Zotero.getErrors().map(String),
    bounds: () => [w.screenX,w.screenY,w.outerWidth,w.outerHeight],
    settings: () => Array.from(Services.wm.getEnumerator(null)).some(x => /preferences.xhtml/.test(x.location.href)),
    diag: async k => JSON.parse(await Zotero.ZoteroTTS.diagnostics[k]()),
    wait: async (fn, ms=5000) => {
      const end = Date.now()+ms
      while (!fn()) {
        if (Date.now()>end) throw Error(String(fn))
        await Zotero.Promise.delay(15)
      }
    },
    read: k => [p.get(k),Services.prefs.prefHasUserValue('extensions.zotero.'+k)],
    count: () => Zotero.DB.valueQueryAsync('SELECT COUNT(*) FROM itemAttachments')
  }
  s.geometry = s.bounds()
  const providers = 'local mimo compatible azure cloudflare openrouter speechify fish fishspeech system zotero-standard zotero-premium'.split(' ')
  const keys = ['reader.readAloudVoices','reader.readAloud.highlightGranularity', ...[
    ...providers.map(k=>k+'.enabled'),'local.baseURL','local.engine','local.voice','webdav.enabled',
    'highlight.word','highlight.wordColor','highlight.wordAlpha','highlight.sentence','highlight.sentenceColor','highlight.sentenceAlpha',
    'readAloud.autoScrollMode','readAloud.speedPercent','readAloud.volume','readAloud.memory'
  ].map(k=>'zotero-tts.'+k)]
  s.before = keys.map(k=>[k,...s.read(k)])
  const get = k => p.get('zotero-tts.'+k)
  const sync = await s.diag('positionSync')
  const o = {folder:sync.folder, idle:!sync.transport.running&&!sync.shared.transport.running,
    rows:(await s.diag('position')).database.rows, readers:Zotero.Reader._readers.length,
    attachments:await s.count(), settings:s.settings(), host:w.windowState, bounds:s.geometry,
    signedOut:!Zotero.Users.getCurrentUserID(), enabled:providers.filter(k=>get(k+'.enabled')),
    voice:JSON.parse(get('readAloud.memory')).voice.id, volume:get('readAloud.volume'),
    speed:get('readAloud.speedPercent'), follow:get('readAloud.autoScrollMode')}
  if (o.folder!==false || !o.idle || o.rows || o.readers || o.attachments || o.settings || !o.signedOut ||
      String(o.enabled)!=='local' || o.volume!==0 || o.voice!=='local::af_bella' || o.speed!==50 ||
      get('local.engine')!=='kokoro' || get('local.baseURL')!=='http://127.0.0.1:'+params.stubPort)
    throw Error(JSON.stringify(o))
  Zotero.Debug.setStore(true)
  s.item = await Zotero.Attachments.importFromFile({file:params.root+'/.tmp/highlight.epub', libraryID:Zotero.Libraries.userLibraryID})
  s.reader = () => Zotero.Reader._readers.find(r=>r.itemID===s.item.id)
  Zotero.Reader.open(s.item.id)
  await s.wait(()=>s.reader()?._internalReader?._readAloudManager,23000)
  const i = Cu.waiveXrays(s.reader()._internalReader)
  o.flow = s.flow = i._primaryView.flowMode
  o.selected = w.Zotero_Tabs.selectedID===s.reader().tabID
  o.active = i._readAloudManager.active
  return JSON.stringify(o)
})()
