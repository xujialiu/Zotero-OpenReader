import { describe, expect, it } from 'vitest';
import {
  createDocumentReplacements,
  DOCUMENT_REPLACEMENTS_CHANGED,
  documentReplacementSettings,
  GLOBAL_REPLACEMENTS_KEY,
  readGlobalReplacements,
  writeGlobalReplacements,
} from '../../src/core/document-replacements';
import type { Replacement } from '../../src/core/replacements';
import { DEFAULTS, PREF_PREFIX, type PrefsBackend } from '../../src/core/settings';
import { applyBackup, createBackup, parseBackup, serializeBackup } from '../../src/core/settings-backup';
import { mergeSharedSettings, SYNCABLE_KEYS } from '../../src/core/settings-sync';

function prefs(): PrefsBackend & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>();
  return { values, get: (key) => values.get(key), set: (key, value) => { values.set(key, value); },
    keys: (prefix) => [...values.keys()].filter((key) => key.startsWith(prefix)) };
}

const row = (text: string, readAs: string): Replacement => ({ text, readAs, mode: 'exact', matchCase: true });

describe('saving edits to both Replacement lists (#547)', () => {
  const doc = 'user/ABCDEFGH', globalKey = PREF_PREFIX + GLOBAL_REPLACEMENTS_KEY;
  const documentKey = PREF_PREFIX + 'documentReplacements.' + doc;
  const now = 1_700_000_000_000;
  const full = Array.from({ length: 87 }, (_, i) => row('IL-' + i, '字'.repeat(3990)));
  const moved = row('IL-100', '字'.repeat(4000));

  it.each(['document', 'global'])('rejects an oversized %s list before writing either preference', target => {
    const p = prefs(), lists = createDocumentReplacements(p, () => now);
    const toDocument = target === 'document';
    lists.save(doc, toDocument ? full : [moved]);
    writeGlobalReplacements(p, toDocument ? [moved] : full);
    const before = new Map(p.values);
    const writes: string[] = [];
    p.set = key => { writes.push(key); };
    const next = [...full, moved];
    expect(() => lists.saveLists({ document: { id: doc, rows: toDocument ? next : [] }, global: toDocument ? [] : next }))
      .toThrow(/too large/);
    expect(writes).toEqual([]);
    expect(p.values).toEqual(before);
  });

  it.each(['throw', 'ignore'])('undoes a failed second write (%s) without notifying sync, then retries once', failure => {
    const p = prefs(), lists = createDocumentReplacements(p, () => now);
    const before = lists.save(doc, [row('ABC', 'a b c')]);
    writeGlobalReplacements(p, [moved]);
    const events: string[] = [];
    const onGlobal = lists.observe('zotero-tts.' + GLOBAL_REPLACEMENTS_KEY, () => events.push('global'));
    const onDocument = lists.observe(DOCUMENT_REPLACEMENTS_CHANGED, () => events.push('document'));
    const side = PREF_PREFIX + 'webdav.replacementClock.' + doc;
    p.set(side, 'prior metadata');
    const original = new Map(p.values), write = p.set;
    let refuse = true;
    p.set = (key, value) => {
      if (refuse && key === globalKey) {
        if (failure === 'throw') throw Error('Write failed');
        return;
      }
      write(key, value);
      if (key === globalKey) onGlobal();
      if (key === PREF_PREFIX + 'documentReplacementsChanged') onDocument();
    };
    const edit = { document: { id: doc, rows: [...before.rows, moved] }, global: [] };
    expect(() => lists.saveLists(edit)).toThrow();
    expect(p.values).toEqual(original);
    expect(events).toEqual([]);
    refuse = false;
    lists.saveLists(edit);
    expect(events.sort()).toEqual(['document', 'global']);
    expect(lists.get(doc)).toEqual({ rows: edit.document.rows, ts: now + 1 });
    expect(readGlobalReplacements(p)).toEqual([]);
  });

  it('allows exactly 1 MiB of text and timestamp even with a separate clock', () => {
    const p = prefs(), future = Date.now() + 60_000;
    const lists = createDocumentReplacements(p, () => future);
    const rows = [...full, row('end', '')];
    const left = 1_048_576 - new TextEncoder().encode(JSON.stringify({ rows, ts: future })).length;
    rows.at(-1)!.readAs = 'a'.repeat(left);
    lists.saveLists({ document: { id: doc, rows } });
    expect(new TextEncoder().encode(String(p.get(documentKey)))).toHaveLength(1_048_576);
    expect(lists.get(doc)).toEqual({ rows, ts: future });
  });
});

it('backs up and syncs the two default-on switches independently of the lists', () => {
  const source = prefs(), target = prefs();
  const global = 'readAloud.globalReplacementsEnabled', document = 'readAloud.documentReplacementsEnabled';
  expect(createBackup(source).settings).toMatchObject({ [global]: true, [document]: true });
  expect(SYNCABLE_KEYS).toEqual(expect.arrayContaining([global, document]));
  source.set(PREF_PREFIX + global, false);
  writeGlobalReplacements(source, [row('Dr', 'Doctor')]);
  applyBackup(target, parseBackup(serializeBackup(createBackup(source))));
  expect(createBackup(target).settings).toMatchObject({ [global]: false, [document]: true });
  expect(readGlobalReplacements(target)).toEqual([row('Dr', 'Doctor')]);
  const plan = mergeSharedSettings({ values: createBackup(target).settings, stamps: {}, machine: 'a' }, [
    { key: document, value: false, ts: 100, by: 'b' },
  ]);
  expect(plan.adopt.map(item => [item.key, item.value])).toEqual([[document, false]]);
});

describe('global replacements', () => {
  const key = 'readAloud.replacements';
  const prior = [row('IL', 'interleukin')];
  const volume = 'readAloud.volume';

  it.each(['[', '{}', 'null', false, 42])('skips a damaged list %j during restore without losing other settings (#492)', raw => {
    const p = prefs();
    writeGlobalReplacements(p, prior);
    const parsed = parseBackup(JSON.stringify({ format: 'zotero-tts-settings', settings: { [key]: raw, [volume]: 75 } }));
    expect(parsed.ignored).toEqual([key]);
    expect(applyBackup(p, parsed)).toBe(1);
    expect(readGlobalReplacements(p)).toEqual(prior);
    expect(p.get(PREF_PREFIX + volume)).toBe(75);
  });

  it.each(['[', '{}', 'null', false, 42])('skips a newer invalid shared list %j without restamping it (#492)', value => {
    const p = prefs();
    writeGlobalReplacements(p, prior);
    const neighbor = { key: volume, value: 70, ts: 20, by: 'other' };
    const plan = mergeSharedSettings({ values: createBackup(p).settings, stamps: { [key]: 10 }, machine: 'here' },
      [{ key, value, ts: 20, by: 'other' }, neighbor]);
    expect(plan.adopt).toEqual([neighbor]);
    expect(plan.skipped).toEqual([key]);
    expect(plan.restamp[key]).toBeUndefined();
  });

  it.each(['[]', JSON.stringify([row('Dr', 'Doctor')], null, 2), '[{"mode":"legacy"}]'])(
    'keeps the original serialized array even when disabled or empty: %s (#492)', value => {
      const p = prefs();
      p.set(PREF_PREFIX + 'readAloud.globalReplacementsEnabled', false);
      writeGlobalReplacements(p, prior);
      const local = createBackup(p).settings;
      const parsed = parseBackup(JSON.stringify({ format: 'zotero-tts-settings', settings: { [key]: value } }));
      expect(parsed.ignored).toEqual([]);
      expect(applyBackup(p, parsed)).toBe(1);
      expect(p.get(PREF_PREFIX + key)).toBe(value);
      if (value === '[]') expect(readGlobalReplacements(p)).toEqual([]);
      const item = { key, value, ts: 20, by: 'other' };
      expect(mergeSharedSettings({ values: local, stamps: {}, machine: 'here' }, [item]).adopt).toEqual([item]);
    });

  it('are one setting, empty by default, that the backup and the sync carry whole', () => {
    expect(DEFAULTS.readAloud.replacements).toBe('[]');
    expect(SYNCABLE_KEYS).toContain('readAloud.replacements');
    const p = prefs();
    expect(readGlobalReplacements(p)).toEqual([]);
    writeGlobalReplacements(p, [row('IL-6', 'interleukin six')]);
    expect(readGlobalReplacements(p)).toEqual([row('IL-6', 'interleukin six')]);
    const target = prefs();
    applyBackup(target, parseBackup(serializeBackup(createBackup(p))));
    expect(readGlobalReplacements(target)).toEqual([row('IL-6', 'interleukin six')]);
  });
});

describe('document replacements', () => {
  it.each([1_700_023_123_432, Number.MAX_SAFE_INTEGER])('keeps edited rows readable after restoring time %s (#453)', ts => {
    const p = prefs(), doc = 'user/ABCD2345', key = 'documentReplacements.' + doc;
    const now = 1_700_000_000_000;
    const records = createDocumentReplacements(p, () => now);
    const before = records.save(doc, [row('IL', 'before')]);
    const value = JSON.stringify({ rows: [row('IL', 'one')], ts });
    const parsed = parseBackup(JSON.stringify({ format: 'zotero-tts-settings', settings: { [key]: value } }));
    const plan = mergeSharedSettings({ values: createBackup(p).settings, stamps: {}, machine: 'here' },
      [{ key, value, ts: now, by: 'other' }]);
    const valid = ts !== Number.MAX_SAFE_INTEGER;
    expect(plan.adopt).toHaveLength(valid ? 1 : 0);
    expect(applyBackup(p, parsed, now)).toBe(valid ? 1 : 0);
    expect(records.get(doc)).toEqual(valid ? { ts, rows: [row('IL', 'one')] } : before);
    const saved = records.save(doc, [row('IL', 'two')]);
    expect(saved.ts).toBe((valid ? ts : now) + 1);
    expect(records.rows(doc)).toEqual(saved.rows);
    expect(parseBackup(serializeBackup(createBackup(p))).settings[key]).toBe(JSON.stringify(saved));
  });

  it('keeps a cleared list readable at the upper epoch boundary (#453)', () => {
    const p = prefs(), doc = 'user/ABCD2345';
    const records = createDocumentReplacements(p, () => 8_640_000_000_000_000);
    const first = records.save(doc, [row('IL', 'one')]);
    const second = records.save(doc, []);
    expect(second.ts).toBeGreaterThan(first.ts);
    expect(records.get(doc)).toEqual(second);
  });

  it('keep one record per document, timed, and pulse the sync on a save', () => {
    const p = prefs();
    let now = 100;
    const documents = createDocumentReplacements(p, () => now);
    expect(documents.get('user/ABCDEFGH')).toBeNull();
    documents.save('user/ABCDEFGH', [row('IL', 'I L')]);
    expect(documents.get('user/ABCDEFGH')).toEqual({ rows: [row('IL', 'I L')], ts: 100 });
    // A clock that went back still moves the record forward
    now = 50;
    expect(documents.save('user/ABCDEFGH', []).ts).toBe(101);
    expect(documents.get('user/ABCDEFGH')).toEqual({ rows: [], ts: 101 });
    expect(Number(p.get(PREF_PREFIX + 'documentReplacementsChanged'))).toBe(2);
    expect(() => documents.save('nonsense', [])).toThrow();
    expect(documentReplacementSettings(p)).toEqual({ 'documentReplacements.user/ABCDEFGH': JSON.stringify({ rows: [], ts: 101 }) });
  });

  it('are backed up and restored, and a malformed record is ignored', () => {
    const source = prefs(), target = prefs();
    createDocumentReplacements(source, () => 100).save('group-23/ABCDEFGH', [row('IL', 'I L')]);
    applyBackup(target, parseBackup(serializeBackup(createBackup(source))), 200);
    expect(createDocumentReplacements(target).get('group-23/ABCDEFGH')).toEqual({ rows: [row('IL', 'I L')], ts: 200 });
    const parsed = parseBackup(JSON.stringify({ format: 'zotero-tts-settings', settings: {
      'documentReplacements.user/ABCDEFGH': '{bad', 'documentReplacements.__proto__': '{"rows":[],"ts":5}', 'readAloud.volume': 80,
    } }));
    expect(parsed.settings).toEqual({ 'readAloud.volume': 80 });
    expect(parsed.ignored).toHaveLength(2);
  });

  it('sync per document, the newer record winning whole, an emptied list included', () => {
    const key = 'documentReplacements.user/ABCDEFGH', other = 'documentReplacements.user/BCDEFGHJ';
    const mine = JSON.stringify({ rows: [row('IL', 'I L')], ts: 100 });
    const emptied = JSON.stringify({ rows: [], ts: 200 });
    const plan = mergeSharedSettings({ values: { [key]: mine }, stamps: {}, machine: 'a' }, [
      { key, value: emptied, ts: 200, by: 'b' }, { key: other, value: mine, ts: 100, by: 'b' },
    ]);
    expect(plan.adopt.map((item) => [item.key, item.value])).toEqual([[key, emptied], [other, mine]]);
    const older = mergeSharedSettings({ values: { [key]: emptied }, stamps: {}, machine: 'a' }, [{ key, value: mine, ts: 100, by: 'b' }]);
    expect(older.adopt).toEqual([]);
    expect(older.pushed).toContain(key);
    expect(older.items.find((item) => item.key === key)?.value).toBe(emptied);
  });

  it('converge on a tie', () => {
    const key = 'documentReplacements.user/ABCDEFGH';
    const a = JSON.stringify({ rows: [row('a', 'x')], ts: 100 });
    const b = JSON.stringify({ rows: [row('b', 'x')], ts: 100 });
    const left = mergeSharedSettings({ values: { [key]: a }, stamps: {}, machine: 'a' }, [{ key, value: b, ts: 100, by: 'b' }]);
    const right = mergeSharedSettings({ values: { [key]: b }, stamps: {}, machine: 'b' }, [{ key, value: a, ts: 100, by: 'a' }]);
    expect(left.items.find((item) => item.key === key)?.value).toBe(right.items.find((item) => item.key === key)?.value);
  });
});
