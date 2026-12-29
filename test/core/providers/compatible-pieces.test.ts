import { expect, it } from 'vitest';
import { createMemoryCache } from '../../../src/core/memory-cache';
import { createCompatibleProvider } from '../../../src/core/providers/compatible';
import { findReplacements } from '../../../src/core/replacements';
import { createRemoteInterface } from '../../../src/read-aloud/remote-interface';

function fixture(reply: (piece: string) => Response) {
  const posts: string[] = [];
  const provider = createCompatibleProvider({ baseURL: 'https://tts.invalid', apiKey: '', model: 'demo' }, {
    fetch: async (_, init) => {
      const input = JSON.parse(String(init?.body)).input;
      posts.push(input);
      return reply(input);
    },
  });
  const cache = createMemoryCache({ maxBytes: 1024 });
  const remote = createRemoteInterface({
    getProvider: () => provider, cacheVersion: () => '', listCatalog: async () => [], cache: () => cache,
    replacements: text => findReplacements(text, [{ text: '甲', mode: 'exact', matchCase: true, readAs: 'x'.repeat(32) }]),
  });
  return { posts, read: (text: string) => remote.getAudio({ text }, { id: 'compatible::eve' }) };
}

const source = '甲'.repeat(128);
const spoken = 'x'.repeat(4096);
const speech = (bytes: string) => new Response(new Blob([bytes], { type: 'audio/mpeg' }));

it.each(['----', '    '])('omits a split Compatible separator %j without dropping speech (#605)', async separator => {
  const { posts, read } = fixture(piece => piece === spoken ? speech('words') : new Response(null, { status: 400 }));
  const result = await read(source + separator);
  expect(posts).toEqual([spoken]);
  expect(await result.audio?.text()).toBe('words');
  expect(result.speechText).toBe(spoken + separator);
});

it.each([200, 204])('retries incomplete Compatible speech after an empty HTTP %i piece (#605)', async status => {
  let empty = true;
  const { posts, read } = fixture(piece => {
    if (piece === spoken) return speech('first');
    return empty ? new Response(null, { status }) : speech('last');
  });
  const sentence = source + 'Yes!';
  expect(await read(sentence)).toMatchObject({ audio: null, error: 'unknown' });
  empty = false;
  expect(await (await read(sentence)).audio?.text()).toBe('firstlast');
  expect(await (await read(sentence)).audio?.text()).toBe('firstlast');
  expect(posts).toEqual([spoken, 'Yes!', spoken, 'Yes!']);
});

it('sends a digit-only piece and requires audio from the first piece too (#605)', async () => {
  const { posts, read } = fixture(piece => piece === '7' ? speech('seven') : new Response(null, { status: 204 }));
  expect((await read(source + '7')).audio).toBeNull();
  expect(posts).toEqual([spoken, '7']);
});

it.each(['first', 'last'])('never caches partial speech after a metadata-only %s reply (#645)', async missing => {
  let recovered = false;
  const { posts, read } = fixture(piece => {
    const part = piece === spoken ? 'first' : 'last';
    if (recovered || part !== missing) return speech(part);
    const tag = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]);
    return new Response(tag, { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  const sentence = source + 'Yes!';
  expect(await read(sentence)).toMatchObject({ audio: null, error: 'unknown' });
  recovered = true;
  expect(await (await read(sentence)).audio?.text()).toBe('firstlast');
  expect(await (await read(sentence)).audio?.text()).toBe('firstlast');
  expect(posts).toEqual([spoken, 'Yes!', spoken, 'Yes!']);
});
