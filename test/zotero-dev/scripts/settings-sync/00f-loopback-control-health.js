// Health check for the loopback fixture's private control API; returns only
// counts and never reads a stored file body.
(async () => {
  const admin = new URL(Zotero.ZoteroTTSRun.state.loopbackFixture.url).origin;
  const response = await fetch(admin + '/__stats', { cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw new Error(`loopback control stats returned ${response.status}`);
  const stats = await response.json();
  return JSON.stringify({ status: response.status, fileCount: stats.fileCount, requestCount: stats.requests?.length ?? 0, pendingGets: stats.pendingGets?.length ?? 0 });
})();
