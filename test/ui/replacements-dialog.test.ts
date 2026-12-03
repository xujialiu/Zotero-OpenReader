import { expect, it, vi } from 'vitest';
import { findReplacements } from '../../src/core/replacements';
import { openReplacementsDialog } from '../../src/ui/replacements-dialog';

class Control extends EventTarget {
  value = '';
  append() {}
  focus() {}
  setAttribute() {}
}

function dialog() {
  const controls = new Map<string, Control>();
  const getElementById = (id: string) => {
    if (!controls.has(id)) controls.set(id, new Control());
    return controls.get(id)!;
  };
  return Object.assign(new EventTarget(), { getElementById, createElementNS: () => new Control(), querySelectorAll: () => [] });
}

it('saves the literal space at each edge of a Regular expression through the row and list dialogs', () => {
  const main = dialog(), editor = dialog();
  const modules = { createRoot: () => ({ render: vi.fn() }), createElement: vi.fn() };
  const parent = {
    openDialog(_url: string, _name: string, _flags: string, list: { init(win: unknown): void }) {
      list.init({ document: main, require: () => modules,
        openDialog(_url: string, _name: string, _flags: string, row: { init(win: unknown): void }) {
          row.init({ document: editor });
          editor.getElementById('ztts-replacement-mode').value = 'regex';
          editor.getElementById('ztts-replacement-text').value = ' Fig\\. ';
          editor.getElementById('ztts-replacement-read-as').value = ' Figure ';
          editor.dispatchEvent(new Event('dialogaccept'));
        },
      });
      main.getElementById('ztts-replacements-add').dispatchEvent(new Event('command'));
      main.dispatchEvent(new Event('dialogaccept'));
    },
  };
  const saved = openReplacementsDialog(parent, { base: '', launchURL: vi.fn(), log: e => { throw e; } },
    { global: [], document: null, tutorialURL: '' })!.global;
  expect(saved[0].text).toBe(' Fig\\. ');
  expect(findReplacements('Fig. 1, Fig. 2 and Fig.3', saved).spans).toEqual([{ from: 7, to: 13, text: ' Figure ', row: 0 }]);
});
