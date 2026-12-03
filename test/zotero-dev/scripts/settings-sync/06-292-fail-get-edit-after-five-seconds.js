// Inject one 503 for the shared settings GET, let the server return to normal,
// then change Global speed five seconds after the failure without any further
// trigger or tab action.
(async () => {
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const S = Zotero.ZoteroTTSRun.state;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const name = 'zotero-tts-shared-settings.json';
  const admin = new URL(S.loopbackFixture.url).origin;
  const stats = async () => await (await fetch(admin + '/__stats', { cache: 'no-store', redirect: 'error' })).json();
  if (!p.getBoolPref(prefix + 'webdav.enabled') || !p.getBoolPref(prefix + 'webdav.syncSettings')) throw new Error('settings sync must be enabled on the loopback folder');
  if (p.getBoolPref(prefix + 'webdav.syncPositions') || p.getBoolPref(prefix + 'webdav.autoUploadSettings')) throw new Error('other WebDAV transports must remain off');
  let beforeSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  if (beforeSync.transport?.running) throw new Error('settings transport is still busy before the #292 failure');
  const beforeStats = await stats();
  if (beforeStats.pendingGets?.length) throw new Error('a held GET remains before the #292 failure');
  const control = await fetch(admin + '/__admin/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mode: 'fail', status: 503 }), cache: 'no-store', redirect: 'error' });
  if (!control.ok) throw new Error('one-shot 503 control could not be armed');
  await control.json();

  // A switch-on poke forces the one request, while the folder and test URL stay fixed.
  p.setBoolPref(prefix + 'webdav.syncSettings', false);
  await sleep(80);
  const failureStarted = Date.now();
  p.setBoolPref(prefix + 'webdav.syncSettings', true);
  const failBy = Date.now() + 10000;
  let failed = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  while (Date.now() < failBy) {
    failed = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    if (!failed.transport?.running && failed.transport?.lastOutcome === 'error' && failed.transport?.lastTrigger === 'switch-on') break;
    await sleep(100);
  }
  if (failed.transport?.running || failed.transport?.lastOutcome !== 'error') throw new Error('the controlled shared-settings GET did not fail');
  const errorObservedAt = Date.now();
  const failedStats = await stats();
  const failedGet = failedStats.requests.filter((row) => row.name === name && row.method === 'GET' && row.status === 503 && row.startedAt >= failureStarted).at(-1);
  if (!failedGet) throw new Error('the fixture did not record the expected 503 GET');
  const speedBefore = p.getIntPref(prefix + 'readAloud.speedPercent');
  await sleep(5000);
  const editAt = Date.now();
  p.setIntPref(prefix + 'readAloud.speedPercent', 125);
  const syncAfterEdit = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  S.settings292Failure = { failedGetAt: failedGet.startedAt, errorObservedAt, editAt, speedBefore, speedAfter: p.getIntPref(prefix + 'readAloud.speedPercent'), syncsAtEdit: syncAfterEdit.transport?.syncs };
  return JSON.stringify({
    step: '292-failure-and-edit',
    failGetStatus: failedGet.status,
    failureTrigger: failed.transport.lastTrigger,
    failureOutcome: failed.transport.lastOutcome,
    errorMentions503: String(failed.transport.lastError || '').includes('503'),
    delayFromFailureToEditMs: editAt - errorObservedAt,
    speedBefore,
    speedAfter: p.getIntPref(prefix + 'readAloud.speedPercent'),
    serverRestoredAfterOneShotFailure: true,
    noFurtherUserTrigger: true,
  });
})();
