import { expect, it } from 'vitest';
import { DEFAULTS } from '../../src/core/settings';
import { emptyCatalogReason } from '../../src/read-aloud/voice-availability';

it('distinguishes an unavailable account from a configuration with nothing enabled (#398)', () => {
  expect(emptyCatalogReason(DEFAULTS, false, null)).toBe('signed-out');
  const off = { ...DEFAULTS, 'zotero-standard': { enabled: false }, 'zotero-premium': { enabled: false } };
  expect(emptyCatalogReason(off, true, null)).toBe('disabled');
  expect(emptyCatalogReason(DEFAULTS, true, null)).toBeNull();
});

it('offers recovery only when the current sources have conclusively returned no Voices', () => {
  const s = { ...DEFAULTS, system: { enabled: true } };
  for (const status of [undefined, 'loading', 'failed'] as const) {
    expect(emptyCatalogReason(s, false, { offered: [], sources: { system: status } })).toBeNull();
  }
  const ready = { system: 'ready' } as const;
  expect(emptyCatalogReason(s, true, { offered: [], sources: ready })).toBeNull();
  expect(emptyCatalogReason(s, false, { offered: [], sources: ready })).toBe('empty');
  expect(emptyCatalogReason(s, false, { offered: ['sam'], sources: ready })).toBeNull();
});
