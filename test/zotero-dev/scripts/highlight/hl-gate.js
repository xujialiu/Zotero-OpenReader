(async () => {
  const out = {};
  try {
    const d = Zotero.ZoteroTTS.diagnostics;
    const start = JSON.parse(d.startup());
    const sync = JSON.parse(await d.positionSync());
    const p = Services.prefs, k = 'extensions.zotero.zotero-tts.';
    const root = PathUtils.parent(PathUtils.profileDir);
    Object.assign(out, { version: start.version, steps: start.steps.length,
      okSteps: start.steps.filter(s => s.ok).length, failed: start.failed,
      folder: sync.folder, sync: sync.enabled, idle: !sync.transport.running && !sync.shared.transport.running,
      volume: p.getIntPref(k+'readAloud.volume'), pid: Services.appinfo.processID, zotero: Zotero.version });
    const db = JSON.parse(await d.position());
    out.schema = db.database.userVersion;
    out.sessionDB = db.database.path === PathUtils.join(root,'data','zotero-tts.sqlite');
    const {AddonManager} = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
    const addon = await AddonManager.getAddonByID('zotero-tts@xujialiu.top');
    const url = addon.getResourceURI('content/zotero-tts.js');
    const path = PathUtils.join(PathUtils.profileDir,'extensions',addon.id+'.xpi');
    const inside = url.spec === 'jar:file://'+path+'!/content/zotero-tts.js';
    if (!inside || !addon.isActive || addon.version !== start.version) throw Error('unexpected active bundle');
    const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), x => x.toString(16).padStart(2,'0')).join('');
    out.xpi = await sha(await IOUtils.read(path));
    out.bundle = await sha(await (await fetch(url.spec)).arrayBuffer());
    out.ok = out.sessionDB && out.steps > 0 && !out.failed.length && out.steps === out.okSteps &&
      out.folder === false && out.sync === false && out.idle && out.volume === 0;
  } catch (e) { out.error = String(e.message).replace(/\/[^ ]+/g,'<path>'); }
  return JSON.stringify(out);
})()
