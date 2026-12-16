// #306 item 3, second half: reuse the open pane, read the voice-browser tier
// column, and prove alloy is offered under OpenAI Compatible (one listed
// voice), with no standalone OpenAI tier in that column. No sample, request
// or default pick is made.
(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const params = Zotero.ZoteroTTSRun.params;
  const state = Zotero.ZoteroTTSRun.state;
  const win = Services.wm.getMostRecentWindow('zotero:pref');
  if (!win) throw new Error('settings pane from the pane script is missing');
  await win.Zotero_Preferences.navigateToPane('zotero-tts-pane');
  const doc = win.document;
  for(let i=0;i<50&&!doc.getElementById('ztts-provider-compatible');i++) await sleep(100);
  state.compatible306PaneWindow=win;
  if (!doc.getElementById('ztts-provider-compatible')) throw new Error('OpenReader pane missing');
  let statusLine = '';
  for (let i = 0; i < 60; i++) {
    statusLine = doc.getElementById('ztts-voices-status')?.textContent || '';
    if (!/listing voices/i.test(statusLine) && statusLine) break;
    await sleep(100);
  }
  if (/listing voices/i.test(statusLine)) throw new Error('voice browser still listing');
  const tiersColumn = doc.getElementById('ztts-voices-tiers');
  const tierButtons = Array.from(tiersColumn?.querySelectorAll('button') || []).map(button => (button.textContent || '').trim());
  const compatibleButton = tierButtons.find(label => /^OpenAI Compatible \(/.test(label));
  const openaiButton = tierButtons.find(label => /^OpenAI \(/.test(label));
  if (!compatibleButton) throw new Error('OpenAI Compatible tier is not listed');
  if (openaiButton) throw new Error('standalone OpenAI tier is present: ' + JSON.stringify(tierButtons));
  const compatibleEntry = Array.from(tiersColumn.querySelectorAll('button')).find(button => /^OpenAI Compatible \(/.test(button.textContent || ''));
  compatibleEntry.click();
  let locales = null;
  for (let i = 0; i < 40; i++) {
    const buttons = Array.from(doc.getElementById('ztts-voices-locales')?.querySelectorAll('button') || []);
    if (buttons.length) { locales = buttons.map(button => (button.textContent || '').trim()); break; }
    await sleep(100);
  }
  if (!locales) throw new Error('Compatible locales did not render');
  const localeEntry = Array.from(doc.getElementById('ztts-voices-locales').querySelectorAll('button'))[0];
  localeEntry.click();
  let rows = null;
  for (let i = 0; i < 40; i++) {
    const list = Array.from(doc.getElementById('ztts-voices-list')?.children || []);
    if (list.length) { rows = list; break; }
    await sleep(100);
  }
  if (!rows) throw new Error('Compatible voices did not render');
  const compatibleRows = rows.map((row, index) => {
    const buttons = Array.from(row.querySelectorAll('button'));
    return { index, play: buttons[0]?.textContent || null, heart: buttons[1]?.textContent || null, label: buttons[2]?.textContent?.trim() || null, title: buttons[2]?.getAttribute('title') || null };
  });
  const alloyRows = compatibleRows.filter(entry => /alloy/i.test(entry.label || ''));
  if (!alloyRows.length) throw new Error('alloy is not listed under the Compatible browser');
  return JSON.stringify({compatibleButton,alloy:alloyRows.length,
    mimo:!!doc.getElementById('ztts-provider-mimo'),
    standalone:!!doc.querySelector('#ztts-provider-openai-official,#ztts-provider-openai'),
    address:doc.getElementById('ztts-compatible-address').value==='https://api.openai.com',
    requests:state.requests});
})()
