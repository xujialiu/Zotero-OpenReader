import { describe, expect, it } from 'vitest';
import { affectedReading, createReadingImpact } from '../../src/read-aloud/settings-impact';
import { DEFAULTS } from '../../src/core/settings';
import { flattenSettings } from '../../src/core/settings-backup';

describe('settings changes during reading', () => {
  it('guards footnote and table choices only for open Players of the affected format', () => {
    const reader = (type: string) => ({ _internalReader: { _type: type, _readAloudManager: { active: true } } });
    const readers = [reader('epub'), reader('pdf'), reader('snapshot')];
    const impact = createReadingImpact({ readers: () => readers, values: () => flattenSettings(DEFAULTS),
      pending: () => [], title: item => item._internalReader._type });
    for (const pref of ['readAloud.skipPdfFootnotes', 'readAloud.skipPdfFootnoteMarkers', 'readAloud.skipPdfTables', 'readAloud.skipPdfFigures']) {
      expect(impact.affectedTabs({ [pref]: true })).toEqual(['pdf']);
      expect(impact.affectedTabs({ [pref]: false })).toEqual([]);
    }
    for (const pref of ['readAloud.skipEpubFootnoteMarkers', 'readAloud.skipEpubFootnotes', 'readAloud.skipEpubCitationMarkers', 'readAloud.skipEpubTables', 'readAloud.skipEpubFigures']) {
      expect(impact.affectedTabs({ [pref]: true })).toEqual(['epub']);
      expect(impact.affectedTabs({ [pref]: false })).toEqual([]);
    }
  });

  it('allows another provider to change but protects the provider used by a paused background tab', () => {
    const current = { 'azure.enabled': true, 'local.enabled': true };
    const sessions = [{ title: 'Background paper', voices: [{ id: 'azure::ava', provider: 'azure' }] }];
    expect(affectedReading(current, { 'local.enabled': false }, sessions)).toEqual([]);
    expect(affectedReading(current, { 'azure.enabled': false }, sessions)).toEqual(['Background paper']);
    expect(affectedReading(current, { 'azure.enabled': true }, sessions)).toEqual([]);
  });
  it('checks the complete favorites proposal against every playing and prepared voice', () => {
    const current = { 'readAloud.favoritesOnly': false, 'readAloud.favoriteVoices': '["azure::ava"]' };
    const sessions = [{ title: 'Paper', voices: [{ id: 'azure::ava', provider: 'azure' }, { id: 'local::bella', provider: 'local' }] }];
    expect(affectedReading(current, { 'readAloud.favoritesOnly': true }, sessions)).toEqual(['Paper']);
    expect(affectedReading(current, { 'readAloud.favoritesOnly': true, 'readAloud.favoriteVoices': '["azure::ava","local::bella"]' }, sessions)).toEqual([]);
    const filtered = { ...current, 'readAloud.favoritesOnly': true };
    expect(affectedReading(filtered, { 'readAloud.favoriteVoices': '[]' }, sessions)).toEqual([]);
    expect(affectedReading(filtered, { 'readAloud.favoritesOnly': false }, sessions)).toEqual([]);
    expect(affectedReading(current, { 'readAloud.favoriteVoices': '[]' }, sessions)).toEqual([]);
  });
  it('allows favorites-only with no favorites, even when a Player has no voice', () => {
    const sessions = [
      { title: 'Reading', voices: [{ id: 'azure::ava', provider: 'azure' }] },
      { title: 'Loading', uncertain: true, voices: [] },
    ];
    const current = { 'readAloud.favoritesOnly': false, 'readAloud.favoriteVoices': '[]' };
    expect(affectedReading(current, { 'readAloud.favoritesOnly': true }, sessions)).toEqual([]);
    expect(affectedReading(current, { 'readAloud.favoriteVoices': '["azure::ava"]', 'local.baseURL': 'other' }, sessions)).toEqual(['Loading']);
  });
  it('offers all voices after a confirmed empty favorite listing and guards an unresolved listing', () => {
    const reader = { _internalReader: { _readAloudManager: { active: true, selectedVoiceID: 'local::bella' } } };
    const sources = { azure: 'ready' as 'ready' | 'loading' | 'failed' };
    const impact = createReadingImpact({ values: () => ({ 'readAloud.favoritesOnly': true }), readers: () => [reader],
      pending: () => [], listings: () => ({ published: [], sources }), title: () => 'Paper' });
    const change = { 'readAloud.favoriteVoices': '["azure::missing"]' };
    expect(impact.affectedTabs(change)).toEqual([]);
    for (const state of ['loading', 'failed'] as const) {
      sources.azure = state;
      expect(impact.affectedTabs(change)).toEqual(['Paper']);
    }
  });

  it('protects subsequent synthesis and playback settings in a restore, while allowing cosmetic settings', () => {
    const sessions = [{ title: 'Paper', voices: [{ id: 'azure::ava', provider: 'azure' }] }];
    expect(affectedReading({ 'azure.apiKey': 'old' }, { 'azure.apiKey': 'new' }, sessions)).toEqual(['Paper']);
    expect(affectedReading({ 'readAloud.volume': 50 }, { 'readAloud.volume': 70 }, sessions)).toEqual(['Paper']);
    // The global speed waits like the volume: a sync defers it and a restore is refused (issue #82)
    expect(affectedReading({ 'readAloud.speedPercent': 100 }, { 'readAloud.speedPercent': 160 }, sessions)).toEqual(['Paper']);
    expect(affectedReading({ 'readAloud.speedPercent': 160 }, { 'readAloud.speedPercent': 160 }, sessions)).toEqual([]);
    // The prefetch numbers change what the reading asks for: they wait too (issue #166)
    for (const key of ['readAloud.prefetchCustom', 'readAloud.prefetchSentences', 'readAloud.prefetchRequests']) {
      expect(affectedReading({ [key]: 1 }, { [key]: 2 }, sessions), key).toEqual(['Paper']);
    }
    expect(affectedReading({}, { 'highlight.wordColor': '#fff', 'shortcuts.stopReading': 'Shift+S' }, sessions)).toEqual([]);
  });
  it('reads both sides of a paused handoff, every tab, and a player still loading', () => {
    const values = flattenSettings(DEFAULTS);
    const readers = [
      { title: 'Paused', _internalReader: { _readAloudManager: { active: true, selectedVoiceID: 'azure::ava', _voice: { id: 'azure::ava' }, _allVoices: [] } } },
      { title: 'Loading', _internalReader: { _state: { readAloudState: { popupOpen: true } }, _readAloudManager: { active: false, _allVoices: [] } } },
    ];
    const impact = createReadingImpact({ values: () => values, readers: () => readers,
      pending: () => ['local::bella'], title: r => r.title });
    expect(impact.affectedTabs({ 'local.baseURL': 'https://new.example' })).toEqual(['Paused', 'Loading']);
    readers.pop();
    expect(impact.affectedTabs({ 'fish.enabled': true })).toEqual([]);
    expect(impact.affectedTabs({ 'azure.apiKey': 'changed' })).toEqual(['Paused']);
  });
  // Turning a provider on only adds voices to a player's list (issue #160)
  it('never counts turning a provider on, even for a player whose voice is not known yet', () => {
    const sessions = [
      { title: 'Paper', voices: [{ id: 'azure::ava', provider: 'azure' }] },
      { title: 'Loading', uncertain: true, voices: [] },
    ];
    const current = { 'azure.enabled': true, 'fish.enabled': false, 'zotero-standard.enabled': false, 'fish.apiKey': 'old' };
    expect(affectedReading(current, { 'fish.enabled': true }, sessions)).toEqual([]);
    expect(affectedReading(current, { 'zotero-standard.enabled': true }, sessions)).toEqual([]);
    // What travels with it is still weighed as before
    expect(affectedReading(current, { 'fish.enabled': true, 'fish.apiKey': 'new' }, sessions)).toEqual(['Loading']);
    expect(affectedReading(current, { 'azure.enabled': false }, sessions)).toEqual(['Paper', 'Loading']);
  });
  it('hands out the affected sessions with their readers, for the guard to close exactly those', () => {
    const values = flattenSettings(DEFAULTS);
    const azure = { title: 'Azure paper', _internalReader: { _readAloudManager: { active: true, selectedVoiceID: 'azure::ava', _voice: { id: 'azure::ava' }, _allVoices: [] } } };
    const local = { title: 'Local paper', _internalReader: { _readAloudManager: { active: true, selectedVoiceID: 'local::bella', _voice: { id: 'local::bella' }, _allVoices: [] } } };
    const impact = createReadingImpact({ values: () => values, readers: () => [azure, local], pending: () => [], title: r => r.title });
    const affected = impact.affectedSessions({ 'azure.apiKey': 'changed' });
    expect(affected.map(s => s.title)).toEqual(['Azure paper']);
    expect(affected[0].reader).toBe(azure);
    expect(impact.affectedSessions({ 'fish.enabled': true })).toEqual([]);
  });
});

it('accepts a retired voice switch change but protects Global speed for a paused PDF (#606)', () => {
  const reader = { _internalReader: { _type: 'pdf', _readAloudManager: {
    active: true, paused: true, _voice: { id: 'azure::ava' },
  } } };
  const impact = createReadingImpact({
    values: () => flattenSettings(DEFAULTS), readers: () => [reader], pending: () => [], title: () => 'Paper',
  });
  const restored = { ...flattenSettings(DEFAULTS), 'readAloud.sameForAllDocuments': false };
  expect(impact.affectedTabs(restored)).toEqual([]);
  expect(impact.affectedTabs({ ...restored, 'readAloud.globalSpeed': false })).toEqual(['Paper']);
});

for (const provider of ['compatible', 'mimo'] as const) {
  it('uses the offered ' + provider + ' pair for the Reading guard without resolving a live collision (#657)', () => {
    const pair = '@model/' + (provider === 'mimo' ? 'mimo-v2.5-tts' : 'demo-tts') + '/eve';
    const server = 'compatible::@' + 'd'.repeat(24);
    const ordinary = provider === 'mimo' ? 'mimo::' + pair : server + ':' + pair;
    const saved = provider === 'mimo' ? 'mimo::@model//p,' + pair : server + '~' + pair;
    const other = 'azure::ava';
    const voice = (id: string) => ({ id, label: id, language: 'mul', tier: 'local', segmentGranularity: 'sentence', sentenceDelay: 0 });
    const manager = { active: true, paused: true, selectedVoiceID: other };
    const reader = { _internalReader: { _readAloudManager: manager } };
    const pending: string[] = [];
    const catalog = {
      published: [voice(ordinary), voice(other)], sources: { [provider]: 'ready' as const, azure: 'ready' as const },
      restoredPair: undefined as { ordinary: string; saved: string } | undefined,
    };
    const impact = createReadingImpact({
      readers: () => [reader], pending: () => pending, title: () => 'Book', values: () => ({}), listings: () => catalog,
    });
    const affected = (...favorites: string[]) => impact.affectedTabs({
      'readAloud.favoritesOnly': true, 'readAloud.favoriteVoices': JSON.stringify(favorites),
    });
    // The tagged favorite matches the ordinary row, so the filter removes the unmarked voice.
    expect(affected(saved)).toEqual(['Book']);
    manager.selectedVoiceID = ordinary;
    expect(affected(saved, other)).toEqual([]);
    pending.push(other);
    expect(affected(saved)).toEqual(['Book']);
    pending.pop();
    // A reader may restore the one ordinary row to its saved tagged ID (#654).
    manager.selectedVoiceID = saved;
    catalog.published = [voice(saved), voice(other)];
    catalog.restoredPair = { saved, ordinary };
    expect(affected(ordinary, other)).toEqual([]);
    // Another listing with the literal present cannot authorize the reverse match.
    catalog.restoredPair = undefined;
    expect(affected(ordinary, other)).toEqual(['Book']);
    expect(affected(ordinary)).toEqual([]);
    expect(affected(saved)).toEqual([]);
  });
}
