import { describe, expect, it } from 'vitest';
import type { FishModelList } from '../../src/core/providers/fish';
import { fishModelOptions } from '../../src/ui/fish-model-rows';

const read = (entries: Record<string, boolean>): FishModelList => ({ ok: true, models: new Map(Object.entries(entries).map(([id, free]) => [id, { free }])) });
const TODAY = read({ 's2.1-pro': false, 's2.1-pro-free': true, 's2-pro': false, s1: false });

describe('the Model dropdown\'s entries (issue #182)', () => {
  it('sorts known and discovered Models together, free first and alphabetically within each group', () => {
    expect(fishModelOptions('s2.1-pro-free', TODAY)).toEqual([
      { id: 's2.1-pro-free', label: 's2.1-pro-free (free)' },
      { id: 'drama-3', label: 'drama-3 (paid)' },
      { id: 's1', label: 's1 (paid)' },
      { id: 's2-pro', label: 's2-pro (paid)' },
      { id: 's2.1-pro', label: 's2.1-pro (paid)' },
    ]);
  });

  it('uses live pricing for a known Model and orders a newly discovered free Model with its peers', () => {
    const options = fishModelOptions('', read({ 'a-new-free': true, 's2.1-pro-free': false }));
    expect(options.map(option => option.id)).toEqual(['a-new-free', 'drama-3', 's2-pro', 's2.1-pro', 's2.1-pro-free']);
    expect(options.at(-1)?.label).toBe('s2.1-pro-free (paid)');
  });

  it('lists the known models alone while the list is on its way or unread, and keeps a chosen model neither offers by its id', () => {
    expect(fishModelOptions('s9', null).map((o) => o.id)).toEqual(['s2.1-pro-free', 'drama-3', 's2-pro', 's2.1-pro', 's9']);
    expect(fishModelOptions('s9', { ok: false, reason: 'HTTP 503' }).at(-1)).toEqual({ id: 's9', label: 's9' });
  });
});
