// Synchronous Replacements dialog driver. The list and row windows are
// modal, so each action is one fresh zotero_execute_js call through the
// disposable-session helper; this script contains no await or timer.
(() => {
  const test = Zotero.ZoteroTTSRun?.state?.sixFix?.modal;
  if (!test) throw new Error('six-fix modal plan is missing');
  const result = { phase: test.phase, ok: false };
  const winById = id => {
    const windows = Services.wm.getEnumerator(null);
    while (windows.hasMoreElements()) {
      const win = windows.getNext();
      try { if (win.document.documentElement?.id === id) return win; } catch {}
    }
    return null;
  };
  const main = () => winById('ztts-replacements-window');
  const rowDialog = () => winById('ztts-replacement-row-window');
  const isGlobalScope = scope => /global|all documents|every document/i.test(scope);
  const isDocumentScope = scope => /this document/i.test(scope) || (/document/i.test(scope) && !isGlobalScope(scope));
  const tableRows = win => Array.from(win?.document.querySelectorAll('#ztts-replacements-tree .row') ?? []);
  const summary = win => tableRows(win).map(entry => {
    const cells = Array.from(entry.querySelectorAll('.cell'));
    return {
      index: Number(entry.dataset.index),
      text: String(cells[0]?.textContent ?? ''),
      readAs: String(cells[1]?.textContent ?? ''),
      match: String(cells[2]?.textContent ?? ''),
      scope: String(cells[3]?.textContent ?? ''),
      overridden: entry.classList.contains('ztts-overridden'),
    };
  });
  const input = (win, element) => element.dispatchEvent(new win.Event('input', { bubbles: true }));

  switch (test.phase) {
    case 'inspect-main': {
      const win = main();
      if (!win) throw new Error('main Replacements dialog not found');
      result.rows = summary(win);
      result.addButton = !!win.document.getElementById('ztts-replacements-add');
      const globalRow = text => result.rows.find(entry => entry.text === text && isGlobalScope(entry.scope));
      const documentRow = text => result.rows.find(entry => entry.text === text && isDocumentScope(entry.scope));
      if (test.cursor === 2) {
        const dottedCapital = globalRow('İ');
        const dottedSmall = globalRow('i\u0307');
        result.dottedISameListIndependent = !!dottedCapital && !!dottedSmall && !dottedCapital.overridden && !dottedSmall.overridden;
        if (!result.dottedISameListIndependent) {
          result.productFailure = 'the two dotted-I rows did not remain independent in one Global list';
        }
      }
      if (test.cursor >= 3) {
        const documentCapital = documentRow('İ');
        const globalSmall = globalRow('i\u0307');
        result.dottedIGlobalAvailable = !!documentCapital && !!globalSmall && !globalSmall.overridden;
        if (!result.dottedIGlobalAvailable) {
          result.productFailure = 'Global i + combining dot was overridden by Document capital dotted I';
        }
      }
      if (test.cursor >= 5) {
        const documentSigma = documentRow('Σ');
        const documentFinalSigma = documentRow('ς');
        result.sigmaDuplicateAbsent = !!documentSigma && !documentFinalSigma
          && test.results.some(row => row.duplicateRefused === true);
        if (!result.sigmaDuplicateAbsent) result.productFailure = 'Sigma duplicate refusal did not match the expected same-list result';
      }
      if (test.cursor >= 6) {
        const globalFinalSigma = globalRow('ς');
        result.sigmaGlobalOverridden = !!globalFinalSigma && globalFinalSigma.overridden;
        if (!result.sigmaGlobalOverridden) result.productFailure = 'Global final sigma was not overridden by Document capital sigma';
      }
      if (result.productFailure) {
        result.ok = false;
        result.unsavedChangesDiscarded = true;
        test.phase = 'done';
        win.document.getElementById('ztts-replacements-dialog').cancelDialog();
        break;
      }
      test.phase = test.cursor < test.rows.length ? 'open-add' : 'accept-main';
      result.next = test.phase;
      result.ok = result.addButton;
      break;
    }
    case 'open-add': {
      const win = main();
      if (!win) throw new Error('main Replacements dialog not found');
      const current = test.rows[test.cursor];
      if (!current) throw new Error('modal row cursor is out of range');
      test.phase = 'submit-row';
      result.row = { cursor: test.cursor, scope: current.scope, mode: current.mode, duplicateExpected: !!current.duplicate };
      result.openRequested = true;
      result.ok = true;
      const add = win.document.getElementById('ztts-replacements-add');
      win.setTimeout(() => {
        try { add.doCommand(); }
        catch (error) { test.openError = String(error); try { Zotero.logError(error); } catch {} }
      }, 0);
      break;
    }
    case 'submit-row': {
      const win = rowDialog();
      if (!win) throw new Error('replacement row dialog not found');
      const draft = test.rows[test.cursor];
      if (!draft) throw new Error('modal row cursor is out of range');
      const doc = win.document;
      const text = doc.getElementById('ztts-replacement-text');
      const readAs = doc.getElementById('ztts-replacement-read-as');
      const mode = doc.getElementById('ztts-replacement-mode');
      const matchCase = doc.getElementById('ztts-replacement-match-case');
      const scope = doc.getElementById('ztts-replacement-scope');
      text.value = draft.text;
      readAs.value = draft.readAs;
      input(win, text); input(win, readAs);
      mode.value = draft.mode;
      mode.dispatchEvent(new win.Event('command', { bubbles: true }));
      matchCase.checked = draft.matchCase;
      scope.value = draft.scope;
      scope.dispatchEvent(new win.Event('change', { bubbles: true }));
      doc.getElementById('ztts-replacement-row-dialog').acceptDialog();
      result.row = { text: draft.text, readAs: draft.readAs, mode: draft.mode, matchCase: draft.matchCase, scope: draft.scope };
      if (draft.duplicate) {
        const error = doc.getElementById('ztts-replacement-error');
        result.duplicateRefused = error?.hidden === false;
        result.error = String(error?.textContent ?? '');
        result.dialogStillOpen = !!rowDialog();
        if (!result.duplicateRefused || !result.dialogStillOpen) throw new Error('expected duplicate row was accepted or not reported');
        doc.getElementById('ztts-replacement-row-dialog').cancelDialog();
      } else {
        const error = doc.getElementById('ztts-replacement-error');
        result.accepted = error?.hidden !== false;
        if (!result.accepted) {
          result.error = String(error?.textContent ?? '');
          doc.getElementById('ztts-replacement-row-dialog').cancelDialog();
          main()?.document.getElementById('ztts-replacements-dialog')?.cancelDialog();
          test.phase = 'done';
          test.failure = 'an expected replacement row was refused';
          result.productFailure = test.failure;
          result.unsavedChangesDiscarded = true;
        }
      }
      test.results.push(result);
      test.cursor++;
      if (!test.failure) test.phase = 'inspect-main';
      result.next = test.phase;
      result.ok = !test.failure && (draft.duplicate ? result.duplicateRefused : result.accepted);
      break;
    }
    case 'accept-main': {
      const win = main();
      if (!win) throw new Error('main Replacements dialog not found');
      test.phase = 'saved';
      win.document.getElementById('ztts-replacements-dialog').acceptDialog();
      result.acceptRequested = true;
      result.ok = true;
      break;
    }
    case 'inspect-reopened': {
      const win = main();
      if (!win) throw new Error('reopened Replacements dialog not found');
      result.rows = summary(win);
      const docDottedI = result.rows.find(entry => entry.text === 'İ' && isDocumentScope(entry.scope));
      const globalDottedI = result.rows.find(entry => entry.text === 'i\u0307' && isGlobalScope(entry.scope));
      const docSigma = result.rows.find(entry => entry.text === 'Σ' && isDocumentScope(entry.scope));
      const globalSigma = result.rows.find(entry => entry.text === 'ς' && isGlobalScope(entry.scope));
      result.dottedIGlobalAvailable = !!globalDottedI && !globalDottedI.overridden;
      result.sigmaGlobalOverridden = !!globalSigma && globalSigma.overridden;
      result.dottedRowsIndependent = !!docDottedI && !!globalDottedI;
      result.sigmaDocumentRow = !!docSigma;
      test.phase = 'select-edit-regex';
      result.ok = result.dottedIGlobalAvailable && result.sigmaGlobalOverridden && result.dottedRowsIndependent && result.sigmaDocumentRow;
      break;
    }
    case 'select-edit-regex': {
      const win = main();
      if (!win) throw new Error('reopened Replacements dialog not found');
      const entry = tableRows(win).find(candidate => {
        const cells = Array.from(candidate.querySelectorAll('.cell'));
        return String(cells[0]?.textContent ?? '').trimEnd() === 'Fig\\.';
      });
      if (!entry) throw new Error('saved Fig\\. regex row was not present after reopen');
      entry.focus?.();
      for (const type of ['mousedown', 'mouseup', 'click']) {
        entry.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1 }));
      }
      const edit = win.document.getElementById('ztts-replacements-edit');
      if (edit.disabled) throw new Error('saved regex row could not be selected for edit');
      test.phase = 'inspect-edit';
      result.editRequested = true;
      result.ok = true;
      win.setTimeout(() => {
        try { edit.doCommand(); }
        catch (error) { test.editError = String(error); try { Zotero.logError(error); } catch {} }
      }, 0);
      break;
    }
    case 'inspect-edit': {
      const win = rowDialog();
      if (!win) throw new Error('regex row editor was not reopened');
      const doc = win.document;
      const text = String(doc.getElementById('ztts-replacement-text').value);
      const readAs = String(doc.getElementById('ztts-replacement-read-as').value);
      result.text = text;
      result.readAs = readAs;
      result.textEndsInSpace = text.endsWith(' ');
      result.readAsEndsInSpace = readAs.endsWith(' ');
      result.mode = doc.getElementById('ztts-replacement-mode').value;
      result.scope = doc.getElementById('ztts-replacement-scope').value;
      test.phase = 'cancel-main';
      doc.getElementById('ztts-replacement-row-dialog').cancelDialog();
      result.ok = text === 'Fig\\. ' && readAs === 'Figure ' && result.mode === 'regex' && result.textEndsInSpace && result.readAsEndsInSpace;
      break;
    }
    case 'cancel-main': {
      const win = main();
      if (!win) throw new Error('main Replacements dialog not found');
      win.document.getElementById('ztts-replacements-dialog').cancelDialog();
      test.phase = 'done';
      result.cancelRequested = true;
      result.ok = true;
      break;
    }
    default:
      throw new Error('unknown six-fix Replacements modal phase: ' + test.phase);
  }
  return JSON.stringify(result);
})()
