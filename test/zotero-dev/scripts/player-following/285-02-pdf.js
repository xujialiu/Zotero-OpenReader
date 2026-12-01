(async () => {
  const run = Zotero.ZoteroTTSRun;
  const D = run.state.issue285Driver;
  const { same, moved, insist, assertMode } = D;
  const out = { fixture: run.params.itemPDF, checks: [] };
  const defaultPref = D.prefix + 'readAloud.defaultAutoScroll';
  let pdf;
  const pane = (s, primary) => primary ? s.primary : s.secondary;
  const exactTarget = (s, primary) => pane(s, primary)?.page === s.segment?.page;
  const mode = (s, expected) => assertMode(s, expected) && !!s.title;
  function note(name, expected, ok, values) {
    out.checks.push({ name, expected, ok: !!ok, ...values });
    insist(ok, name);
  }
  async function browse(primary, direction, expected, name) {
    const before = await pdf.read();
    const input = pdf.press(primary, direction);
    const after = await pdf.settle(440);
    note(name, expected + ' and only the browsed pane moves',
      mode(after, expected) && moved(pane(before, primary), pane(after, primary)) &&
      same(pane(before, !primary), pane(after, !primary)), { primary, input, before, after });
    return after;
  }
  async function arrange(primary, secondary) {
    if (primary !== null) pdf.place(true, primary);
    if (secondary !== null) pdf.place(false, secondary);
    return pdf.settle(220);
  }
  async function locatePartial(follower, name) {
    const before = await arrange(follower ? 0.81 : null, follower ? null : 0.81);
    const input = pdf.press(!follower, 'locate');
    const after = await pdf.settle();
    note(name, 'Shift+R in P moves only the follower, and audio stays paused',
      input === 1 && mode(after, 'P') && after.paused && exactTarget(after, follower) &&
      moved(pane(before, follower), pane(after, follower)) && same(pane(before, !follower), pane(after, !follower)),
      { setup: 'controlled off-target placement of the following pane', input, before, after });
    return after;
  }
  async function resumeAndAdvance(follower, name) {
    const before = await pdf.read();
    const input = pdf.press(!follower, 'start');
    const resumed = await D.until(pdf.read, s => s.active && !s.paused && s.playing, 6500, 90);
    insist(resumed.playing && mode(resumed, 'P'), 'trusted Shift+Space did not resume in P');
    const replay = await pdf.natural(follower, resumed, 14500, 80);
    await D.sleep(510);
    const after = await pdf.pause();
    note(name, 'later real segment moves the following pane; reference and P survive pause and resume',
      input === 1 && before.paused && replay.changed && replay.referenceStable && mode(after, 'P') &&
      same(pane(before, !follower), pane(after, !follower)) && moved(pane(resumed, follower), pane(after, follower)),
      { before, input, replay, after });
  }
  async function explicitA(name, action) {
    const before = await arrange(0.76, 0.96);
    const input = action();
    await D.until(pdf.read, now => mode(now, 'A') && exactTarget(now, true) && exactTarget(now, false), 4500, 130);
    const after = await pdf.settle(370);
    note(name, 'paused return moves both panes to the spoken page, Player A',
      (input === undefined || input === 1) && mode(after, 'A') && after.paused &&
      exactTarget(after, true) && exactTarget(after, false) && moved(before.primary, after.primary) &&
      moved(before.secondary, after.secondary), { setup: 'controlled off-target placement of both panes', input, before, after });
  }
  async function splitCheck(orientation, expected, name) {
    const before = await pdf.read();
    await pdf.split(orientation);
    const ready = orientation ? await readyPdf(false) : null;
    const after = await pdf.settle(260);
    note(name, (orientation ?? 'single') + ' with Player ' + expected + ' and the same paused session',
      (after.split ?? null) === orientation && !!after.secondary === !!orientation && mode(after, expected) &&
      before.active && after.active && before.paused && after.paused && before.pos === after.pos, { before, after, ready });
    return after;
  }

  async function readyPdf(primary) {
    const view = pdf.view(primary);
    let initialized = false;
    view?.initializedPromise?.then(() => { initialized = true; }, () => {});
    const physical = await D.until(() => {
      const win = Components.utils.waiveXrays(view?._iframeWindow);
      return initialized && !!win?.PDFViewerApplication?.pdfViewer?.pageViewsReady && pdf.metric(primary)?.max > 0;
    }, Boolean, 9000, 100);
    insist(physical, 'new pane did not become physically ready');
    return { initialized, listener: typeof Object.getOwnPropertyDescriptor(view, '_readAloudPositionLocked')?.get === 'function' };
  }

  async function appearanceSplit(title) {
    const doc = pdf.reader._iframeWindow.document;
    const appearance = doc.getElementById('appearance');
    if (!doc.querySelector('.appearance-popup')) appearance.click();
    const control = await D.until(() => Array.from(doc.querySelectorAll('.appearance-popup .split-toggle'))
      .map(group => Array.from(group.querySelectorAll('button')))
      .find(group => ['None', 'Vertical', 'Horizontal'].every(name => group.some(button => button.title === name)))
      ?.find(button => button.title === title), Boolean, 2800);
    insist(control, 'native Appearance split group missing');
    control.click();
    const changed = await D.until(() => pdf.internal.splitType ?? null,
      split => split === (title === 'None' ? null : title.toLowerCase()), 2600);
    insist(changed === (title === 'None' ? null : title.toLowerCase()), 'Appearance did not change the split');
    if (doc.querySelector('.appearance-popup')) appearance.click();
  }

  try {
    pdf = await D.open(run.params.itemPDF);
    await pdf.closePlayer();
    D.prefs.setBoolPref(defaultPref, true);
    await pdf.split('vertical');
    await readyPdf(true);
    await readyPdf(false);
    await arrange(0, 0.69);
    const idleBefore = await pdf.read();
    const browsedIdle = pdf.press(false, 'down');
    const before = await pdf.settle(320);
    note('idle split fixture and browse', 'both panes scroll and trusted PageDown moves only the distant secondary before Play',
      [before.primary, before.secondary].every(m => m.max > 2 * m.h) &&
      moved(idleBefore.secondary, before.secondary) && same(idleBefore.primary, before.primary),
      { setup: 'controlled secondary placement followed by trusted PageDown', input: browsedIdle, before: idleBefore, after: before });
    const { down, ready } = await pdf.start(false);
    const aligned = await D.until(pdf.read, now => now.playing && mode(now, 'A') &&
      exactTarget(now, true) && exactTarget(now, false) && Math.abs(now.primary.y - now.secondary.y) < 5 &&
      (moved(before.primary, now.primary) || moved(before.secondary, now.secondary)), 11500, 130);
    const paused = await pdf.pause();
    note('fresh default A', 'trusted Shift+Space causes both panes to follow real System speech after idle browsing',
      down === 1 && aligned.playing && mode(paused, 'A') &&
      exactTarget(paused, true) && exactTarget(paused, false) && Math.abs(paused.primary.y - paused.secondary.y) < 7 &&
      (moved(before.primary, paused.primary) || moved(before.secondary, paused.secondary)),
      { before, ready, aligned, after: paused });
    await arrange(0.72, null);
    await browse(true, 'down', 'P', 'browse primary');
    await pdf.floating();
    // The old footer clip was at the end of the PDF. Seed an early page in
    // isolation so that genuine playback has another page to cross.
    out.seedPrimaryReference = await pdf.seedPdf(2);
    await locatePartial(false, 'P Shift+R with primary as reference');
    await browse(true, 'down', 'P', 'browse the same primary reference again');
    await resumeAndAdvance(false, 'real advance with primary as reference, pause and resume');

    const beforeSkip = await arrange(null, 0.90);
    pdf.click('[data-navigate="nextParagraph"]');
    const landed = await D.until(pdf.read, now => now.pos > beforeSkip.pos &&
      now.segment?.page > beforeSkip.segment?.page && exactTarget(now, false), 4500, 100);
    const afterSkip = await pdf.settle(220);
    note('Player paragraph Skip in P', 'new spoken page is located in the following secondary only, audio remains paused',
      mode(afterSkip, 'P') && afterSkip.paused && afterSkip.pos > beforeSkip.pos &&
      afterSkip.segment?.page > beforeSkip.segment?.page && exactTarget(afterSkip, false) &&
      moved(beforeSkip.secondary, afterSkip.secondary) && same(beforeSkip.primary, afterSkip.primary),
      { setup: 'controlled off-target placement of secondary', before: beforeSkip, landed, after: afterSkip });

    await explicitA('Player P click', () => pdf.click('.mode'));
    await arrange(null, 0.64);
    await browse(false, 'down', 'P', 'browse the opposite, secondary reference');
    out.seedSecondaryReference = await pdf.seedPdf(2);
    await splitCheck('horizontal', 'P', 'vertical to horizontal while P');
    await locatePartial(true, 'horizontal P targets the same primary follower');
    await browse(false, 'down', 'P', 'browse the same secondary reference again');
    await resumeAndAdvance(true, 'real advance with secondary as reference, pause and resume');
    await explicitA('trusted Shift+M from P', () => pdf.press(false, 'toggle'));

    await browse(true, 'down', 'P', 'manual primary before M');
    await browse(false, 'down', 'M', 'browse the following secondary to make M');
    const beforeLast = await arrange(0.69, 0.96);
    const lastInput = pdf.press(false, 'locate');
    const afterLast = await pdf.settle();
    note('trusted Shift+R in M', 'only the most recently browsed secondary locates, still paused M',
      lastInput === 1 && mode(afterLast, 'M') && afterLast.paused && exactTarget(afterLast, false) &&
      moved(beforeLast.secondary, afterLast.secondary) && same(beforeLast.primary, afterLast.primary),
      { setup: 'controlled off-target placement after secondary was last used', input: lastInput, before: beforeLast, after: afterLast });

    const beforeManualSkip = await arrange(0.78, 0.97);
    pdf.click('[data-navigate="nextSentence"]');
    const afterManualSkip = await pdf.settle();
    note('Player sentence Skip in M', 'segment changes; both off-target panes stay put, paused',
      afterManualSkip.pos > beforeManualSkip.pos && afterManualSkip.paused && mode(afterManualSkip, 'M') &&
      !exactTarget(afterManualSkip, true) && !exactTarget(afterManualSkip, false) &&
      same(beforeManualSkip.primary, afterManualSkip.primary) && same(beforeManualSkip.secondary, afterManualSkip.secondary),
      { before: beforeManualSkip, after: afterManualSkip });
    await explicitA('Player M click', () => pdf.click('.mode'));

    const beforeAClick = await pdf.read();
    pdf.click('.mode');
    const afterAClick = await pdf.settle(230);
    note('Player A click', 'both panes go manual without movement; M/false',
      mode(afterAClick, 'M') && same(beforeAClick.primary, afterAClick.primary) && same(beforeAClick.secondary, afterAClick.secondary),
      { before: beforeAClick, after: afterAClick });
    await explicitA('trusted Shift+Enter from M', () => pdf.press(true, 'return'));

    const shell = pdf.reader._iframeWindow.document;
    const oldSecondary = pdf.view(false);
    await appearanceSplit('None');
    const single = await pdf.read();
    note('native Appearance removes the split in A', 'same paused A session has a single pane',
      single.paused && mode(single, 'A') && !single.secondary, { after: single });
    await appearanceSplit('Vertical');
    const newView = pdf.view(false);
    const readiness = await readyPdf(false);
    insist(newView !== oldSecondary, 'Appearance did not create a new secondary pane');
    const splitA = await pdf.read();
    note('active single-pane A inherits on re-split', 'new, ready secondary inherits A while the same session is paused',
      splitA.paused && mode(splitA, 'A') && splitA.split === 'vertical' && splitA.pos === single.pos,
      { before: single, after: splitA, readiness });
    await browse(false, 'down', 'P', 'first trusted PageDown in the new paused split');
    await splitCheck(null, 'A', 'unsplit P with automatic primary surviving');
    pdf.click('.mode');
    const beforeManualSplit = await pdf.settle(220);
    note('active single-pane M', 'single pane paused and M', mode(beforeManualSplit, 'M') && beforeManualSplit.paused, { beforeManualSplit });
    await splitCheck('horizontal', 'M', 'split active single-pane M');
    await explicitA('restore A to test manual survivor', () => pdf.click('.mode'));
    await browse(true, 'down', 'P', 'primary manual before removing split');
    await splitCheck(null, 'M', 'unsplit P with manual primary surviving');

    await pdf.split('horizontal');
    const readingModeReady = await pdf.settle(200);
    note('manual survivor retains choice on re-split', 'the new pane inherits M',
      mode(readingModeReady, 'M'), { readingModeReady });
    await explicitA('return both before Reading Mode', () => pdf.click('.mode'));
    await arrange(null, 0.69);
    const beforeReading = await browse(false, 'down', 'P', 'reference established before Reading Mode');
    pdf.focus(true);
    shell.getElementById('appearance').click();
    const switcher = await D.until(() => shell.getElementById('reading-mode-enabled'), Boolean, 3500);
    insist(switcher && !switcher.checked, 'Reading Mode control was not available and off');
    switcher.click();
    const overlayReady = await D.until(() => pdf.metric(true), m => m?.kind === 'reading-mode' && m.h > 0, 8500);
    insist(overlayReady?.kind === 'reading-mode' && overlayReady.h > 0, 'Reading Mode did not render');
    if (shell.querySelector('.appearance-popup')) shell.getElementById('appearance').click();
    const immediate = await pdf.read();
    const resume = pdf.press(true, 'start');
    const attached = await D.until(pdf.read, now => now.diagnostic?.kind === 'reading-mode' &&
      now.diagnostic.patched && now.playing, 8500);
    const pausedAgain = await pdf.pause();
    note('Reading Mode switch in P', 'same session remains P; the new Reading Mode surface follows and the PDF reference stays still',
      resume === 1 && mode(immediate, 'P') && immediate.paused && immediate.pos === beforeReading.pos &&
      attached.diagnostic?.kind === 'reading-mode' && attached.diagnostic.patched && attached.diagnostic.following &&
      mode(attached, 'P') && attached.playing && mode(pausedAgain, 'P') &&
      same(beforeReading.secondary, attached.secondary) && same(beforeReading.secondary, pausedAgain.secondary),
      { before: beforeReading, immediate, resume, after: attached, pausedAgain });

    await pdf.closePlayer();
    if (pdf.internal._primarySDTView) await pdf.internal._setReadingMode(true, false);
    D.prefs.setBoolPref(defaultPref, false);
    const manualBefore = await arrange(0.75, 0.97);
    const { down: manualKey, ready: manualReady } = await pdf.start(true);
    const later = await D.until(pdf.read, s => s.idx > manualReady.idx && s.playing, 12500, 120);
    const manualAfter = await pdf.pause();
    note('fresh default M', 'trusted Shift+Space starts a new split session in M; later real sentence leaves both off-target panes still',
      manualKey === 1 && manualReady.mode === 'M' && mode(later, 'M') && later.idx > manualReady.idx && later.playing &&
      !exactTarget(later, true) && !exactTarget(later, false) &&
      same(manualBefore.primary, manualReady.primary) && same(manualBefore.secondary, manualReady.secondary) &&
      same(manualBefore.primary, manualAfter.primary) && same(manualBefore.secondary, manualAfter.secondary),
      { setup: 'controlled distant offsets before new session', before: manualBefore, input: manualKey, ready: manualReady, later, after: manualAfter });
    out.ok = true;
  } catch (e) {
    out.failure = String(e);
    out.stack = e.stack;
    out.current = pdf ? await pdf.read() : null;
    out.ok = false;
  } finally {
    D.restore(defaultPref, D.baseline.prefs[defaultPref]);
    if (pdf?.manager().active && !pdf.manager().paused) pdf.manager().pause();
    D.host.minimize();
  }
  return JSON.stringify(out);
})()
