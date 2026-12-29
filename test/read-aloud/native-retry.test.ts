import { expect, it } from 'vitest';
import { findReplacements } from '../../src/core/replacements';
import { createRemoteInterface, type NativeRemoteInterface } from '../../src/read-aloud/remote-interface';

const voice = { id: 'premium', locale: 'en-US', cacheVersion: 7 };
const segment = { text: 'One IL here.' };

function fixture() {
  const cache = new Map<string, Blob>();
  const misses: string[] = [];
  let edited = false;
  let noStore = false;
  const getAudio: NativeRemoteInterface['getAudio'] = async (input, selected) => {
    if (input === 'sample') throw Error('unexpected sample');
    const key = input.text + ' ' + selected.cacheVersion;
    if (!cache.has(key)) {
      misses.push(key);
      const audio = new Blob([key === 'One IL here. 7' ? 'corrupt' : input.text]);
      if (noStore) return { audio, noStore };
      cache.set(key, audio);
    }
    return { audio: cache.get(key) };
  };
  let pending = new Map();
  const reader = () => createRemoteInterface({
    cacheVersion: () => '', listCatalog: async () => [], getProvider: () => { throw Error('unexpected Provider'); },
    sharedNativeAudio: () => ({ pending, remote: { getAudio } }),
    replacements: text => findReplacements(text, edited ? [{ text: 'IL', readAs: 'NEW', matchCase: true, mode: 'exact' }] : []),
  });
  return { reader, misses, changeAccount() { pending = new Map(); }, edit(value: boolean) { edited = value; }, privateReply() { noStore = true; } };
}

it.each([false, true])('discards only the failed Zotero reply after a Replacement edit (noStore %s, #550)', async noStore => {
  const f = fixture(), remote = f.reader();
  if (noStore) f.privateReply();
  const read = () => remote.getAudio(segment, voice, { withDiscard: true });
  const first = await read();
  expect(await first.audio?.text()).toBe('corrupt');
  f.edit(true);
  expect(await (await read()).audio?.text()).toBe('One NEW here.');
  if (first.discard) first.discard();
  else await remote.forget(segment, voice);
  await read();
  f.edit(false);
  const retry = await read();
  if (first.discard) first.discard();
  else await remote.forget(segment, voice);
  await read();
  if (noStore) {
    expect(f.misses).toEqual(['One IL here. 7', 'One NEW here. 7', 'One NEW here. 7', 'One IL here. 7', 'One IL here. 7']);
  } else {
    expect(await retry.audio?.text()).toBe('One IL here.');
    expect(f.misses).toEqual(['One IL here. 7', 'One NEW here. 7', 'One IL here. 7-retry-1']);
  }
  expect((await remote.getAudio(segment, voice)).discard).toBeUndefined();
});

it('keeps repaired speech across readers for the same account only (#556)', async () => {
  const f = fixture(), first = f.reader();
  const read = async (remote = f.reader()) => (await remote.getAudio({ ...segment }, voice)).audio?.text();
  expect(await (await first.getAudio(segment, voice)).audio?.text()).toBe('corrupt');
  await first.forget(segment, voice);
  expect(await read(first)).toBe('One IL here.');
  expect(await read()).toBe('One IL here.');
  expect(f.misses).toEqual(['One IL here. 7', 'One IL here. 7-retry-1']);
  f.changeAccount();
  expect(await read(first)).toBe('corrupt');
});

it('does not share a no-store discard with a reopened reader (#556)', async () => {
  const f = fixture();
  f.privateReply();
  const result = await f.reader().getAudio(segment, voice, { withDiscard: true });
  result.discard!();
  await f.reader().getAudio(segment, voice);
  expect(f.misses).toEqual(['One IL here. 7', 'One IL here. 7']);
});
