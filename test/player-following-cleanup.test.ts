import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { expect, test } from 'vitest';

function kit(failure: 'save' | 'import' | 'after') {
  const items = new Map<number, Item>();
  let next = 0;
  class Item {
    id = ++next;
    key = 'ITEM' + this.id;
    libraryID = 1;
    title = '';
    blocked = false;
    children: number[] = [];
    constructor(public type: string) {}
    setField(_: string, value: string) { this.title = value; }
    async saveTx() {
      if (failure === 'save') throw Error('save failed');
      items.set(this.id, this);
    }
    getAttachments() { return this.children.filter(id => items.has(id)); }
    getNotes() { return []; }
    async eraseTx() {
      if (this.blocked) throw Error('erase failed');
      for (const id of this.children) items.delete(id);
      items.delete(this.id);
    }
  }
  const other = new Item('document');
  other.title = 'Harbor crossing';
  items.set(other.id, other);
  const base = { positions: [], documents: [], deletions: [], document_positions: [] };
  const prefs = ['webdav.enabled', 'reader.readAloudVoices', 'readAloud.speedPercent',
    'readAloud.volume', 'webdav.syncState', 'readAloud.memory'];
  const read = () => ({ user: false });
  const s = {
    issue: 517, tab: 0, safe: () => true, quiet: () => true, reader: () => null,
    check(ok: boolean, why: string) { if (!ok) throw Error(why); },
    wait: (fn: () => unknown) => fn(), pause() {}, suspend() {},
    base, tables: () => base, dbUse: (fn: (db: { queryAsync(): void }) => Promise<void>) => fn({ queryAsync() {} }),
    ids: [], hooks: [], bad: 0, calls: [], restored: [],
    read, before: Object.fromEntries(prefs.map(n => [n, read()])),
    set() { throw Error('after import'); },
    oldErrors: [], errors: () => [], debug: false, debugText: () => 'start', marker: 'start',
    settings: () => false, gates: () => true, bounds: [], geometry: () => [],
    diag: () => ({ folder: false, shared: { documents: { items: 0 } } }),
    attachments: () => [...items.values()].filter(i => i.type === 'attachment').length,
  };
  const Zotero = {
    getMainWindow: () => ({ Zotero_Tabs: { selectedID: 0 }, windowState: 2 }),
    ZoteroTTSRun: { state: { highlightCase: s }, params: { mode: 'snapshot', inputs: 'local' } },
    Reader: { _readers: [] }, Item, Items: { get: (id: number) => items.get(id) },
    Debug: { storing: false },
    Attachments: {
      async importSnapshotFromFile({ parentItemID }: { parentItemID: number }) {
        if (failure === 'import') throw Error('import failed');
        const child = new Item('attachment');
        await child.saveTx();
        items.get(parentItemID)!.children.push(child.id);
        return child;
      },
    },
  };
  const context = createContext({ Zotero, PathUtils: { join } });
  // Only Player following tracks the snapshot parent. The audit is shared.
  const steps = {
    open: 'player-following/flw-open.js',
    teardown: 'player-following/flw-teardown.js',
    audit: '_shared/flw-audit.js',
  };
  async function run(step: keyof typeof steps) {
    const source = readFileSync(`test/zotero-dev/scripts/${steps[step]}`, 'utf8');
    return JSON.parse(await runInContext(source, context));
  }
  return { items, other, run, Item };
}

test.each([['save', 'save failed'], ['import', 'import failed'], ['after', 'after import']] as const)(
  'cleans only the snapshot records after %s failure', async (failure, message) => {
    const { items, other, run } = kit(failure);
    expect((await run('open')).error).toBe(message);
    expect((await run('teardown')).ok).toBe(true);
    expect([...items.values()]).toEqual([other]);
    expect((await run('audit')).ok).toBe(true);
  });

test.each(['import', 'after'] as const)('retries a failed parent erase (failure point %s)', async failure => {
  const { items, other, run } = kit(failure);
  await run('open');
  const parent = items.get(2)!;
  parent.blocked = true;
  expect((await run('teardown')).error).toBe('erase failed');
  expect((await run('audit')).ok).toBeFalsy();
  expect([...items.values()]).toEqual([other, parent]);
  parent.blocked = false;
  expect(await run('teardown')).toMatchObject({ ok: true, parentGone: true });
  expect([...items.values()]).toEqual([other]);
  expect((await run('audit')).ok).toBe(true);
});

test('a second open cannot lose the pending parent or erase a replacement', async () => {
  const { items, other, run, Item } = kit('import');
  await run('open');
  await run('open');
  expect(items.size).toBe(2);
  const replacement = new Item('document');
  replacement.id = 2;
  items.set(2, replacement);
  expect((await run('teardown')).error).toMatch(/parent identity/);
  expect((await run('audit')).ok).toBeFalsy();
  expect([...items.values()]).toEqual([other, replacement]);
});

test('refuses cascading deletion of an unregistered child', async () => {
  const { items, run, Item } = kit('import');
  await run('open');
  const child = new Item('attachment');
  await child.saveTx();
  items.get(2)!.children.push(child.id);
  expect((await run('teardown')).ok).toBeFalsy();
  expect(items.get(child.id)).toBe(child);
});

test('a resolved erase with a surviving parent cannot pass audit', async () => {
  const { items, run } = kit('import');
  await run('open');
  items.get(2)!.eraseTx = async () => {};
  expect(await run('teardown')).toMatchObject({ ok: false, parentGone: false });
  expect((await run('audit')).ok).toBeFalsy();
});
