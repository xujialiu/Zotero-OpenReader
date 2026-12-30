(async () => {
  const s = Zotero.ZoteroTTSRun.state.inline, w = Zotero.getMainWindow();
  const d = Zotero.ZoteroTTS.diagnostics, waive = Components.utils.waiveXrays;
  const ir = waive(s.reader._internalReader), m = ir._readAloudManager;
  const v = ir._primaryView, doc = v._iframeDocument, rw = v._iframeWindow;
  const wait = ms => Zotero.Promise.delay(ms);
  const diag = async () => JSON.parse(await d.selectionStart()).readers[0].state;
  const engine = async () => JSON.parse(await d.engine()).readers[0];
  const rows = [], undo = [];
  let row;
  function observe(key, capture) {
    const original = m[key], descriptor = Object.getOwnPropertyDescriptor(m,key);
    m[key] = function(...args) {
      if (row && !row.first) capture(...args);
      return Reflect.apply(original,m,args);
    };
    undo.push(() => {
      if (descriptor) Object.defineProperty(m,key,descriptor);
      else delete m[key];
      if (m[key] !== original) throw Error(key);
    });
  }
  function record(method,list,index) {
    row.first = [method,index,list[index]?.text];
    row.nativeIndex = ir._findReadAloudStartIndex(list,row.point);
  }
  function press() {
    const tip = Components.classes['@mozilla.org/text-input-processor;1']
      .createInstance(Components.interfaces.nsITextInputProcessor);
    const event = (key,code,keyCode,shiftKey=false) =>
      new w.KeyboardEvent('',{key,code,keyCode,shiftKey,bubbles:true,cancelable:true});
    if (!tip.beginInputTransactionForTests(w)) throw Error('input');
    const shift = event('Shift','ShiftLeft',16);
    tip.keydown(shift);
    try { return tip.keydown(event(' ','Space',32,true)); }
    finally { tip.keyup(event(' ','Space',32,true)); tip.keyup(shift); tip.endInputTransaction?.(); }
  }
  try {
    w.restore(); w.focus(); s.reader.focus(); rw.focus();
    await wait(350);
    observe('setSegments',(list,i)=>record('setSegments',list,i));
    observe('repositionTo',i=>record('repositionTo',m.segments,i));
    for (let n=0;n<3;n++) {
      const expected = n ? 'Fetch blue ink from the shelf.' : 'Bravo.';
      const p = Array.from(doc.querySelectorAll('p')).find(el=>el.textContent.includes(expected));
      const node = Array.from(p.childNodes).find(t=>t.nodeType===3 && t.data.includes(expected.split(' ')[0]));
      const range = doc.createRange(), start = node.data.indexOf(expected.split(' ')[0]);
      range.setStart(node,start);
      if (n) range.setEnd(p.lastChild,p.lastChild.length);
      else range.setEnd(node,start+1);
      const sel = rw.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
      v._openSelectionPopup(sel);
      const popup = ir.getSelectionPosition(), view = v.getSelectionPosition();
      row = {selected:sel.toString(),active:m.active,paused:m.paused,
        same:!!popup && popup.value===view.value,point:ir._sdt.mapper.sourceToSDTPosition(view)};
      rows.push(row);
      if (!row.same || row.selected!==(n?expected:'B') || (n===1 ? !m.active || !m.paused : m.active))
        throw Error('precondition');
      const before = await diag();
      row.key = press();
      for (let i=0;i<300;i++) {
        if (m.active && m.selectedVoiceID && !m.selectedVoiceID.startsWith('system::')) {
          m.pause(); throw Error('unexpected voice');
        }
        if (row.first && m._controller && m.activeSegment) break;
        await wait(25);
      }
      if (n===2) {
        row.audio = [];
        for (let i=0;i<2;i++) {
          if (i) await wait(500);
          const e = await engine();
          row.audio.push([e.audio?.state,e.session?.playbackTime]);
        }
      }
      if (m.active) m.pause();
      const after = await diag();
      row.counter = [before.epubRemapped,after.epubRemapped];
      row.patched = after.patched;
      row.voice = m.selectedVoiceID;
      row.atPause = m.activeSegment?.text;
      if (!row.patched || row.counter[1]<=row.counter[0] || row.first?.[2]?.trim()!==expected ||
          !m.paused || row.voice!==s.voice || (!n && row.atPause?.trim()!==expected)) throw Error('start');
      if (n===2) {
        row.popupIndex = ir._findReadAloudStartIndex(m.segments,popup);
        row.afterPopup = (await diag()).epubRemapped;
      }
      if (n===1) { ir.toggleReadAloudPopup(false); await wait(500); }
    }
    return JSON.stringify(rows);
  } catch(e) { return JSON.stringify({rows,error:String(e),stack:e.stack?.slice(0,200)}); }
  finally {
    if (m.active && !m.paused) m.pause();
    for (const restore of undo) restore();
    w.minimize();
  }
})()
