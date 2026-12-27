import { expect, it } from 'vitest';
import { localeReader as fixture } from './locale-reader';

it('lists again on Play when only another locale of the saved ID was offered (#457)', async () => {
  const locales = ['en-US'];
  const f = fixture('en-GB', locales);
  await f.play();
  expect(f.problem()).toEqual({ kind: 'unavailable', id: 'b' });
  expect(f.state()).toMatchObject({ opened: true, active: false, voice: '' });
  expect(f.listings()).toBe(1);
  expect(f.speech).toEqual([]);

  locales.push('en-GB');
  await f.play();
  expect(f.listings()).toBe(2);
  expect(f.problem()).toBeNull();
  expect(f.state()).toMatchObject({ playing: true, voice: 'b', locale: 'en-GB' });
  expect(f.speech).toEqual(['en-GB']);
});

it.each([['en', 'en-US'], ['en-GB', 'en-GB']])('reuses an already resolved %s choice without starting on refresh (#457)', async (saved, expected) => {
  const f = fixture(saved, ['en-US', 'en-GB']);
  await f.refresh();
  expect(f.state()).toMatchObject({ active: false, locale: expected, voice: 'b' });
  expect(f.speech).toEqual([]);
  await f.play();
  expect(f.listings()).toBe(1);
  expect(f.speech).toEqual([expected]);
});

it('joins a pending listing on Play before the manager has selected a Voice (#457)', async () => {
  const f = fixture('en-GB', ['en-US', 'en-GB']);
  const loading = f.refresh();
  expect(f.state().voice).toBe('');
  await f.play();
  await loading;
  expect(f.listings()).toBe(1);
  expect(f.speech).toEqual(['en-GB']);
});
