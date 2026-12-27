// Empty READY session only. Keep named values in memory until the audit.
(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const z = Zotero, w = z.getMainWindow(), prefs = Services.prefs;
  const o = {}, check = (b, why) => { if (!b) throw Error(why); };
  try {
    check(!state.positionsCase && [439].includes(params.issue), 'case already active or missing issue');
    const diag = async n => JSON.parse(await z.ZoteroTTS.diagnostics[n]());
    const pause = ms => new Promise(resolve => w.setTimeout(resolve, ms));
    const wait = async (fn, ms = 5800, step = 60) => {
      const until = Date.now()+ms;
      do { const v = await fn(); if (v) return v; await pause(step); } while (Date.now()<until);
      throw Error('wait expired');
    };
    const full = n => 'extensions.zotero.'+(n.startsWith('reader.') ? '' : 'zotero-tts.')+n;
    const read = n => ({ user:prefs.prefHasUserValue(full(n)), value:z.Prefs.get(full(n),true) });
    const get = n => read(n).value;
    const names = [
      'webdav.enabled','webdav.syncPositions','webdav.syncSettings','webdav.autoUploadSettings',
      'webdav.url','webdav.positionFilenameMigrations.zotero-tts-positions.json',
      'webdav.positionFilenameMigrations.xujialiu-positions.json','webdav.machineId','webdav.syncState',
      'webdav.enabledMigrated','webdav.syncPositionsMigrated',
      'zotero-premium.enabled','zotero-standard.enabled','documentReplacementsChanged',
      'readAloud.sameForAllDocuments','readAloud.replacements',
      'system.enabled','compatible.enabled','compatible.model','compatible.baseURL','compatible.voices',
      'cacheAudio','readAloud.prefetchCustom','readAloud.prefetchSentences','readAloud.prefetchRequests',
      'readAloud.defaultVoice','readAloud.globalSpeed','readAloud.speedPercent','readAloud.volume',
      'documentVoiceChanged','reader.readAloudVoices','reader.readAloud.highlightGranularity',
      'documentVoiceMigrated','globalSpeedMigrated','readAloud.memory'
    ];
    const before = Object.fromEntries(names.map(n=>[n,read(n)]));
    const set = (n,v) => {
      check(Object.hasOwn(before,n),'unsaved preference');
      if (get(n)!==v) z.Prefs.set(full(n),v,true);
    };
    const quiet = async () => {
      const p = (await diag('position')).store, a = await diag('positionSync');
      const s = (await diag('settingsSync')).transport, b = (await diag('settingsUpload')).autoUpload;
      return p.queued===0 && p.writing===false && !p.lastError && a.transport.running===false &&
        a.shared.transport.running===false && a.shared.documents.identifying===0 &&
        s.running===false && s.pendingChange===false && b.pending===false;
    };
    const settings = () => Services.wm.getEnumerator('zotero:prefwindow').hasMoreElements();
    const geometry = () => [w.screenX,w.screenY,w.outerWidth,w.outerHeight];
    const errors = () => Array.from(z.getErrors(),String);
    const attachments = async () => Number(await z.DB.valueQueryAsync('SELECT COUNT(*) FROM itemAttachments'));
    const disabled = () => ['zotero-standard','zotero-premium','mimo','azure','cloudflare','openrouter',
      'speechify','fish','fishspeech','local'].every(n=>get(n+'.enabled')===false);
    const gates = () => !z.Users.getCurrentUserID() && disabled() &&
      ['sync.autoSync','sync.storage.enabled','sync.storage.groups.enabled','sync.fulltext.enabled','httpServer.enabled'].every(n=>z.Prefs.get(n)===false) &&
      z.Prefs.get('backup.numBackups')===0 && !prefs.getBoolPref('extensions.update.enabled') &&
      ['webdav.username','webdav.password','compatible.headers','compatible.apiKey'].every(n=>!get(n)) &&
      !get('compatible.officialKey') && get('webdav.autoUploadSettings')===false && get('webdav.syncSettings')===false;
    const a = await diag('positionSync'), p = await diag('position');
    Object.assign(o,{issue:params.issue,settings:settings(),window:w.windowState,readers:z.Reader._readers.length,
      attachments:await attachments(),folder:a.folder,sync:a.enabled,configured:a.configured,quiet:await quiet(),
      rows:p.database.rows,schema:p.database.userVersion,hooks:[p.tabHooks,p.captureHooks],tombstones:a.tombstones,
      volume:before['readAloud.volume'],folderUser:before['webdav.enabled'].user,memorySet:!!get('readAloud.memory'),
      isolated:gates(),errors:errors().length,debug:z.Debug.storing});
    check(gates() && !o.settings && !o.attachments && !o.readers && o.window===2 && o.quiet &&
      !a.folder && !a.enabled && !a.configured && !get('webdav.url') && !get('webdav.enabled') &&
      !get('webdav.syncPositions') && !get('compatible.enabled') && get('system.enabled') &&
      o.volume.value===0 && !o.tombstones && !o.rows && !p.tabHooks && !p.captureHooks &&
      o.schema===(params.issue===486?5:6),'empty READY gate');
    check(p.database.path===PathUtils.join(PathUtils.parent(PathUtils.profileDir),'data','zotero-tts.sqlite'),'unexpected database');
    const dbUse = async fn => {
      const db = new z.DBConnection(p.database.path);
      try { return await fn(db); } finally { await db.closeDatabase(); }
    };
    const tables = () => dbUse(async db => {
      const all = {};
      for (const table of ['positions','deletions','documents','document_positions']) {
        const cols = (await db.queryAsync('PRAGMA table_info('+table+')')).map(c=>c.name);
        const rows = await db.queryAsync('SELECT * FROM '+table+' ORDER BY 1,2');
        all[table] = (rows||[]).map(r=>Object.fromEntries(cols.map(c=>[c,r[c]])));
      }
      return all;
    });
    const base = await tables();
    o.counts = Object.values(base).map(x=>x.length);
    check(o.counts.every(x=>x===0),'nonempty tables');
    const s = state.positionsCase = {issue:params.issue,check,diag,pause,wait,full,read,get,set,before,quiet,settings,
      geometry,errors,attachments,gates,dbUse,tables,base,tab:w.Zotero_Tabs.selectedID,bounds:geometry(),debug:z.Debug.storing,
      oldErrors:errors(),since:Date.now(),files:{},ids:[],calls:[],bad:0,puts:[],events:[],restored:[],hooks:[]};
    s.debugText = async () => String(await z.Debug.get());
    if (!s.debug) z.Debug.setStore(true);
    s.marker='lantern start '+s.since;
    z.debug(s.marker);
    const request=z.HTTP.request;
    const guard=async function(method,url,opts) {
      if (/^https?:/i.test(String(url))) {s.httpBlocked=(s.httpBlocked||0)+1;throw Error('external request denied');}
      return Reflect.apply(request,this,arguments);
    };
    z.HTTP.request=guard;
    check(z.HTTP.request===guard,'HTTP guard');
    s.restoreHTTP=()=>{
      check(z.HTTP.request===guard,'HTTP ownership');
      z.HTTP.request=request;
      check(z.HTTP.request===request,'HTTP restore');
    };
    s.reader = () => z.Reader._readers.find(r=>r.itemID===state.fixture?.itemID);
    s.live = () => Cu.waiveXrays(s.reader()._internalReader._readAloudManager);
    s.engine = async () => (await diag('engine')).readers.find(r=>r.itemID===state.fixture.itemID);
    s.stored = async () => (await diag('position')).readers.find(r=>r.itemID===state.fixture.itemID)?.stored;
    s.suspend = async () => {
      set('webdav.enabled',false); set('webdav.syncPositions',false);
      if(s.release) s.release();
      await wait(quiet);
      const sync = await diag('positionSync');
      check(sync.folder===false && sync.enabled===false,'not suspended');
    };
    await s.suspend();
    const N=z.Notifier, reg=N.registerObserver;
    function watch(obj,types,name){
      const id=Reflect.apply(reg,this,arguments);
      if(name==="zotero-tts-native-audio" && types.includes("api-key")) s.observed=!!id;
      return id;
    }
    N.registerObserver=watch;
    s.finishWatch=()=>{
      check(N.registerObserver===watch,"ownership");
      N.registerObserver=reg;
      check(N.registerObserver===reg,"restore");
      delete s.finishWatch;
    };
    s.bind=()=>{
      const box=Cu.getGlobalForObject(z.ZoteroTTS.startup), original=box.fetch;
      const deny=async()=>{s.bad++;throw Error("blocked");};
      box.fetch=deny;
      s.bound=()=>box.fetch===deny && z.HTTP.request===guard;
      check(s.bound(),"fetch");
      s.drop=()=>{
        check(s.bound(),"ownership");
        box.fetch=original;
        check(box.fetch===original,"restore");
        delete s.drop;
      };
    };
    s.bind();
    o.guarded=s.bound();
    s.drop();
    o.ok=true;
  } catch(e) { o.error=String(e.message).replace(/\/[^ ]+/g,'<path>'); }
  return JSON.stringify(o);
})()
