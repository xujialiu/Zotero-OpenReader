import { Worker } from 'node:worker_threads';
import { buildSync } from 'esbuild';
import { afterAll, expect, it } from 'vitest';
import type { Replacement } from '../../src/core/replacements';
import type { SynthesisResult } from '../../src/core/providers/types';
import { createReplacementRunner, type WorkerLike } from '../../src/read-aloud/replacement-runner';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';

// Exercise the production worker's messages, including the passage bounds,
// with a Node port in place of the browser Worker.
const runner = createReplacementRunner({
  createWorker() {
    const source = buildSync({ entryPoints: ['src/workers/replacements-worker.ts'], bundle: true,
      platform: 'node', format: 'cjs', write: false }).outputFiles[0].text;
    const worker = new Worker(`
      const { parentPort } = require('node:worker_threads');
      global.self = { postMessage: data => parentPort.postMessage(data) };
      parentPort.on('message', data => self.onmessage({ data }));
    ` + source, { eval: true });
    const port: WorkerLike = { onmessage: null, onerror: null,
      postMessage: data => worker.postMessage(data), terminate: () => { void worker.terminate(); } };
    worker.on('message', data => port.onmessage?.({ data }));
    worker.on('error', error => port.onerror?.(error));
    return port;
  },
  setTimeout, clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
});
afterAll(() => runner.dispose());

const original = 'Before Panel X after.';
const before = { text: 'Before', openReaderOriginal: original, openReaderProseStart: 0, openReaderProseEnd: 6 };
const after = { text: 'after.', openReaderOriginal: original, openReaderProseStart: 15, openReaderProseEnd: 21 };
const exact = (text: string, readAs: string): Replacement => ({ text, readAs, mode: 'exact', matchCase: true });
const regex = (text: string, readAs: string): Replacement => ({ text, readAs, mode: 'regex', matchCase: true });
const voice = { id: 'compatible::fixture' };

function recording(rows: Replacement[]) {
  const calls: string[] = [];
  const cache = new Map<string, SynthesisResult>();
  const synthesize = async (text: string) => {
    calls.push(text);
    return { audio: new Blob(['audio']), timestamps: [{ start: 0, end: 1, charStart: 0, charEnd: 1 }] };
  };
  const remote = createRemoteInterface({
    listCatalog: async () => [], cacheVersion: () => 'fixture',
    getProvider: () => ({ id: 'compatible', capabilities: { wordTimestamps: true }, listVoices: async () => [], synthesize }),
    native: () => ({ getAudio: ({ text }: { text: string }) => synthesize(text) } as any),
    replacements: (text, range) => runner.run(text, rows, range),
    cache: () => ({ match: async key => cache.get(key) ?? null, put: async (key, value) => { cache.set(key, value); },
      delete: async key => { cache.delete(key); } }),
  });
  return { remote, calls, cache };
}

it.each([exact('Before Panel X after', 'ignored'), regex('Before.*after', 'ignored')])(
  'a discarded $mode match leaves both retained passages available to later rows', async first => {
    const { remote, calls, cache } = recording([first, exact('Before', 'Start'), exact('after', 'end')]);
    const prefix = await remote.getAudio(before, voice);
    const suffix = await remote.getAudio(after, voice);
    expect(calls).toEqual(['Start', 'end.']);
    expect(prefix.timestamps).toMatchObject([{ charStart: 0, charEnd: 6 }]);
    expect(suffix.timestamps).toMatchObject([{ charStart: 0, charEnd: 5 }]);
    await remote.forget(after, voice);
    expect(cache.size).toBe(1);
    await remote.getAudio(after, { id: 'premium-fixture' });
    expect(calls.at(-1)).toBe('end.');
  });

it('keeps original anchors and finds a contained alternative in the same row after a crossing match', async () => {
  const { remote, calls } = recording([regex('^after|Before$', 'incorrect'), regex('Before.*after|after', 'end')]);
  await remote.getAudio(before, voice);
  await remote.getAudio(after, voice);
  expect(calls).toEqual(['Before', 'end.']);
});
