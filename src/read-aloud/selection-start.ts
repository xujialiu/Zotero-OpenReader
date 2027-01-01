/** Correct selection starts (#105, #662) and recover saved PDF points (#431). */
import { createProtoPatches, type ProtoPatchDeps } from './proto-patches';
import { pdfCenter, type PdfCapture } from './read-aloud-position';
import { pdfCandidates } from './source-position-index';
import type { SDTPosition } from './sdt-anchor';
import { ownerOf } from './system-voices';

export function compareRefs(a: unknown, b: unknown): number | null {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || !b.length) return null;
  for (const ref of [a, b]) {
    for (let i = 0; i < ref.length; i++) {
      if (!Number.isInteger(ref[i]) || ref[i] < 0) return null;
    }
  }
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return Math.sign(a.length - b.length);
}

function inside(segment: SDTPosition | undefined, mapped: SDTPosition | null): boolean {
  if (!segment || !mapped || compareRefs(mapped.start, mapped.end) !== -1) return false;
  return (compareRefs(segment.start, mapped.start) ?? 1) <= 0 && (compareRefs(mapped.end, segment.end) ?? 1) <= 0;
}

// EPUBView counts direct text nodes (reader.js 46820–46832). The document
// worker counts preceding elements (worker.js 164882–164907). Only the
// start matters to Reading, even for a selection ending in another element.
function epubSelectionPoint(view: any, selection: any): string | null {
  if (selection?.type !== 'FragmentSelector' || selection.refinedBy) return null;
  const range = /^epubcfi\(([^,[\]]+),([^,[\]]+),[^,[\]]+\)$/.exec(selection.value);
  const start = range && /^(.+)\/(\d*[13579]):(\d+)$/.exec(range[1] + range[2]);
  if (!start) return null;
  const displayed = view?.toDisplayedRange?.(selection);
  const node = displayed?.startContainer;
  if (node?.nodeType !== 3 || displayed.startOffset !== Number(start[3])) return null;
  const siblings = node.parentNode?.childNodes;
  if (!siblings) return null;
  let sourceStep = 1, viewStep = 1;
  let found = false, textInStep = false;
  for (let i = 0; i < siblings.length; i++) {
    const child = siblings[i];
    if (child.nodeType === 1) {
      if (found) break;
      sourceStep += 2;
      textInStep = false;
    } else if (child.nodeType === 3) {
      // Two text nodes with no intervening element share a source step.
      if (found) return null;
      if (child === node) {
        if (textInStep || viewStep !== Number(start[2]) || viewStep === sourceStep) return null;
        found = true;
      }
      textInStep = true;
      viewStep += 2;
    }
  }
  return found ? `epubcfi(${start[1]}/${sourceStep}:${start[3]})` : null;
}

export function createSelectionStart(deps: ProtoPatchDeps & {
  waiveXrays?<T>(value: T): T;
  cloneInto?(value: object, target: object): unknown;
}) {
  const patches = createProtoPatches(deps);
  const waive = <T>(value: T): T => deps.waiveXrays ? deps.waiveXrays(value) : value;
  const stored = new WeakSet<object>();
  const mapPoint = (mapper: any, point: object) =>
    mapper.sourceToSDTPosition(deps.cloneInto ? deps.cloneInto(point, mapper) : point);

  // Native capture reads the view directly. A delayed Voice can instead
  // retain the popup's position after the selection and section are gone.
  // Keep the original selector intact for annotations and other consumers.
  const selectionPoints = new WeakMap<object, string>();
  const epubRemapped = new WeakMap<object, number>();
  function watchSelections(owner: any, popup: boolean) {
    const proto = ownerOf(owner, 'getSelectionPosition');
    if (!proto) return;
    patches.shadow(proto, 'getSelectionPosition', original => function (this: any, ...args: any[]) {
      const result = Reflect.apply(original, this, args);
      try {
        const selection = waive(result);
        if (selection && !selectionPoints.has(selection)) {
          const self = waive(this);
          const point = epubSelectionPoint(popup ? self._lastView : self, selection);
          if (point) selectionPoints.set(selection, point);
        }
      } catch (e) { deps.error(e); }
      return result;
    });
  }

  // Use the same character spans as the word Highlight (reader.js 71280–71290).
  function pdfCapture(reader: any): PdfCapture | null {
    const ir = waive(reader?._internalReader);
    if (ir?._type !== 'pdf') return null;
    const segment = waive(ir._readAloudManager?.activeSegment);
    const mapper = waive(ir._sdt?.mapper);
    const collection = waive(ir._readAloudSegments);
    if (!segment?.position || !segment.text || !mapper?.sourceToSDTPosition
      || !mapper.textNodeSpansToSourcePosition || !collection?.getWordTextSpans) return null;
    return {
      text: segment.text,
      matches: point => inside(segment.position, mapPoint(mapper, point)),
      glyph: (from, to) => mapper.textNodeSpansToSourcePosition(collection.getWordTextSpans(segment, from, to)),
    };
  }

  // Old rows hold only the rounded first-line center. Require a unique
  // reconstruction and nearby text in that Segment. Never bridge a gutter.
  function recoverPoint(ir: any, segments: any, target: any): number | null {
    const mapper = waive(ir._sdt?.mapper);
    if (ir._type !== 'pdf' || !mapper?.sourceToSDTPosition || target?.rects?.length !== 1) return null;
    const rect = target.rects[0];
    if (rect?.length !== 4 || rect[0] !== rect[2] || rect[1] !== rect[3]) return null;
    const x = rect[0], y = rect[1];
    let found: number | null = null;
    for (const i of pdfCandidates(segments, target.pageIndex)) {
      const source = segments[i].sourcePosition;
      if (source?.pageIndex !== target.pageIndex) continue;
      const first = pdfCenter(source)?.rects[0];
      if (!first || first[0] !== x || first[1] !== y) continue;
      if (found !== null) return null;
      found = i;
    }
    if (found === null) return null;
    // Check a word space on the same line, at most four PDF points on either side.
    const nearby = mapPoint(mapper, { pageIndex: target.pageIndex, rects: [[x - 4, y, x + 4, y]] });
    return inside(segments[found].position, nearby) ? found : null;
  }

  const observations = new WeakMap<object, { corrected: number; last: { native: number; corrected: number } | null }>();
  function attach(reader: any): boolean {
    try {
      const ir = waive(reader?._internalReader);
      const proto = ir && ownerOf(ir, '_findReadAloudStartIndex');
      if (!proto) return false;
      if (ir._type === 'epub') {
        watchSelections(ir, true);
        watchSelections(ir._primaryView, false);
        // A selection arriving during preparation wins before the reader
        // consumes the pending resume. Do not replay the old target later.
        const capture = ownerOf(ir, '_captureReadAloudStart');
        if (capture) patches.shadow(capture, '_captureReadAloudStart', original => function (this: any, ...args: any[]) {
          const manager = waive(this)._readAloudManager;
          const pending = waive(manager?.targetPosition);
          const result = Reflect.apply(original, this, args);
          if (result && stored.has(pending) && pending !== waive(result) && pending === waive(manager.targetPosition)) {
            manager.setTargetPosition(null);
          }
          return result;
        });
      }
      patches.shadow(proto, '_findReadAloudStartIndex', original => function (this: any, ...args: any[]) {
        try {
          const selection = waive(args[1]);
          const value = selectionPoints.get(selection);
          if (value) {
            const self = waive(this);
            const mapper = self._sdt?.mapper;
            const point = mapper && mapPoint(mapper, { type: selection.type, conformsTo: selection.conformsTo, value });
            // An unrecognized path can map to the entire block. A text
            // point has identical endpoints (reader.js 62572–62615).
            if (compareRefs(point?.start, point?.end) === 0) {
              args[1] = point;
              epubRemapped.set(self, (epubRemapped.get(self) ?? 0) + 1);
            }
          }
        } catch (e) { deps.error(e); }
        const native = Reflect.apply(original, this, args);
        try {
          const self = waive(this);
          const segments = waive(args[0]);
          const target = waive(args[1]);
          if (native === null && stored.has(target)) return recoverPoint(self, segments, target);
          if (!Number.isInteger(native) || native < 0 || native + 1 >= segments?.length) return native;
          const mapped = Array.isArray(target?.start) && Array.isArray(target?.end)
            ? target : self._sdt?.mapper.sourceToSDTPosition(target);
          const start = mapped?.start;
          const next = segments[native + 1]?.position;
          if (compareRefs(segments[native]?.position?.end, start) !== 0
            || compareRefs(next?.start, start) !== 0
            || compareRefs(next?.start, next?.end) !== -1) return native;
          const entry = observations.get(self) ?? { corrected: 0, last: null };
          entry.corrected++;
          entry.last = { native, corrected: native + 1 };
          observations.set(self, entry);
          return native + 1;
        } catch (e) { deps.error(e); return native; }
      });
      return true;
    } catch (e) { deps.error(e); return false; }
  }
  return {
    attach,
    pdfCapture,
    // The explicit target survives delayed activation by reference. A
    // selection or context-menu point at the same coordinates is unrelated.
    markStoredTarget(target: unknown) {
      if (target && typeof target === 'object') stored.add(waive(target));
    },
    togglePaused(reader: any): void {
      const ir = waive(reader?._internalReader);
      const manager = ir?._readAloudManager;
      // Native resume checks only the primary pane (reader.js 83955).
      // Use the normal active Jump for a selection in the last used secondary pane.
      if (manager?.active && manager.paused && manager.segments && typeof ir.startReadAloudAtPosition === 'function') {
        const view = ir._activeSecondaryView;
        if (view && view === ir._lastView) {
          const position = view.getSelectionPosition?.();
          if (position) {
            view.clearSelection?.();
            ir.startReadAloudAtPosition(position);
            return;
          }
        }
      }
      ir?.toggleReadAloudPaused?.();
    },
    inspect(reader: any) {
      const ir = waive(reader?._internalReader);
      if (!ir) return null;
      const proto = ownerOf(ir, '_findReadAloudStartIndex');
      return { patched: !!proto && patches.has(proto, '_findReadAloudStartIndex'),
        epubRemapped: epubRemapped.get(ir) ?? 0,
        ...(observations.get(ir) ?? { corrected: 0, last: null }) };
    },
    patchCounts: patches.counts,
    dispose: patches.restoreAll,
  };
}
