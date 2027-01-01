(async () => {
  const {state:s, params:p} = Zotero.ZoteroTTSRun;
  const Z = Zotero, D = Z.ZoteroTTS.diagnostics, w = Z.getMainWindow();
  const keys = s.log.flatMap(line=>line.match(/document named on open: 1\/([A-Z0-9]{8})/)?.slice(1) ?? []);
  const ids = Object.values(s.items);
  if (!ids.length || new Set(keys).size!==ids.length || ids.some(id=>Z.Items.get(id)) ||
      Z.Reader._readers.length || JSON.parse(await D.positionSync()).folder) throw Error("Verify disposable fixture keys");
  const db = new Z.DBConnection("zotero-tts");
  const tables = ["positions","documents","document_positions","deletions"];
  const counts = async () => Promise.all(tables.map(t=>db.valueQueryAsync("SELECT count(*) FROM "+t)));
  try {
    const before = await counts();
    await db.executeTransaction(async () => {
      for (const key of new Set(keys)) {
        await db.queryAsync("DELETE FROM document_positions WHERE documentId IN (SELECT documentId FROM documents WHERE libraryID=1 AND key=?)",[key]);
        for (const t of ["documents","deletions"]) await db.queryAsync("DELETE FROM "+t+" WHERE libraryID=1 AND key=?",[key]);
      }
    });
    return JSON.stringify({keys,tables,before,after:await counts()});
  } finally { await db.closeDatabase(); }
})()
