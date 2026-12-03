// List selected macOS System voice identifiers only. This is local inventory,
// not a sample or a provider/account request.
(async () => {
  const diag = JSON.parse(await Zotero.ZoteroTTS.diagnostics.systemProvider());
  const wanted = ['Daniel', 'Moira', 'Samantha'];
  const found = {};
  for (const name of wanted) {
    for (let i = 0; i < (diag.voices ?? []).length; i++) {
      const voice = diag.voices[i];
      if (new RegExp('\\.' + name + '$', 'i').test(voice.id)) {
        found[name] = { id: 'system::' + voice.id, name: voice.name };
        break;
      }
    }
  }
  return JSON.stringify({ enabled: diag.enabled, platform: diag.platform, count: diag.voices?.length ?? 0, found });
})();
