import { describe, it, expect, vi } from 'vitest';
import { createWebDAVClient } from '../../src/core/webdav';
import { createPositionTransport } from '../../src/read-aloud/position-transport';
import { createSharedTransport } from '../../src/read-aloud/xujialiu-positions-transport';
import { serializePositions } from '../../src/read-aloud/position-file';
import { entryOf, serializeSharedPositions } from '../../src/read-aloud/xujialiu-positions-file';

function hold() {
  let release!: () => void;
  const promise = new Promise<void>(r => { release = r; });
  return { promise, release };
}
const desktop = { lib: 1, key: 'BOOK0001', ts: 10, pos: { pageIndex: 2 } };
const epub = {
  id: 'sha256:' + 'a'.repeat(64), format: 'epub', publicationId: null, locator: 'epubcfi(/6/2!/4/2)',
  anchor: { exact: 'A.', prefix: '', suffix: '' }, stamp: { at: 10, device: 'peer' },
};
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function harness(shared: boolean) {
  const events: string[] = [];
  const gate = hold();
  const flags = { wait: '', fail: '', enabled: true, time: 100 };
  const remote = shared ? serializeSharedPositions([entryOf(epub)]) : serializePositions([desktop]);
  const client = (isCurrent: () => boolean) => ({
    ...createWebDAVClient({ url: 'https://fixture.invalid/', username: '', password: '' }, {
      isCurrent,
      fetch: async (_, init) => {
        const method = init!.method!;
        events.push(method);
        if (flags.wait === method) await gate.promise;
        if (flags.fail === method) return new Response(null, { status: 500 });
        if (method === 'GET') return new Response(remote);
        return new Response(null, { status: flags.fail === 'missing' && method === 'PUT' ? 409 : 201 });
      },
    }),
    hasMigrated: () => true, markMigrated: vi.fn(),
  });
  const adopt = vi.fn(() => true);
  const deps = { client, enabled: () => flags.enabled, adopt, now: () => flags.time, error() {}, debug() {} };
  const transport = shared ? createSharedTransport({
    ...deps, local: () => [{ ...epub, id: 'sha256:' + 'b'.repeat(64) }],
    prepare: async () => { if (flags.wait === 'prepare') await gate.promise; },
  }) : createPositionTransport({
    ...deps, local: () => [{ ...desktop, key: 'BOOK0002' }],
    libraryExists: () => true, itemExists: (_, key) => key === desktop.key, syncedLibraries: () => [1], deletedAt: () => null,
  });
  return { flags, events, transport, adopt, release: gate.release };
}

describe.each([true, false])('Position transport lifecycle (shared = %s)', shared => {
  it('ignores a response from the previous activation after Disable and Enable', async () => {
    const h = harness(shared);
    h.flags.wait = 'GET';
    const done = h.transport.flush('open');
    await settle();
    h.flags.enabled = false;
    h.transport.invalidate();
    h.flags.enabled = true;
    h.release();
    await done;
    expect(h.adopt).not.toHaveBeenCalled();
    expect(h.events).toEqual(['GET']);
    await h.transport.flush('resume');
    expect(h.adopt).toHaveBeenCalledOnce();
  });

  it('ends both a delayed run and a queued shutdown push at the timeout', async () => {
    const h = harness(shared);
    h.flags.wait = 'GET';
    h.transport.poke('open');
    await settle();
    const done = h.transport.flush('shutdown');
    h.transport.stop();
    h.release();
    await done;
    expect(h.events).toEqual(['GET']);
    expect(h.adopt).not.toHaveBeenCalled();
  });

  it('does not create a missing folder after shutdown during a PUT', async () => {
    const h = harness(shared);
    h.flags.wait = 'PUT';
    h.flags.fail = 'missing';
    const done = h.transport.flush('shutdown');
    await vi.waitFor(() => expect(h.events).toContain('PUT'));
    h.transport.stop();
    h.release();
    await done;
    expect(h.events).toEqual(['GET', 'PUT']);
  });

  it('does not apply a previous folder’s failure window to a new activation', async () => {
    const h = harness(shared);
    h.flags.fail = 'GET';
    await h.transport.flush('startup');
    h.flags.time += 5000;
    h.flags.fail = '';
    h.transport.invalidate();
    h.transport.poke('switch-on');
    await settle();
    expect(h.events).toEqual(['GET', 'GET', 'PUT']);
  });

  it('keeps adoption history through a failed upload and an uneventful retry', async () => {
    const h = harness(shared);
    h.flags.fail = 'PUT';
    await h.transport.flush('open');
    const history = { at: 100, count: 1 };
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'error', adopted: 1, lastAdoption: history });
    h.adopt.mockReturnValue(false);
    h.flags.time += 70000;
    h.flags.fail = '';
    await h.transport.flush('retry');
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'ok', adopted: 0, lastAdoption: history });
  });
});

it('never starts a GET if Disable interrupted EPUB backfill', async () => {
  const h = harness(true);
  h.flags.wait = 'prepare';
  const done = h.transport.flush('startup');
  h.flags.enabled = false;
  h.release();
  await done;
  expect(h.events).toEqual([]);
});
