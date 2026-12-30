(async () => {
  const {practice:s,highlightCase:h} = Zotero.ZoteroTTSRun.state
  const w = Zotero.getMainWindow(), r = s.reader(), delay = ms=>Zotero.Promise.delay(ms)
  const o = {}
  if (r) {
    const i = Cu.waiveXrays(r._internalReader), v = i._primaryView
    i.toggleReadAloudPopup(false)
    await delay(300)
    if (s.flow && v.flowMode!==s.flow) await v.setFlowMode(s.flow)
    await delay(300)
    o.flow = v.flowMode
    o.active = i._readAloudManager.active
    o.remaining = Array.from(v._spotlights.keys()).filter(k=>/ReadAloud|ZoteroTTS/.test(k) && v._spotlights.get(k))
    w.Zotero_Tabs.close(r.tabID)
    await s.wait(()=>!s.reader())
    await delay(800)
  }
  const {libraryID,key} = s.item
  const doc = (await h.tables()).documents.find(x=>x.libraryID===libraryID && x.key===key)
  await s.item.eraseTx()
  await delay(1200)
  await h.dbUse(async db=>{
    if (doc) await db.queryAsync('DELETE FROM document_positions WHERE documentId=?',[doc.documentId])
    for (const t of ['positions','deletions','documents'])
      await db.queryAsync('DELETE FROM '+t+' WHERE libraryID=? AND key=?',[libraryID,key])
  })
  w.Zotero_Tabs.select(s.tab)
  w.minimize()
  for (const [k,value,user] of s.before) {
    if (JSON.stringify(s.read(k))===JSON.stringify([value,user])) continue
    if (user) Zotero.Prefs.set(k,value)
    else Zotero.Prefs.clear(k)
  }
  await delay(500)
  o.tables = Object.values(await h.tables()).map(rows=>rows.length)
  o.store = (await s.diag('position')).store
  o.sync = (await s.diag('positionSync')).tombstones
  return JSON.stringify(o)
})()
