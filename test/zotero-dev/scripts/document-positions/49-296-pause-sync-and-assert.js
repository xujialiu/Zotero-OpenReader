// After a real paused read, verify the isolated Positions File carries the
// expected content identity and quote. B/restart passes also require A to
// retain its original quote.
(async () => {
  const p = Zotero.ZoteroTTSRun.params;
  const S = Zotero.ZoteroTTSRun.state;
  const host = Zotero.getMainWindow();
  if (host?.minimize) host.minimize(); else if (host) host.windowState = host.STATE_MINIMIZED;
  await new Promise((resolve) => setTimeout(resolve, 500));
  const deadline = Date.now() + 23000;
  let sync = null;
  while (Date.now() < deadline) {
    sync = JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
    const itemCount = sync.shared?.documents?.items ?? 0;
    if (sync.shared?.transport?.running === false && itemCount >= (p.requireBoth ? 2 : 1)
      && sync.shared?.transport?.lastTrigger === 'pause') break;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  sync ??= JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
  const base = String(S.loopbackFixture?.url || '');
  const bytes = new TextEncoder().encode(`${S.loopbackFixture?.username || ''}:${S.loopbackFixture?.password || ''}`);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const auth = 'Basic ' + btoa(binary);
  const response = await fetch(base.replace(/\/+$/, '') + '/openreader-positions.json', {
    method: 'GET', headers: { Authorization: auth }, cache: 'no-store', redirect: 'error',
  });
  if (response.status !== 200) throw new Error(`shared file GET returned ${response.status}`);
  const file = JSON.parse(await response.text());
  const items = Array.isArray(file.items) ? file.items : [];
  const own = items.find((item) => item.id === p.expectedDocumentId) ?? null;
  const prior = p.requireBoth ? items.find((item) => item.id === p.otherDocumentId) ?? null : null;
  const spoken = Array.isArray(S.spoken) ? S.spoken : [];
  if (!own || own.format !== 'epub' || !spoken.includes(own.anchor?.exact)) throw new Error('captured quote is not stored under the current edition id');
  if (p.requireBoth && (!prior || prior.anchor?.exact !== S.editionA?.anchorExact)) throw new Error('edition A quote did not survive the replacement/restart');
  if (!p.requireBoth && items.some((item) => item.id === p.otherDocumentId)) throw new Error('unopened edition B was already present');
  if (!S.editionA && p.edition === 'A') S.editionA = { id: own.id, anchorExact: own.anchor.exact, stamp: own.stamp };
  if (p.edition === 'B') S.editionB = { id: own.id, anchorExact: own.anchor.exact, stamp: own.stamp };
  return JSON.stringify({
    step: '296-pause-sync',
    edition: p.edition,
    documentId: own.id,
    format: own.format,
    quote: own.anchor.exact,
    stamp: own.stamp,
    sharedSync: { lastTrigger: sync.shared.transport.lastTrigger, lastOutcome: sync.shared.transport.lastOutcome, uploaded: sync.shared.transport.uploaded },
    itemCount: items.length,
    editionA: prior ? { id: prior.id, quote: prior.anchor?.exact, stamp: prior.stamp } : null,
    fileStatus: response.status,
  });
})();
