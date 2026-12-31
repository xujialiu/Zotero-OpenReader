import { expect, it, vi } from 'vitest';
import { createSystemProvider, type SystemProviderDeps } from '../../../../src/core/providers/system';
import { probeWav } from './probe-wav';
import { runConnectionCheck, testConnection } from '../../../../src/ui/prefs-pane';

function fixture(bytes: Uint8Array, platform: 'win' | 'mac', names: string[]) {
  const removeFile = vi.fn(async () => {});
  const system: SystemProviderDeps = {
    backend: {
      platform, wordTimestamps: platform === 'win',
      async send() {
        const voices = names.map(name => ({ id: (platform === 'win' ? 'sapi5/' : 'osx/') + name, name, desc: name, lang: 'en-US' }));
        return { id: 1, ok: true, voices };
      },
      stop() {}, reset() {}, state: () => ({}),
    },
    tempFile: async () => 'probe.wav',
    readFile: async () => bytes,
    removeFile,
  };
  const check = () => runConnectionCheck({ get: () => undefined, set() {} }, 'system', {
    fetch: vi.fn(), getWebSocket: vi.fn(), newRequestId: vi.fn(), system,
  });
  return { system, check, removeFile };
}

it.each(['win', 'mac'] as const)('rejects a missing data chunk in System settings on %s', async platform => {
  const t = fixture((await probeWav()).slice(0, 36), platform, ['David', 'Mark']);
  expect(await t.check()).toMatchObject({ ok: false, message: expect.stringContaining('no samples') });
  expect(t.removeFile).toHaveBeenCalledExactlyOnceWith('probe.wav');
});

it('rejects a missing data chunk in a timestamp probe', async () => {
  const t = fixture((await probeWav()).slice(0, 36), 'win', ['David']);
  expect(await testConnection(createSystemProvider(t.system), { probeSynthesis: true })).toEqual(expect.objectContaining({ ok: false }));
});

it.each(['win', 'mac'] as const)('accepts PCM after a padded metadata chunk on %s', async platform => {
  const wav = await probeWav();
  const padded = new Uint8Array(wav.length + 10);
  padded.set(wav.subarray(0, 36));
  new DataView(padded.buffer).setUint32(4, padded.length - 8, true);
  padded.set(new TextEncoder().encode('JUNK'), 36);
  padded[40] = 1;
  padded.set(wav.subarray(36), 46);
  const t = fixture(padded, platform, ['David']);
  expect((await t.check()).ok).toBe(true);
  expect(t.removeFile).toHaveBeenCalledExactlyOnceWith('probe.wav');
});
