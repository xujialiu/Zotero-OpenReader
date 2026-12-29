import { expect, it, vi } from 'vitest';
import { createSystemProvider } from '../../../../src/core/providers/system';
import { pcm16ToWav } from '../../../../src/core/wav';
import { testConnection } from '../../../../src/ui/prefs-pane';

it.each(['win', 'mac'] as const)('rejects a System probe without WAV samples on %s but keeps ordinary silent text (#621)', async platform => {
  const id = platform === 'win' ? 'sapi5/Sam' : 'osx/Sam';
  let samples = new Uint8Array(0);
  const removeFile = vi.fn(async () => {});
  const provider = createSystemProvider({
    backend: {
      platform, wordTimestamps: platform === 'win',
      async send() {
        return { id: 1, ok: true, voices: [{ id, name: 'Sam', desc: 'Sam', lang: 'en-US' }] };
      },
      stop() {}, reset() {}, state: () => ({}),
    },
    tempFile: async () => 'test.wav',
    readFile: async () => new Uint8Array(await pcm16ToWav(samples, 22050).arrayBuffer()),
    removeFile,
  });
  const check = () => testConnection(provider, { probeSynthesis: true });
  const silent = await provider.synthesize('****', { voice: id, signal: new AbortController().signal });
  expect(silent.audio.size).toBe(0);
  const empty = await check();
  expect(empty.ok).toBe(false);
  expect(empty.message).toContain('no samples');
  samples = new Uint8Array([1, 2]);
  expect((await check()).ok).toBe(true);
  expect(removeFile).toHaveBeenCalledTimes(3);
});
