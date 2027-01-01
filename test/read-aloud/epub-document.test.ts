import { describe, expect, it, vi } from 'vitest';
import { createEpubDocuments, type EpubDocumentDeps } from '../../src/read-aloud/epub-document';

const pack = (size: number) => ({ ok: true, bytes: Uint8Array.of(size).buffer, packVersion: 1, schemaMajorVersion: 1 } as const);
function setup(overrides: Partial<EpubDocumentDeps> = {}) {
  const source = Uint8Array.of(1);
  const worker = {
    onmessage: null as ((event: any) => void) | null, onerror: null,
    postMessage: vi.fn(() => worker.onmessage!({ data: { bytes: Uint8Array.of(2) } })),
    terminate: vi.fn(),
  };
  const deps: EpubDocumentDeps = {
    metadata: async p => ({ processor: { type: 'epub', version: 2 }, source: { hash: 'a' }, characterCount: new Uint8Array(p.bytes)[0] }),
    read: vi.fn(async () => ({ bytes: source, hash: 'a' })),
    createWorker: () => worker,
    extract: vi.fn(async () => pack(20)),
    error: vi.fn(), ...overrides,
  };
  const documents = createEpubDocuments(deps);
  return { documents, deps, worker, source };
}
describe('EPUB Document analysis (#694)', () => {
  it('passes the detached copy to Zotero once and gives each reader its own corrected pack', async () => {
    const { documents, deps, worker } = setup();
    const original = pack(10);
    const get = () => documents.prepare(5, original, { isPriority: true });
    const [first, second] = await Promise.all([get(), get()]);
    expect(deps.extract).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(2), 'a', { isPriority: true });
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(first).toEqual(pack(20));
    expect(first.bytes).not.toBe(second.bytes);
    new Uint8Array(first.bytes)[0] = 0;
    expect(await get()).toEqual(pack(20));
    expect(deps.read).toHaveBeenCalledOnce();
    expect(original).toEqual(pack(10));
    documents.dispose();
  });
});

it.each(['unaffected', 'changed file', 'unsupported version', 'less text', 'wrong hash', 'failed extraction', 'worker error'])(
  'preserves native analysis for %s', async kind => {
    const original = pack(10);
    const { documents, worker, deps } = setup({
      metadata: async p => ({
        processor: { type: 'epub', version: kind === 'unsupported version' ? 3 : 2 },
        source: { hash: kind === 'wrong hash' && p !== original ? 'b' : 'a' },
        characterCount: p === original ? 10 : kind === 'less text' ? 8 : 20,
      }),
    });
    if (kind === 'changed file') vi.mocked(deps.read).mockResolvedValueOnce({ bytes: Uint8Array.of(1), hash: 'b' });
    if (kind === 'unaffected') worker.postMessage.mockImplementationOnce(() => worker.onmessage!({ data: { bytes: null } }));
    if (kind === 'worker error') worker.postMessage.mockImplementationOnce(() => worker.onmessage!({ data: { failed: true } }));
    if (kind === 'failed extraction') vi.mocked(deps.extract).mockRejectedValueOnce(new Error('busy'));
    expect(await documents.prepare(5, original)).toBe(original);
    if (kind === 'unsupported version') expect(deps.read).not.toHaveBeenCalled();
    if (kind === 'unaffected' || kind === 'changed file') expect(deps.extract).not.toHaveBeenCalled();
    if (kind === 'unaffected') {
      expect(await documents.prepare(5, original)).toBe(original);
      expect(deps.read).toHaveBeenCalledOnce();
    }
    if (kind === 'changed file' || kind === 'failed extraction' || kind === 'worker error') {
      expect(await documents.prepare(5, original)).toEqual(pack(20));
    }
    documents.dispose();
  });

it.each(['timeout', 'disable'])('releases a reader and the worker on %s', async kind => {
  vi.useFakeTimers();
  const { documents, worker, deps } = setup({ timeoutMs: 100 });
  try {
    worker.postMessage.mockImplementationOnce(() => {});
    const native = pack(10);
    const result = documents.prepare(1, native);
    await vi.advanceTimersByTimeAsync(1);
    expect(worker.postMessage).toHaveBeenCalledOnce();
    if (kind === 'disable') documents.dispose();
    else await vi.advanceTimersByTimeAsync(100);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(await result).toBe(native);
    worker.onmessage?.({ data: { bytes: Uint8Array.of(3) } });
    expect(deps.extract).not.toHaveBeenCalled();
    if (kind === 'timeout') expect(await documents.prepare(1, native)).toEqual(pack(20));
  } finally { documents.dispose(); vi.useRealTimers(); }
});

it('evicts old results and checks changed source metadata before reuse', async () => {
  const { documents, deps } = setup();
  const native = pack(10);
  for (let id = 1; id <= 10; id++) await documents.prepare(id, native);
  await documents.prepare(1, native);
  expect(deps.read).toHaveBeenCalledTimes(11);
  deps.metadata = async () => ({ processor: { type: 'epub', version: 2 }, source: { hash: 'changed' } });
  expect(await documents.prepare(1, native)).toBe(native);
  documents.dispose();
});
