(async () => {
  const run = Zotero.ZoteroTTSRun;
  const D = run.state.issue285Driver;
  const { same, moved, insist, assertMode } = D;
  const out = { checks: [], fixture: run.params.domFixture };
  const isEPUB = run.params.domFixture === 'epub';
  const itemID = isEPUB ? run.params.itemEPUB : run.params.itemSnapshot;
  const defaultPref = D.prefix + 'readAloud.defaultAutoScroll';
  let fixture;

  function note(name, expected, ok, values) {
    out.checks.push({ name, expected, ok: !!ok, ...values });
    insist(ok, name);
  }

  async function layout(flow) {
    for (const primary of [true, false]) {
      fixture.focus(primary);
      // This is the setter used by the Zotero Appearance flow controls.
      fixture.internal.flowMode = flow;
    }
    const after = await D.until(fixture.measures, s => s.primary?.kind === flow && s.secondary?.kind === flow &&
      s.primary.max > 0 && s.secondary.max > 0, 7500);
    insist(after.primary?.kind === flow && after.secondary?.kind === flow, 'native EPUB flow change did not finish');
    return fixture.settle(310);
  }

  function rangeFor(view, segment) {
    if (!segment) return null;
    const helper = view._readAloud;
    const selector = helper._positionToSelector(segment.sourcePosition) || helper._positionToSelector(segment.position);
    return selector && view.toDisplayedRange(selector);
  }

  function boundaryFor(which) {
    const v = fixture.view(true);
    const win = v.iframeWindow;
    const paginated = which === 'paginated';
    const spread = paginated ? v.flow._spreadWidth : null;
    const origin = paginated ? win.document.querySelector('.sections').getBoundingClientRect().left : null;
    const segments = fixture.manager().segments;
    const choices = [];
    let previous;
    for (let i = 0; i < segments.length && i < 60; i++) {
      const segment = segments[i];
      const rect = rangeFor(v, segment)?.getClientRects()?.[0];
      if (!rect) continue;
      const coordinate = paginated ? Math.floor((rect.left - origin + 0.5) / spread) : rect.top + win.scrollY;
      const point = { i, coordinate, length: segment.text.length, text: String(segment.text).slice(0, 75) };
      const earliest = paginated ? 0 : win.innerHeight * 0.51;
      const latest = paginated ? 12 : win.innerHeight * 4;
      if (previous && point.i === previous.i + 1 && previous.coordinate >= earliest &&
          previous.coordinate < latest && point.coordinate - previous.coordinate >= (paginated ? 1 : 24)) {
        choices.push({ previous, next: point });
      }
      previous = point;
    }
    choices.sort((a, b) => a.previous.length - b.previous.length);
    return { spread, choice: choices[0] ?? null, candidates: choices.length };
  }

  async function prepare(which) {
    const geometry = await fixture.settle(330);
    const paginated = which === 'paginated';
    const enough = m => paginated ? m?.spread > 0 && m?.max >= 2 * m.spread : m?.h > 0 && m?.max > 2 * m.h;
    const paragraphs = [true, false].map(side => fixture.view(side).iframeDocument.querySelectorAll('p').length);
    note(which + ' fixture range', 'two real panes with scroll travel exceeding two viewport spans',
      [geometry.primary, geometry.secondary].every(enough) && paragraphs.every(count => count >= 60),
      { fixture: itemID, paragraphs, geometry });
    const start = await fixture.start(true);
    await fixture.pause();
    const boundary = boundaryFor(which);
    const index = boundary.choice?.previous.i ?? 13;
    fixture.manager().repositionTo(index);
    const playing = await D.until(fixture.read, s => s.idx === index && s.playing && !!s.segment, 11500, 90);
    insist(playing.idx === index && playing.playing, 'controlled seed had no System audio at index ' + index);
    await fixture.pause();
    const locate = fixture.press(true, 'locate');
    const aligned = await fixture.settle(420);
    note(which + ' seed and starting intent', 'controlled seed then trusted Shift+R leaves both in A, paused on the same segment',
      start.down === 1 && locate === 1 && assertMode(aligned, 'A') && aligned.paused && aligned.idx === index,
      { start, boundary, controlledIndex: index, playing, locate, aligned });
  }

  async function browseAndPlay(which) {
    const paginated = which === 'paginated';
    const dim = paginated ? 'x' : 'y';
    const before = await fixture.read();
    const attempts = [];
    for (let i = 0; i < 4; i++) {
      // ArrowRight is a Player Skip while a reading session is active.
      const key = 'down';
      attempts.push({ kind: 'trusted key', key, dispatch: fixture.press(false, key) });
      await D.sleep(280);
    }
    let reference = await fixture.settle(450);
    if (!moved(before.secondary, reference.secondary) || !assertMode(reference, 'P')) {
      fixture.focus(false);
      for (let i = 0; i < 4; i++) {
        fixture.internal.navigateToNextPage();
        attempts.push({ kind: 'Zotero native Next Page command' });
        await D.sleep(210);
      }
      reference = await fixture.settle(450);
    }
    const separation = paginated ? reference.primary.spread : reference.primary.h;
    note(which + ' manual reference pane', 'P/mixed; secondary browses away and primary stays on the spoken position',
      assertMode(reference, 'P') && moved(before.secondary, reference.secondary) &&
      same(before.primary, reference.primary) && Math.abs(reference.primary[dim] - reference.secondary[dim]) >= separation &&
      reference.diagnostic?.patched && reference.diagnostic.following === false,
      { attempts, before, after: reference });

    const resumedBy = fixture.press(false, 'start');
    const anchor = await D.until(fixture.read, s => s.playing && !s.paused, 7000, 85);
    insist(anchor.playing && assertMode(anchor, 'P'), 'trusted Shift+Space did not resume P audio');
    const natural = await fixture.natural(true, anchor, paginated ? 22000 : 17000,
      paginated ? Math.max(1, anchor.primary.spread * 0.75) : 12);
    await D.sleep(560);
    const quiet = await fixture.pause();
    fixture.focus(true);
    const end = await fixture.read();
    note(which + ' real P advance', 'later real speech moves primary; reference stays fixed through resume and the later segment',
      resumedBy === 1 && natural.changed && natural.referenceStable && same(reference.secondary, quiet.secondary) &&
      moved(anchor.primary, quiet.primary) && assertMode(quiet, 'P') && natural.latest.idx > anchor.idx &&
      end.diagnostic?.patched && end.diagnostic.following === true,
      { resumedBy, natural, paused: quiet, followerDiagnostic: end.diagnostic });
  }

  function targetOutside(primary) {
    const view = fixture.view(primary);
    const rect = rangeFor(view, fixture.manager().activeSegment)?.getClientRects()?.[0];
    if (!rect) return null;
    const win = view.iframeWindow;
    return rect.bottom < 0 || rect.top > win.innerHeight || rect.right < 0 || rect.left > win.innerWidth;
  }

  async function manualDefault(which) {
    const prior = await fixture.read();
    await fixture.closePlayer();
    D.prefs.setBoolPref(defaultPref, false);
    if (which === 'paginated') {
      for (const primary of [true, false]) {
        fixture.focus(primary);
        for (let i = 0; i < (primary ? 5 : 7); i++) fixture.internal.navigateToNextPage();
      }
    } else {
      fixture.place(true, 0.65);
      fixture.place(false, 0.88);
    }
    const before = await fixture.settle(350);
    const { down, ready } = await fixture.start(true);
    const later = await D.until(fixture.read, s => s.idx > ready.idx && s.playing, 14000, 110);
    const outside = [targetOutside(true), targetOutside(false)];
    const after = await fixture.pause();
    note(which + ' fresh default M', 'the new session starts M and leaves both panes at their original offsets while audio advances',
      down === 1 && ready.mode === 'M' && assertMode(later, 'M') && later.idx > ready.idx && later.playing &&
      same(before.primary, ready.primary) && same(before.secondary, ready.secondary) &&
      same(before.primary, after.primary) && same(before.secondary, after.secondary) &&
      (outside.every(value => value === true) || Math.abs(before.primary.y - prior.primary.y) > before.primary.h ||
        Math.abs(before.primary.x - prior.primary.x) >= (before.primary.spread ?? Infinity)),
      { before, ready, later, after, outside });
    await fixture.closePlayer();
    D.prefs.setBoolPref(defaultPref, true);
  }

  try {
    const item = Zotero.Items.get(itemID);
    insist(isEPUB ? item?.isEPUBAttachment() : item?.isSnapshotAttachment(), 'prepared document is the wrong attachment type');
    D.prefs.setBoolPref(defaultPref, true);
    fixture = await D.open(itemID);
    await fixture.closePlayer();
    await fixture.split('vertical');
    insist(await D.until(() => [true, false].every(side => fixture.view(side)?.initialized), Boolean, 8500),
      'both DOM views did not finish initialization');
    const flows = isEPUB
      ? run.params.epubFlow ? [run.params.epubFlow] : ['scrolled', 'paginated']
      : ['snapshot'];
    for (const flow of flows) {
      if (isEPUB) await layout(flow);
      await prepare(flow);
      await browseAndPlay(flow);
      if (isEPUB) await manualDefault(flow);
    }
    out.ok = true;
  } catch (e) {
    out.failure = String(e);
    out.stack = e.stack;
    out.current = fixture ? await fixture.read() : null;
    out.ok = false;
  } finally {
    D.restore(defaultPref, D.baseline.prefs[defaultPref]);
    if (fixture?.manager().active && !fixture.manager().paused) fixture.manager().pause();
    D.host.minimize();
  }
  return JSON.stringify(out);
})()
