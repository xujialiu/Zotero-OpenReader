import { describe, it, expect, vi } from 'vitest';
import { createWebDAVClient } from '../../src/core/webdav';
import { withPositionFilenameMigration } from '../../src/read-aloud/position-file-copies';
import { createPositionTransport } from '../../src/read-aloud/position-transport';
import { createSharedTransport } from '../../src/read-aloud/xujialiu-positions-transport';
import { POSITIONS_FILENAMES, serializePositions } from '../../src/read-aloud/position-file';
import { entryOf, serializeSharedPositions, SHARED_POSITIONS_FILENAMES } from '../../src/read-aloud/xujialiu-positions-file';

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

function redirected(response: Response) {
  return Object.defineProperties(response, {
    redirected: { value: true }, url: { value: 'https://fixture.invalid/login' },
  });
}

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
        if (flags.fail === 'redirect') return redirected(new Response(null, { status: 404 }));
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

  it('ignores a late redirected miss after the new activation has synced (#675)', async () => {
    const h = harness(shared);
    h.flags.wait = 'GET';
    const old = h.transport.flush('startup');
    await settle();
    h.transport.invalidate();
    h.flags.wait = '';
    await h.transport.flush('switch-on');
    h.flags.fail = 'redirect';
    h.release();
    await old;
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'ok', lastTrigger: 'switch-on' });
    expect(h.events).toEqual(['GET', 'GET', 'PUT']);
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

it.each(SHARED_POSITIONS_FILENAMES)('keeps the EPUB under %s until it can merge the local PDF (#675)', async name => {
  const [current, legacy] = SHARED_POSITIONS_FILENAMES;
  const pdf = { ...epub, id: 'sha256:' + 'b'.repeat(64), format: 'openreader-pdf-v1', locator: 'pdf:page:2' };
  const original = serializeSharedPositions([entryOf(epub)]);
  const files = new Map<string, string>([[name, original]]);
  const prefs = new Map<string, unknown>();
  const calls: string[] = [];
  let interrupted = true;
  const dav = createWebDAVClient({ url: 'https://fixture.invalid/dav/', username: '', password: '' }, {
    fetch: async (url, init) => {
      const key = new URL(String(url)).pathname.split('/').at(-1)!;
      const method = init!.method!;
      calls.push(method === 'GET' ? key : method);
      if (method === 'GET') {
        if (!files.has(key)) return new Response(null, { status: 404 });
        if (interrupted) return redirected(new Response(null, { status: 404 }));
        const file = new Response(files.get(key), { headers: { 'Content-Type': 'text/html' } });
        return key === current ? file : redirected(file);
      }
      if (method === 'PUT') files.set(key, String(init!.body));
      return new Response(null, { status: 201 });
    },
  });
  const client = withPositionFilenameMigration(dav, '', prefs);
  const adopt = vi.fn(() => false);
  const transport = createSharedTransport({
    client: () => client, enabled: () => true, local: () => [pdf], adopt, now: () => 100, error() {}, debug() {},
  });

  await transport.flush('startup');
  expect(calls).toEqual([current, legacy]);
  expect(files.get(name)).toBe(original);
  expect(client.hasMigrated(legacy)).toBe(false);
  expect(transport.stats().lastOutcome).toBe('error');
  expect(adopt).not.toHaveBeenCalled();

  interrupted = false;
  calls.length = 0;
  await transport.flush('resume');
  expect(calls).toEqual([current, legacy, 'PUT']);
  expect(files.get(current)).toBe(serializeSharedPositions([entryOf(epub), entryOf(pdf)]));
  expect(client.hasMigrated(legacy)).toBe(true);
});

describe.each([true, false])('WebDAV Position file migration (shared = %s, #674, #675)', shared => {
  const [current, legacy] = shared ? SHARED_POSITIONS_FILENAMES : POSITIONS_FILENAMES;
  const file = (...times: number[]) => shared
    ? serializeSharedPositions(times.map(at => entryOf({
      ...epub, id: 'sha256:' + String(at).repeat(64), format: 'openreader-pdf-v1',
      locator: 'pdf:page:2', stamp: { at, device: 'Phone' },
    })))
    : serializePositions(times.map(ts => ({ ...desktop, key: 'BOOK000' + ts, ts })));

  const reads = [
    'HTML 404', 'HTML 200', 'redirect 404', 'redirect 200', 'JSON error', 'wrong format',
    'range', 'short body', 'empty body', 'extra byte', '206', '202', '204', '207',
  ];
  const writes = [
    'HTML 404', 'HTML 200', 'redirect 404', 'redirect 409', 'redirect 200', 'redirect 201', 'redirect 204', '202', '207',
  ];
  const cases = [current, legacy].flatMap(name => reads.map(reply => [name, reply]));
  cases.push(...writes.map(reply => ['PUT', reply]));

  it.each(cases)('preserves both names and retries after %s returns %s', async (operation, reply) => {
    const files = new Map<string, string>([[current, file(1)], [legacy, file(2)]]);
    const calls: string[] = [];
    let interrupted = true;
    const dav = createWebDAVClient({ url: 'https://fixture.invalid/dav/', username: '', password: '' }, {
      fetch: async (url, init) => {
        const name = new URL(String(url)).pathname.split('/').at(-1)!;
        const method = init!.method!;
        const action = method === 'GET' ? name : method;
        calls.push(action);
        const text = files.get(name)!;
        if (interrupted && operation === action) {
          if (reply.startsWith('HTML')) {
            return redirected(new Response('<html>Sign in</html>', {
              status: Number(reply.slice(5)), headers: { 'Content-Type': 'text/html; charset=utf-8' },
            }));
          }
          if (reply.startsWith('redirect')) return redirected(new Response(null, { status: Number(reply.slice(9)) }));
          if (reply === 'JSON error') return redirected(Response.json({ error: 'Sign in' }));
          if (reply === 'wrong format') {
            const other = shared ? serializePositions([desktop]) : serializeSharedPositions([entryOf(epub)]);
            return redirected(new Response(other));
          }
          if (reply === 'range') return new Response(text.slice(0, -1), {
            headers: { 'Content-Range': `bytes 0-${text.length - 2}/${text.length}` },
          });
          if (reply === 'short body' || reply === 'empty body' || reply === 'extra byte') {
            const size = new TextEncoder().encode(text).length;
            const body = reply === 'empty body' ? null : reply === 'short body' ? text.slice(0, -1) : text + '!';
            return new Response(body, { headers: { 'Content-Range': `bytes 0-${size - 1}/${size}` } });
          }
          return new Response(reply === '206' ? text.slice(0, -1) : null, { status: Number(reply) });
        }
        if (method === 'GET') return new Response(text);
        if (method === 'PUT') files.set(name, String(init!.body));
        return new Response(null, { status: 201 });
      },
    });
    const client = withPositionFilenameMigration(dav, '', new Map());
    const markMigrated = vi.spyOn(client, 'markMigrated');
    const adopt = vi.fn(() => true);
    const deps = {
      client: () => client,
      enabled: () => true, local: () => [], adopt, now: () => 100, error() {}, debug() {},
    };
    const transport = shared ? createSharedTransport(deps) : createPositionTransport({
      ...deps, libraryExists: () => true, itemExists: () => true, syncedLibraries: () => [1], deletedAt: () => null,
    });

    await transport.flush('startup');
    expect(transport.stats()).toMatchObject({ lastOutcome: 'error', uploaded: false });
    expect(calls).toEqual(operation === 'PUT' ? [current, legacy, 'PUT'] : [current, legacy]);
    if (operation !== 'PUT') expect(adopt).not.toHaveBeenCalled();
    expect(markMigrated).not.toHaveBeenCalled();
    expect(files.get(current)).toBe(file(1));
    expect(files.get(legacy)).toBe(file(2));

    interrupted = false;
    calls.length = 0;
    files.set(legacy, file(2, 3));
    await transport.flush('resume');
    expect(calls).toEqual([current, legacy, 'PUT']);
    expect(files.get(current)).toBe(file(1, 2, 3));
    expect(markMigrated).toHaveBeenCalledOnce();
  });
});
