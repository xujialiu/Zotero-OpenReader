import { describe, expect, it, vi } from 'vitest';
import { createDocumentReplacements } from '../../src/core/document-replacements';
import { createDocumentVoices } from '../../src/core/document-voices';
import { DEFAULTS, loadSettings, PREF_PREFIX, type PrefsBackend } from '../../src/core/settings';
import { mergeSharedSettings, readSyncState, seedStamps, SYNCABLE_KEYS, writeSyncState } from '../../src/core/settings-sync';
import {
  applyBackup,
  BACKUP_FORMAT,
  BackupError,
  createBackup,
  flattenSettings,
  parseBackup,
  serializeBackup,
} from '../../src/core/settings-backup';

function fakePrefs(initial: Record<string, unknown> = {}): PrefsBackend & { store: Record<string, unknown> } {
  const store = { ...initial };
  return { store, get: (k) => store[k], set: (k, v) => void (store[k] = v) };
}

const everyKey = Object.keys(flattenSettings(DEFAULTS)).sort();

describe('Global default voice and favorites in a backup (#613)', () => {
  const voice = 'readAloud.defaultVoice', favorites = 'readAloud.favoriteVoices';
  const saved = { [voice]: '{"id":"system::A","lang":"en"}', [favorites]: '["system::A"]' };
  const target = () => fakePrefs({ [PREF_PREFIX + voice]: saved[voice], [PREF_PREFIX + favorites]: saved[favorites] });

  it.each([
    ['{', '['],
    ['null', '{}'],
    ['{"id":"A"}', '["system::B",null]'],
    ['{"id":"","lang":"en"}', '[""]'],
    ['{"id":"A","lang":"!"}', '[42]'],
    [0, false],
  ])('keeps both choices when the records are damaged, case %#', (choice, marks) => {
    const prefs = target();
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: {
      [voice]: choice, [favorites]: marks, 'readAloud.volume': 75,
    } }));
    expect(parsed.ignored).toEqual([voice, favorites]);
    expect(applyBackup(prefs, parsed, 200)).toBe(1);
    expect(createBackup(prefs).settings).toMatchObject({ ...saved, 'readAloud.volume': 75 });
    expect(readSyncState(prefs).stamps).toEqual({ 'readAloud.volume': 200 });
  });

  it.each([
    ['', '[]'], ['', ''],
    ['{"id":"unavailable","lang":"en-US"}', '[ "unavailable", "system::B" ]'],
  ])('preserves valid choices and intentional clears, case %#', (choice, marks) => {
    const prefs = target();
    const settings = { [voice]: choice, [favorites]: marks };
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings }));
    expect(parsed.ignored).toEqual([]);
    expect(applyBackup(prefs, parsed)).toBe(2);
    expect(createBackup(prefs).settings).toMatchObject(settings);
  });
});

describe('createBackup', () => {
  it.each([
    8_640_000_000_000_000, 8_639_999_999_999_999, Number.MAX_SAFE_INTEGER, 2 ** 53, Date.UTC(10000, 0, 1) - 1,
  ])('keeps local content but ignores an exhausted stamp at %s on every import (#453)', ts => {
    const doc = 'user/ABCD2345', voice = 'documentVoices.' + doc, rules = 'documentReplacements.' + doc;
    const row = { text: 'IL', readAs: 'z', mode: 'exact' as const, matchCase: true };
    const original = { [voice]: JSON.stringify({ voice: { id: 'local::z', lang: 'en' }, manual: true, ts }),
      [rules]: JSON.stringify({ rows: [row], ts }) };
    const p = fakePrefs({ [PREF_PREFIX + voice]: original[voice], [PREF_PREFIX + rules]: original[rules] });
    p.keys = prefix => Object.keys(p.store).filter(key => key.startsWith(prefix));
    const voices = createDocumentVoices(p, () => 100), replacements = createDocumentReplacements(p, () => 100);
    expect(voices.open(doc)).toMatchObject({ manual: true, voice: { id: 'local::z' } });
    expect(replacements.rows(doc)).toEqual([row]);
    const backup = JSON.stringify({ format: BACKUP_FORMAT, settings: { ...original, 'readAloud.volume': 75 } });
    for (const name of 'zyxwvutsrqpon') {
      const chosen = voices.choose(doc, { id: 'local::' + name, lang: 'en' });
      const saved = replacements.save(doc, name === 'n' ? [] : [{ ...row, readAs: name }]);
      const input = parseBackup(backup);
      expect(applyBackup(p, input, 100)).toBe(1);
      expect(input.ignored).toEqual([voice, rules]);
      const values = parseBackup(serializeBackup(createBackup(p))).settings;
      expect(values).toMatchObject({ [voice]: JSON.stringify(chosen), [rules]: JSON.stringify(saved), 'readAloud.volume': 75 });
      const plan = mergeSharedSettings({ values, machine: 'here', stamps: {} },
        Object.entries(original).map(([key, value]) => ({ key, value, ts: 500, by: 'other' })));
      expect(plan.adopt).toEqual([]);
      expect(plan.pushed).toEqual(expect.arrayContaining([voice, rules]));
    }
  });

  it('restores a backup made during a burst at the peer clock limit (#453)', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    try {
      const p = fakePrefs(), target = fakePrefs(), doc = 'user/ABCD2345';
      p.keys = prefix => Object.keys(p.store).filter(key => key.startsWith(prefix));
      const now = () => Date.now() + 366 * 86_400_000;
      const voices = createDocumentVoices(p, now);
      const rules = createDocumentReplacements(p, now);
      for (const name of 'zyxwvutsrqpon') {
        voices.choose(doc, { id: 'local::' + name, lang: 'en' });
        rules.save(doc, [{ text: 'IL', readAs: name, mode: 'exact', matchCase: true }]);
      }
      const parsed = parseBackup(serializeBackup(createBackup(p)));
      expect(parsed.ignored).toEqual([]);
      applyBackup(target, parsed);
      expect(createDocumentVoices(target).get(doc)).toEqual(voices.get(doc));
      expect(createDocumentReplacements(target).get(doc)).toEqual(rules.get(doc));
    } finally { clock.mockRestore(); }
  });

  it.each([1_700_023_123_432, Number.MAX_SAFE_INTEGER])('round trips both document edits after a backup at %s (#453)', ts => {
    const p = fakePrefs();
    p.keys = prefix => Object.keys(p.store).filter(key => key.startsWith(prefix));
    const doc = 'user/ABCD2345', voice = 'documentVoices.' + doc, rules = 'documentReplacements.' + doc;
    const row = { text: 'IL', readAs: 'one', mode: 'exact' as const, matchCase: true };
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: {
      [voice]: JSON.stringify({ voice: { id: 'local::first', lang: 'en' }, manual: true, ts }),
      [rules]: JSON.stringify({ rows: [row], ts }),
    } }));
    const now = () => 1_700_000_000_000;
    expect(applyBackup(p, parsed, now())).toBe(ts === Number.MAX_SAFE_INTEGER ? 0 : 2);
    const edited = createDocumentReplacements(p, now).save(doc, [{ ...row, readAs: 'two' }]);
    const chosen = createDocumentVoices(p, now).choose(doc, { id: 'local::second', lang: 'en' });
    const out = parseBackup(serializeBackup(createBackup(p)));
    expect(edited.ts).toBe(ts === Number.MAX_SAFE_INTEGER ? now() : ts + 1);
    expect(chosen.ts).toBe(edited.ts);
    expect(out.settings).toMatchObject({ [voice]: JSON.stringify(chosen), [rules]: JSON.stringify(edited) });
  });

  it('drops corrupt persisted stamps while preserving zero and advancing valid neighbors on restore (#453)', () => {
    const key = 'readAloud.volume', speed = 'readAloud.speedPercent';
    const prefs = fakePrefs({ [PREF_PREFIX + 'webdav.syncState']: JSON.stringify({
      seeded: true, stamps: { [key]: 2 ** 53, [speed]: 500, cacheAudio: 0 },
    }) });
    expect(readSyncState(prefs).stamps).toEqual({ [speed]: 500, cacheAudio: 0 });
    applyBackup(prefs, { settings: { [key]: 75, [speed]: 125 }, ignored: [] }, 300);
    expect(readSyncState(prefs).stamps).toEqual({ [key]: 300, [speed]: 501, cacheAudio: 0 });
  });

  it('dates an equal restored setting so the following sync honors the restore (#293)', () => {
    const key = 'readAloud.speedPercent';
    const prefs = fakePrefs({ [PREF_PREFIX + key]: 125 });
    writeSyncState(prefs, { seeded: true, held: {}, stamps: { [key]: 100 } });
    applyBackup(prefs, { settings: { [key]: 125 }, ignored: [] }, 300);
    const plan = mergeSharedSettings({
      values: flattenSettings(loadSettings(prefs)), stamps: readSyncState(prefs).stamps, machine: 'Desktop',
    }, [{ key, value: 150, ts: 200, by: 'Laptop' }]);
    expect(plan.items.find(item => item.key === key)).toMatchObject({ value: 125, ts: 300 });
  });

  it('backs up the two default-off EPUB note settings independently', () => {
    const source = fakePrefs({ [PREF_PREFIX + 'readAloud.skipEpubFootnotes']: true });
    const target = fakePrefs();
    applyBackup(target, parseBackup(serializeBackup(createBackup(source))));
    expect(loadSettings(target).readAloud).toMatchObject({ skipEpubFootnoteMarkers: false, skipEpubFootnotes: true });
    expect(SYNCABLE_KEYS).toContain('readAloud.skipEpubFootnoteMarkers');
    expect(SYNCABLE_KEYS).toContain('readAloud.skipEpubFootnotes');
  });

  it('keeps EPUB citations by default and syncs the independent choice (#536)', () => {
    const key = 'readAloud.skipEpubCitationMarkers';
    const target = fakePrefs();
    expect(loadSettings(target).readAloud.skipEpubCitationMarkers).toBe(false);
    applyBackup(target, parseBackup(serializeBackup(createBackup(fakePrefs({ [PREF_PREFIX + key]: true })))));
    expect(loadSettings(target).readAloud).toMatchObject({
      skipEpubCitationMarkers: true, skipEpubFootnoteMarkers: false, skipEpubFootnotes: false,
    });
    expect(SYNCABLE_KEYS).toContain(key);
  });

  it('backs up the two default-off PDF note settings independently', () => {
    const source = fakePrefs({ [PREF_PREFIX + 'readAloud.skipPdfFootnotes']: true });
    const target = fakePrefs();
    applyBackup(target, parseBackup(serializeBackup(createBackup(source))));
    expect(loadSettings(target).readAloud).toMatchObject({ skipPdfFootnoteMarkers: false, skipPdfFootnotes: true });
    expect(SYNCABLE_KEYS).toContain('readAloud.skipPdfFootnoteMarkers');
    expect(SYNCABLE_KEYS).toContain('readAloud.skipPdfFootnotes');
  });

  it.each(['skipEpubFigures', 'skipPdfFigures'] as const)('backs up and syncs %s independently', pref => {
    const target = fakePrefs();
    const key = 'readAloud.' + pref;
    expect(loadSettings(target).readAloud[pref]).toBe(false);
    applyBackup(target, parseBackup(serializeBackup(createBackup(fakePrefs({ [PREF_PREFIX + key]: true })))));
    expect(loadSettings(target).readAloud).toMatchObject({
      skipEpubFigures: pref === 'skipEpubFigures', skipPdfFigures: pref === 'skipPdfFigures',
      skipEpubTables: false, skipPdfTables: false,
    });
    expect(SYNCABLE_KEYS).toContain(key);
  });

  it('keeps EPUB tables by default and syncs and restores the setting independently', () => {
    const key = 'readAloud.skipEpubTables';
    const target = fakePrefs();
    expect(loadSettings(target).readAloud.skipEpubTables).toBe(false);
    applyBackup(target, parseBackup(serializeBackup(createBackup(fakePrefs({ [PREF_PREFIX + key]: true })))));
    expect(loadSettings(target).readAloud).toMatchObject({
      skipEpubTables: true, skipPdfTables: false, skipEpubFootnotes: false, skipEpubFootnoteMarkers: false,
    });
    expect(SYNCABLE_KEYS).toContain(key);
  });

  it('keeps PDF tables by default and backs up and syncs the independent opt-out', () => {
    const key = 'readAloud.skipPdfTables';
    const target = fakePrefs();
    expect(loadSettings(target).readAloud.skipPdfTables).toBe(false);
    applyBackup(target, parseBackup(serializeBackup(createBackup(fakePrefs({ [PREF_PREFIX + key]: true })))));
    expect(loadSettings(target).readAloud).toMatchObject({
      skipPdfTables: true, skipPdfFootnotes: false, skipPdfFootnoteMarkers: false,
    });
    expect(SYNCABLE_KEYS).toContain(key);
  });

  it('enables remaining time by default and retains an opt-out through backup and sync', () => {
    expect(loadSettings(fakePrefs()).readAloud.remainingTime).toBe(true);
    const source = fakePrefs({ [PREF_PREFIX + 'readAloud.remainingTime']: false });
    const target = fakePrefs();
    applyBackup(target, parseBackup(serializeBackup(createBackup(source))));
    expect(loadSettings(target).readAloud.remainingTime).toBe(false);
    expect(SYNCABLE_KEYS).toContain('readAloud.remainingTime');
  });
  it('defaults bracket removal on and preserves an opt-out through backup, restore and sync', () => {
    expect(loadSettings(fakePrefs()).readAloud.stripAngleBrackets).toBe(true);
    const source = fakePrefs({ [PREF_PREFIX + 'readAloud.stripAngleBrackets']: false });
    const target = fakePrefs();
    applyBackup(target, parseBackup(serializeBackup(createBackup(source))));
    expect(loadSettings(target).readAloud.stripAngleBrackets).toBe(false);
    expect(SYNCABLE_KEYS).toContain('readAloud.stripAngleBrackets');
  });
  // The global speed travels like the volume; a backup made before it did leaves it as it is (issue #82)
  it('carries the global speed through backup and restore, and an older backup leaves it alone', () => {
    const source = fakePrefs({ [PREF_PREFIX + 'readAloud.speedPercent']: 165 });
    const target = fakePrefs({ [PREF_PREFIX + 'readAloud.speedPercent']: 120 });
    applyBackup(target, parseBackup(serializeBackup(createBackup(source))));
    expect(loadSettings(target).readAloud.speedPercent).toBe(165);
    const older = createBackup(source);
    delete older.settings['readAloud.speedPercent'];
    const kept = fakePrefs({ [PREF_PREFIX + 'readAloud.speedPercent']: 120 });
    applyBackup(kept, parseBackup(serializeBackup(older)));
    expect(loadSettings(kept).readAloud.speedPercent).toBe(120);
  });
  it('defaults expanded opening on and carries the opt-out through backup and restore', () => {
    expect(loadSettings(fakePrefs()).readAloud.openExpanded).toBe(true);
    const source = fakePrefs({ [PREF_PREFIX + 'readAloud.openExpanded']: false });
    const target = fakePrefs();
    const parsed = parseBackup(serializeBackup(createBackup(source)));
    applyBackup(target, parsed);
    expect(loadSettings(target).readAloud.openExpanded).toBe(false);
    expect(SYNCABLE_KEYS).toContain('readAloud.openExpanded');
  });
  it('includes every setting, API keys and all, under its pref name', () => {
    const prefs = fakePrefs({
      [PREF_PREFIX + 'mimo.apiKey']: 'sk-test',
      [PREF_PREFIX + 'shortcuts.speedUp']: 'Ctrl+K',
      [PREF_PREFIX + 'webdav.password']: 'dav-secret',
    });
    const backup = createBackup(prefs, { pluginVersion: '0.1.0', exportedAt: '2026-08-22T00:00:00Z' });
    expect(backup).toMatchObject({ format: BACKUP_FORMAT, version: 1, pluginVersion: '0.1.0', exportedAt: '2026-08-22T00:00:00Z' });
    expect(Object.keys(backup.settings).sort()).toEqual(everyKey);
    expect(backup.settings['mimo.apiKey']).toBe('sk-test');
    // The WebDAV password travels with the file too — whoever reads the folder holds it already
    expect(backup.settings['webdav.password']).toBe('dav-secret');
    expect(backup.settings['shortcuts.speedUp']).toBe('Ctrl+K');
    expect(backup.settings['readAloud.sameForAllDocuments']).toBe(true);
  });
});

describe('parseBackup / applyBackup', () => {
  it('round-trips through the file text', () => {
    const source = fakePrefs({
      [PREF_PREFIX + 'azure.region']: 'westeurope',
      [PREF_PREFIX + 'local.enabled']: true,
      [PREF_PREFIX + 'readAloud.prefetchSentences']: 9,
      [PREF_PREFIX + 'readAloud.sameForAllDocuments']: false,
    });
    const text = serializeBackup(createBackup(source));
    expect(text.endsWith('\n')).toBe(true);
    const parsed = parseBackup(text);
    expect(parsed.ignored).toEqual([]);
    const target = fakePrefs();
    expect(applyBackup(target, parsed)).toBe(everyKey.length);
    expect(loadSettings(target)).toEqual(loadSettings(source));
  });

  it('rejects text that is not a backup', () => {
    expect(() => parseBackup('nope')).toThrow(BackupError);
    expect(() => parseBackup('nope')).toThrow(/not JSON/);
    expect(() => parseBackup('{}')).toThrow(/not an OpenReader settings backup/);
    expect(() => parseBackup('null')).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ format: 'other', settings: {} }))).toThrow(BackupError);
  });

  it('skips unknown keys and values of the wrong kind, and reads plain spellings of the right kind', () => {
    const parsed = parseBackup(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 1,
        settings: {
          'mimo.enabled': 'true',
          'readAloud.prefetchSentences': '4',
          'azure.region': 7,
          'mimo.model': ['x'],
          cacheAudio: 'yes',
          speed: 1.5, // a setting of versions before 1.1.3
          'future.setting': 1,
        },
      }),
    );
    expect(parsed.settings).toEqual({ 'mimo.enabled': true, 'readAloud.prefetchSentences': 4, 'azure.region': '7' });
    expect(parsed.ignored).toEqual(['mimo.model', 'cacheAudio', 'speed', 'future.setting']);
  });

  it('restores current settings and skips the retired OpenAI section', () => {
    const settings = { 'openai.server': 'mimo', 'openai.model': 'old-model', 'mimo.model': 'current-model', cacheAudio: false };
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings }));
    expect(parsed.settings).toEqual({ 'mimo.model': 'current-model', cacheAudio: false });
    expect(parsed.ignored).toEqual(['openai.server', 'openai.model']);
  });

  it('skips the player switch of a backup from before #134: no setting chooses the player any more', () => {
    const parsed = parseBackup(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 1,
        settings: { 'readAloud.usePluginPlayer': false, 'readAloud.playerLayout': 'B' },
      }),
    );
    expect(parsed.settings).toEqual({ 'readAloud.playerLayout': 'B' });
    expect(parsed.ignored).toEqual(['readAloud.usePluginPlayer']);
  });

  // ADR 0013: the old pair counted on top of Read Aloud's three; an old backup brings back neither, and leaves the new numbers alone
  it('skips the Prefetch pair of a backup from before #166, and leaves the prefetch numbers as they are', () => {
    const prefs = fakePrefs({ [PREF_PREFIX + 'readAloud.prefetchSentences']: 12 });
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { prefetch: 3, prefetchEnabled: false, cacheAudio: false } }));
    expect(parsed.settings).toEqual({ cacheAudio: false });
    expect(parsed.ignored).toEqual(['prefetch', 'prefetchEnabled']);
    applyBackup(prefs, parsed);
    expect(loadSettings(prefs).readAloud).toMatchObject({ prefetchCustom: true, prefetchSentences: 12, prefetchRequests: 3 });
  });

  it('leaves settings the file does not mention as they are', () => {
    const prefs = fakePrefs({ [PREF_PREFIX + 'mimo.apiKey']: 'keep' });
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'azure.region': 'eastus' } }));
    expect(applyBackup(prefs, parsed)).toBe(1);
    expect(prefs.store[PREF_PREFIX + 'mimo.apiKey']).toBe('keep');
    expect(prefs.store[PREF_PREFIX + 'azure.region']).toBe('eastus');
  });

  // Issue #182: a file from before the Model dropdown holds the free switch
  it('reads an older file\'s free switch as the model it stood for, and does not call it ignored', () => {
    const file = (settings: Record<string, unknown>) => parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings }));
    expect(file({ 'fish.freeOnly': false })).toMatchObject({ settings: { 'fish.model': 's2.1-pro' }, ignored: [] });
    expect(file({ 'fish.freeOnly': 'true' })).toMatchObject({ settings: { 'fish.model': 's2.1-pro-free' }, ignored: [] });
    expect(file({ 'fish.freeOnly': false, 'fish.model': 'drama-3' }).settings['fish.model']).toBe('drama-3');
    expect(file({ 'azure.region': 'eastus' }).settings).not.toHaveProperty('fish.model');
  });

  // Issue #172: the same rule as the upgrade, and the restore then checks it like Enable
  it('turns the WebDAV folder on for a backup from before its switch that holds an address', () => {
    const old = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'webdav.url': 'https://dav.example.com/zotero-tts/', 'webdav.syncPositions': true } }));
    expect(old.settings['webdav.enabled']).toBe(true);
    // A file that says off, or holds no address, is taken as it is
    const off = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'webdav.url': 'https://dav.example.com/zotero-tts/', 'webdav.enabled': false } }));
    expect(off.settings['webdav.enabled']).toBe(false);
    for (const url of ['', '  ']) {
      expect(parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'webdav.url': url } })).settings).not.toHaveProperty('webdav.enabled');
    }
    expect(parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'azure.region': 'eastus' } })).settings).not.toHaveProperty('webdav.enabled');
  });

  // Issue #175: nothing may reach a restored address before the pane's check passes
  it.each([true, false, undefined])('gates every folder field before restoring a trailing switch of %s (#448)', wanted => {
    const settings = { 'webdav.url': 'https://restored.example', 'webdav.syncSettings': true, 'webdav.enabled': wanted };
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings }));
    const prefs = fakePrefs({ [PREF_PREFIX + 'webdav.enabled']: true });
    const active: string[] = [];
    const set = prefs.set;
    prefs.set = (key, value) => {
      set(key, value);
      if (prefs.get(PREF_PREFIX + 'webdav.enabled')) active.push(key);
    };
    expect(applyBackup(prefs, parsed)).toBe(3);
    expect(active).toEqual([]);
    expect(parsed.settings['webdav.enabled']).toBe(wanted ?? true);
  });

  it('keeps a partial WebDAV restore off when it explicitly contains a damaged switch (#564)', () => {
    const prefs = fakePrefs({ [PREF_PREFIX + 'webdav.enabled']: true });
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: { 'webdav.syncSettings': true, 'webdav.enabled': null } }));
    expect(parsed.ignored).toEqual(['webdav.enabled']);
    expect(applyBackup(prefs, parsed)).toBe(1);
    expect(prefs.get(PREF_PREFIX + 'webdav.enabled')).toBe(false);
    expect(parsed.settings['webdav.enabled']).toBe(false);
  });

  it('retains the previous folder choice for verification of a partial WebDAV restore (#448)', () => {
    const prefs = fakePrefs({ [PREF_PREFIX + 'webdav.enabled']: true });
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: { 'webdav.syncSettings': true } }));
    expect(applyBackup(prefs, parsed)).toBe(1);
    expect(prefs.get(PREF_PREFIX + 'webdav.enabled')).toBe(false);
    expect(parsed.settings['webdav.enabled']).toBe(true);
  });

  it('never switches the WebDAV folder on by itself: the switch is written off, and the check turns it on', () => {
    const prefs = fakePrefs({ [PREF_PREFIX + 'webdav.enabled']: true });
    const on = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'webdav.url': 'https://other.example.com/dav/', 'webdav.enabled': true } }));
    expect(applyBackup(prefs, on)).toBe(2);
    expect(prefs.store[PREF_PREFIX + 'webdav.enabled']).toBe(false);
    // A file that does not hold the switch leaves it as it is
    const prefs2 = fakePrefs({ [PREF_PREFIX + 'webdav.enabled']: true });
    applyBackup(prefs2, parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'azure.region': 'eastus' } })));
    expect(prefs2.store[PREF_PREFIX + 'webdav.enabled']).toBe(true);
  });

  it('carries the file metadata along when it is there', () => {
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, pluginVersion: '0.1.0', exportedAt: 'x', settings: {} }));
    expect(parsed).toMatchObject({ pluginVersion: '0.1.0', exportedAt: 'x' });
    expect(parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, pluginVersion: 3, settings: {} })).pluginVersion).toBeUndefined();
  });
});

describe('overlapping local shortcuts (#505)', () => {
  const key = (action: string) => PREF_PREFIX + 'shortcuts.' + action;

  it('preserves a later action over a default, even with aliases, through backup and initial sync', () => {
    const prefs = fakePrefs({ [key('stopReading')]: 'Shift+KeyC', [key('speedDown')]: '' });
    const backup = createBackup(prefs);
    expect(backup.settings).toMatchObject({
      'shortcuts.speedUp': '', 'shortcuts.stopReading': 'Shift+KeyC', 'shortcuts.speedDown': '',
    });
    const copy = fakePrefs();
    applyBackup(copy, parseBackup(serializeBackup(backup)));
    expect(loadSettings(copy).shortcuts).toEqual(loadSettings(prefs).shortcuts);
    const values = flattenSettings(loadSettings(prefs));
    const plan = mergeSharedSettings({ values, stamps: seedStamps(values, {}, 100), machine: 'A' }, []);
    expect(plan.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'shortcuts.speedUp', value: '' }),
      expect.objectContaining({ key: 'shortcuts.stopReading', value: 'Shift+KeyC' }),
    ]));
  });

  it('resolves explicit aliases by stable action name while preserving distinct modifiers', () => {
    const prefs = fakePrefs({
      [key('volumeUp')]: 'Shift+Ctrl+Q', [key('stopReading')]: 'Control+Shift+KeyQ', [key('speedUp')]: 'Shift+Q',
    });
    expect(loadSettings(prefs).shortcuts).toMatchObject({ volumeUp: '', stopReading: 'Control+Shift+KeyQ', speedUp: 'Shift+Q' });
  });
});

it('does not resurrect a displaced default when the winning restored shortcut is cleared (#505)', () => {
  const prefs = fakePrefs();
  const action = 'shortcuts.speedUp', displaced = 'shortcuts.stopReading';
  applyBackup(prefs, { settings: { [action]: 'Shift+S' }, ignored: [] }, 100);
  const values = createBackup(prefs).settings;
  const { stamps } = readSyncState(prefs);
  const first = mergeSharedSettings({ values, stamps, machine: 'A' }, []);
  expect(first.items).toContainEqual(expect.objectContaining({ key: displaced, value: '' }));
  prefs.set(PREF_PREFIX + action, '');
  const next = createBackup(prefs).settings;
  const second = mergeSharedSettings({ values: next, stamps: { ...stamps, [action]: 200 }, machine: 'A' }, first.items);
  expect(second.items.find(item => item.key === displaced)?.value).toBe('');
  expect(next[displaced]).toBe('');
});

it('keeps both keys in a complete current backup that swaps Faster and Stop (#505)', () => {
  const source = fakePrefs({
    [PREF_PREFIX + 'shortcuts.speedUp']: 'Shift+S',
    [PREF_PREFIX + 'shortcuts.stopReading']: 'Shift+C',
  });
  const target = fakePrefs();
  applyBackup(target, parseBackup(serializeBackup(createBackup(source))));
  expect(loadSettings(target).shortcuts).toEqual({ ...DEFAULTS.shortcuts, speedUp: 'Shift+S', stopReading: 'Shift+C' });
});

it('prefers a confirmed user value over a retained default without rewriting on read (#505)', () => {
  const plain = {
    [PREF_PREFIX + 'shortcuts.speedUp']: 'Shift+Q',
    [PREF_PREFIX + 'shortcuts.stopReading']: 'Shift+KeyQ',
  };
  const prefs = fakePrefs(plain);
  prefs.has = name => name === PREF_PREFIX + 'shortcuts.stopReading';
  expect(loadSettings(prefs).shortcuts).toMatchObject({ speedUp: '', stopReading: 'Shift+KeyQ' });
  expect(prefs.store).toEqual(plain);
});
