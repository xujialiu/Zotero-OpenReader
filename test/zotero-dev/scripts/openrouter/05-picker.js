(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const s = state.or411, d = s.frame(), all = sel => [...d.querySelectorAll(sel)];
  const saved = () => s.read(s.doc)[0] === s.before;
  s.pick('locale');
  d.querySelector('.option[data-value="mul"]').click();
  await s.wait(async () => (await s.player()).state.locale === 'mul');
  await Zotero.Promise.delay(600);
  const a = (await s.player()).state;
  if (!a.chooseVoice || a.active || a.voices.length < 2) throw Error('Expected idle multilingual draft');
  s.pick('voice');
  const groups = all('.model-toggle');
  const out = {locale:a.locale,count:a.voices.length,groups:groups.length,
    collapsed:groups.filter(x=>x.getAttribute('aria-expanded')==='false').length,
    prices:groups.filter(x=>x.parentNode.querySelector('.model-price')?.dataset.model===x.dataset.model).length,
    initialRows:all('.option').length,unchanged:[saved()]};
  const input = d.querySelector('.picker-popover input');
  function search(value) {
    input.value = value;
    input.dispatchEvent(new d.defaultView.Event('input',{bubbles:true}));
    out.unchanged.push(saved());
    return all('.option');
  }
  out.model = groups[0].dataset.model;
  const rows = search(out.model);
  out.modelHits = rows.length;
  out.models = all('.model-toggle').map(x=>x.dataset.model);
  out.speaker = rows[0].textContent;
  out.expected = rows[0].dataset.value;
  const matches = search(out.speaker);
  out.voiceHits = matches.length;
  out.labels = [...new Set(matches.map(x=>x.textContent))].slice(0,5);
  if (!out.unchanged.every(Boolean) || !out.expected.startsWith('openrouter::'+out.model+'#')) throw Error('Unexpected draft or scope');
  matches.find(x=>x.dataset.value===out.expected).click();
  await s.wait(async () => (await s.player()).state.voice===out.expected);
  await Zotero.Promise.delay(600);
  const p = await s.player(), m = Zotero.Reader._readers[0]._internalReader._readAloudManager;
  return JSON.stringify({...out,record:JSON.parse(s.read(s.doc)[0]),player:p.state.voice,
    manager:m.selectedVoiceID,button:d.querySelector('[data-pick=voice]').title,
    active:m.active,paused:m.paused,playing:p.state.playing,error:p.actionError});
})()
