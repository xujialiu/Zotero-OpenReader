import { expect, it, vi } from 'vitest';
import { createSystemProvider } from '../../../../src/core/providers/system';
import { createDaemon } from '../../../../src/core/providers/system/daemon';
import { createMacBackend, MAC_SAY } from '../../../../src/core/providers/system/mac';
import { testConnection } from '../../../../src/ui/prefs-pane';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

function frame(data: object) {
  const body = new TextEncoder().encode(JSON.stringify(data));
  const bytes = new Uint8Array(4 + body.length);
  new DataView(bytes.buffer).setUint32(0, body.length, true);
  bytes.set(body, 4);
  return bytes;
}

const files = { tempFile: async () => 'stub.wav', readFile: async () => new Uint8Array([1]), removeFile: async () => {} };

it.each(['queue', 'startup', 'still wanted'])('checks Windows speech demand after waiting for %s (#611)', async mode => {
  const entered = gate(), proceed = gate();
  const posted: string[] = [];
  let reply = frame({ id: 0, ok: true, ready: true });
  const backend = createDaemon({
    timeoutMs: 1000,
    spawn: async () => {
      if (mode === 'startup') { entered.release(); await proceed.wait; }
      return {
        kill() {},
        async read(n) { const bytes = reply.slice(0, n); reply = reply.slice(n); return bytes; },
        async write(bytes) {
          const { id, text } = JSON.parse(new TextDecoder().decode(bytes.slice(4)));
          posted.push(text);
          reply = frame({ id, ok: true });
          if (text === 'First.') { entered.release(); await proceed.wait; }
        },
      };
    },
  });
  const provider = createSystemProvider({ ...files, backend });
  let wanted = true;
  const speak = (text: string) => provider.synthesize(text, {
    voice: 'sapi5/sam', signal: new AbortController().signal, shouldSubmit: () => wanted || mode === 'still wanted',
  });
  const first = mode !== 'startup' ? speak('First.') : undefined;
  const second = speak('Second.');
  await entered.wait;
  wanted = false;
  proceed.release();
  if (mode === 'still wanted') await second;
  else await expect(second).rejects.toMatchObject({ kind: 'network' });
  await first;
  expect(posted).toEqual(mode === 'startup' ? [] : mode === 'queue' ? ['First.'] : ['First.', 'Second.']);
  wanted = true;
  await speak('Fresh.');
  expect(posted.at(-1)).toBe('Fresh.');
  expect(backend.state().starts).toBe(1);
  backend.stop();
});

function mac(onList = async () => {}) {
  const commands: string[] = [];
  const backend = createMacBackend({
    timeoutMs: 1000,
    run: async command => {
      commands.push(command);
      if (command !== MAC_SAY) await onList();
      const stdout = JSON.stringify([{ name: 'Sam', id: 'sam', language: 'en-US' }]);
      return { kill() {}, output: Promise.resolve({ stdout, stderr: '', exitCode: 0 }) };
    },
  });
  return { backend, commands };
}

it('cancels macOS speech while the voice list is pending (#611)', async () => {
  const controller = new AbortController();
  const { backend, commands } = mac(async () => controller.abort());
  const provider = createSystemProvider({ ...files, backend });
  await expect(provider.synthesize('Hello!', { voice: 'osx/sam', signal: controller.signal })).rejects.toMatchObject({ kind: 'network' });
  expect(commands).not.toContain(MAC_SAY);
  backend.stop();
});

it('cleans up a late temporary path without launching say after the connection deadline (#611)', async () => {
  vi.useFakeTimers();
  const { backend, commands } = mac();
  try {
    const path = gate(), removeFile = vi.fn(files.removeFile);
    const provider = createSystemProvider({ ...files, backend, removeFile, tempFile: async () => { await path.wait; return 'late.wav'; } });
    const check = testConnection(provider, { probeSynthesis: true, timeoutMs: 10 });
    await vi.advanceTimersByTimeAsync(11);
    expect((await check).ok).toBe(false);
    path.release();
    await vi.advanceTimersByTimeAsync(1);
    expect(removeFile).toHaveBeenCalledWith('late.wav');
    expect(commands).not.toContain(MAC_SAY);
  } finally {
    backend.stop();
    vi.useRealTimers();
  }
});
