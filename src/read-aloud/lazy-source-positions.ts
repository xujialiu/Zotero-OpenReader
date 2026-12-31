import type { PreparationContext } from './batched-segmentation';
import { handBackPositions, hookJump } from './lazy-jump';
import { SourcePositionIndex, positionIndex } from './source-position-index';

interface Input {
  internal: any;
  sdt: any;
  collection: any;
  context: PreparationContext;
  error(e: unknown): void;
}

interface Paragraph { first: object; position?: unknown }

function remember(segment: object, key: string, value: unknown) {
  Object.defineProperty(segment, key, { value, writable: true, configurable: true, enumerable: true });
  return value;
}

// Native Segments are plain objects. Give one unpublished collection a
// reader-owned prototype, so only two functions cross into the reader.
// Removing both getters also covers omitted and abandoned Segments.
function accessors(collection: any, mapper: any, { waive, clone, expose }: PreparationContext, error: Input['error']) {
  const proto: any = waive(clone({}, collection));
  const paragraphs = new WeakMap<object, Paragraph>();
  function map(segment: object, spans: Function) {
    try {
      const range = Reflect.apply(spans, collection, [segment]);
      return waive(Reflect.apply(mapper.textNodeSpansToSourcePosition, mapper, [range])) ?? null;
    } catch (e) {
      error(e);
      return null;
    }
  }
  function source(this: object) {
    const segment = waive(this);
    if (!paragraphs.has(segment)) return null;
    return remember(segment, 'sourcePosition', map(segment, collection.getSegmentTextSpans));
  }
  function paragraph(this: object) {
    const segment = waive(this);
    const group = paragraphs.get(segment);
    if (!group) return null;
    if (!('position' in group)) group.position = map(group.first, collection.getParagraphTextSpans);
    return remember(segment, 'paragraphSourcePosition', group.position);
  }
  Object.defineProperties(proto, {
    sourcePosition: { get: expose(source, proto), configurable: true },
    paragraphSourcePosition: { get: expose(paragraph, proto), configurable: true },
  });
  return { proto, paragraphs };
}

function detach(proto: any) {
  delete proto.sourcePosition;
  delete proto.paragraphSourcePosition;
}

type Method = (...args: any[]) => any;
type ReaderRef = () => any;

// Reapply the waiver when recovering a cross-compartment reference. Undo
// must change the original reader object, even after a GC between sessions.
function reference(value: object, waive: PreparationContext['waive']): ReaderRef {
  const ref = new WeakRef(value);
  return () => {
    try { return waive(ref.deref()); }
    catch { return undefined; } // The reader window was closed.
  };
}

export function createLazySourcePositions() {
  const documents = new WeakMap<PreparationContext, { structure: any; pdf: boolean }>();
  const readers = new Set<ReaderRef>();
  const seen = new WeakSet<object>();
  const prototypes = new Set<ReaderRef>();
  const hooks: { owner: ReaderRef; name: string }[] = [];
  // The installed function can itself refer back to the reader. The undo
  // list must not keep a closed reader and its document alive through it.
  const changes = new WeakMap<object, Map<string, { original?: PropertyDescriptor; installed: Method }>>();
  let disposed = false;
  let draining: Promise<void> | undefined;

  // Rebuild after filtering or division, including a distinct unfiltered
  // lookup list. The paragraph used by the Highlight stays the original.
  async function index(list: any, context: PreparationContext) {
    const doc = documents.get(context);
    if (!doc || disposed || !context.alive()) return;
    const segments = context.waive(list);
    await new SourcePositionIndex(segments.length, doc.pdf).build(segments, doc.structure, context);
  }

  function restore(from: number) {
    while (hooks.length > from) {
      const { owner, name } = hooks.pop()!;
      try {
        const target = owner();
        const change = changes.get(target)?.get(name);
        changes.get(target)?.delete(name);
        if (!change || target[name] !== change.installed) continue;
        if (change.original) Object.defineProperty(target, name, change.original);
        else delete target[name];
      } catch { /* A closing reader can already have a dead wrapper. */ }
    }
  }

  // Keep only the reader bridge in long-lived hooks. A preparation context
  // also owns a cancellable start, its reader and the requested settings.
  function install(internal: any, { waive, clone, expose }: PreparationContext, error: Input['error']) {
    const count = hooks.length;
    try {
      const enabled = hookJump(internal, { waive, clone }, (owner, name, make) => {
        if ((disposed && !draining) || changes.get(owner)?.has(name)) return;
        const original = Object.getOwnPropertyDescriptor(owner, name);
        const installed = waive(expose(make(owner[name]), owner));
        owner[name] = installed;
        if (!changes.has(owner)) changes.set(owner, new Map());
        changes.get(owner)!.set(name, { original, installed });
        hooks.push({ owner: reference(owner, waive), name });
      }, error);
      if (enabled) return true;
    } catch (e) { error(e); }
    restore(count);
    return false;
  }

  async function prepare(input: Input): Promise<boolean> {
    const { context, error } = input;
    if (disposed || !context.alive()) return false;
    const internal = context.waive(input.internal);
    const collection = context.waive(input.collection);
    const sdt = context.waive(input.sdt);
    const list = collection?.segments;
    if (typeof WeakRef !== 'function' || !list?.length || typeof sdt?.mapper?.textNodeSpansToSourcePosition !== 'function'
      || typeof collection.getSegmentTextSpans !== 'function'
      || typeof collection.getParagraphTextSpans !== 'function') return false;
    const pdf = internal._type === 'pdf';
    documents.set(context, { structure: sdt.structure, pdf });
    let getters;
    try { getters = accessors(collection, context.waive(sdt.mapper), context, error); }
    catch (e) { error(e); return false; }
    const { proto, paragraphs } = getters;
    const ref = reference(proto, context.waive);
    prototypes.add(ref);
    let ready = false;
    try {
      let group: Paragraph | undefined;
      for (let i = 0; i < list.length; i++) {
        const wait = context.checkpoint();
        if (wait) {
          await wait;
          if (disposed || !context.alive()) return false;
        }
        const segment = list[i];
        if (!segment || 'sourcePosition' in segment || 'paragraphSourcePosition' in segment
          || !Object.isExtensible(segment)) return false;
        if (!group || segment.anchor === 'paragraphStart') group = { first: segment };
        paragraphs.set(segment, group);
        try { Object.setPrototypeOf(segment, proto); }
        catch (e) { error(e); return false; }
      }
      await index(list, context);
      if (disposed || !context.alive()) return false;
      ready = install(internal, context, error);
      if (!ready) return false;
      if (!seen.has(internal)) {
        readers.add(reference(internal, context.waive));
        seen.add(internal);
      }
      return true;
    } finally {
      if (!ready) {
        prototypes.delete(ref);
        try { detach(proto); } catch { /* Closed during a checkpoint. */ }
      }
    }
  }

  function dispose(appShutdown = false): void | Promise<void> {
    if (disposed) return draining;
    disposed = true;
    const pending = new WeakMap<object, ReturnType<typeof handBackPositions>>();
    const ready = new WeakMap<object, any>();
    function active(reader: any) {
      const manager = reader?._readAloudManager;
      return manager?.active && manager.segments;
    }
    // Re-read all active lists after every yield. A tab can close, change
    // lists or gain a second pane while another reader is being drained.
    function more() {
      const start = Date.now();
      let steps = 0;
      for (const ref of readers) {
        try {
          const reader = ref();
          const list = active(reader);
          const index = list && positionIndex(list);
          if (!index || ready.has(list)) continue;
          let work = pending.get(list);
          if (!work) pending.set(list, work = handBackPositions(reader, list, index.pdf));
          for (;;) {
            const step = work.next();
            if (step.done) {
              ready.set(list, step.value);
              break;
            }
            if (++steps >= 2048 || Date.now() - start >= 8) return true;
          }
        } catch { /* The reader window closed. */ }
      }
      return false;
    }
    function finish() {
      restore(0);
      // Install complete native indexes only on panes still using this
      // list. The views replace the index on the next list change.
      if (!appShutdown) for (const ref of readers) {
        try {
          const reader = ref();
          const list = active(reader);
          const entries = ready.get(list);
          if (!entries) continue;
          for (const view of [reader._primaryView, reader._secondaryView]) {
            if (view?._readAloudState?.segments === list) view._readAloudParagraphIndex = entries;
          }
        } catch { /* The tab closed. */ }
      }
      for (const ref of prototypes) {
        try {
          const proto = ref();
          if (proto) detach(proto);
        } catch { /* The tab closed. */ }
      }
      prototypes.clear();
      readers.clear();
    }
    if (appShutdown || !more()) return finish();
    draining = (async () => {
      try {
        do { await new Promise<void>(resolve => setTimeout(resolve, 0)); } while (more());
      } finally {
        draining = undefined;
        finish();
      }
    })();
    return draining;
  }

  return { prepare, index, dispose };
}
