import { expect, it, vi } from 'vitest';
import { ReplacementListTooLarge } from '../../src/core/document-replacements';
import { findReplacements } from '../../src/core/replacements';
import { openReplacementsDialog } from '../../src/ui/replacements-dialog';

class Control extends EventTarget {
  textContent = '';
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

it.each([
  { error: Error('Write failed'), message: /try saving again/i },
  { error: new ReplacementListTooLarge(), message: /shorten/i },
])('keeps a refused scope move editable and retries the same draft on OK ($message, #547)', ({ error, message }) => {
  const main = dialog(), editor = dialog();
  const selected = new Set([0]);
  const tree = { invalidate() {}, selection: { selected, select: vi.fn() } };
  const modules = { createRoot: () => ({ render() {} }),
    createElement: (_component: unknown, props: { ref(value: unknown): void }) => props.ref(tree) };
  const save = vi.fn().mockImplementationOnce(() => { throw error; });
  const alert = vi.fn();
  const parent = { openDialog(_url: string, _name: string, _flags: string, list: { init(win: unknown): void }) {
    list.init({ document: main, require: () => modules, alert,
      openDialog(_url: string, _name: string, _flags: string, row: { init(win: unknown): void }) {
        row.init({ document: editor });
        editor.getElementById('ztts-replacement-scope').value = 'document';
        editor.dispatchEvent(new Event('dialogaccept'));
      },
    });
    main.getElementById('ztts-replacements-edit').dispatchEvent(new Event('command'));
    const submit = () => main.dispatchEvent(new Event('dialogaccept', { cancelable: true }));
    expect(submit()).toBe(false);
    expect(alert).toHaveBeenCalledWith(expect.stringMatching(message));
    expect(submit()).toBe(true);
  } };
  const row = { text: 'IL', readAs: 'interleukin', mode: 'exact' as const, matchCase: true };
  const result = openReplacementsDialog(parent, { base: '', validateRegex: () => null, launchURL() {}, log: vi.fn(), save },
    { document: { title: 'Paper', rows: [] }, global: [row], tutorialURL: '' });
  expect(result).toEqual({ document: [row], global: [], changed: { document: true, global: true } });
  expect(save.mock.calls).toEqual([[result], [result]]);
});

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
  const validateRegex = vi.fn(() => null);
  const saved = openReplacementsDialog(parent, { base: '', validateRegex, launchURL: vi.fn(), log: e => { throw e; } },
    { global: [], document: null, tutorialURL: '' })!.global;
  expect(validateRegex).toHaveBeenCalledWith(saved[0]);
  expect(saved[0].text).toBe(' Fig\\. ');
  expect(findReplacements('Fig. 1, Fig. 2 and Fig.3', saved).spans).toEqual([{ from: 7, to: 13, text: ' Figure ', row: 0 }]);
});

it('keeps the draft open when a worker times out or a newer edit supersedes its check', async () => {
  const main = dialog(), editor = dialog(), close = vi.fn();
  const modules = { createRoot: () => ({ render: vi.fn() }), createElement: vi.fn() };
  const field = editor.getElementById('ztts-replacement-text');
  const parent = {
    openDialog(_url: string, _name: string, _flags: string, list: { init(win: unknown): void }) {
      list.init({ document: main, require: () => modules,
        openDialog(_url: string, _name: string, _flags: string, row: { init(win: unknown): void }) {
          row.init({ document: editor, close });
          editor.getElementById('ztts-replacement-mode').value = 'regex';
          field.value = 'word';
        },
      });
      main.getElementById('ztts-replacements-add').dispatchEvent(new Event('command'));
    },
  };
  const validateRegex = vi.fn().mockResolvedValueOnce({ reason: 'check' }).mockResolvedValue(null);
  openReplacementsDialog(parent, { base: '', validateRegex, launchURL: vi.fn(), log: vi.fn() },
    { global: [], document: null, tutorialURL: '' });
  const submit = () => editor.dispatchEvent(new Event('dialogaccept', { cancelable: true }));
  expect(submit()).toBe(false);
  await Promise.resolve();
  expect(close).not.toHaveBeenCalled();
  expect(editor.getElementById('ztts-replacement-error').textContent).toBeTruthy();
  expect(submit()).toBe(false);
  field.value = 'words';
  field.dispatchEvent(new Event('input'));
  await Promise.resolve();
  expect(close).not.toHaveBeenCalled();
  expect(submit()).toBe(false);
  await Promise.resolve();
  expect(close).toHaveBeenCalledOnce();
});

it.each([1, 2])('clears the selection when removing all %i rows (#366)', count => {
  const main = dialog();
  const selected = new Set(Array.from({ length: count }, (_, i) => i));
  const tree = { invalidate: vi.fn(), selection: { selected, clearSelection: () => selected.clear() } };
  const modules = { createRoot: () => ({ render() {} }),
    createElement: (_component: unknown, props: { ref(value: unknown): void }) => props.ref(tree) };
  const parent = { openDialog(_url: string, _name: string, _flags: string, list: { init(win: unknown): void }) {
    list.init({ document: main, require: () => modules });
    main.getElementById('ztts-replacements-remove').dispatchEvent(new Event('command'));
    main.dispatchEvent(new Event('dialogaccept'));
  } };
  const rows = Array.from(selected, i => ({ text: String(i), readAs: '', mode: 'exact' as const, matchCase: true }));
  const result = openReplacementsDialog(parent, { base: '', validateRegex: () => null, launchURL() {}, log(e) { throw e; } },
    { document: null, global: rows, tutorialURL: '' });
  expect(result?.global).toEqual([]);
  expect(selected.size).toBe(0);
  for (const action of ['edit', 'remove']) expect(main.getElementById('ztts-replacements-' + action)).toHaveProperty('disabled', true);
});
