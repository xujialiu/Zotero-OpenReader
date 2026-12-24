(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  if (Zotero.Prefs.get('zotero-tts.readAloud.skipPdfFigures')) {
    throw new Error('Start the vector baseline with Skip PDF figures off');
  }
  state.items.vector = await Zotero.Attachments.importFromFile({
    file: params.vector,
    libraryID: Zotero.Libraries.userLibraryID,
    title: 'Synthetic vector chart',
  });
  return JSON.stringify({ itemID: state.items.vector.id, key: state.items.vector.key });
})()
