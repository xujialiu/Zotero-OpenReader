(async () => {
  const {practice:s,highlightCase:h} = Zotero.ZoteroTTSRun.state
  const w = Zotero.getMainWindow()
  if (!h.unbind && s.guard) {
    const box = Cu.getGlobalForObject(Zotero.ZoteroTTS.startup), old = box.fetch, guard = s.guard
    box.fetch = guard
    h.bound = ()=>box.fetch===guard
    h.unbind = ()=>{
      h.check(h.bound(),'guard ownership')
      box.fetch = old
      h.unbind = null
    }
  }
  const sync = await s.diag('positionSync'), pos = await s.diag('position')
  const log = (await Zotero.Debug.get()).split('\n')
  const plugin = log.filter(x=>/zotero-tts/i.test(x))
  const errors = Zotero.getErrors().map(String).filter(x=>!s.errors.includes(x))
  Zotero.Debug.setStore(s.debug)
  return JSON.stringify({
    safe:h.safe(), blocked:h.httpBlocked, rejected:h.bad, folder:sync.folder,
    idle:!sync.transport.running&&!sync.shared.transport.running,
    rows:pos.database.rows, tombstones:sync.tombstones, shared:sync.shared.documents,
    tables:Object.values(await h.tables()).map(rows=>rows.length),
    prefs:Object.fromEntries(s.before.map(([k,a,b])=>[k,JSON.stringify([a,b])===JSON.stringify(s.read(k))])),
    readers:Zotero.Reader._readers.length, attachments:await s.count(), settings:s.settings(),
    selected:w.Zotero_Tabs.selectedID===s.tab, bounds:s.bounds(), host:w.windowState,
    debug:Zotero.Debug.storing===s.debug, pluginLines:plugin.length,
    alerts:plugin.filter(x=>/error|failed|exception/i.test(x)).length,
    dead:log.filter(x=>/dead object/i.test(x)).length, errors:errors.map(x=>x.slice(0,90))
  })
})()
