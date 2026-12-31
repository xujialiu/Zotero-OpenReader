import { prepareEstimate } from '../core/engine/estimate-preparation';
import type { EngineClock, EngineSegment } from '../core/engine/types';

export interface ReadingSection { title: string; start: number; end: number }
type PositionedSegment = EngineSegment & { position?: { start?: ArrayLike<number>; end?: ArrayLike<number> } };
interface OutlineEntry { title?: unknown; ref?: ArrayLike<number>; children?: ArrayLike<OutlineEntry> }
const validRef = (ref: ArrayLike<number> | undefined): ref is ArrayLike<number> => {
  if (!ref?.length) return false;
  for (let i = 0; i < ref.length; i++) if (!Number.isInteger(ref[i]) || ref[i] < 0) return false;
  return true;
};
function compare(a: ArrayLike<number>, b: ArrayLike<number>): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}
// SDT refs are prefixes of Segment start points. Index only the prefixes
// in the outline, then walk the reader list once, even for a dense outline.
interface Path {
  children?: Map<number, Path>;
  ref?: ArrayLike<number>;
  start?: number;
}
interface Heading { title: string; path?: Path; afterChildren: number }

function insert(root: Path, ref: ArrayLike<number>): Path {
  let path = root;
  for (let i = 0; i < ref.length; i++) {
    const children = path.children ??= new Map<number, Path>();
    let child = children.get(ref[i]);
    if (!child) children.set(ref[i], child = {});
    path = child;
  }
  path.ref = ref;
  return path;
}

/** Use Zotero 10 and 11 SDT refs. A page destination or spine file
 * alone cannot identify a Reading section. Walk reader arrays by index. */
function* prepareSections(
  outline: ArrayLike<OutlineEntry> | undefined,
  segments: ArrayLike<PositionedSegment>,
): Generator<void, ReadingSection[]> {
  if (!outline?.length || !segments.length) return [];
  const length = segments.length;
  const root: Path = {};
  const headings: Heading[] = [];
  const stack: { entries: ArrayLike<OutlineEntry>; index: number; parent?: Heading }[] = [{ entries: outline, index: 0 }];
  const visited = new Set<OutlineEntry>();
  while (stack.length) {
    yield;
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.entries.length) {
      if (frame.parent) frame.parent.afterChildren = headings.length;
      stack.pop();
      continue;
    }
    const entry = frame.entries[frame.index++];
    if (!entry || visited.has(entry) || typeof entry.title !== 'string' || !entry.title.trim()) return [];
    visited.add(entry);
    const ref = entry.ref;
    const heading: Heading = { title: entry.title.trim(), afterChildren: headings.length + 1 };
    if (validRef(ref)) heading.path = insert(root, ref);
    headings.push(heading);
    if (entry.children?.length) stack.push({ entries: entry.children, index: 0, parent: heading });
  }

  let previous: ArrayLike<number> | undefined;
  for (let i = 0; i < length; i++) {
    const start = segments[i].position?.start;
    if (!validRef(start) || (previous && compare(previous, start) >= 0)) return [];
    previous = start;
    let path: Path | undefined = root;
    for (let at = 0; at < start.length; at++) {
      path = path.children?.get(start[at]);
      if (!path) break;
      if (!path.ref || path.start !== undefined) continue;
      // A ref inside the preceding Segment is unlocated. A later
      // Segment with the same prefix cannot repair that boundary.
      const end = i ? segments[i - 1].position?.end : undefined;
      path.start = end && compare(end, path.ref) >= 0 ? -1 : i;
    }
    yield;
  }

  const result: ReadingSection[] = [];
  let last: Heading | undefined;
  let open: ReadingSection | undefined;
  for (let i = 0; i < headings.length; i++) {
    yield;
    const heading = headings[i];
    const start = heading.path?.start;
    if (start === undefined || start < 0) {
      // Only the preceding section loses its end (#156). Compare the
      // next located heading with the last located one, across this gap.
      if (open) result.pop();
      open = undefined;
      continue;
    }
    if (last) {
      const before = last.path!.start!;
      if (start < before || compare(last.path!.ref!, heading.path!.ref!) > 0) return [];
      // Only a descendant may share its parent's start (#401).
      if (start === before && i >= last.afterChildren) return [];
    }
    if (open && open.start === start) open.title = heading.title;
    else {
      if (open) open.end = start;
      result.push(open = { title: heading.title, start, end: length });
    }
    last = heading;
  }
  return result;
}

export function readingSections(outline: ArrayLike<OutlineEntry> | undefined, segments: ArrayLike<PositionedSegment>): ReadingSection[] {
  const steps = prepareSections(outline, segments);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

export function sectionAt(sections: readonly ReadingSection[], position: number): ReadingSection | undefined {
  let low = 0, high = sections.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sections[mid].start <= position) low = mid + 1; else high = mid;
  }
  const section = sections[low - 1];
  return section && position < section.end ? section : undefined;
}

interface SectionIndex {
  outline: unknown;
  segments: ArrayLike<EngineSegment>;
  sections: ReadingSection[];
  cancel?: () => void;
  failure?: { error: unknown };
}

/** One in-flight or completed index per reader. Publishing a new list or
 * outline invalidates the old boundaries while Skip keeps the same work. */
export function createReadingSections(clock: EngineClock, alive?: (reader: object) => boolean) {
  const cache = new WeakMap<object, SectionIndex>();
  function sectionFor(reader: any, segments: ArrayLike<EngineSegment>, position: number): ReadingSection | undefined {
    const outline = reader?._internalReader?._sdt?.structure?.catalog?.outline;
    let entry = cache.get(reader);
    if (!entry || entry.segments !== segments || entry.outline !== outline) {
      entry?.cancel?.();
      const next: SectionIndex = { outline, segments, sections: [] };
      cache.set(reader, next);
      if (outline?.length) {
        const context = { clock, alive: () => alive?.(reader) ?? true };
        next.cancel = prepareEstimate(context, segments.length + outline.length, prepareSections(outline, segments),
          sections => { next.sections = sections; }, error => { next.failure = { error }; });
      }
      entry = next;
    }
    if (entry.failure) throw entry.failure.error;
    return sectionAt(entry.sections, position);
  }
  sectionFor.cancel = (reader: object) => {
    cache.get(reader)?.cancel?.();
    cache.delete(reader);
  };
  return sectionFor;
}
