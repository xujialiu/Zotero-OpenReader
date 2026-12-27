(async()=>{
  const {params,state}=Zotero.ZoteroTTSRun,s=state.positionsCase,w=Zotero.getMainWindow(),o={};
  const {wait,check,pause,get,set,diag}=s;
  try {
    check(s.bound() && !get('webdav.enabled') && get('readAloud.volume')===0,'offline');
    const model='fish-audio/s3-pro:free', refs=['a','b'].map(c=>c.repeat(32));
    const ids=refs.map(x=>'openrouter::'+model+'#'+x);
    const router='https://openrouter.ai/api/v1',fish='https://api.fish.audio';
    const hits=s.hits={}, inc=n=>hits[n]=(hits[n]||0)+1;
    const json=data=>({ok:true,status:200,json:async()=>data});
    const audio=()=>{
      const count=16000*4,a=new Uint8Array(44+count*2),v=new DataView(a.buffer);
      for(const [at,str] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
        for(let i=0;i<str.length;i++)a[at+i]=str.charCodeAt(i);
      for(const [at,n] of [[4,a.length-8],[16,16],[24,16000],[28,32000],[40,2*count]])v.setUint32(at,n,true);
      for(const [at,n] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(at,n,true);
      return a;
    };
    s.reply=async(input,opts={})=>{
      const url=String(input),method=opts.method||'GET';
      if(method==='GET'){
        if(url===router+'/audio/speech/models'){
          inc('models');
          return json({data:[{id:model,output_modalities:[{type:'speech',languages:['en'],supported_parameters:{
            voice:{values:[refs[1]]},response_format:{values:['wav']}}}]}]});
        }
        if(url===router+'/models?output_modalities=speech'){
          inc('pricing');return json({data:[{id:model,pricing:{prompt:'0'}}]});
        }
        if(url===router+'/key'){inc('routerCheck');return json({data:{label:'Rehearsal'}});}
        if(url===fish+'/compat/v1/models'){
          inc('fishModels');return json({data:[{id:'fish-audio/s2.1-pro-free',
            architecture:{modality:'text->speech'},pricing:{prompt:'0'}}]});
        }
        if(url.startsWith(fish+'/model?self=true&')){
          inc(url.endsWith('page_size=1')?'fishCheck':'library');
          return json({total:1,items:[{_id:refs[0],title:'Rill',languages:['en'],type:'tts',state:'trained'}]});
        }
        if(url.startsWith(fish+'/model?author_id=')){inc('official');return json({total:0,items:[]});}
      }
      if(method==='POST' && url===router+'/audio/speech'){
        const b=JSON.parse(opts.body),i=refs.indexOf(b.voice);
        check(i>=0 && b.model===model && b.response_format==='wav','speech');
        s.calls.push({i,text:b.input});
        inc(i?'public':'personal');
        return new w.Response(new w.Blob([audio()],{type:'audio/wav'}));
      }
      if(method==='POST' && url===fish+'/v1/tts/stream/with-timestamp'){
        inc('fishProbe');
        const audio_base64=w.btoa(Array.from(audio(),x=>String.fromCharCode(x)).join(''));
        return {ok:true,status:200,text:async()=>'data: '+JSON.stringify({audio_base64})+'\n'};
      }
      throw Error('unhandled');
    };
    s.dummy=()=>w.crypto.randomUUID();
    set('system.enabled',false);set('cacheAudio',false);
    set('readAloud.prefetchCustom',true);set('readAloud.prefetchSentences',3);set('readAloud.prefetchRequests',1);
    for(const p of ['fish','openrouter']){
      set(p+'.apiKey',s.dummy());set(p+'.includeOwn',true);
      set(p+'.includeOfficial',false);set(p+'.includeManual',false);
    }
    set('openrouter.model',model);set('openrouter.enabled',true);
    s.safe=()=>s.bound() && !s.bad && !s.httpBlocked && !get('webdav.enabled') && get('readAloud.volume')===0;
    s.player=async()=> {
      const rows=(await diag('players')).before;
      return s.fixtures.map(f=>{
        const p=rows.find(r=>r.itemID===f.item);
        return [p?.popupOpen,p?.active,p?.paused,f.m?.selectedVoiceID===f.id];
      });
    };
    w.restore();await pause(350);
    for(let i=0;i<2;i++){
      o.stage='import '+i;
      const title='Lantern '+(i?'Brook':'Arch')+' '+s.since;
      const file=PathUtils.join(params.fixturesDir,'fixture-'+(i?'b':'a')+'.pdf');
      const it=await Zotero.Attachments.importFromFile({file,libraryID:Zotero.Libraries.userLibraryID,title});
      const item=typeof it==='number'?Zotero.Items.get(it):it;
      const f={item:item.id,key:item.key,lib:item.libraryID,title,id:ids[i]};
      s.fixtures.push(f);
      const n='documentVoices.user/'+item.key;
      s.before[n]=s.read(n);check(!s.before[n].user,'voice record');
      o.stage='reader '+i;
      Zotero.Reader.open(item.id).catch(()=>{o.openError=true});
      const r=f.r=await wait(()=>Zotero.Reader._readers.find(x=>x.itemID===item.id),6000);
      await wait(()=>r._internalReader?._readAloudManager,6800);
      const m=f.m=Cu.waiveXrays(r._internalReader._readAloudManager);
      await r._internalReader._loadSDT();
      o.stage='catalog '+i;
      const iface=m._options.remoteInterface;
      check(iface.__zoteroTTSInstance && !r._internalReader._state.loggedIn,'interface');
      const catalog=JSON.parse(JSON.stringify((await iface.getVoices()).voices));
      const listed=Object.values(catalog).flatMap(rows=>rows.flatMap(row=>Object.keys(row.voices)));
      check(o.listed=ids.every(id=>listed.includes(id)) && hits.library && hits.models>0,'catalog');
      const voice={id:f.id,lang:'en'};
      set('readAloud.defaultVoice',JSON.stringify(voice));
      set(n,JSON.stringify({voice}));set('readAloud.memory',JSON.stringify({voice}));
      check(s.safe() && w.Zotero_Tabs.selectedID===r.tabID,'popup gate');
      o.stage='popup '+i;
      r._iframeWindow.document.notifyUserGestureActivation();
      r._internalReader.toggleReadAloudPopup(true);
      await wait(()=>m.active && m.selectedVoiceID);
      if(!m.paused)m.togglePaused();
      check(m.selectedVoiceID.includes('::'),'unexpected tier');
      if(m.selectedVoiceID!==f.id)m.selectVoice(f.id);
      await wait(()=>m.paused && m.selectedVoiceID===f.id);
      f.engine=async()=>(await diag('engine')).readers.find(x=>x.itemID===f.item);
      if(!i){
        o.stage='clock';
        r._iframeWindow.document.notifyUserGestureActivation();m.togglePaused();
        const sample=async()=>{const e=await f.engine();return [e.audio?.state,e.session?.playbackTime]};
        await wait(async()=> (await sample())[1]>0);
        o.first=await sample();await pause(510);o.last=await sample();
        if(!m.paused)m.togglePaused();
        check(o.last[0]==='running' && o.last[1]>o.first[1],'clock');
      }
    }
    await pause(350);
    o.players=await s.player();
    o.ok=s.safe() && !get('fish.enabled') && o.players.flat().every(Boolean);
  }catch(e){o.failure=e.name;o.line=e.lineNumber;}
  o.hits=s.hits;o.bad=s.bad;o.http=s.httpBlocked||0;
  return JSON.stringify(o);
})()
