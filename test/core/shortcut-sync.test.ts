import { expect, it } from 'vitest';
import { DEFAULTS } from '../../src/core/settings';
import { flattenSettings } from '../../src/core/settings-backup';
import { mergeSharedSettings } from '../../src/core/settings-sync';
import { parseShortcut, sameShortcut } from '../../src/core/shortcuts';
import { recorderOutcome } from '../../src/ui/shortcut-recorder';

it('keeps competing offline shortcut assignments usable after sync (#360)', () => {
  const key = { key: 'Q', code: 'KeyQ', shiftKey: true, metaKey: false, altKey: false, ctrlKey: false };
  for (const action of ['speedUp', 'stopReading'] as const) {
    expect(recorderOutcome(key, action, DEFAULTS.shortcuts)).toEqual({ kind: 'set', text: 'Shift+Q' });
  }
  const values = { ...flattenSettings(DEFAULTS), 'shortcuts.speedUp': 'Shift+Q' };
  const plan = mergeSharedSettings({ values, stamps: { 'shortcuts.speedUp': 100 }, machine: 'A' }, [
    { key: 'shortcuts.stopReading', value: 'Shift+Q', ts: 200, by: 'B' },
    { key: 'shortcuts.volumeUp', value: 'F8', ts: 201, by: 'B' },
  ]);
  for (const records of [plan.adopt, plan.items]) {
    const result: Record<string, string | number | boolean> = { ...values, ...Object.fromEntries(records.map(item => [item.key, item.value])) };
    expect(result['shortcuts.volumeUp']).toBe('F8');
    expect(result['shortcuts.stopReading']).toBe('Shift+Q');
    const other = parseShortcut(String(result['shortcuts.speedUp']));
    expect(other && sameShortcut(other, parseShortcut('Shift+Q')!)).toBeFalsy();
  }
  const applied = { ...values, ...Object.fromEntries(plan.adopt.map(item => [item.key, item.value])) };
  const stamps = Object.fromEntries(plan.items.map(item => [item.key, item.ts]));
  expect(mergeSharedSettings({ values: applied, stamps, machine: 'A' }, plan.items)).toMatchObject({
    changed: false, adopt: [], pushed: [],
  });
});

it('resolves equivalent bindings in a shared file consistently regardless of item order', () => {
  const items = [
    { key: 'shortcuts.volumeUp', value: 'Ctrl+Shift+Q', ts: 200, by: 'A' },
    { key: 'shortcuts.stopReading', value: 'Shift+Ctrl+Q', ts: 200, by: 'B' },
  ];
  const local = { values: flattenSettings(DEFAULTS), stamps: {}, machine: 'C' };
  const first = mergeSharedSettings(local, items);
  expect(mergeSharedSettings(local, [...items].reverse()).items).toEqual(first.items);
  expect(first.items.filter(i => i.value === '')).toHaveLength(1);
  expect(first.adopt).toEqual(expect.arrayContaining(first.items));
});

it('does not let a fresh default consume a newer explicit binding', () => {
  const local = { values: flattenSettings(DEFAULTS), stamps: {}, machine: 'A' };
  const plan = mergeSharedSettings(local, [{ key: 'shortcuts.stopReading', value: 'Shift+C', ts: 10, by: 'B' }]);
  expect(plan.adopt).toContainEqual(expect.objectContaining({ key: 'shortcuts.speedUp', value: '' }));
  expect(plan.items).toContainEqual(expect.objectContaining({ key: 'shortcuts.speedUp', value: '' }));
});
