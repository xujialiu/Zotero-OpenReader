(() => {
  const run = Zotero.ZoteroTTSRun;
  const baseline = run.state.issue285;
  const prefs = Services.prefs;
  const prefix = 'extensions.zotero.zotero-tts.';
  const host = Zotero.getMainWindow();
  const diagnostics = Zotero.ZoteroTTS.diagnostics;
  const waive = value => value && Components.utils.waiveXrays(value);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const parse = async name => JSON.parse(await diagnostics[name]());
  const same = (a, b) => a && b && Math.abs(a.y - b.y) <= 1 && Math.abs(a.x - b.x) <= 1 &&
    a.section === b.section && a.page === b.page;
  const moved = (a, b) => !!(a && b && (Math.abs(a.y - b.y) > 4 || Math.abs(a.x - b.x) > 4 || a.section !== b.section));
  const findReader = id => Array.from(Zotero.Reader._readers).find(reader => reader.itemID === id);

  function insist(value, message) {
    if (!value) throw new Error(message);
  }

  async function until(read, test, ms = 1800, step = 100) {
    const end = Date.now() + ms;
    let value;
    do {
      value = await read();
      if (test(value)) return value;
      await sleep(step);
    } while (Date.now() < end);
    return value;
  }

  function pref(name) {
    const type = prefs.getPrefType(name);
    let value = null;
    if (type === 32) value = prefs.getStringPref(name);
    if (type === 64) value = prefs.getIntPref(name);
    if (type === 128) value = prefs.getBoolPref(name);
    return { type, user: prefs.prefHasUserValue(name), value };
  }

  function restore(name, saved) {
    if (JSON.stringify(pref(name)) === JSON.stringify(saved)) return;
    if (!saved.user) prefs.clearUserPref(name);
    else if (saved.type === 32) prefs.setStringPref(name, saved.value);
    else if (saved.type === 64) prefs.setIntPref(name, saved.value);
    else if (saved.type === 128) prefs.setBoolPref(name, saved.value);
  }

  function key(key, code, keyCode, shift = false) {
    const tip = Components.classes['@mozilla.org/text-input-processor;1']
      .createInstance(Components.interfaces.nsITextInputProcessor);
    insist(tip.beginInputTransactionForTests(host), 'trusted key transaction did not start');
    const event = (key, code, keyCode, shiftKey = false) => new host.KeyboardEvent('', { key, code, keyCode, shiftKey });
    if (shift) tip.keydown(event('Shift', 'ShiftLeft', 16));
    const down = tip.keydown(event(key, code, keyCode, shift));
    tip.keyup(event(key, code, keyCode, shift));
    if (shift) tip.keyup(event('Shift', 'ShiftLeft', 16));
    return down;
  }

  function use(reader) {
    const internal = waive(reader._internalReader);
    const manager = () => internal._readAloudManager;
    const view = primary => waive(primary ? internal._activePrimaryView : internal._activeSecondaryView);
    const index = () => Array.from(Zotero.Reader._readers).indexOf(reader);
    const doc = () => {
      for (const frame of reader._iframeWindow.document.querySelectorAll('iframe')) {
        try {
          if (frame.contentDocument?.querySelector('.mode')) return frame.contentDocument;
        } catch {}
      }
      return null;
    };

    function metric(primary) {
      const v = view(primary);
      if (!v) return null;
      const w = waive(v._iframeWindow ?? v.iframeWindow);
      const pdf = w?.document?.getElementById('viewerContainer');
      if (!w?.document?.documentElement) return null;
      if (pdf) {
        const viewer = w.PDFViewerApplication?.pdfViewer;
        return { kind: 'pdf', page: viewer?.currentPageNumber ?? null, pages: viewer?.pagesCount ?? null,
          x: pdf.scrollLeft, y: pdf.scrollTop, max: pdf.scrollHeight - pdf.clientHeight, h: pdf.clientHeight };
      }
      const element = w.document.scrollingElement ?? w.document.documentElement;
      const stats = primary ? internal._state.primaryViewStats : internal._state.secondaryViewStats;
      const flow = v.flow;
      if (v.flowMode === 'paginated' && flow) {
        const sections = w.document.querySelector('.sections');
        return { kind: 'paginated', page: stats?.pageIndex ?? null, section: flow.currentSectionIndex ?? null,
          x: flow._offsetLeft ?? 0, y: flow._offsetTop ?? 0,
          max: sections ? sections.scrollWidth - sections.offsetWidth : null,
          h: w.innerHeight, w: w.innerWidth, spread: flow._spreadWidth,
          renderedLeft: sections?.getBoundingClientRect().left ?? null };
      }
      const readingMode = v === waive(internal._primarySDTView) || v === waive(internal._secondarySDTView);
      return { kind: readingMode ? 'reading-mode' : (v.flowMode ?? 'snapshot'),
        page: readingMode ? v.getVisibleBlockIndex?.() ?? null : stats?.pageIndex ?? null,
        x: w.scrollX, y: w.scrollY, max: element.scrollHeight - element.clientHeight, h: element.clientHeight };
    }

    function segment() {
      const seg = manager().activeSegment;
      return seg ? { text: String(seg.text ?? '').slice(0, 105),
        page: Number.isInteger(seg.sourcePosition?.pageIndex) ? seg.sourcePosition.pageIndex + 1 : null } : null;
    }

    function measures() {
      return { at: Date.now(), primary: metric(true), secondary: metric(false) };
    }

    async function read() {
      const e = (await parse('engine')).readers.find(row => row.itemID === reader.itemID);
      const player = (await parse('pluginPlayer')).readers[index()]?.state;
      const button = doc()?.querySelector('.mode');
      const row = (await parse('autoScroll'))[index()];
      const s = e?.session;
      return { ...measures(), split: internal.splitType ?? null,
        mode: player?.followMode ?? null, label: button?.textContent.trim() ?? null,
        aria: button?.getAttribute('aria-pressed') ?? null, title: button?.title ?? null,
        active: !!manager().active, paused: !!manager().paused,
        idx: s?.currentIndex ?? null, pos: s?.position ?? null, audio: e?.audio?.state ?? null,
        playing: s?.playing ?? false, time: s?.playbackTime ?? null, listened: s?.listeningTime ?? null,
        voice: manager().selectedVoiceID ?? null, segment: segment(),
        diagnostic: row ? { kind: row.kind, patched: row.patched, following: row.following, reason: row.reason, last: row.last } : null };
    }

    function focus(primary) {
      internal.focusView(primary);
    }

    function press(primary, name) {
      const keys = {
        start: [' ', 'Space', 32, true],
        locate: ['R', 'KeyR', 82, true],
        toggle: ['M', 'KeyM', 77, true],
        return: ['Enter', 'Enter', 13, true],
        down: ['PageDown', 'PageDown', 34],
        up: ['PageUp', 'PageUp', 33],
        right: ['ArrowRight', 'ArrowRight', 39],
      };
      focus(primary);
      return key(...keys[name]);
    }

    function click(selector) {
      const button = doc()?.querySelector(selector);
      insist(button && !button.disabled, 'Player control unavailable: ' + selector);
      button.click();
    }

    async function floating() {
      if (doc()?.querySelector('[data-navigate="nextParagraph"]')) return;
      const name = prefix + 'readAloud.playerLayout';
      baseline.playerLayoutBefore ??= pref(name);
      click('.layout-menu');
      const button = await until(() => Array.from(doc()?.querySelectorAll('.layout-option') ?? [])
        .find(option => option.textContent.trim() === 'Floating panel'), Boolean);
      insist(button, 'Floating panel option missing');
      button.click();
      insist(await until(() => doc()?.querySelector('[data-navigate="nextParagraph"]'), Boolean, 3500), 'Floating Player did not render');
    }

    async function present() {
      if (host.windowState === 2) host.restore();
      host.focus();
      const state = await until(() => host.windowState, value => value !== 2, 4400);
      insist(state !== 2, 'Zotero window did not restore for rendered input');
      baseline.geometryState ??= state;
      host.Zotero_Tabs.select(reader.tabID);
      await sleep(350);
    }

    async function split(orientation) {
      if (orientation === 'vertical') internal.toggleVerticalSplit(true);
      else if (orientation === 'horizontal') internal.toggleHorizontalSplit(true);
      else internal.disableSplitView();
      const ready = await until(() => measures(),
        m => m.primary?.h > 0 && (orientation ? m.secondary?.h > 0 : !m.secondary), 8500);
      insist(ready.primary?.h > 0 && (orientation ? !!ready.secondary : !ready.secondary), 'split geometry did not initialize');
      await sleep(500);
    }

    async function settle(minimum = 575) {
      await sleep(minimum);
      let prior = measures();
      for (let stable = 0, i = 0; i < 12 && stable < 2; i++) {
        await sleep(100);
        const next = measures();
        stable = same(prior.primary, next.primary) &&
          (!prior.secondary && !next.secondary || same(prior.secondary, next.secondary)) ? stable + 1 : 0;
        prior = next;
      }
      return read();
    }

    function place(primary, fraction) {
      const v = view(primary);
      const w = waive(v?._iframeWindow ?? v?.iframeWindow);
      const pdf = w?.document.getElementById('viewerContainer');
      const m = metric(primary);
      insist(m?.kind !== 'paginated' && m?.max > 0, 'no vertical range for controlled placement');
      if (pdf) pdf.scrollTop = Math.round(m.max * fraction);
      else w.scrollTo(0, Math.round(m.max * fraction));
    }

    async function closePlayer() {
      if (manager().active || internal._state.readAloudPopupOpen || doc()) {
        internal.toggleReadAloudPopup(false);
        await until(() => manager().active, value => !value, 3500);
      }
      insist(!manager().active, 'fixture Player did not close');
    }

    async function start(primary = true) {
      const expected = JSON.parse(prefs.getStringPref(prefix + 'readAloud.memory')).voice?.id;
      insist(prefs.getIntPref(prefix + 'readAloud.volume') === 0 &&
        baseline.systemVoiceList.some(voice => expected === 'system::' + voice.id), 'muted listed System voice precondition failed');
      const down = press(primary, 'start');
      const ready = await until(read, x => x.active && x.idx !== null && !!x.segment && x.voice === expected && x.playing, 13500, 140);
      if (ready.active && ready.voice && ready.voice !== expected) manager().pause();
      insist(ready.active && ready.idx !== null && ready.playing && ready.voice === expected,
        'fixture audio did not start on the listed System voice: ' + JSON.stringify(ready));
      return { down, ready };
    }

    async function pause() {
      if (!manager().paused) {
        const playable = await until(() => doc()?.querySelector('.play'), button => button && !button.disabled, 2500, 80);
        insist(playable && !playable.disabled, 'Player did not enable Pause after the audio started');
        if (!manager().paused) playable.click();
      }
      const after = await until(read, x => x.paused, 2500);
      insist(after.paused, 'Player Pause did not pause the fixture');
      return settle(260);
    }

    async function seedPdf(page) {
      const segments = manager().segments ?? internal._readAloudSegments?.segments;
      let last = -1;
      for (let i = 0; i < (segments?.length ?? 0); i++) {
        if (segments[i]?.sourcePosition?.pageIndex === page - 1) last = i;
      }
      insist(last >= 0, 'cannot find a segment on the controlled PDF starting page');
      manager().repositionTo(last);
      const running = await until(read, x => x.idx === last && x.playing && !!x.segment, 11500, 100);
      insist(running.idx === last && running.playing && running.segment, 'controlled PDF seed did not play index ' + last);
      return { last, running, paused: await pause() };
    }

    async function natural(follower, anchor, ms = 14500, min = 5) {
      const end = Date.now() + ms;
      const side = follower ? 'primary' : 'secondary';
      const other = follower ? 'secondary' : 'primary';
      let first = null;
      let latest = anchor;
      let referenceStable = true;
      let changed = false;
      let count = 0;
      let peak = 0;
      const boundaries = [];
      let lastIndex = anchor.idx;
      do {
        await sleep(140);
        latest = await read();
        first ??= latest;
        count++;
        peak = Math.max(peak, latest.time ?? 0);
        referenceStable &&= same(anchor[other], latest[other]);
        if (latest.idx !== lastIndex) {
          boundaries.push({ at: latest.at, idx: latest.idx, pos: latest.pos, time: latest.time,
            segment: latest.segment, primary: latest.primary, secondary: latest.secondary });
          lastIndex = latest.idx;
        }
        changed = latest.idx > anchor.idx && latest.playing && moved(anchor[side], latest[side]) &&
          (Math.abs(anchor[side].y - latest[side].y) >= min || Math.abs(anchor[side].x - latest[side].x) >= min ||
            anchor[side].section !== latest[side].section);
        if (changed) {
          const turn = latest;
          const settled = await until(read, x => same(turn[side], x[side]) || x.idx !== turn.idx, 900, 160);
          referenceStable &&= same(anchor[other], settled[other]);
          latest = settled;
          break;
        }
      } while (Date.now() < end && latest.active && !latest.paused);
      return { side, anchor, first, latest, count, peak, boundaries, referenceStable, changed };
    }

    return { reader, internal, manager, view, metric, read, measures, doc, press, click, floating, focus, present, split,
      settle, place, closePlayer, start, pause, seedPdf, natural };
  }

  async function open(id) {
    insist(Number.isInteger(id) && Zotero.Items.get(id)?.isAttachment(), 'fixture attachment ID was not supplied');
    if (!findReader(id)) await Zotero.Reader.open(id);
    const reader = await until(() => findReader(id), r => !!r?._internalReader?._readAloudManager, 24000, 300);
    insist(reader?._internalReader?._readAloudManager, 'fixture reader initialization timed out');
    const fixture = use(reader);
    await fixture.present();
    return fixture;
  }

  async function close(id) {
    const reader = findReader(id);
    if (!reader) return;
    await use(reader).closePlayer();
    host.Zotero_Tabs.close(reader.tabID);
    insist(await until(() => !findReader(id), Boolean, 6500), 'fixture reader did not close: ' + id);
  }

  function assertMode(snapshot, expected) {
    const aria = { A: 'true', P: 'mixed', M: 'false' }[expected];
    return snapshot.mode === expected && snapshot.label === expected && snapshot.aria === aria;
  }

  insist(baseline?.prefs && baseline.readers.length === 0, 'original disposable baseline missing');
  run.state.issue285Driver = { baseline, prefs, prefix, host, parse, same, moved, insist, until, pref, restore,
    sleep, open, close, assertMode };
  return JSON.stringify({ ready: true, macOS: Zotero.isMac, baselineRows: baseline.positionRows,
    fixtureIds: [run.params.itemPDF, run.params.itemEPUB, run.params.itemSnapshot], at: Date.now() });
})()
