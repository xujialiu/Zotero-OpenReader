// Record the imported attachment path before the content replacement.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const item = S.fixture?.itemID ? Zotero.Items.get(S.fixture.itemID) : null;
  if (!item) throw new Error('generated edition A attachment is missing');
  S.fixturePathA = await item.getFilePathAsync();
  return JSON.stringify({ step: '296-record-path', sameAttachment: item.key === S.fixture.key, pathRecorded: !!S.fixturePathA });
})();
