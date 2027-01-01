(async () => {
  const {state:s, params:p} = Zotero.ZoteroTTSRun;
  const Z = Zotero, D = Z.ZoteroTTS.diagnostics, w = Z.getMainWindow();
  const name = p.book;
  if (!s.voice || !["terms","inline"].includes(name) || s.items[name]) throw Error("Check baseline or book");
  const path = p.root+"/.tmp/zotero-dev/epub-descriptions/"+name+".epub";
  const item = await Z.Attachments.importFromFile({file:Z.File.pathToFile(path),libraryID:Z.Libraries.userLibraryID,title:name});
  s.items[name] = item.id;
  if (!await Z.SDT.ensure(item.id)) throw Error("No cache");
  const r = await Z.Reader.open(item.id);
  for (let i=0;i<60 && !r._internalReader?._readAloudManager;i++) await Z.Promise.delay(100);
  if (!r._internalReader?._readAloudManager) throw Error("Reader not ready");
  return JSON.stringify({name,id:item.id,selected:w.Zotero_Tabs.selectedID===r.tabID,ready:true});
})()
