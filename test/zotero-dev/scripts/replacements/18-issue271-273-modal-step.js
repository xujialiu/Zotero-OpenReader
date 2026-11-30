// One synchronous modal action per helper call, following the flow documented
// in 07-item3-item4-window.js. The caller sets state.issue271273.command and
// .payload before evaluating this file through zotero_execute_js.
(() => {
  const test = Zotero.ZoteroTTSRun.state.issue271273;
  const command = test.command;
  const payload = test.payload ?? {};
  const result = { command, ok: false };
  const winById = (id) => {
    const windows = Services.wm.getEnumerator(null);
    while (windows.hasMoreElements()) {
      const win = windows.getNext();
      try {
        const root = win.document.documentElement;
        if (root?.id === id || root?.getAttribute('id') === id) return win;
      } catch {}
    }
    return null;
  };
  const main = () => winById('ztts-replacements-window');
  const row = () => winById('ztts-replacement-row-window');
  const rows = (win) => Array.from(win?.document.querySelectorAll('#ztts-replacements-tree .row') ?? []);
  const summaryRows = (win) => rows(win).map((entry) => {
    const cells = Array.from(entry.querySelectorAll('.cell'));
    return {
      index: Number(entry.dataset.index),
      textLength: String(cells[0]?.textContent ?? '').length,
      readAsLength: String(cells[1]?.textContent ?? '').length,
      match: String(cells[2]?.textContent ?? ''),
      overridden: entry.classList.contains('ztts-overridden'),
    };
  });
  const inputEvent = (win, element) => element.dispatchEvent(new win.Event('input', { bubbles: true }));

  switch (command) {
    case 'open-main': {
      const opened = JSON.parse(Zotero.ZoteroTTS.diagnostics.openReplacementsWindow(test.readerIndex));
      result.opening = opened.opening === true;
      result.readerIndex = test.readerIndex;
      result.ok = result.opening;
      break;
    }
    case 'inspect-main': {
      const win = main();
      if (!win) throw new Error('main replacements dialog not found');
      result.rows = summaryRows(win);
      result.addButtonPresent = !!win.document.getElementById('ztts-replacements-add');
      result.ok = true;
      break;
    }
    case 'open-add': {
      const win = main();
      if (!win) throw new Error('main replacements dialog not found');
      win.document.getElementById('ztts-replacements-add').doCommand();
      result.openRequested = true;
      result.ok = true;
      break;
    }
    case 'set-and-accept-row': {
      const win = row();
      if (!win) throw new Error('replacement row dialog not found');
      const doc = win.document;
      const text = doc.getElementById('ztts-replacement-text');
      const readAs = doc.getElementById('ztts-replacement-read-as');
      const mode = doc.getElementById('ztts-replacement-mode');
      const matchCase = doc.getElementById('ztts-replacement-match-case');
      const scope = doc.getElementById('ztts-replacement-scope');
      text.value = payload.text ?? (payload.textLength ? 'a'.repeat(payload.textLength) : '');
      readAs.value = payload.readAs ?? (payload.readAsLength ? 'r'.repeat(payload.readAsLength) : '');
      inputEvent(win, text); inputEvent(win, readAs);
      if (payload.mode) {
        mode.value = payload.mode;
        mode.dispatchEvent(new win.Event('command', { bubbles: true }));
      }
      if (payload.matchCase !== undefined) matchCase.checked = payload.matchCase;
      if (payload.scope) scope.value = payload.scope;
      const textLength = String(text.value).length;
      const readAsLength = String(readAs.value).length;
      doc.getElementById('ztts-replacement-row-dialog').acceptDialog();
      result.submitted = true;
      result.textLength = textLength;
      result.readAsLength = readAsLength;
      result.mode = mode.value;
      result.matchCase = !!matchCase.checked;
      result.scope = scope.value;
      result.ok = true;
      break;
    }
    case 'try-accept-invalid-row': {
      const win = row();
      if (!win) throw new Error('replacement row dialog not found');
      const doc = win.document;
      const text = doc.getElementById('ztts-replacement-text');
      const readAs = doc.getElementById('ztts-replacement-read-as');
      text.value = payload.text ?? (payload.textLength ? 'a'.repeat(payload.textLength) : 'valid');
      readAs.value = payload.readAs ?? (payload.readAsLength ? 'r'.repeat(payload.readAsLength) : 'target');
      inputEvent(win, text); inputEvent(win, readAs);
      doc.getElementById('ztts-replacement-row-dialog').acceptDialog();
      const error = doc.getElementById('ztts-replacement-error');
      result.textLength = String(text.value).length;
      result.readAsLength = String(readAs.value).length;
      result.errorVisible = error.hidden === false;
      result.errorMentionsLimit = /4,000|4000/.test(error.textContent ?? '');
      result.draftRetained = String(text.value).length === (payload.textLength ?? String(payload.text ?? '').length)
        && String(readAs.value).length === (payload.readAsLength ?? String(payload.readAs ?? '').length);
      result.errorMessage = error.textContent ?? '';
      result.dialogStillOpen = !!row();
      result.ok = result.errorVisible && result.errorMentionsLimit && result.draftRetained && result.dialogStillOpen;
      break;
    }
    case 'cancel-row': {
      const win = row();
      if (!win) throw new Error('replacement row dialog not found');
      win.document.getElementById('ztts-replacement-row-dialog').cancelDialog();
      result.cancelled = true;
      result.ok = true;
      break;
    }
    case 'select-and-edit': {
      const win = main();
      if (!win) throw new Error('main replacements dialog not found');
      const entry = rows(win).find((candidate) => Number(candidate.dataset.index) === payload.index);
      if (!entry) throw new Error('table row not rendered for edit');
      entry.focus?.();
      for (const type of ['mousedown', 'mouseup', 'click']) {
        entry.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1 }));
      }
      const edit = win.document.getElementById('ztts-replacements-edit');
      result.editEnabled = !edit.disabled;
      if (!result.editEnabled) throw new Error('Edit was not enabled after selecting the legacy row');
      edit.doCommand();
      result.editRequested = true;
      result.ok = true;
      break;
    }
    case 'select-row-only': {
      const win = main();
      if (!win) throw new Error('main replacements dialog not found');
      const entry = rows(win).find((candidate) => Number(candidate.dataset.index) === payload.index);
      if (!entry) throw new Error('table row not rendered for selection');
      entry.focus?.();
      for (const type of ['mousedown', 'mouseup', 'click']) {
        entry.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1 }));
      }
      result.selectedClass = entry.classList.contains('selected');
      result.editDisabled = !!win.document.getElementById('ztts-replacements-edit').disabled;
      result.rowCount = rows(win).length;
      result.ok = true;
      break;
    }
    case 'inspect-row': {
      const win = row();
      if (!win) throw new Error('replacement row dialog not found');
      const doc = win.document;
      result.textLength = String(doc.getElementById('ztts-replacement-text').value).length;
      result.readAsLength = String(doc.getElementById('ztts-replacement-read-as').value).length;
      result.mode = doc.getElementById('ztts-replacement-mode').value;
      result.matchCase = !!doc.getElementById('ztts-replacement-match-case').checked;
      result.scope = doc.getElementById('ztts-replacement-scope').value;
      result.ok = true;
      break;
    }
    case 'accept-main': {
      const win = main();
      if (!win) throw new Error('main replacements dialog not found');
      win.document.getElementById('ztts-replacements-dialog').acceptDialog();
      result.acceptRequested = true;
      result.ok = true;
      break;
    }
    case 'cancel-main': {
      const win = main();
      if (!win) throw new Error('main replacements dialog not found');
      win.document.getElementById('ztts-replacements-dialog').cancelDialog();
      result.cancelRequested = true;
      result.ok = true;
      break;
    }
    case 'write-legacy-row': {
      const legacy = {
        text: 'legacy-replacement-row',
        readAs: 'r'.repeat(4001),
        mode: 'exact',
        matchCase: true,
      };
      const record = { rows: [legacy], ts: Date.now() };
      Services.prefs.setStringPref(test.docPref, JSON.stringify(record));
      const pulse = Number(Services.prefs.getStringPref(test.pulsePref, '0'));
      Services.prefs.setStringPref(test.pulsePref, String(pulse + 1));
      result.legacyReadAsLength = legacy.readAs.length;
      result.documentRecordPresent = Services.prefs.prefHasUserValue(test.docPref);
      result.ok = result.documentRecordPresent && result.legacyReadAsLength === 4001;
      break;
    }
    case 'read-prefs': {
      const globalRows = JSON.parse(Services.prefs.getStringPref(test.globalPref, '[]'));
      const record = JSON.parse(Services.prefs.getStringPref(test.docPref, '{"rows":[],"ts":0}'));
      result.globalRows = globalRows.map((value) => ({ textLength: value.text.length, readAsLength: value.readAs.length, mode: value.mode, matchCase: value.matchCase }));
      result.documentRows = record.rows.map((value) => ({ textLength: value.text.length, readAsLength: value.readAs.length, textPrefix: value.text.slice(0, 24), readAsPrefix: value.readAs.slice(0, 24), mode: value.mode, matchCase: value.matchCase }));
      result.documentRecordPresent = Services.prefs.prefHasUserValue(test.docPref);
      result.pulse = Number(Services.prefs.getStringPref(test.pulsePref, '0'));
      result.ok = true;
      break;
    }
    default:
      throw new Error('unknown replacement modal command');
  }
  return JSON.stringify(result);
})()
