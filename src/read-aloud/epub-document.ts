import { withTimeout } from '../core/timeout';
import type { DocumentPack } from './html-document';

type Pack = Extract<DocumentPack, { ok: true }>;
interface Metadata {
  processor: { type: string; version: number };
  source: { hash: string };
  characterCount?: number;
}
export interface EpubDocumentDeps {
  metadata(pack: Pack): Promise<Metadata>;
  read(itemID: number): Promise<{ bytes: Uint8Array; hash: string } | null>;
  createWorker(): Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
  extract(bytes: Uint8Array, hash: string, options: unknown): Promise<DocumentPack>;
  error(error: unknown): void;
  timeoutMs?: number;
}

interface Task {
  cancelled: boolean;
  worker?: ReturnType<EpubDocumentDeps['createWorker']>;
}

export function createEpubDocuments(deps: EpubDocumentDeps) {
  // A null entry means that this version of the file needs no repair.
  const cache = new Map<string, Pack | null>();
  const pending = new Map<string, Promise<Pack | null>>();
  const cancel = new Set<() => void>();
  let cacheBytes = 0;
  let disposed = false;

  function remember(key: string, pack: Pack | null) {
    cache.set(key, pack);
    cacheBytes += pack?.bytes.byteLength ?? 0;
    while (cache.size > 8 || cacheBytes > 16 * 1024 * 1024) {
      const oldest = cache.keys().next().value!;
      cacheBytes -= cache.get(oldest)?.bytes.byteLength ?? 0;
      cache.delete(oldest);
    }
  }

  async function convert(id: number, metadata: Metadata, options: unknown, task: Task) {
    const hash = metadata.source.hash;
    const source = await deps.read(id);
    if (!source || task.cancelled) return null;
    if (source.hash !== hash) throw new Error('OpenReader: EPUB changed during Document analysis');
    const worker = task.worker = deps.createWorker();
    let copy: Uint8Array | null;
    try {
      copy = await new Promise<Uint8Array | null>((resolve, reject) => {
        worker.onmessage = ({ data }) => {
          if (data.failed) reject(new Error('OpenReader: could not inspect EPUB descriptions'));
          else resolve(data.bytes);
        };
        worker.onerror = () => reject(new Error('OpenReader: EPUB description worker failed'));
        worker.postMessage(source.bytes, [source.bytes.buffer]);
      });
    } finally { task.worker?.terminate(); task.worker = undefined; }
    if (!copy || task.cancelled) return null;
    const pack = await deps.extract(copy, hash, options);
    if (task.cancelled) return null;
    if (!pack.ok) throw new Error('OpenReader: EPUB analysis failed');
    const checked = await deps.metadata(pack);
    if (checked.processor.type !== 'epub' || checked.source.hash !== hash
      || !(checked.characterCount && checked.characterCount > (metadata.characterCount ?? 0))) return null;
    return pack;
  }

  function start(id: number, key: string, metadata: Metadata, options: unknown) {
    const task: Task = { cancelled: false };
    let release!: (value: null) => void;
    const stopped = new Promise<null>(resolve => { release = resolve; });
    const stop = () => {
      task.cancelled = true;
      task.worker?.terminate();
      task.worker = undefined;
      release(null);
    };
    cancel.add(stop);
    const job = withTimeout(Promise.race([convert(id, metadata, options, task), stopped]),
      deps.timeoutMs ?? 30_000, () => new Error('OpenReader: EPUB analysis timed out'), stop)
      .then(pack => {
        if (!task.cancelled && !disposed) remember(key, pack);
        return pack;
      }).finally(() => { cancel.delete(stop); pending.delete(key); });
    pending.set(key, job);
    return job;
  }

  async function prepare(id: number, native: Pack, options?: unknown): Promise<Pack> {
    const metadata = await deps.metadata(native);
    if (disposed || metadata.processor.type !== 'epub' || metadata.processor.version !== 2) return native;
    const hash = metadata.source.hash;
    const key = id + ':' + hash;
    const result = cache.has(key) ? cache.get(key) : await (pending.get(key) ?? start(id, key, metadata, options));
    // Zotero hands ownership to the caller, which may transfer the bytes.
    return !disposed && result ? { ...result, bytes: result.bytes.slice(0) } : native;
  }
  return {
    async prepare(id: number, native: Pack, options?: unknown) {
      try { return await prepare(id, native, options); }
      catch (error) {
        if (!disposed) deps.error(error);
        return native;
      }
    },
    dispose() {
      disposed = true;
      for (const stop of cancel) stop();
      cache.clear();
      cacheBytes = 0;
    },
  };
}
