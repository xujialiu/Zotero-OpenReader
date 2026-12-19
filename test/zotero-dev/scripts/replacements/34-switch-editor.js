// Inspect the open list and cancel it. No rule changes in this step.
(() => {
  const win = Services.wm.getMostRecentWindow(null);
  const doc = win.document;
  if (doc.documentElement.id !== 'ztts-replacements-window') throw new Error('Expected the Replacements window');
  const rows = [...doc.querySelectorAll('#ztts-replacements-tree .row[data-index]')];
  const out = {
    intro: doc.getElementById('ztts-replacements-intro').textContent,
    columns: [...doc.querySelectorAll('#ztts-replacements-tree .virtualized-table-header .cell')].map(el => el.textContent),
    rows: rows.map(row => ({
      text: row.textContent,
      off: row.classList.contains('ztts-disabled'),
      overridden: row.classList.contains('ztts-overridden'),
      opacity: win.getComputedStyle(row).opacity,
      title: row.getAttribute('title'),
    })),
  };
  const inactive = rows.find(row => row.classList.contains('ztts-disabled'));
  if (inactive) {
    for (const type of ['mousedown', 'mouseup', 'click']) {
      inactive.dispatchEvent(new win.MouseEvent(type, { bubbles: true, button: 0 }));
    }
    out.canEditInactive = !doc.getElementById('ztts-replacements-edit').disabled;
  }
  doc.getElementById('ztts-replacements-dialog').cancelDialog();
  return JSON.stringify(out);
})()
