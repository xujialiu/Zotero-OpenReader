// Wait for the scheduled retry after the five-second edit, then verify the
// remote speed and exact loopback GET/PUT trace without another user trigger.
(async () => {
  const admin = new URL(S.loopbackFixture.url).origin;
  const S = Zotero.ZoteroTTSRun.state;
  const failure = S.settings292Failure;
  const name = 'zotero-tts-shared-settings.json';
  if (!failure) throw new Error('the failed-GET/edit checkpoint is missing');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const deadline = failure.editAt + 80000;
  const getStats = async () => await (await fetch(admin + '/__stats', { cache: 'no-store', redirect: 'error' })).json();
  let sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  let stats = await getStats();
  let retryGet = null, retryPut = null;
  while (Date.now() < deadline) {
    sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    stats = await getStats();
    const appRequests = stats.requests.filter((row) => row.name === name && row.startedAt >= failure.failedGetAt);
    retryGet = appRequests.find((row) => row.method === 'GET' && row.status === 200 && row.startedAt >= failure.editAt) ?? null;
    retryPut = appRequests.find((row) => row.method === 'PUT' && row.startedAt >= failure.editAt) ?? null;
    if (retryGet && retryPut && !sync.transport?.running && sync.transport?.lastOutcome === 'ok') break;
    await sleep(500);
  }
  // Snapshot the automatic request trace before the separate read-back GET.
  stats = await getStats();
  const requestTrace = stats.requests.filter((row) => row.name === name && row.startedAt >= failure.failedGetAt)
    .map((row) => ({ id: row.id, method: row.method, status: row.status, bytes: row.bytes ?? null, at: row.startedAt }));
  const autoGets = requestTrace.filter((row) => row.method === 'GET' && row.status === 200 && row.at >= failure.editAt);
  const autoPuts = requestTrace.filter((row) => row.method === 'PUT' && row.at >= failure.editAt);
  const shared = JSON.parse(await Zotero.ZoteroTTS.diagnostics.sharedSettings());
  const speed = shared.items?.find((item) => item.key === 'readAloud.speedPercent') ?? null;
  const localStampState = Services.prefs.prefHasUserValue('extensions.zotero.zotero-tts.webdav.syncState')
    ? JSON.parse(Services.prefs.getStringPref('extensions.zotero.zotero-tts.webdav.syncState'))
    : null;
  const localStamp = localStampState?.stamps?.['readAloud.speedPercent'] ?? null;
  const machine = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync()).machine;
  const deltaFromFailure = autoGets[0] ? autoGets[0].at - failure.failedGetAt : null;
  const deltaFromEdit = autoGets[0] ? autoGets[0].at - failure.editAt : null;
  const result = {
    step: '292-automatic-retry',
    failedGetStatus503: requestTrace.some((row) => row.method === 'GET' && row.status === 503),
    errorDelayEditMs: failure.editAt - failure.errorObservedAt,
    retryGetCountAfterEdit: autoGets.length,
    retryPutCountAfterEdit: autoPuts.length,
    deltaFromFailureMs: deltaFromFailure,
    deltaFromEditMs: deltaFromEdit,
    lastTrigger: sync.transport?.lastTrigger,
    lastOutcome: sync.transport?.lastOutcome,
    pendingChange: sync.transport?.pendingChange,
    localSpeedPercent: Services.prefs.getIntPref('extensions.zotero.zotero-tts.readAloud.speedPercent'),
    localSpeedStamp: localStamp,
    remoteSpeed: speed?.value ?? null,
    remoteSpeedTs: speed?.ts ?? null,
    remoteByThisMachine: speed?.by === machine,
    automaticTrace: requestTrace,
  };
  result.pass = result.failedGetStatus503 && result.errorDelayEditMs >= 4800 && result.errorDelayEditMs <= 6500
    && result.retryGetCountAfterEdit === 1 && result.retryPutCountAfterEdit === 1
    && result.deltaFromFailureMs >= 58000 && result.deltaFromFailureMs <= 75000
    && result.localSpeedPercent === 125 && result.remoteSpeed === 125
    && result.remoteSpeedTs === localStamp && result.remoteByThisMachine
    && result.lastOutcome === 'ok' && result.pendingChange === false;
  return JSON.stringify(result);
})();
