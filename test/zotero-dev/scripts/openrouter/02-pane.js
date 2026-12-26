(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const s = state.or411, w = s.settings(), d = w.document;
  if (s.read('openrouter.apiKey')[0] || s.read('openrouter.enabled')[0]) throw Error('Unexpected configuration');
  try {
    await w.Zotero_Preferences.navigateToPane('zotero-tts-pane');
    const get = name => d.getElementById('ztts-' + name + '-openrouter');
    for (let n=0; n<50 && !get('provider'); n++) await Zotero.Promise.delay(100);
    await Zotero.Promise.delay(800);
    const group = get('provider'), fields = group.querySelectorAll('input');
    const help = group.querySelector('.ztts-help'), test = get('test');
    const result = () => get('test-result').textContent || get('test-result').value;
    const out = {fields:fields.length, masked:w.getComputedStyle(fields[0]).webkitTextSecurity,
      help:help.getAttribute('help'), icon:help.value, enable:get('enable').label, test:test.label};
    test.click();
    await Zotero.Promise.delay(500);
    return JSON.stringify({...out,result:result(),off:!s.read('openrouter.enabled')[0],
      notice:[...d.querySelectorAll('#ztts-notice[open] div')].map(x=>x.textContent)});
  } finally {
    d.querySelector('#ztts-notice[open]')?.close();
    w.close();
  }
})()
