(async () => {
  const {state,params} = Zotero.ZoteroTTSRun, s = state.practice, h = state.highlightCase
  const w = Zotero.getMainWindow(), r = s.reader(), i = Cu.waiveXrays(r._internalReader)
  const m = i._readAloudManager, v = i._primaryView, delay = ms=>Zotero.Promise.delay(ms)
  const o = {}, gesture = ()=>r._iframeWindow.document.notifyUserGestureActivation()
  try {
    const key = 'zotero-tts.documentVoices.user/'+s.item.key
    s.before.splice(-1,0,[key,...s.read(key)])
    if (!h.safe() || !h.bound() || i._state.loggedIn || m.active || w.Zotero_Tabs.selectedID!==r.tabID) throw Error('unsafe reader')
    await i._loadSDT()
    const catalog = JSON.parse(JSON.stringify((await m._options.remoteInterface.getVoices()).voices))
    o.ids = Object.values(catalog).flatMap(rows=>rows.flatMap(row=>Object.keys(row.voices)))
    if (String(o.ids)!=='local::af_bella') throw Error('catalog')
    s.flow = v.flowMode
    w.restore()
    await delay(400)
    await v.setFlowMode('scrolled')
    await delay(450)
    o.flow = v.flowMode
    gesture()
    i.toggleReadAloudPopup(true)
    await s.wait(()=>m.active)
    if (!m.paused) m.togglePaused()
    await delay(350)
    if (m.selectedVoiceID!==o.ids[0] || !h.safe()) throw Error('voice')
    o.speed = m.speed
    const c = i._readAloudSegments, idx = Array.from(c.segments).findIndex(x=>x.text.startsWith('In practice writers'))
    const seg = c.segments[idx]
    o.text = seg.text
    o.native = i._sdt.mapper.textNodeSpansToSourcePosition(c.getWordTextSpans(seg,3,11))
    const raw = v.toDisplayedRange(o.native)
    const endpoints = x=>[x.startContainer.nodeName,x.startOffset,x.endContainer.nodeName,x.endOffset]
    o.raw = [endpoints(raw),String(raw)]
    const clock = async ()=>{
      const a = (await s.diag('engine')).readers[0]
      return [a.audio.state,a.session.playbackTime]
    }
    gesture()
    m.togglePaused()
    await s.wait(()=>m.activeTimestamp)
    const a = await clock()
    await delay(500)
    o.clock = [a,await clock()]
    if (!m.paused) m.togglePaused()
    m.repositionTo(idx)
    await delay(350)
    gesture()
    if (m.paused) m.togglePaused()
    const target = ()=>m._activeSegment?.text===seg.text && m.activeTimestamp?.charStart===3
    await s.wait(()=>target() && v._spotlights.get('ZoteroTTSSentenceHead'))
    await delay(55)
    const d = (await s.diag('highlight'))[0]
    o.views = d.views
    o.at = [m.activeTimestamp.charStart,m.activeTimestamp.charEnd]
    if (!target()) throw Error('missed frame')
    const ranges = ['ZoteroTTSSentenceHead','ReadAloudActiveSegment','ZoteroTTSSentenceTail'].map(k=>{
      const sel = v._spotlights.get(k), x = v.toDisplayedRange(sel)
      o[k] = [String(x),v._getSpotlightColor(k),endpoints(x),sel]
      return x
    })
    const [head,word,tail] = ranges, p = word.startContainer.parentNode
    const fifth = Array.from(p.childNodes).filter(n=>n.nodeType===3)[4]
    o.fifth = p.id==='practice' && word.startContainer===fifth && word.endContainer===fifth
    o.joined = ranges.join('').trim()===seg.text
    o.overlap = head.compareBoundaryPoints(1,word)>0 || word.compareBoundaryPoints(1,tail)>0
    const shot = await w.browsingContext.currentWindowGlobal.drawSnapshot(new w.DOMRect(0,0,w.innerWidth,w.innerHeight),1,'white')
    const canvas = new w.OffscreenCanvas(shot.width,shot.height)
    canvas.getContext('2d').drawImage(shot,0,0)
    shot.close()
    await IOUtils.write(PathUtils.join(params.tmpDir,'practice.png'),new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()))
  } catch(e) {o.error=String(e);o.line=e.lineNumber}
  finally {
    if (m.active && !m.paused) m.togglePaused()
    w.minimize()
  }
  return JSON.stringify(o)
})()
